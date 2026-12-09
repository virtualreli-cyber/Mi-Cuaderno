import { get, onValue, ref, runTransaction, set, type Unsubscribe } from 'firebase/database';
import { firebaseDb, isFirebaseConfigured } from '../config/firebase';
import {
  DEFAULT_LOMLOE_KEY_COMPETENCES,
  DEFAULT_LOMLOE_RELIGION_CURRICULA,
} from '../data/lomloeReligion';
import {
  migrateRedundantFolderAverageColumns,
  pruneOrphanAverageSources,
  recalculateBook,
} from '../engine/gradeMath';
import { getVerifiedLomloeCriteriaForColumn, inferReligionCurriculumId } from '../engine/lomloe';
import {
  DEFAULT_TEXT_COLUMN_WIDTH,
  type CellEntity,
  type ClassBook,
  type ColumnSummaryMetric,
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
const IDB_NAME = 'cuaderno_profesor_v3_db';
const IDB_STORE = 'workspaces';
const IDB_KEY = 'primary';
const IDB_BASE_KEY = 'sync_base';
const IDB_PRE_MERGE_KEY = 'pre_merge_backup';
const IDB_SAFETY_HISTORY_KEY = 'safety_snapshots_v1';
const MAX_SAFETY_SNAPSHOTS = 15;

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

const rtdbWorkspacePath = (uid: string) => `cuaderno_profesor/${uid}/workspace`;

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
  recalcRubricsZeroDefault = false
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
            ignoreEmpty: f.ignoreEmpty ?? true,
            columnWeights: f.columnWeights ?? undefined,
            colorMode: f.colorMode ?? undefined,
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
        headerOrientation: c.headerOrientation ?? 'HORIZONTAL',
        isLocked: Boolean(c.isLocked),
        editorMode: c.editorMode ?? undefined,
        counterStep: typeof c.counterStep === 'number' ? c.counterStep : undefined,
        rubricShowPercentage: Boolean(c.rubricShowPercentage),
        rubricExpanded: undefined,
        summaryRowOverrides: c.summaryRowOverrides ?? undefined,
        groupSummaryRowOverrides: c.groupSummaryRowOverrides ?? undefined,
        lomloeCriteriaIds: (() => {
          const direct = c.lomloeCriteriaIds ? toArray<string>(c.lomloeCriteriaIds) : [];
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

  const { book: migrated, removedCount } = migrateRedundantFolderAverageColumns(hydrated);
  const { book: pruned, prunedCount } = pruneOrphanAverageSources(migrated);
  return removedCount > 0 || prunedCount > 0 || recalcRubricsZeroDefault
    ? recalculateBook(pruned, rubrics)
    : pruned;
}

export function hydrateWorkspace(raw: Partial<GradebookWorkspace>): GradebookWorkspace | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawClasses = toArray<ClassBook>(raw.classes);
  if (rawClasses.length === 0) return null;

  const rubrics = toArray<GradebookWorkspace['rubrics'][number]>(raw.rubrics).map((r) => ({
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
  const classes = rawClasses.map((c) =>
    hydrateBook(c, rubrics, false, shouldBackfillLomloe, shouldRecalcRubrics)
  );
  const templates = toArray<ClassBook>(raw.templates).map((t) =>
    hydrateBook(t, rubrics, true, false, shouldRecalcRubrics)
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
  return {
    version: Math.max(rawVersion, 4),
    classes,
    templates,
    activeMode: raw.activeMode ?? 'CLASS',
    activeClassId: raw.activeClassId ?? classes[0]?.id ?? null,
    activeTemplateId: raw.activeTemplateId ?? templates[0]?.id ?? null,
    activeTabByBook: raw.activeTabByBook ?? {},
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
    },
    classes: remote.classes.map(applyFolderAndGroupState),
    templates: remote.templates.map(applyFolderAndGroupState),
    updatedAt: prefs.updatedAt,
  };
  return { workspace: mergedWs, merged: true };
}

export async function loadLocalWorkspace(): Promise<GradebookWorkspace | null> {
  const sync = loadLocalWorkspaceSync();
  if (sync) return sync;

  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result ? hydrateWorkspace(req.result) : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalWorkspace(ws: GradebookWorkspace): Promise<void> {
  saveUiMenuPrefs(ws);
  const clean = sanitizeForRtdb(ws);
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(clean, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadSyncBaseWorkspace(): Promise<GradebookWorkspace | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_BASE_KEY);
      req.onsuccess = () => resolve(req.result ? hydrateWorkspace(req.result) : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveSyncBaseWorkspace(ws: GradebookWorkspace): Promise<void> {
  const clean = sanitizeForRtdb(ws);
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(clean, IDB_BASE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function savePreMergeBackup(ws: GradebookWorkspace): Promise<void> {
  const clean = sanitizeForRtdb(ws);
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(clean, IDB_PRE_MERGE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadPreMergeBackup(): Promise<GradebookWorkspace | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_PRE_MERGE_KEY);
      req.onsuccess = () => resolve(req.result ? hydrateWorkspace(req.result) : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearLocalWorkspace(): Promise<void> {
  try {
    localStorage.removeItem(LOCAL_KEY);
    localStorage.removeItem(UI_PREFS_KEY);
    localStorage.removeItem(SYNC_META_KEY);
  } catch {
    // ignore
  }
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.objectStore(IDB_STORE).delete(IDB_BASE_KEY);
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
  workspace: GradebookWorkspace;
}

export async function pushLocalSafetySnapshot(
  ws: GradebookWorkspace,
  reason: string
): Promise<void> {
  const clean = sanitizeForRtdb(ws);
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(IDB_SAFETY_HISTORY_KEY);
      getReq.onsuccess = () => {
        const prevList: SafetySnapshotEntry[] = Array.isArray(getReq.result)
          ? (getReq.result as SafetySnapshotEntry[])
          : [];
        const entry: SafetySnapshotEntry = {
          savedAt: new Date().toISOString(),
          reason,
          workspaceUpdatedAt: clean.updatedAt,
          workspace: clean,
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

export async function loadFirebaseUpdatedAt(uid: string): Promise<string | null> {
  if (!firebaseDb || !isFirebaseConfigured) return null;
  const snap = await get(ref(firebaseDb, `${rtdbWorkspacePath(uid)}/updatedAt`));
  if (!snap.exists()) return null;
  const val = snap.val();
  return typeof val === 'string' && val.trim().length > 0 ? val : null;
}

export async function loadFirebaseWorkspace(uid: string): Promise<GradebookWorkspace | null> {
  if (!firebaseDb || !isFirebaseConfigured) return null;
  const snap = await get(ref(firebaseDb, rtdbWorkspacePath(uid)));
  if (!snap.exists()) return null;
  return hydrateWorkspace(snap.val());
}

export type SafeCloudSaveResult =
  | { status: 'SAVED'; workspace: GradebookWorkspace }
  | { status: 'DIVERGED'; remoteWorkspace: GradebookWorkspace | null };

/**
 * Optimistically & atomically writes `localWs` to Firebase RTDB ONLY IF the remote
 * `updatedAt` still matches `expectedRemoteUpdatedAt`.
 *
 * Guarantees that a stale/sleeping tab or offline device can NEVER silently overwrite
 * newer changes saved in the cloud by another device:
 * 1. Rejects empty/invalid workspaces.
 * 2. Performs a lightweight 30-byte `updatedAt` pre-check before transmitting the workspace.
 * 3. Uses a server-verified Firebase `runTransaction` so even a sub-second concurrent race
 *    aborts atomically on the server and returns `{ status: 'DIVERGED', remoteWorkspace }`
 *    for automatic 3-way semantic merging.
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

  // Fast 30-byte pre-check avoids uploading the full payload when cloud already moved ahead
  const currentRemoteTs = await loadFirebaseUpdatedAt(uid);
  if (currentRemoteTs !== null && currentRemoteTs !== expectedRemoteUpdatedAt) {
    const remoteWs = await loadFirebaseWorkspace(uid);
    return { status: 'DIVERGED', remoteWorkspace: remoteWs };
  }

  const cleanLocal = sanitizeForRtdb(localWs);
  const wsRef = ref(firebaseDb, rtdbWorkspacePath(uid));

  const txResult = await runTransaction(
    wsRef,
    (currentVal) => {
      // Cold local cache in RTDB SDK passes `null` on the first speculative attempt;
      // returning cleanLocal lets the server verify and re-invoke with the real server value if non-null.
      if (currentVal === null || currentVal === undefined) {
        return cleanLocal;
      }
      const serverUpdatedAt =
        typeof (currentVal as { updatedAt?: unknown }).updatedAt === 'string'
          ? ((currentVal as { updatedAt: string }).updatedAt)
          : null;

      // Never overwrite an existing cloud workspace if we didn't expect one OR if it changed!
      if (
        serverUpdatedAt !== null &&
        (expectedRemoteUpdatedAt === null || serverUpdatedAt !== expectedRemoteUpdatedAt)
      ) {
        return; // undefined aborts the RTDB transaction atomically!
      }
      return cleanLocal;
    },
    { applyLocally: false }
  );

  if (!txResult.committed) {
    const fromSnap = txResult.snapshot.exists()
      ? hydrateWorkspace(txResult.snapshot.val())
      : null;
    const remoteWs = fromSnap ?? (await loadFirebaseWorkspace(uid));
    return { status: 'DIVERGED', remoteWorkspace: remoteWs };
  }

  return { status: 'SAVED', workspace: localWs };
}

export async function saveFirebaseWorkspace(uid: string, ws: GradebookWorkspace): Promise<void> {
  if (!firebaseDb || !isFirebaseConfigured) return;
  if (!ws.classes || ws.classes.length === 0) {
    throw new Error('Bloqueo de seguridad: no se puede guardar un cuaderno vacío en la nube.');
  }
  await set(ref(firebaseDb, rtdbWorkspacePath(uid)), sanitizeForRtdb(ws));
}

export function subscribeFirebaseWorkspace(
  uid: string,
  onData: (ws: GradebookWorkspace) => void,
  onErr: (err: Error) => void
): Unsubscribe {
  if (!firebaseDb || !isFirebaseConfigured) return () => {};
  return onValue(
    ref(firebaseDb, rtdbWorkspacePath(uid)),
    (snap) => {
      if (snap.exists()) {
        const parsed = hydrateWorkspace(snap.val());
        if (parsed) onData(parsed);
      }
    },
    (error) => onErr(error)
  );
}
