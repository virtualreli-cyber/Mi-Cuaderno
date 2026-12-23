import { get, onValue, ref, runTransaction, set, type Unsubscribe } from 'firebase/database';
import { firebaseDb, isFirebaseConfigured } from '../config/firebase';
import {
  decryptWithSessionKey,
  encryptWithSessionKey,
  getActiveVaultSession,
  isEncryptedEnvelope,
  type EncryptedEnvelope,
} from './vaultCrypto';
import {
  DEFAULT_LOMLOE_KEY_COMPETENCES,
  DEFAULT_LOMLOE_RELIGION_CURRICULA,
} from '../data/lomloeReligion';
import {
  applyReligiones3EsoMigration,
  applyReligiones3EsoV7RubricUpdate,
} from '../data/religiones3EsoPreset';
import {
  applyEsoEval23RestructureV8,
  applyEsoFolderOrderV9,
  applyV10RemoveAusenciasAndAddPlickers,
} from '../data/esoEval23Restructure';
import {
  ensureFixedTabsForBook,
  isFixedTabKey,
  resolveInitialGlobalTabKey,
} from '../engine/fixedTabs';
import {
  migrateRedundantFolderAverageColumns,
  pruneOrphanAverageSources,
  recalculateBook,
} from '../engine/gradeMath';
import {
  getCatalogLomloeCriteriaForColumn,
  getVerifiedLomloeCriteriaForColumn,
  inferReligionCurriculumId,
} from '../engine/lomloe';
import {
  DEFAULT_TEXT_COLUMN_WIDTH,
  type CellEntity,
  type ClassBook,
  type ColumnSummaryMetric,
  type FixedTabKey,
  type GradebookWorkspace,
  type GroupCategoryDef,
  type LomloeCriterion,
  type LomloeCurriculum,
  type LomloeKeyCompetenceDef,
  type LomloeSpecificCompetence,
  type PendingTaskItem,
  type RubricCriterion,
  type RubricLevel,
  type StudentGroupDef,
} from '../types/gradebook';

const LOCAL_KEY = 'cuaderno_profesor_v3_workspace';
const UI_PREFS_KEY = 'cuaderno_profesor_ui_prefs_v1';
const SYNC_META_KEY = 'cuaderno_profesor_sync_meta_v1';
const EXTRA_SENSITIVE_LOCAL_KEYS = [
  'cuaderno_cloud_email',
  'cuaderno_reports_view_state_v1',
  'cuaderno_random_decks_v1',
  'cuaderno_local_backup_meta_v1',
];
const IDB_NAME = 'cuaderno_profesor_v3_db';
const IDB_STORE = 'workspaces';
const IDB_KEY = 'primary';
const IDB_BASE_KEY = 'sync_base';
const IDB_PRE_MERGE_KEY = 'pre_merge_backup';
const IDB_SAFETY_HISTORY_KEY = 'safety_snapshots_v1';
const MAX_SAFETY_SNAPSHOTS = 15;

export class VaultLockedError extends Error {
  constructor(message = 'El cuaderno está bloqueado. Introduce tu contraseña maestra para descifrarlo.') {
    super(message);
    this.name = 'VaultLockedError';
  }
}

export type RemoteWorkspaceState =
  | { kind: 'EMPTY' }
  | { kind: 'ENCRYPTED'; envelope: EncryptedEnvelope }
  | { kind: 'LEGACY_PLAINTEXT'; workspace: GradebookWorkspace };

export interface SyncMeta {
  lastSyncedAt: string | null;
  lastSyncedUid: string | null;
  hasPendingLocalChanges: boolean;
  pendingSince: string | null;
}

export function loadSyncMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SyncMeta>;
      return {
        lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
        lastSyncedUid: typeof parsed.lastSyncedUid === 'string' ? parsed.lastSyncedUid : null,
        hasPendingLocalChanges: Boolean(parsed.hasPendingLocalChanges),
        pendingSince: typeof parsed.pendingSince === 'string' ? parsed.pendingSince : null,
      };
    }
  } catch {
    // ignore corrupted sync meta
  }
  return {
    lastSyncedAt: null,
    lastSyncedUid: null,
    hasPendingLocalChanges: false,
    pendingSince: null,
  };
}

export function saveSyncMeta(meta: SyncMeta): void {
  try {
    localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore quota errors
  }
}

const rtdbWorkspacePath = (_uid: string) => `cuaderno`;

function toArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value.filter((v): v is T => v !== undefined && v !== null);
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, T>).filter(
      (v): v is T => v !== undefined && v !== null
    );
  }
  return [];
}

export function sanitizeForRtdb<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .filter((v) => v !== undefined)
      .map((v) => sanitizeForRtdb(v)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = sanitizeForRtdb(v);
    }
  }
  return out as T;
}

function hydrateCells(rawCells: Record<string, CellEntity> | undefined): Record<string, CellEntity> {
  if (!rawCells || typeof rawCells !== 'object') return {};
  const out: Record<string, CellEntity> = {};
  for (const [k, cell] of Object.entries(rawCells)) {
    if (!cell || typeof cell !== 'object') continue;
    out[k] = {
      grade: typeof cell.grade === 'number' ? cell.grade : null,
      comment: typeof cell.comment === 'string' ? cell.comment : '',
      rubricEval: cell.rubricEval
        ? {
            rubricId: cell.rubricEval.rubricId,
            selections: cell.rubricEval.selections ?? {},
          }
        : undefined,
      manualOverride: cell.manualOverride ? true : undefined,
      manualSourceSignature:
        cell.manualOverride && typeof cell.manualSourceSignature === 'string'
          ? cell.manualSourceSignature
          : undefined,
      autoRecalcNotice: cell.autoRecalcNotice ? true : undefined,
      pendingAdjustment:
        typeof cell.pendingAdjustment === 'number' &&
        Number.isFinite(cell.pendingAdjustment) &&
        cell.pendingAdjustment !== 0
          ? cell.pendingAdjustment
          : undefined,
      appliedAdjustment:
        typeof cell.appliedAdjustment === 'number' &&
        Number.isFinite(cell.appliedAdjustment) &&
        cell.appliedAdjustment !== 0
          ? cell.appliedAdjustment
          : undefined,
      preAdjustmentGrade:
        typeof cell.preAdjustmentGrade === 'number' && Number.isFinite(cell.preAdjustmentGrade)
          ? cell.preAdjustmentGrade
          : undefined,
      ignorePendingMissing: cell.ignorePendingMissing ? true : undefined,
      ignorePendingIncompleteRubric: cell.ignorePendingIncompleteRubric ? true : undefined,
      ignorePendingManualOverride: cell.ignorePendingManualOverride ? true : undefined,
    };
  }
  return out;
}

