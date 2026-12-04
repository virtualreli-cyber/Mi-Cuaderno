import type { User } from 'firebase/auth';
import { get, onValue, ref, remove, set } from 'firebase/database';
import {
  firebaseAuth,
  firebaseClientConfig,
  firebaseDb,
  isFirebaseConfigured,
} from '../config/firebase';
import {
  getColumnEducamosSummary,
  getEducamosSnappedComment,
  normalizeEducamosComment,
  normalizeEducamosGrade,
} from '../engine/educamos';
import {
  cellKey,
  type ClassBook,
  type ColumnEntity,
  type StudentEntity,
} from '../types/gradebook';

export const EDUCAMOS_BRIDGE_PROTOCOL = 'CUADERNO_EDUCAMOS_BRIDGE_V1' as const;
export const EDUCAMOS_APP_MSG_SOURCE = 'CUADERNO_EDUCAMOS_APP' as const;
export const EDUCAMOS_EXT_MSG_SOURCE = 'CUADERNO_EDUCAMOS_EXT' as const;

export type EducamosTransferItemKind = 'GRADES' | 'COMMENTS';

export interface EducamosTransferStudentGrade {
  studentId: string;
  lastName: string;
  firstName: string;
  /** Canonical "Apellidos, Nombre" format matching Educamos */
  fullName: string;
  /** 0-10 numeric grade rounded to column decimals, or null when empty in Cuaderno */
  grade: number | null;
  /** Previous snapped grade in Educamos (present for OUTDATED/DIFF_ONLY items) */
  previousGrade?: number | null;
}

export interface EducamosTransferStudentComment {
  studentId: string;
  lastName: string;
  firstName: string;
  /** Canonical "Apellidos, Nombre" format matching Educamos */
  fullName: string;
  /** Evaluation comment text for Educamos "Comentarios del profesor" */
  comment: string;
  /** Previous snapped comment in Educamos (present when column was already synced, for conflict warnings) */
  previousComment?: string;
}

export interface EducamosTransferItem {
  /** Stable key `${bookId}::${columnId}` */
  itemKey: string;
  /** Defaults to 'GRADES' for backward compatibility */
  itemKind?: EducamosTransferItemKind;
  bookId: string;
  bookName: string;
  school: string;
  tabId: string;
  tabTitle: string;
  folderTitle?: string | null;
  columnId: string;
  columnTitle: string;
  decimals: number;
  /**
   * 'FULL' mirrors every active student (including empty cells -> cleared in Educamos).
   * 'DIFF_ONLY' sends only OUTDATED cells that changed since last sync.
   */
  mode: 'FULL' | 'DIFF_ONLY';
  grades: EducamosTransferStudentGrade[];
  /** Present when itemKind === 'COMMENTS' */
  comments?: EducamosTransferStudentComment[];
  /**
   * Full active student roster ("Apellidos, Nombre") for this ClassBook so the
   * extension can accurately match the Educamos class even when `grades` has 1 diff row.
   */
  classRosterNames: string[];
  createdAt: string;
}

export interface EducamosTransferBatch {
  protocol: typeof EDUCAMOS_BRIDGE_PROTOCOL;
  batchId: string;
  createdAt: string;
  label: string;
  /**
   * 'UPSERT' adds/replaces items by itemKey while keeping other classes queued.
   * 'REPLACE_ALL' replaces the entire queue (or the queue for `replaceSchool`).
   */
  mergeStrategy: 'UPSERT' | 'REPLACE_ALL';
  replaceSchool?: string;
  items: EducamosTransferItem[];
}

export interface EducamosSyncConfirmation {
  confirmationId: string;
  itemKey: string;
  itemKind?: EducamosTransferItemKind;
  bookId: string;
  columnId: string;
  columnTitle?: string;
  bookName?: string;
  mode: 'FULL' | 'DIFF_ONLY';
  /** Student IDs actually synced in Educamos */
  syncedStudentIds: string[];
  /** True when all students of the column were synced (allows full column DONE status) */
  allStudentsSynced: boolean;
  confirmedAt: string;
}

export interface EducamosSendResult {
  deliveredToExtension: boolean;
  syncedToCloud: boolean;
  copiedToClipboard: boolean;
  itemCount: number;
  studentEntryCount: number;
  label: string;
}

export function encodeEducamosRtdbKey(key: string): string {
  return encodeURIComponent(key).replace(/\./g, '%2E');
}

