import {
  getColumnEducamosSummary,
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

export interface EducamosTransferItem {
  /** Stable key `${bookId}::${columnId}` */
  itemKey: string;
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
  copiedToClipboard: boolean;
  itemCount: number;
  studentEntryCount: number;
  label: string;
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
    items: params.items.filter((item) => item.grades.length > 0),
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
  const studentEntryCount = batch.items.reduce((acc, it) => acc + it.grades.length, 0);

  if (typeof window === 'undefined' || itemCount === 0) {
    return {
      deliveredToExtension: false,
      copiedToClipboard: false,
      itemCount,
      studentEntryCount,
      label: batch.label,
    };
  }

  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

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

  // Always also mirror the JSON payload to the system clipboard so it works seamlessly
  // across isolated browser Spaces/profiles (e.g. separate Crest Spaces for Ribarroja/Manises)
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
    copiedToClipboard,
    itemCount,
    studentEntryCount,
    label: batch.label,
  };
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