function extractPureTutorName(rawNote: string | undefined): string | null {
  if (!rawNote) return null;
  const trimmed = rawNote.trim();
  const m = trimmed.match(/^Tutor(?:\/a)?:\s*([^\r\n]+)$/i);
  if (!m) return null;
  const body = m[1].trim();
  if (!body) return null;
  const commaIdx = body.indexOf(',');
  if (commaIdx > 0) {
    const lastNames = body.slice(0, commaIdx).trim();
    const firstNames = body.slice(commaIdx + 1).trim();
    if (firstNames && lastNames) {
      return `${firstNames} ${lastNames}`;
    }
  }
  return body;
}

function hydrateBook(
  book: ClassBook,
  rubrics: GradebookWorkspace['rubrics'],
  isTemplate = false,
  backfillVerifiedLomloe = false,
  recalcRubricsZeroDefault = false,
  syncCatalogLomloe = false
): ClassBook {
  const schoolLow = (book.school ?? '').trim().toLowerCase();
  let migratedTutorName: string | undefined;
  const hydratedStudents = toArray<ClassBook['students'][number]>(book.students).map((s, idx) => {
    const rawTags = toArray<string>(s.tags);
    const cleanedTags = rawTags.filter((t) => {
      const low = t.trim().toLowerCase();
      return Boolean(low) && low !== schoolLow && low !== 'ribarroja' && low !== 'manises';
    });
    let cleanedNotes = typeof s.notes === 'string' && s.notes.trim() ? s.notes : undefined;
    if (cleanedNotes && /^Tutor\/a:\s*/i.test(cleanedNotes.trim())) {
      const extracted = extractPureTutorName(cleanedNotes);
      if (extracted && !migratedTutorName) migratedTutorName = extracted;
      cleanedNotes = undefined;
    }
    return {
      ...s,
      tags: cleanedTags,
      notes: cleanedNotes,
      orderIndex: typeof s.orderIndex === 'number' ? s.orderIndex : idx,
      isHidden: Boolean(s.isHidden),
    };
  });

  const explicitTutor =
    typeof book.tutor === 'string' && book.tutor.trim().length > 0 ? book.tutor.trim() : undefined;
  const rawBookNotes =
    typeof book.notes === 'string' && book.notes.trim().length > 0 ? book.notes : undefined;
  const pureTutorFromBookNotes = extractPureTutorName(rawBookNotes);
  const resolvedTutor = explicitTutor ?? pureTutorFromBookNotes ?? migratedTutorName;
  const resolvedBookNotes = pureTutorFromBookNotes ? undefined : rawBookNotes;

  const hydrated: ClassBook = {
    ...book,
    isTemplate: isTemplate || Boolean(book.isTemplate),
    passThreshold: book.passThreshold ?? 5,
    sortMode: book.sortMode ?? 'LAST_ASC',
    groupByGroups: Boolean(book.groupByGroups),
    groups: book.groups ? toArray<StudentGroupDef>(book.groups) : undefined,
    groupCategories: book.groupCategories
      ? toArray<GroupCategoryDef>(book.groupCategories).map((cat) => ({
          ...cat,
          groups: toArray<StudentGroupDef>(cat.groups),
          assignments: cat.assignments ?? {},
          studentOrder: cat.studentOrder ?? undefined,
        }))
      : undefined,
    activeGroupCategoryId: book.activeGroupCategoryId ?? undefined,
    groupSpacerRows: typeof book.groupSpacerRows === 'number' ? book.groupSpacerRows : undefined,
    collapsedGroups: book.collapsedGroups ? toArray<string>(book.collapsedGroups) : undefined,
    summaryRows: book.summaryRows ? toArray<ColumnSummaryMetric>(book.summaryRows) : undefined,
    groupSummaryRows: book.groupSummaryRows
      ? toArray<ColumnSummaryMetric>(book.groupSummaryRows)
      : undefined,
    lomloeCurriculumId:
      book.lomloeCurriculumId !== undefined
        ? book.lomloeCurriculumId
        : inferReligionCurriculumId(book.name, book.subject) ?? undefined,
    showLomloeRow:
      typeof book.showLomloeRow === 'boolean' ? book.showLomloeRow : undefined,
    tutor: !isTemplate ? resolvedTutor : undefined,
    notes: resolvedBookNotes,
    students: hydratedStudents,
    tabs: toArray<ClassBook['tabs'][number]>(book.tabs).map((t, tIdx) => ({
      ...t,
      orderIndex: typeof t.orderIndex === 'number' ? t.orderIndex : tIdx,
      fixedKey: !isTemplate && isFixedTabKey(t.fixedKey) ? t.fixedKey : undefined,
      isLocked: Boolean(t.isLocked),
      itemOrder: t.itemOrder ? toArray<string>(t.itemOrder) : undefined,
      folders: (() => {
        const rawFolders = toArray<ClassBook['tabs'][number]['folders'][number]>(t.folders);
        const validFolderIds = new Set(rawFolders.map((f) => f.id));
        const rawParentMap = new Map<string, string | null>();
        for (const f of rawFolders) {
          const p =
            typeof f.parentFolderId === 'string' &&
            f.parentFolderId !== f.id &&
            validFolderIds.has(f.parentFolderId)
              ? f.parentFolderId
              : null;
          rawParentMap.set(f.id, p);
        }
        // Break any hypothetical parent cycles so hydration is always acyclic
        const resolveAcyclicParent = (id: string): string | undefined => {
          const direct = rawParentMap.get(id) ?? null;
          if (!direct) return undefined;
          const seen = new Set<string>([id]);
          let cur: string | null = direct;
          while (cur) {
            if (seen.has(cur)) return undefined;
            seen.add(cur);
            cur = rawParentMap.get(cur) ?? null;
          }
          return direct;
        };
        return rawFolders.map((f, fIdx) => {
          const safeParent = resolveAcyclicParent(f.id);
          return {
            ...f,
            ...(safeParent ? { parentFolderId: safeParent } : { parentFolderId: undefined }),
            width: typeof f.width === 'number' ? f.width : undefined,
            orderIndex: typeof f.orderIndex === 'number' ? f.orderIndex : fIdx,
            isCollapsed: Boolean(f.isCollapsed),
            summaryMode: f.summaryMode ?? 'ARITHMETIC_MEAN',
            ...(typeof f.baseScore === 'number' && Number.isFinite(f.baseScore)
              ? { baseScore: f.baseScore }
              : {}),
            ignoreEmpty: f.ignoreEmpty ?? true,
            columnWeights: f.columnWeights ?? undefined,
            colorMode: f.colorMode ?? undefined,
            ...(f.lomloeCriteriaIds && toArray<string>(f.lomloeCriteriaIds).length > 0
              ? { lomloeCriteriaIds: toArray<string>(f.lomloeCriteriaIds) }
              : {}),
            summaryRowOverrides: f.summaryRowOverrides ?? undefined,
            groupSummaryRowOverrides: f.groupSummaryRowOverrides ?? undefined,
          };
        });
      })(),
      columns: toArray<ClassBook['tabs'][number]['columns'][number]>(t.columns).map((c, cIdx) => ({
        ...c,
        folderId: c.folderId ?? null,
        orderIndex: typeof c.orderIndex === 'number' ? c.orderIndex : cIdx,
        width:
          typeof c.width === 'number'
            ? c.width
            : c.type === 'TEXT'
              ? DEFAULT_TEXT_COLUMN_WIDTH
              : 108,
        minValue: typeof c.minValue === 'number' ? c.minValue : 0,
        maxValue: typeof c.maxValue === 'number' ? c.maxValue : 10,
        decimals: typeof c.decimals === 'number' ? c.decimals : 2,
        passThreshold: typeof c.passThreshold === 'number' ? c.passThreshold : 5,
        colorMode: c.colorMode ?? 'NONE',
        headerOrientation: 'HORIZONTAL',
        isLocked: Boolean(c.isLocked),
        editorMode: c.editorMode ?? undefined,
        counterStep: typeof c.counterStep === 'number' ? c.counterStep : undefined,
        rubricShowPercentage: Boolean(c.rubricShowPercentage),
        rubricExpanded: undefined,
        summaryRowOverrides: c.summaryRowOverrides ?? undefined,
        groupSummaryRowOverrides: c.groupSummaryRowOverrides ?? undefined,
        lomloeCriteriaIds: (() => {
          const direct = c.lomloeCriteriaIds ? toArray<string>(c.lomloeCriteriaIds) : [];
          if (
            syncCatalogLomloe &&
            !isTemplate &&
            book.lomloeCurriculumId !== 'NONE' &&
            c.type !== 'AVERAGE' &&
            c.type !== 'TEXT'
          ) {
            const catalogCriteria = getCatalogLomloeCriteriaForColumn(
              book.name,
              book.subject,
              c.title
            );
            if (catalogCriteria && catalogCriteria.length > 0) {
              return catalogCriteria;
            }
          }
          if (direct.length > 0) return direct;
          if (backfillVerifiedLomloe && !isTemplate) {
            const verified = getVerifiedLomloeCriteriaForColumn(book.name, t.title, c.title);
            if (verified && verified.length > 0) return verified;
          }
          return undefined;
        })(),
        educamos:
          c.educamos?.status === 'DONE'
            ? {
                status: 'DONE',
                snapshot:
                  c.educamos.snapshot && typeof c.educamos.snapshot === 'object'
                    ? Object.fromEntries(
                        Object.entries(c.educamos.snapshot).filter(
                          ([, v]) => typeof v === 'number' && Number.isFinite(v)
                        )
                      )
                    : {},
                ...(c.educamos.commentSnapshot && typeof c.educamos.commentSnapshot === 'object'
                  ? {
                      commentSnapshot: Object.fromEntries(
                        Object.entries(c.educamos.commentSnapshot).filter(
                          ([, v]) => typeof v === 'string' && v.trim().length > 0
                        )
                      ),
                    }
                  : {}),
                updatedAt:
                  typeof c.educamos.updatedAt === 'string' ? c.educamos.updatedAt : undefined,
              }
            : c.educamos?.status === 'PENDING'
              ? {
                  status: 'PENDING',
                  snapshot: {},
                  updatedAt:
                    typeof c.educamos.updatedAt === 'string' ? c.educamos.updatedAt : undefined,
                }
              : undefined,
        excludeFromEducamos: c.excludeFromEducamos ? true : undefined,
        ignorePendingMissing: c.ignorePendingMissing ? true : undefined,
        ignorePendingIncompleteRubric: c.ignorePendingIncompleteRubric ? true : undefined,
        averageConfig:
          c.type === 'AVERAGE'
            ? {
                sourceColumnIds: toArray<string>(c.averageConfig?.sourceColumnIds),
                weights: c.averageConfig?.weights ?? {},
                ignoreEmpty: c.averageConfig?.ignoreEmpty ?? true,
              }
            : c.averageConfig,
      })),
    })),
    cells: hydrateCells(book.cells),
  };

  const withFixedTabs = isTemplate ? hydrated : ensureFixedTabsForBook(hydrated);
  const { book: migrated, removedCount } = migrateRedundantFolderAverageColumns(withFixedTabs);
  const { book: pruned, prunedCount } = pruneOrphanAverageSources(migrated);
  return removedCount > 0 || prunedCount > 0 || recalcRubricsZeroDefault
    ? recalculateBook(pruned, rubrics)
    : pruned;
}