function stripUndefinedDeep<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedDeep(v);
    }
  }
  return out as T;
}

function rtdbEducamosBridgePath(uid: string): string {
  return `users/${uid}/educamosBridge`;
}

/**
 * Mirrors an Educamos transfer batch into Firebase RTDB under `users/${uid}/educamosBridge`
 * so the extension in ANY browser Space/Profile (e.g. Ribarroja <-> Manises) sees it automatically.
 */
export async function saveBatchToFirebaseEducamosQueue(
  uid: string,
  batch: EducamosTransferBatch
): Promise<boolean> {
  if (!firebaseDb || !isFirebaseConfigured || !uid) return false;
  try {
    const queueRef = ref(firebaseDb, `${rtdbEducamosBridgePath(uid)}/queueItems`);
    const snap = await get(queueRef);
    const existingRaw = snap.exists() && snap.val() && typeof snap.val() === 'object'
      ? (snap.val() as Record<string, EducamosTransferItem>)
      : {};

    const nextQueue: Record<string, EducamosTransferItem> = { ...existingRaw };

    if (batch.mergeStrategy === 'REPLACE_ALL') {
      if (batch.replaceSchool) {
        for (const [rk, item] of Object.entries(nextQueue)) {
          if ((item?.school || '') === batch.replaceSchool) {
            delete nextQueue[rk];
          }
        }
      } else {
        for (const rk of Object.keys(nextQueue)) {
          delete nextQueue[rk];
        }
      }
    }

    for (const item of batch.items) {
      if (!item || !item.itemKey) continue;
      nextQueue[encodeEducamosRtdbKey(item.itemKey)] = stripUndefinedDeep(item);
    }

    await set(queueRef, nextQueue);
    await set(
      ref(firebaseDb, `${rtdbEducamosBridgePath(uid)}/lastUpdatedAt`),
      new Date().toISOString()
    );
    return true;
  } catch (err) {
    console.warn('[EducamosBridge] Cloud queue sync failed:', err);
    return false;
  }
}

function sortStudentsAlphabetically(students: StudentEntity[]): StudentEntity[] {
  return [...students]
    .filter((s) => !s.isHidden)
    .sort(
      (a, b) =>
        a.lastName.localeCompare(b.lastName, 'es') ||
        a.firstName.localeCompare(b.firstName, 'es')
    );
}

export function formatEducamosStudentName(student: Pick<StudentEntity, 'lastName' | 'firstName'>): string {
  const last = student.lastName.trim();
  const first = student.firstName.trim();
  if (last && first) return `${last}, ${first}`;
  return last || first;
}

function resolveColumnLocation(
  book: ClassBook,
  columnId: string
): { tabId: string; tabTitle: string; folderTitle: string | null } {
  for (const tab of book.tabs ?? []) {
    const col = tab.columns.find((c) => c.id === columnId);
    if (col) {
      const folder = col.folderId
        ? tab.folders.find((f) => f.id === col.folderId) ?? null
        : null;
      return {
        tabId: tab.id,
        tabTitle: tab.title,
        folderTitle: folder?.title ?? null,
      };
    }
  }
  return { tabId: '', tabTitle: '', folderTitle: null };
}

/**
 * Builds a single transfer item for a column (either FULL mirror or DIFF_ONLY outdated cells).
 */