export function hydrateWorkspace(raw: Partial<GradebookWorkspace>): GradebookWorkspace | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawClasses = toArray<ClassBook>(raw.classes);
  if (rawClasses.length === 0) return null;

  let rubrics = toArray<GradebookWorkspace['rubrics'][number]>(raw.rubrics).map((r) => ({
    ...r,
    levels: toArray<RubricLevel>(r.levels),
    criteria: toArray<RubricCriterion>(r.criteria),
    descriptors: r.descriptors ?? {},
  }));

  const rawKcs = toArray<LomloeKeyCompetenceDef>(raw.lomloeKeyCompetences);
  const lomloeKeyCompetences =
    rawKcs.length > 0
      ? rawKcs
      : DEFAULT_LOMLOE_KEY_COMPETENCES.map((kc) => ({ ...kc }));

  const rawCurricula = toArray<LomloeCurriculum>(raw.lomloeCurricula);
  const lomloeCurricula: LomloeCurriculum[] =
    rawCurricula.length > 0
      ? rawCurricula.map((cur) => ({
          ...cur,
          specificCompetences: toArray<LomloeSpecificCompetence>(cur.specificCompetences).map(
            (ce) => ({
              ...ce,
              keyCompetenceIds: toArray<string>(ce.keyCompetenceIds),
            })
          ),
          criteria: toArray<LomloeCriterion>(cur.criteria).map((cr) => ({
            ...cr,
            keyCompetenceIds: cr.keyCompetenceIds
              ? toArray<string>(cr.keyCompetenceIds)
              : undefined,
          })),
        }))
      : DEFAULT_LOMLOE_RELIGION_CURRICULA.map((cur) => ({
          ...cur,
          specificCompetences: cur.specificCompetences.map((ce) => ({
            ...ce,
            keyCompetenceIds: [...ce.keyCompetenceIds],
          })),
          criteria: cur.criteria.map((cr) => ({ ...cr })),
        }));

  const rawVersion = typeof raw.version === 'number' ? raw.version : 1;
  const shouldBackfillLomloe = rawVersion < 3;
  const shouldRecalcRubrics = rawVersion < 4;
  const shouldSyncCatalogLomloe = rawVersion < 5;
  const shouldProvisionReligiones3Eso = rawVersion < 6;
  const shouldUpdateReligiones3EsoV7 = rawVersion < 7;
  const shouldRestructureEsoEval23V8 = rawVersion < 8;
  const shouldOrderEsoFoldersV9 = rawVersion < 9;
  const shouldApplyAusenciasAndPlickersV10 = rawVersion < 10;
  let classes = rawClasses.map((c) =>
    hydrateBook(
      c,
      rubrics,
      false,
      shouldBackfillLomloe,
      shouldRecalcRubrics,
      shouldSyncCatalogLomloe
    )
  );
  if (shouldProvisionReligiones3Eso) {
    const migratedV6 = applyReligiones3EsoMigration(
      rubrics,
      classes,
      typeof raw.settings?.defaultColumnWidth === 'number'
        ? raw.settings.defaultColumnWidth
        : 108
    );
    rubrics = migratedV6.rubrics;
    classes = migratedV6.classes;
  }
  if (shouldUpdateReligiones3EsoV7) {
    const migratedV7 = applyReligiones3EsoV7RubricUpdate(rubrics, classes);
    rubrics = migratedV7.rubrics;
    classes = migratedV7.classes;
  }
  if (shouldRestructureEsoEval23V8) {
    classes = applyEsoEval23RestructureV8(
      rubrics,
      classes,
      typeof raw.settings?.defaultColumnWidth === 'number'
        ? raw.settings.defaultColumnWidth
        : 108
    );
  }
  if (shouldOrderEsoFoldersV9) {
    classes = applyEsoFolderOrderV9(classes);
  }
  if (shouldApplyAusenciasAndPlickersV10) {
    classes = applyV10RemoveAusenciasAndAddPlickers(
      rubrics,
      classes,
      typeof raw.settings?.defaultColumnWidth === 'number'
        ? raw.settings.defaultColumnWidth
        : 108
    );
  }
  const templates = toArray<ClassBook>(raw.templates).map((t) =>
    hydrateBook(t, rubrics, true, false, shouldRecalcRubrics, false)
  );
  const pendingTasks: PendingTaskItem[] = toArray<PendingTaskItem>(raw.pendingTasks)
    .filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string')
    .map((item) => ({
      id: item.id,
      title: item.title,
      ...(typeof item.notes === 'string' && item.notes.trim() ? { notes: item.notes } : {}),
      ...(typeof item.bookId === 'string' && item.bookId.trim() ? { bookId: item.bookId } : {}),
      ...(typeof item.dueDate === 'string' && item.dueDate.trim() ? { dueDate: item.dueDate } : {}),
      completed: Boolean(item.completed),
      createdAt:
        typeof item.createdAt === 'string' && item.createdAt
          ? item.createdAt
          : new Date().toISOString(),
      ...(typeof item.completedAt === 'string' && item.completedAt
        ? { completedAt: item.completedAt }
        : {}),
    }));
  const resolvedActiveClassId = raw.activeClassId ?? classes[0]?.id ?? null;
  const resolvedActiveTabByBook = raw.activeTabByBook ?? {};
  const resolvedGlobalTabKey: FixedTabKey = resolveInitialGlobalTabKey({
    classes,
    activeClassId: resolvedActiveClassId,
    activeTabByBook: resolvedActiveTabByBook,
    settings: (raw.settings ?? {}) as GradebookWorkspace['settings'],
  });
  return {
    version: Math.max(rawVersion, 10),
    classes,
    templates,
    activeMode: raw.activeMode ?? 'CLASS',
    activeClassId: resolvedActiveClassId,
    activeTemplateId: raw.activeTemplateId ?? templates[0]?.id ?? null,
    activeTabByBook: resolvedActiveTabByBook,
    rubrics,
    lomloeKeyCompetences,
    lomloeCurricula,
    ...(pendingTasks.length > 0 ? { pendingTasks } : {}),
    settings: {
      rowHeight: raw.settings?.rowHeight ?? 48,
      headerHeight: raw.settings?.headerHeight ?? 84,
      studentColWidth: raw.settings?.studentColWidth ?? 220,
      showNotesColumn: Boolean(raw.settings?.showNotesColumn),
      notesColWidth:
        typeof raw.settings?.notesColWidth === 'number' ? raw.settings.notesColWidth : 260,
      nameFormat: raw.settings?.nameFormat ?? 'LAST_FIRST',
      showStatsRow: raw.settings?.showStatsRow ?? true,
      sidebarVisible: raw.settings?.sidebarVisible ?? true,
      showRubricsAsPercent: Boolean(raw.settings?.showRubricsAsPercent),
      gridZoom: typeof raw.settings?.gridZoom === 'number' ? raw.settings.gridZoom : 1,
      rubricZoom: typeof raw.settings?.rubricZoom === 'number' ? raw.settings.rubricZoom : 1,
      gradeFontSize:
        typeof raw.settings?.gradeFontSize === 'number' ? raw.settings.gradeFontSize : 12.5,
      textFontSize:
        typeof raw.settings?.textFontSize === 'number' ? raw.settings.textFontSize : 13.5,
      iconSize: typeof raw.settings?.iconSize === 'number' ? raw.settings.iconSize : 15,
      groupSpacerHeight:
        typeof raw.settings?.groupSpacerHeight === 'number' ? raw.settings.groupSpacerHeight : 24,
      summaryRowHeight:
        typeof raw.settings?.summaryRowHeight === 'number' ? raw.settings.summaryRowHeight : 32,
      defaultColumnWidth:
        typeof raw.settings?.defaultColumnWidth === 'number'
          ? raw.settings.defaultColumnWidth
          : 108,
      defaultFolderWidth:
        typeof raw.settings?.defaultFolderWidth === 'number'
          ? raw.settings.defaultFolderWidth
          : 68,
      showLomloeRow: raw.settings?.showLomloeRow ?? true,
      collapsedSchools:
        raw.settings?.collapsedSchools && typeof raw.settings.collapsedSchools === 'object'
          ? raw.settings.collapsedSchools
          : {},
      globalSummaryRows: raw.settings?.globalSummaryRows
        ? toArray<ColumnSummaryMetric>(raw.settings.globalSummaryRows)
        : undefined,
      globalTabKey: resolvedGlobalTabKey,
    },
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
  };
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface UiMenuPrefs {
  updatedAt: string;
  activeMode: 'CLASS' | 'TEMPLATE';
  activeClassId: string | null;
  activeTemplateId: string | null;
  activeTabByBook: Record<string, string>;
  globalTabKey?: FixedTabKey;
  sidebarVisible: boolean;
  collapsedSchools: Record<string, boolean>;
  collapsedFoldersById: Record<string, boolean>;
  collapsedGroupsByBook: Record<string, string[]>;
}

export function loadLocalWorkspaceSync(): GradebookWorkspace | null {
  try {
    const rawStr = localStorage.getItem(LOCAL_KEY);
    if (rawStr) {
      return hydrateWorkspace(JSON.parse(rawStr));
    }
  } catch {
    // ignore corrupted localStorage
  }
  return null;
}

export function loadUiMenuPrefs(): UiMenuPrefs | null {
  try {
    const rawStr = localStorage.getItem(UI_PREFS_KEY);
    if (!rawStr) return null;
    const parsed = JSON.parse(rawStr);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as UiMenuPrefs;
  } catch {
    return null;
  }
}

export function saveUiMenuPrefs(ws: GradebookWorkspace): void {
  try {
    const collapsedFoldersById: Record<string, boolean> = {};
    const collapsedGroupsByBook: Record<string, string[]> = {};
    for (const book of [...ws.classes, ...ws.templates]) {
      if (book.collapsedGroups && book.collapsedGroups.length > 0) {
        collapsedGroupsByBook[book.id] = book.collapsedGroups;
      }
      for (const tab of book.tabs) {
        for (const f of tab.folders) {
          collapsedFoldersById[f.id] = Boolean(f.isCollapsed);
        }
      }
    }
    const prefs: UiMenuPrefs = {
      updatedAt: ws.updatedAt,
      activeMode: ws.activeMode,
      activeClassId: ws.activeClassId,
      activeTemplateId: ws.activeTemplateId,
      activeTabByBook: ws.activeTabByBook ?? {},
      ...(isFixedTabKey(ws.settings.globalTabKey) ? { globalTabKey: ws.settings.globalTabKey } : {}),
      sidebarVisible: ws.settings.sidebarVisible,
      collapsedSchools: ws.settings.collapsedSchools ?? {},
      collapsedFoldersById,
      collapsedGroupsByBook,
    };
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function mergeNewerLocalUiPrefs(
  remote: GradebookWorkspace,
  prefs: UiMenuPrefs | null
): { workspace: GradebookWorkspace; merged: boolean } {
  if (!prefs || !prefs.updatedAt) {
    return { workspace: remote, merged: false };
  }
  const localTs = Date.parse(prefs.updatedAt);
  const remoteTs = Date.parse(remote.updatedAt);
  if (!Number.isFinite(localTs) || (Number.isFinite(remoteTs) && remoteTs >= localTs)) {
    return { workspace: remote, merged: false };
  }

  const classIds = new Set(remote.classes.map((c) => c.id));
  const templateIds = new Set(remote.templates.map((t) => t.id));
  const applyFolderAndGroupState = (book: ClassBook): ClassBook => ({
    ...book,
    collapsedGroups: prefs.collapsedGroupsByBook[book.id] ?? book.collapsedGroups,
    tabs: book.tabs.map((tab) => ({
      ...tab,
      folders: tab.folders.map((f) =>
        f.id in prefs.collapsedFoldersById
          ? { ...f, isCollapsed: Boolean(prefs.collapsedFoldersById[f.id]) }
          : f
      ),
    })),
  });

  const mergedWs: GradebookWorkspace = {
    ...remote,
    activeMode: prefs.activeMode ?? remote.activeMode,
    activeClassId:
      prefs.activeClassId && classIds.has(prefs.activeClassId)
        ? prefs.activeClassId
        : remote.activeClassId,
    activeTemplateId:
      prefs.activeTemplateId && templateIds.has(prefs.activeTemplateId)
        ? prefs.activeTemplateId
        : remote.activeTemplateId,
    activeTabByBook: {
      ...(remote.activeTabByBook ?? {}),
      ...(prefs.activeTabByBook ?? {}),
    },
    settings: {
      ...remote.settings,
      sidebarVisible:
        typeof prefs.sidebarVisible === 'boolean'
          ? prefs.sidebarVisible
          : remote.settings.sidebarVisible,
      collapsedSchools:
        prefs.collapsedSchools ?? remote.settings.collapsedSchools ?? {},
      ...(isFixedTabKey(prefs.globalTabKey)
        ? { globalTabKey: prefs.globalTabKey }
        : isFixedTabKey(remote.settings.globalTabKey)
          ? { globalTabKey: remote.settings.globalTabKey }
          : {}),
    },
    classes: remote.classes.map(applyFolderAndGroupState),
    templates: remote.templates.map(applyFolderAndGroupState),
    updatedAt: prefs.updatedAt,
  };
  return { workspace: mergedWs, merged: true };
}

async function readIdbRaw(key: string): Promise<unknown> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbRaw(key: string, value: unknown): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function decodeStoredWorkspace(raw: unknown): Promise<GradebookWorkspace | null> {
  if (!raw || typeof raw !== 'object') return null;
  if (isEncryptedEnvelope(raw)) {
    const session = getActiveVaultSession();
    if (!session || session.salt !== raw.salt || session.scope !== raw.scope) {
      return null;
    }
    try {
      const decrypted = await decryptWithSessionKey<Partial<GradebookWorkspace>>(raw, session);
      return hydrateWorkspace(decrypted);
    } catch {
      return null;
    }
  }
  return hydrateWorkspace(raw as Partial<GradebookWorkspace>);
}

export async function loadLocalEncryptedEnvelope(): Promise<EncryptedEnvelope | null> {
  const raw = await readIdbRaw(IDB_KEY);
  return isEncryptedEnvelope(raw) ? raw : null;
}

export function purgeLegacyPlaintextLocalStorage(): void {
  try {
    localStorage.removeItem(LOCAL_KEY);
  } catch {
    // ignore
  }
}

export async function loadLocalWorkspace(): Promise<GradebookWorkspace | null> {
  const idbRaw = await readIdbRaw(IDB_KEY);
  if (idbRaw) {
    if (isEncryptedEnvelope(idbRaw)) {
      return decodeStoredWorkspace(idbRaw);
    }
    const hydrated = hydrateWorkspace(idbRaw as Partial<GradebookWorkspace>);
    if (hydrated) return hydrated;
  }
  return loadLocalWorkspaceSync();
}

export async function saveLocalWorkspace(ws: GradebookWorkspace): Promise<void> {
  saveUiMenuPrefs(ws);
  const clean = sanitizeForRtdb(ws);
  const session = getActiveVaultSession();

  if (session) {
    // E2EE active: NEVER store plaintext workspace in localStorage or IndexedDB
    purgeLegacyPlaintextLocalStorage();
    const envelope = await encryptWithSessionKey(clean, session, clean.updatedAt);
    await writeIdbRaw(IDB_KEY, envelope);
    return;
  }

  // Safety guard: never overwrite an existing encrypted IDB vault with unencrypted seed/locked data
  const existingIdb = await readIdbRaw(IDB_KEY);
  if (isEncryptedEnvelope(existingIdb)) {
    return;
  }

  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
  await writeIdbRaw(IDB_KEY, clean);
}

export async function loadSyncBaseWorkspace(): Promise<GradebookWorkspace | null> {
  const raw = await readIdbRaw(IDB_BASE_KEY);
  return decodeStoredWorkspace(raw);
}

export async function saveSyncBaseWorkspace(ws: GradebookWorkspace): Promise<void> {
  const clean = sanitizeForRtdb(ws);
  const session = getActiveVaultSession();
  if (session) {
    const envelope = await encryptWithSessionKey(clean, session, clean.updatedAt);
    await writeIdbRaw(IDB_BASE_KEY, envelope);
    return;
  }
  const existing = await readIdbRaw(IDB_BASE_KEY);
  if (isEncryptedEnvelope(existing)) return;
  await writeIdbRaw(IDB_BASE_KEY, clean);
}

export async function savePreMergeBackup(ws: GradebookWorkspace): Promise<void> {
  const clean = sanitizeForRtdb(ws);
  const session = getActiveVaultSession();
  if (session) {
    const envelope = await encryptWithSessionKey(clean, session, clean.updatedAt);
    await writeIdbRaw(IDB_PRE_MERGE_KEY, envelope);
    return;
  }
  const existing = await readIdbRaw(IDB_PRE_MERGE_KEY);
  if (isEncryptedEnvelope(existing)) return;
  await writeIdbRaw(IDB_PRE_MERGE_KEY, clean);
}

export async function loadPreMergeBackup(): Promise<GradebookWorkspace | null> {
  const raw = await readIdbRaw(IDB_PRE_MERGE_KEY);
  return decodeStoredWorkspace(raw);
}

export async function clearLocalWorkspace(): Promise<void> {
  try {
    localStorage.removeItem(LOCAL_KEY);
    localStorage.removeItem(UI_PREFS_KEY);
    localStorage.removeItem(SYNC_META_KEY);
    for (const extraKey of EXTRA_SENSITIVE_LOCAL_KEYS) {
      localStorage.removeItem(extraKey);
    }
  } catch {
    // ignore
  }
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      // Wipe ALL keys including primary, sync_base, pre_merge_backup & safety_snapshots_v1
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface SafetySnapshotEntry {
  savedAt: string;
  reason: string;
  workspaceUpdatedAt: string;
  workspace: GradebookWorkspace | EncryptedEnvelope;
}

export async function pushLocalSafetySnapshot(
  ws: GradebookWorkspace,
  reason: string
): Promise<void> {
  const clean = sanitizeForRtdb(ws);
  const session = getActiveVaultSession();
  const storedPayload: GradebookWorkspace | EncryptedEnvelope = session
    ? await encryptWithSessionKey(clean, session, clean.updatedAt)
    : clean;

  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(IDB_SAFETY_HISTORY_KEY);
      getReq.onsuccess = () => {
        const prevRaw = Array.isArray(getReq.result)
          ? (getReq.result as SafetySnapshotEntry[])
          : [];
        // When E2EE is active, drop any legacy unencrypted snapshots so zero plaintext remains on disk
        const prevList = session
          ? prevRaw.filter((item) => isEncryptedEnvelope(item?.workspace))
          : prevRaw;
        const entry: SafetySnapshotEntry = {
          savedAt: new Date().toISOString(),
          reason,
          workspaceUpdatedAt: clean.updatedAt,
          workspace: storedPayload,
        };
        const nextList = [entry, ...prevList].slice(0, MAX_SAFETY_SNAPSHOTS);
        store.put(nextList, IDB_SAFETY_HISTORY_KEY);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function purgeUnencryptedLocalArtifacts(): Promise<void> {
  purgeLegacyPlaintextLocalStorage();
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const keysToCheck = [IDB_BASE_KEY, IDB_PRE_MERGE_KEY];
      for (const k of keysToCheck) {
        const req = store.get(k);
        req.onsuccess = () => {
          if (req.result && !isEncryptedEnvelope(req.result)) {
            store.delete(k);
          }
        };
      }
      const histReq = store.get(IDB_SAFETY_HISTORY_KEY);
      histReq.onsuccess = () => {
        if (Array.isArray(histReq.result)) {
          const onlyEnc = (histReq.result as SafetySnapshotEntry[]).filter((e) =>
            isEncryptedEnvelope(e?.workspace)
          );
          store.put(onlyEnc, IDB_SAFETY_HISTORY_KEY);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function inspectFirebaseWorkspace(uid: string): Promise<RemoteWorkspaceState> {
  if (!firebaseDb || !isFirebaseConfigured) return { kind: 'EMPTY' };
  const snap = await get(ref(firebaseDb, rtdbWorkspacePath(uid)));
  if (!snap.exists()) return { kind: 'EMPTY' };
  const raw = snap.val();
  if (isEncryptedEnvelope(raw)) {
    return { kind: 'ENCRYPTED', envelope: raw };
  }
  const legacy = hydrateWorkspace(raw as Partial<GradebookWorkspace>);
  if (legacy && legacy.classes.length > 0) {
    return { kind: 'LEGACY_PLAINTEXT', workspace: legacy };
  }
  return { kind: 'EMPTY' };
}

export async function loadFirebaseUpdatedAt(uid: string): Promise<string | null> {
  if (!firebaseDb || !isFirebaseConfigured) return null;
  const snap = await get(ref(firebaseDb, `${rtdbWorkspacePath(uid)}/updatedAt`));
  if (!snap.exists()) return null;
  const val = snap.val();
  return typeof val === 'string' && val.trim().length > 0 ? val : null;
}

async function decodeRemoteFirebaseValue(
  uid: string,
  raw: unknown
): Promise<GradebookWorkspace | null> {
  if (!raw || typeof raw !== 'object') return null;
  if (isEncryptedEnvelope(raw)) {
    const session = getActiveVaultSession();
    if (!session || session.scope !== uid || session.salt !== raw.salt) {
      throw new VaultLockedError();
    }
    const decrypted = await decryptWithSessionKey<Partial<GradebookWorkspace>>(raw, session, uid);
    return hydrateWorkspace(decrypted);
  }
  return hydrateWorkspace(raw as Partial<GradebookWorkspace>);
}

export async function loadFirebaseWorkspace(uid: string): Promise<GradebookWorkspace | null> {
  if (!firebaseDb || !isFirebaseConfigured) return null;
  const snap = await get(ref(firebaseDb, rtdbWorkspacePath(uid)));
  if (!snap.exists()) return null;
  return decodeRemoteFirebaseValue(uid, snap.val());
}

export type SafeCloudSaveResult =
  | { status: 'SAVED'; workspace: GradebookWorkspace }
  | { status: 'DIVERGED'; remoteWorkspace: GradebookWorkspace | null };

/**
 * Optimistically & atomically writes an ENCRYPTED envelope of `localWs` to Firebase RTDB
 * ONLY IF the remote `updatedAt` still matches `expectedRemoteUpdatedAt`.
 *
 * Security invariant: refuses to upload plaintext to Firebase — requires an unlocked
 * E2EE session key bound to `uid`.
 */
export async function saveFirebaseWorkspaceIfUnchanged(
  uid: string,
  localWs: GradebookWorkspace,
  expectedRemoteUpdatedAt: string | null
): Promise<SafeCloudSaveResult> {
  if (!firebaseDb || !isFirebaseConfigured) {
    return { status: 'SAVED', workspace: localWs };
  }
  if (!localWs.classes || localWs.classes.length === 0) {
    throw new Error('Bloqueo de seguridad: no se puede subir un cuaderno sin clases.');
  }

  const session = getActiveVaultSession();
  if (!session || session.scope !== uid) {
    throw new VaultLockedError(
      'Bloqueo de seguridad E2EE: desbloquea la bóveda antes de sincronizar con la nube.'
    );
  }

  // Fast 30-byte pre-check avoids uploading the full payload when cloud already moved ahead
  const currentRemoteTs = await loadFirebaseUpdatedAt(uid);
  if (currentRemoteTs !== null && currentRemoteTs !== expectedRemoteUpdatedAt) {
    const remoteWs = await loadFirebaseWorkspace(uid);
    return { status: 'DIVERGED', remoteWorkspace: remoteWs };
  }

  const cleanLocal = sanitizeForRtdb(localWs);
  const encryptedEnvelope = await encryptWithSessionKey(cleanLocal, session, cleanLocal.updatedAt);
  const wsRef = ref(firebaseDb, rtdbWorkspacePath(uid));

  const txResult = await runTransaction(
    wsRef,
    (currentVal) => {
      if (currentVal === null || currentVal === undefined) {
        return encryptedEnvelope;
      }
      const serverUpdatedAt =
        typeof (currentVal as { updatedAt?: unknown }).updatedAt === 'string'
          ? (currentVal as { updatedAt: string }).updatedAt
          : null;

      if (
        serverUpdatedAt !== null &&
        (expectedRemoteUpdatedAt === null || serverUpdatedAt !== expectedRemoteUpdatedAt)
      ) {
        return; // undefined aborts the RTDB transaction atomically!
      }
      return encryptedEnvelope;
    },
    { applyLocally: false }
  );

  if (!txResult.committed) {
    const fromSnap = txResult.snapshot.exists()
      ? await decodeRemoteFirebaseValue(uid, txResult.snapshot.val())
      : null;
    const remoteWs = fromSnap ?? (await loadFirebaseWorkspace(uid));
    return { status: 'DIVERGED', remoteWorkspace: remoteWs };
  }

  return { status: 'SAVED', workspace: localWs };
}

/**
 * Overwrites `cuaderno_profesor/${uid}/workspace` with a newly encrypted envelope
 * (used strictly during initial E2EE migration or master passphrase rotation).
 */
export async function saveFirebaseEncryptedEnvelopeDirect(
  uid: string,
  envelope: EncryptedEnvelope
): Promise<void> {
  if (!firebaseDb || !isFirebaseConfigured) return;
  if (!isEncryptedEnvelope(envelope) || envelope.scope !== uid) {
    throw new Error('Bloqueo de seguridad: el sobre cifrado no es válido para esta cuenta.');
  }
  await set(ref(firebaseDb, rtdbWorkspacePath(uid)), envelope);
}

export async function saveFirebaseWorkspace(uid: string, ws: GradebookWorkspace): Promise<void> {
  if (!firebaseDb || !isFirebaseConfigured) return;
  if (!ws.classes || ws.classes.length === 0) {
    throw new Error('Bloqueo de seguridad: no se puede guardar un cuaderno vacío en la nube.');
  }
  const session = getActiveVaultSession();
  if (!session || session.scope !== uid) {
    throw new VaultLockedError(
      'Bloqueo de seguridad E2EE: desbloquea la bóveda antes de guardar en la nube.'
    );
  }
  const clean = sanitizeForRtdb(ws);
  const envelope = await encryptWithSessionKey(clean, session, clean.updatedAt);
  await set(ref(firebaseDb, rtdbWorkspacePath(uid)), envelope);
}

export function subscribeFirebaseWorkspace(
  uid: string,
  onData: (ws: GradebookWorkspace) => void,
  onErr: (err: Error) => void,
  onVaultRelockNeeded?: (envelope: EncryptedEnvelope) => void
): Unsubscribe {
  if (!firebaseDb || !isFirebaseConfigured) return () => {};
  return onValue(
    ref(firebaseDb, rtdbWorkspacePath(uid)),
    (snap) => {
      if (!snap.exists()) return;
      const raw = snap.val();
      if (isEncryptedEnvelope(raw)) {
        const session = getActiveVaultSession();
        if (!session || session.scope !== uid || session.salt !== raw.salt) {
          onVaultRelockNeeded?.(raw);
          return;
        }
        void decryptWithSessionKey<Partial<GradebookWorkspace>>(raw, session, uid)
          .then((decrypted) => {
            const parsed = hydrateWorkspace(decrypted);
            if (parsed) onData(parsed);
          })
          .catch(() => {
            onVaultRelockNeeded?.(raw);
          });
        return;
      }
      const parsed = hydrateWorkspace(raw as Partial<GradebookWorkspace>);
      if (parsed) onData(parsed);
    },
    (error) => onErr(error)
  );
}