export function buildEducamosTransferItem(
  book: ClassBook,
  col: ColumnEntity,
  mode: 'FULL' | 'DIFF_ONLY'
): EducamosTransferItem {
  const activeStudents = sortStudentsAlphabetically(book.students);
  const classRosterNames = activeStudents.map(formatEducamosStudentName);
  const loc = resolveColumnLocation(book, col.id);

  let grades: EducamosTransferStudentGrade[];

  if (mode === 'DIFF_ONLY') {
    const summary = getColumnEducamosSummary(col, book.students, book.cells);
    const dirtyMap = new Map(summary.dirtyStudents.map((d) => [d.student.id, d]));
    grades = activeStudents
      .filter((s) => dirtyMap.has(s.id))
      .map((s) => {
        const d = dirtyMap.get(s.id)!;
        return {
          studentId: s.id,
          lastName: s.lastName,
          firstName: s.firstName,
          fullName: formatEducamosStudentName(s),
          grade: d.currentGrade,
          previousGrade: d.previousGrade,
        };
      });
  } else {
    const hasSnapshot = col.educamos?.status === 'DONE';
    grades = activeStudents.map((s) => {
      const cell = book.cells[cellKey(s.id, col.id)];
      const grade = normalizeEducamosGrade(cell?.grade ?? null, col.decimals);
      const rawPrev = hasSnapshot ? col.educamos?.snapshot?.[s.id] : undefined;
      const previousGrade = hasSnapshot
        ? typeof rawPrev === 'number' && Number.isFinite(rawPrev)
          ? normalizeEducamosGrade(rawPrev, col.decimals)
          : null
        : undefined;
      return {
        studentId: s.id,
        lastName: s.lastName,
        firstName: s.firstName,
        fullName: formatEducamosStudentName(s),
        grade,
        ...(hasSnapshot ? { previousGrade } : {}),
      };
    });
  }

  return {
    itemKey: `${book.id}::${col.id}`,
    itemKind: 'GRADES',
    bookId: book.id,
    bookName: book.name,
    school: book.school?.trim() || '',
    tabId: loc.tabId,
    tabTitle: loc.tabTitle,
    folderTitle: loc.folderTitle,
    columnId: col.id,
    columnTitle: col.title,
    decimals: col.decimals,
    mode,
    grades,
    classRosterNames,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Builds a transfer item for a TEXT column ("Comentarios del profesor" in Educamos).
 * Supports both 'FULL' (all active students) and 'DIFF_ONLY' (only comments changed since last Educamos sync).
 * Keeps `grades: []` so legacy numeric grade logic can never misinterpret comments as grades.
 */
export function buildEducamosCommentsTransferItem(
  book: ClassBook,
  col: ColumnEntity,
  mode: 'FULL' | 'DIFF_ONLY' = 'FULL'
): EducamosTransferItem {
  const activeStudents = sortStudentsAlphabetically(book.students);
  const classRosterNames = activeStudents.map(formatEducamosStudentName);
  const loc = resolveColumnLocation(book, col.id);

  let comments: EducamosTransferStudentComment[];

  if (mode === 'DIFF_ONLY') {
    const summary = getColumnEducamosSummary(col, book.students, book.cells);
    const dirtyMap = new Map(summary.dirtyStudents.map((d) => [d.student.id, d]));
    comments = activeStudents
      .filter((s) => dirtyMap.has(s.id))
      .map((s) => {
        const d = dirtyMap.get(s.id)!;
        return {
          studentId: s.id,
          lastName: s.lastName,
          firstName: s.firstName,
          fullName: formatEducamosStudentName(s),
          comment: d.currentComment ?? '',
          previousComment: d.previousComment ?? '',
        };
      });
  } else {
    const hasSnapshot = col.educamos?.status === 'DONE';
    comments = activeStudents.map((s) => {
      const cell = book.cells[cellKey(s.id, col.id)];
      return {
        studentId: s.id,
        lastName: s.lastName,
        firstName: s.firstName,
        fullName: formatEducamosStudentName(s),
        comment: normalizeEducamosComment(cell?.comment),
        ...(hasSnapshot ? { previousComment: getEducamosSnappedComment(col, s.id) } : {}),
      };
    });
  }

  return {
    itemKey: `${book.id}::${col.id}`,
    itemKind: 'COMMENTS',
    bookId: book.id,
    bookName: book.name,
    school: book.school?.trim() || '',
    tabId: loc.tabId,
    tabTitle: loc.tabTitle,
    folderTitle: loc.folderTitle,
    columnId: col.id,
    columnTitle: col.title,
    decimals: col.decimals,
    mode,
    grades: [],
    comments,
    classRosterNames,
    createdAt: new Date().toISOString(),
  };
}

export function createEducamosTransferBatch(params: {
  label: string;
  items: EducamosTransferItem[];
  mergeStrategy?: 'UPSERT' | 'REPLACE_ALL';
  replaceSchool?: string;
}): EducamosTransferBatch {
  const now = new Date().toISOString();
  const rand = Math.random().toString(36).slice(2, 8);
  return {
    protocol: EDUCAMOS_BRIDGE_PROTOCOL,
    batchId: `batch_${Date.now()}_${rand}`,
    createdAt: now,
    label: params.label,
    mergeStrategy: params.mergeStrategy ?? 'UPSERT',
    ...(params.replaceSchool ? { replaceSchool: params.replaceSchool } : {}),
    items: params.items.filter((item) =>
      item.itemKind === 'COMMENTS'
        ? (item.comments?.length ?? 0) > 0
        : item.grades.length > 0
    ),
  };
}

export function isEducamosExtensionDetected(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.documentElement?.dataset?.educamosBridge);
}

/**
 * Sends a batch directly to the Crest/Chrome extension via window.postMessage.
 * If the extension does not acknowledge within 450ms, copies the JSON payload
 * to clipboard as a reliable fallback.
 */
export async function sendBatchToEducamosExtension(
  batch: EducamosTransferBatch
): Promise<EducamosSendResult> {
  const itemCount = batch.items.length;
  const studentEntryCount = batch.items.reduce(
    (acc, it) =>
      acc + (it.itemKind === 'COMMENTS' ? (it.comments?.length ?? 0) : it.grades.length),
    0
  );

  if (typeof window === 'undefined' || itemCount === 0) {
    return {
      deliveredToExtension: false,
      syncedToCloud: false,
      copiedToClipboard: false,
      itemCount,
      studentEntryCount,
      label: batch.label,
    };
  }

  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const currentUser = firebaseAuth?.currentUser ?? null;
  const cloudSyncPromise =
    currentUser && firebaseDb && isFirebaseConfigured
      ? saveBatchToFirebaseEducamosQueue(currentUser.uid, batch)
      : Promise.resolve(false);

  const deliveredToExtension = await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      resolve(ok);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (
        data &&
        typeof data === 'object' &&
        data.source === EDUCAMOS_EXT_MSG_SOURCE &&
        data.type === 'BATCH_SAVED' &&
        data.requestId === requestId
      ) {
        finish(Boolean(data.ok));
      }
    };

    const timer = window.setTimeout(() => finish(false), 600);
    window.addEventListener('message', onMessage);

    window.postMessage(
      {
        source: EDUCAMOS_APP_MSG_SOURCE,
        type: 'PUSH_BATCH',
        requestId,
        payload: batch,
      },
      window.location.origin
    );
  });

  const syncedToCloud = await cloudSyncPromise;

  // Always also mirror the JSON payload to the system clipboard as a reliable offline fallback
  let copiedToClipboard = false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(JSON.stringify(batch));
      copiedToClipboard = true;
    } catch {
      copiedToClipboard = false;
    }
  }

  return {
    deliveredToExtension,
    syncedToCloud,
    copiedToClipboard,
    itemCount,
    studentEntryCount,
    label: batch.label,
  };
}

/**
 * Keeps the local Chrome/Crest extension linked to the user's Firebase RTDB Educamos queue
 * so pending batches and confirmations sync seamlessly across isolated browser Spaces/profiles.
 */
export function subscribeEducamosCloudBridgeAuth(user: User | null): () => void {
  if (typeof window === 'undefined') return () => {};

  const pushAuth = async () => {
    if (!user || !isFirebaseConfigured) {
      window.postMessage(
        {
          source: EDUCAMOS_APP_MSG_SOURCE,
          type: 'CLEAR_CLOUD_AUTH',
        },
        window.location.origin
      );
      return;
    }
    try {
      const idToken = await user.getIdToken();
      window.postMessage(
        {
          source: EDUCAMOS_APP_MSG_SOURCE,
          type: 'SYNC_CLOUD_AUTH',
          payload: {
            uid: user.uid,
            email: user.email || '',
            apiKey: firebaseClientConfig.apiKey,
            databaseURL: firebaseClientConfig.databaseURL,
            idToken,
            refreshToken: user.refreshToken || '',
            expiresAt: Date.now() + 50 * 60 * 1000,
          },
        },
        window.location.origin
      );
    } catch {
      // Ignore transient token fetch errors when offline
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data;
    if (
      data &&
      typeof data === 'object' &&
      data.source === EDUCAMOS_EXT_MSG_SOURCE &&
      data.type === 'BRIDGE_READY'
    ) {
      void pushAuth();
    }
  };

  window.addEventListener('message', onMessage);
  void pushAuth();

  // Refresh the token periodically while the Cuaderno tab remains open
  const refreshTimer = user ? window.setInterval(() => void pushAuth(), 40 * 60 * 1000) : null;

  return () => {
    window.removeEventListener('message', onMessage);
    if (refreshTimer !== null) window.clearInterval(refreshTimer);
  };
}

/**
 * Subscribes to sync confirmations written by the Educamos extension in ANY browser Space/profile
 * via Firebase RTDB (`users/${uid}/educamosBridge/confirmations`).
 */
export function subscribeFirebaseEducamosConfirmations(
  uid: string | null | undefined,
  onConfirmations: (confirmations: EducamosSyncConfirmation[]) => void
): () => void {
  if (!uid || !firebaseDb || !isFirebaseConfigured) return () => {};

  const confRef = ref(firebaseDb, `${rtdbEducamosBridgePath(uid)}/confirmations`);
  const seenIds = new Set<string>();

  return onValue(
    confRef,
    (snap) => {
      if (!snap.exists()) return;
      const val = snap.val();
      if (!val || typeof val !== 'object') return;

      const entries = Object.entries(val as Record<string, unknown>);
      const valid: Array<{ rtdbKey: string; conf: EducamosSyncConfirmation }> = [];

      for (const [rtdbKey, raw] of entries) {
        if (!raw || typeof raw !== 'object') continue;
        const c = raw as Partial<EducamosSyncConfirmation>;
        if (
          typeof c.confirmationId === 'string' &&
          typeof c.bookId === 'string' &&
          typeof c.columnId === 'string' &&
          !seenIds.has(c.confirmationId)
        ) {
          seenIds.add(c.confirmationId);
          valid.push({
            rtdbKey,
            conf: {
              confirmationId: c.confirmationId,
              itemKey: typeof c.itemKey === 'string' ? c.itemKey : `${c.bookId}::${c.columnId}`,
              itemKind: c.itemKind === 'COMMENTS' ? 'COMMENTS' : 'GRADES',
              bookId: c.bookId,
              columnId: c.columnId,
              columnTitle: typeof c.columnTitle === 'string' ? c.columnTitle : '',
              bookName: typeof c.bookName === 'string' ? c.bookName : '',
              mode: c.mode === 'DIFF_ONLY' ? 'DIFF_ONLY' : 'FULL',
              syncedStudentIds: Array.isArray(c.syncedStudentIds)
                ? c.syncedStudentIds.filter((s): s is string => typeof s === 'string')
                : [],
              allStudentsSynced: Boolean(c.allStudentsSynced),
              confirmedAt:
                typeof c.confirmedAt === 'string' ? c.confirmedAt : new Date().toISOString(),
            },
          });
        }
      }

      if (valid.length === 0) return;

      onConfirmations(valid.map((v) => v.conf));

      for (const { rtdbKey } of valid) {
        void remove(
          ref(firebaseDb!, `${rtdbEducamosBridgePath(uid)}/confirmations/${rtdbKey}`)
        ).catch(() => {
          // Ignore transient delete errors
        });
      }
    },
    () => {
      // Ignore permission/offline errors silently
    }
  );
}

/**
 * Subscribes to sync confirmations sent back from Educamos via the extension.
 * Returns an unsubscribe function.
 */
export function subscribeEducamosSyncConfirmations(
  onConfirmations: (confirmations: EducamosSyncConfirmation[]) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const onMessage = (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data;
    if (
      !data ||
      typeof data !== 'object' ||
      data.source !== EDUCAMOS_EXT_MSG_SOURCE
    ) {
      return;
    }

    if (
      data.type === 'APPLY_SYNC_CONFIRMATIONS' &&
      Array.isArray(data.confirmations) &&
      data.confirmations.length > 0
    ) {
      const valid: EducamosSyncConfirmation[] = (data.confirmations as unknown[]).filter(
        (c: unknown): c is EducamosSyncConfirmation =>
          Boolean(
            c &&
              typeof c === 'object' &&
              typeof (c as EducamosSyncConfirmation).confirmationId === 'string' &&
              typeof (c as EducamosSyncConfirmation).bookId === 'string' &&
              typeof (c as EducamosSyncConfirmation).columnId === 'string'
          )
      );
      if (valid.length > 0) {
        onConfirmations(valid);
        window.postMessage(
          {
            source: EDUCAMOS_APP_MSG_SOURCE,
            type: 'ACK_SYNC_CONFIRMATIONS',
            confirmationIds: valid.map((c) => c.confirmationId),
          },
          window.location.origin
        );
      }
    }
  };

  window.addEventListener('message', onMessage);

  // Ask extension to flush any confirmations saved while Cuaderno tab was closed
  window.postMessage(
    {
      source: EDUCAMOS_APP_MSG_SOURCE,
      type: 'BRIDGE_PING',
    },
    window.location.origin
  );

  return () => {
    window.removeEventListener('message', onMessage);
  };
}
