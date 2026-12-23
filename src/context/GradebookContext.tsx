import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  firebaseAuth,
  googleProvider as googleAuthProvider,
  isFirebaseConfigured,
} from '../config/firebase';
import { getGroupDefaultColor } from '../constants/colors';
import {
  DEFAULT_LOMLOE_KEY_COMPETENCES,
  DEFAULT_LOMLOE_RELIGION_CURRICULA,
} from '../data/lomloeReligion';
import { createSeedWorkspace } from '../data/seedData';
import {
  cloneColumnBatch,
  cloneFolderSubtree,
  cloneSingleColumn,
  cloneTabEntity,
  cloneTabsWithRemappedIds,
  createClassBookFromTemplate,
} from '../engine/cloneHelpers';
import {
  createEducamosDoneTracking,
  createEducamosPendingTracking,
  markEducamosCellSynced,
} from '../engine/educamos';
import {
  createDefaultFixedTabs,
  DEFAULT_GLOBAL_TAB_KEY,
  ensureFixedTabsForBook,
  findFixedTabInBook,
  FIXED_TABS,
  isFixedTab,
  resolveInitialGlobalTabKey,
} from '../engine/fixedTabs';
import {
  applyCounterDelta,
  clampGradeForColumn,
  computeFolderSourceSignature,
  ensureGroupCategories,
  fillColumnsEmptyWithNP,
  getEffectiveBookGroups,
  getStudentActiveGroup,
  isBaseModulatorDeltaColumn,
  makeId,
  normalizeRubricLevels,
  pruneOrphanAverageSources,
  recalculateBook,
  restoreFolderCellsCalculation,
  roundTo,
} from '../engine/gradeMath';
import {
  buildQuickRecurringColumnPayload,
  type QuickRecurringKind,
} from '../engine/quickRecurringTasks';
import {
  aspectSnapshotsEqual,
  applyAspectSnapshot,
  captureAspectSnapshot,
  findFirstChangedCellTarget,
  isAspectBookPatch,
  isAspectSettingsPatch,
  preserveCurrentAspectOnDataUndo,
  resolveBookIdAndTabIdForColumn,
  type AspectUndoSnapshot,
  type CellFocusTarget,
  type UndoneCellTarget,
} from '../engine/undoHelpers';
import {
  getCanonicalItemOrder,
  getFolderAncestors,
  getFolderDescendantIds,
  getFolderDirectChildren,
  getValidParentFolderId,
  isFolderDescendantOf,
  moveItemInTab,
  stepColumnHorizontally,
  stepFolderHorizontally,
  syncTabOrderIndices,
  type DragItemPayload,
  type DropTargetPayload,
} from '../engine/tabLayout';
import {
  executeSafeCloudWrite,
  mergeWorkspaces3Way,
  preserveDeviceLocalLayoutAndNav,
  type SyncCellConflict,
} from '../engine/syncEngine';
import {
  clearLocalWorkspace,
  hydrateWorkspace,
  inspectFirebaseWorkspace,
  loadFirebaseWorkspace,
  loadLocalEncryptedEnvelope,
  loadLocalWorkspace,
  loadLocalWorkspaceSync,
  loadSyncBaseWorkspace,
  loadSyncMeta,
  loadUiMenuPrefs,
  mergeNewerLocalUiPrefs,
  purgeUnencryptedLocalArtifacts,
  pushLocalSafetySnapshot,
  sanitizeForRtdb,
  saveFirebaseEncryptedEnvelopeDirect,
  saveFirebaseWorkspaceIfUnchanged,
  saveLocalWorkspace,
  savePreMergeBackup,
  saveSyncBaseWorkspace,
  saveSyncMeta,
  saveUiMenuPrefs,
  subscribeFirebaseWorkspace,
  VaultLockedError,
} from '../services/storage';
import {
  clearActiveVaultSession,
  clearPersistedVaultSession,
  createEncryptedVault,
  decryptWithSessionKey,
  getActiveVaultSession,
  persistVaultSession,
  restorePersistedVaultSession,
  setActiveVaultSession,
  touchPersistedVaultSession,
  unlockEncryptedEnvelope,
  VAULT_SESSION_TTL_MS,
  type EncryptedEnvelope,
} from '../services/vaultCrypto';
import {
  clearBackupDirHandle,
  downloadBackupFile,
  ensureBackupFolderPermission,
  isDirectoryPickerSupported,
  loadBackupDirHandle,
  loadLocalBackupMeta,
  pickBackupFolder,
  queryBackupFolderPermission,
  writeBackupToDirectory,
  type AutoBackupStatus,
  type BackupDirectoryHandle,
} from '../services/localBackup';
import {
  cellKey,
  MAX_TEXT_COLUMN_WIDTH,
  MIN_TEXT_COLUMN_WIDTH,
  type CellEntity,
  type ClassBook,
  type ColumnEntity,
  type ColumnSummaryMetric,
  type FixedTabKey,
  type FolderEntity,
  type GradebookWorkspace,
  type GroupCategoryDef,
  type PendingTaskItem,
  type RubricCellEval,
  type RubricEntity,
  type StudentEntity,
  type StudentGroupDef,
  type TabEntity,
  type ViewSettings,
} from '../types/gradebook';

export type SyncStatus = 'local' | 'offline' | 'syncing' | 'synced' | 'error';

export type VaultStatus = 'CHECKING' | 'NEEDS_SETUP' | 'LOCKED' | 'UNLOCKED';

const VAULT_AUTO_LOCK_MS = VAULT_SESSION_TTL_MS; // 48h inactivity auto-lock
const VAULT_ACTIVITY_TOUCH_INTERVAL_MS = 60 * 1000; // throttle IDB timestamp writes to 1/min

export interface GridNavigationTarget {
  seq: number;
  bookId: string;
  tabId: string;
  columnId?: string;
  folderId?: string | null;
  studentId?: string;
}

interface GradebookContextValue {
  workspace: GradebookWorkspace;
  activeBook: ClassBook | null;
  activeTab: TabEntity | null;
  globalTabKey: FixedTabKey;
  isTemplateMode: boolean;

  // Auth, E2EE Vault & Firebase Sync (Offline-first 3-way merge)
  user: User | null;
  authLoading: boolean;
  vaultStatus: VaultStatus;
  vaultNotice: string | null;
  setupEncryptedVault: (passphrase: string) => Promise<void>;
  unlockVault: (passphrase: string) => Promise<void>;
  lockVault: () => Promise<void>;
  rotateVaultPassphrase: (currentPassphrase: string, newPassphrase: string) => Promise<void>;
  syncStatus: SyncStatus;
  syncError: string | null;
  isOnline: boolean;
  hasPendingSync: boolean;
  syncConflicts: SyncCellConflict[];
  syncNotice: string | null;
  isFirebaseConfigured: boolean;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  pushLocalToCloud: () => Promise<void>;
  reconcileCloudNow: () => Promise<void>;
  resolveSyncConflict: (conflictId: string, choice: 'LOCAL' | 'REMOTE') => void;
  dismissSyncConflicts: () => void;

  // Navigation & Settings
  setActiveMode: (mode: 'CLASS' | 'TEMPLATE') => void;
  selectClass: (classId: string) => void;
  selectTemplate: (templateId: string) => void;
  selectTab: (tabId: string) => void;
  selectGlobalTab: (key: FixedTabKey) => void;
  updateSettings: (patch: Partial<ViewSettings>) => void;
  pendingNavTarget: GridNavigationTarget | null;
  navigateToTarget: (target: Omit<GridNavigationTarget, 'seq'>) => void;

  // Data Undo (never affects aspect) & Aspect Undo (separate)
  canUndo: boolean;
  undo: () => void;
  lastUndoneTarget: UndoneCellTarget | null;
  canUndoAspect: boolean;
  undoAspect: () => void;
  beginAspectChange: () => void;

  // Classes & Templates CRUD
  createBook: (
    kind: 'CLASS' | 'TEMPLATE',
    data: {
      name: string;
      subject: string;
      school?: string;
      tutor?: string;
      year?: string;
      color: string;
    }
  ) => ClassBook;
  updateBook: (bookId: string, patch: Partial<ClassBook>) => void;
  deleteBook: (bookId: string) => void;
  instantiateTemplateAsClass: (templateId: string, name: string, subject: string, color: string) => void;
  saveBookAsTemplate: (sourceClassId: string, templateName?: string) => ClassBook | null;
  applyTemplateTabsToClass: (templateId: string, targetClassId: string) => void;
  copyColumnToTarget: (
    sourceBookId: string,
    columnId: string,
    targetClassId: string,
    targetTabId: string,
    options?: {
      targetFolderId?: string | null;
      mode?: 'ADD' | 'REPLACE';
      replaceColumnId?: string;
    }
  ) => void;
  copyColumnsToTarget: (
    sourceBookId: string,
    items: Array<{
      columnId: string;
      mode?: 'ADD' | 'REPLACE';
      replaceColumnId?: string;
    }>,
    targetClassId: string,
    targetTabId: string,
    options?: {
      targetFolderId?: string | null;
    }
  ) => void;
  copyColumnsToTargets: (
    sourceBookId: string,
    targets: Array<{
      targetClassId: string;
      targetTabId: string;
      targetFolderId?: string | null;
      items: Array<{
        columnId: string;
        mode?: 'ADD' | 'REPLACE';
        replaceColumnId?: string;
      }>;
    }>
  ) => void;
  copyFolderToTarget: (
    sourceBookId: string,
    sourceTabId: string,
    folderId: string,
    targetClassId: string,
    targetTabId: string,
    options?: {
      mode?: 'ADD' | 'REPLACE';
      replaceFolderId?: string;
    }
  ) => void;
  copyTabToTarget: (
    sourceBookId: string,
    sourceTabId: string,
    targetClassId: string,
    options?: {
      mode?: 'ADD' | 'REPLACE';
      replaceTabId?: string;
    }
  ) => void;

  // Tabs CRUD & Drag Reorder
  addTab: (title: string, color: string) => TabEntity | null;
  updateTab: (tabId: string, patch: Partial<TabEntity>) => void;
  duplicateTab: (tabId: string, includeGrades: boolean) => void;
  deleteTab: (tabId: string) => void;
  reorderTabs: (draggedTabId: string, targetTabId: string) => void;

  // Folders CRUD
  addFolder: (title: string, color: string, parentFolderId?: string | null) => FolderEntity | null;
  updateFolder: (tabId: string, folderId: string, patch: Partial<FolderEntity>) => void;
  toggleFolderCollapse: (tabId: string, folderId: string) => void;
  deleteFolder: (tabId: string, folderId: string) => void;
  stepFolder: (tabId: string, folderId: string, dir: 'LEFT' | 'RIGHT') => void;
  resizeFolder: (tabId: string, folderId: string, width: number) => void;

  // Columns CRUD, Resize & Drag Reorder
  addColumn: (col: Omit<ColumnEntity, 'id' | 'orderIndex'>) => ColumnEntity | null;
  addQuickRecurringColumn: (
    kind: QuickRecurringKind,
    overrideFolderId?: string | null
  ) => ColumnEntity | null;
  updateColumn: (columnId: string, patch: Partial<ColumnEntity>, bookId?: string) => void;
  deleteColumn: (columnId: string) => void;
  clearColumnCells: (columnId: string) => void;
  duplicateColumn: (columnId: string, includeGrades: boolean) => void;
  resizeColumn: (columnId: string, width: number) => void;
  reorderColumn: (draggedColId: string, targetColId: string, targetFolderId?: string | null) => void;
  moveItemInActiveTab: (drag: DragItemPayload, target: DropTargetPayload) => void;
  stepColumn: (columnId: string, dir: 'LEFT' | 'RIGHT') => void;
  moveColumnToFolder: (columnId: string, folderId: string | null) => void;
  moveColumnToTab: (columnId: string, targetTabId: string, targetFolderId?: string | null) => void;
  moveColumnsToTab: (
    columnIds: string[],
    targetTabId: string,
    targetFolderId?: string | null
  ) => void;
  applyUniformColumnWidth: (width: number, scope?: 'TAB' | 'BOOK' | 'ALL') => void;
  applyUniformFolderWidth: (width: number, scope?: 'TAB' | 'BOOK') => void;

  // Bottom Summary Rows (up to 5 per column, extensible globally)
  addSummaryRow: (metric: ColumnSummaryMetric) => void;
  updateGlobalSummaryRow: (
    rowIndex: number,
    metric: ColumnSummaryMetric,
    clearColumnOverrides?: boolean
  ) => void;
  removeSummaryRow: (rowIndex: number) => void;
  setColumnSummaryOverride: (
    target: { kind: 'COL'; id: string } | { kind: 'FOLDER'; tabId: string; id: string },
    rowIndex: number,
    metric: ColumnSummaryMetric | null
  ) => void;

  // Per-Group Bottom Summary Rows (up to 5 per group; configuring one configures ALL groups)
  addGroupSummaryRow: (metric: ColumnSummaryMetric) => void;
  updateGlobalGroupSummaryRow: (
    rowIndex: number,
    metric: ColumnSummaryMetric,
    clearColumnOverrides?: boolean
  ) => void;
  removeGroupSummaryRow: (rowIndex: number) => void;
  setColumnGroupSummaryOverride: (
    target: { kind: 'COL'; id: string } | { kind: 'FOLDER'; tabId: string; id: string },
    rowIndex: number,
    metric: ColumnSummaryMetric | null
  ) => void;

  // Students CRUD & Reorder
  addStudent: (data: Omit<StudentEntity, 'id' | 'orderIndex'>) => StudentEntity | null;
  bulkImportStudents: (
    students: Array<{ firstName: string; lastName: string; group?: string }>,
    mode: 'APPEND' | 'REPLACE'
  ) => void;
  updateStudent: (studentId: string, patch: Partial<StudentEntity>) => void;
  deleteStudent: (studentId: string) => void;
  reorderStudents: (
    orderedIds: string[],
    groupReassignment?: { studentId: string; group?: string }
  ) => void;

  // Student Groups & Categories CRUD & Assignment
  createGroupCategory: (name: string) => GroupCategoryDef | null;
  renameGroupCategory: (categoryId: string, name: string) => void;
  deleteGroupCategory: (categoryId: string) => void;
  selectGroupCategory: (categoryId: string) => void;
  upsertStudentGroup: (name: string, color?: string, previousName?: string) => void;
  deleteStudentGroup: (groupName: string) => void;
  reorderStudentGroups: (orderedNames: string[]) => void;
  assignStudentsToGroup: (studentIds: string[], groupName?: string) => void;
  toggleGroupCollapsed: (groupKey: string) => void;

  // Cells
  setCellData: (
    studentId: string,
    columnId: string,
    grade: number | null,
    comment: string,
    options?: {
      preserveExistingGrade?: boolean;
      preserveExistingComment?: boolean;
      clearPendingAdjustment?: boolean;
      bookId?: string;
    }
  ) => void;
  setMultipleCellsData: (
    targets: Array<{ studentId: string; columnId: string }>,
    grade: number | null,
    comment: string,
    options?: { preserveExistingGrade?: boolean; preserveExistingComment?: boolean }
  ) => void;
  applyCellsBatch: (
    entries: Array<{
      studentId: string;
      columnId: string;
      grade: number | null;
      comment: string;
      pendingAdjustment?: number;
      appliedAdjustment?: number;
      preAdjustmentGrade?: number;
      keepRubricAuto?: boolean;
      hasExplicitPendingAdjustment?: boolean;
    }>
  ) => void;
  restoreOriginalGrades: (targets: Array<{ studentId: string; columnId: string }>) => void;
  setCellRubricEval: (
    studentId: string,
    columnId: string,
    rubricEval: RubricCellEval,
    comment?: string,
    preserveManualOverride?: boolean,
    bookId?: string
  ) => void;
  toggleColumnRubricExpanded: (columnId: string) => void;
  setRubricCriterionForStudents: (
    studentIds: string[],
    columnId: string,
    rubricId: string,
    criterionId: string,
    levelId: string | null
  ) => void;
  setRubricEvalForStudents: (
    studentIds: string[],
    columnId: string,
    rubricId: string,
    selections: RubricCellEval['selections'],
    options?: {
      comment?: string;
      touchedCriteriaIds?: string[];
      bookId?: string;
    }
  ) => void;
  clearCell: (studentId: string, columnId: string, bookId?: string) => void;
  clearMultipleCells: (targets: Array<{ studentId: string; columnId: string }>) => void;
  fillEmptyGradesWithNP: (
    columnIds: string[],
    bookId?: string,
    options?: { excludeIgnoredMissing?: boolean }
  ) => {
    filledCount: number;
    affectedColumnCount: number;
  };
  importGradesToBookColumn: (params: {
    bookId: string;
    tabId: string;
    target:
      | { mode: 'NEW'; title: string; folderId: string | null; date?: string; color?: string }
      | { mode: 'EXISTING'; columnId: string };
    entries: Array<{ studentId: string; grade: number | null; comment?: string }>;
  }) => { columnId: string; writtenCount: number } | null;
  restoreFolderCellCalculation: (studentId: string, folderId: string, bookId?: string) => void;
  restoreFolderCalculation: (folderId: string) => number;
  restoreRubricCellCalculation: (studentId: string, columnId: string, bookId?: string) => void;
  setCellPendingIgnore: (
    studentId: string,
    targetId: string,
    patch: {
      ignorePendingMissing?: boolean;
      ignorePendingIncompleteRubric?: boolean;
      ignorePendingManualOverride?: boolean;
    },
    bookId?: string
  ) => void;
  setMultipleCellsPendingIgnore: (
    bookId: string,
    targets: Array<{ studentId: string; targetId: string }>,
    patch: {
      ignorePendingMissing?: boolean;
      ignorePendingIncompleteRubric?: boolean;
      ignorePendingManualOverride?: boolean;
    }
  ) => void;
  restoreMultipleManualOverrides: (
    bookId: string,
    targets: Array<{ studentId: string; targetKind: 'FOLDER' | 'RUBRIC'; targetId: string }>
  ) => void;
  acceptMultipleAutoRecalcs: (
    bookId: string,
    targets: Array<{ studentId: string; folderId: string }>
  ) => void;
  clearMultiplePendingAdjustments: (
    bookId: string,
    targets: Array<{ studentId: string; columnId: string }>
  ) => void;
  markColumnsEducamosDone: (bookId: string, columnIds: string[]) => void;
  updateColumnsBatch: (
    bookId: string,
    columnIds: string[],
    patch: Partial<ColumnEntity>
  ) => void;
  recalculateActiveBook: () => void;

  // Rubrics CRUD
  saveRubric: (rubric: RubricEntity) => RubricEntity;
  deleteRubric: (rubricId: string) => void;

  // LOMLOE Curricula & Criteria
  setColumnLomloeCriteria: (columnId: string, criteriaIds: string[], bookId?: string) => void;
  setFolderLomloeCriteria: (tabId: string, folderId: string, criteriaIds: string[]) => void;
  saveLomloeCurriculum: (curriculum: import('../types/gradebook').LomloeCurriculum) => void;
  deleteLomloeCurriculum: (curriculumId: string) => void;
  resetDefaultLomloeCurricula: () => void;
  updateLomloeKeyCompetences: (
    competences: import('../types/gradebook').LomloeKeyCompetenceDef[]
  ) => void;

  // Educamos tracking
  setColumnEducamosStatus: (
    columnId: string,
    status: 'PENDING' | 'DONE',
    bookId?: string
  ) => void;
  markCellEducamosUpdated: (studentId: string, columnId: string, bookId?: string) => void;

  // Manual pending tasks (teacher checklist)
  addPendingTask: (data: {
    title: string;
    notes?: string;
    bookId?: string | null;
    dueDate?: string;
  }) => PendingTaskItem | null;
  updatePendingTask: (taskId: string, patch: Partial<PendingTaskItem>) => void;
  togglePendingTask: (taskId: string) => void;
  deletePendingTask: (taskId: string) => void;
  clearCompletedPendingTasks: () => void;

  // Demo, Backup & Reset
  autoBackup: {
    supported: boolean;
    status: AutoBackupStatus;
    folderName: string | null;
    lastSavedAt: string | null;
    error: string | null;
  };
  configureAutoBackupFolder: () => Promise<boolean>;
  reactivateAutoBackup: () => Promise<boolean>;
  disableAutoBackupFolder: () => Promise<void>;
  saveManualBackup: () => Promise<'FOLDER' | 'DOWNLOAD'>;
  loadDemoData: () => void;
  restoreBackup: (backup: GradebookWorkspace) => void;
  resetAll: () => void;
}

const GradebookContext = createContext<GradebookContextValue | null>(null);

export const GradebookProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialLocalSync = useRef<GradebookWorkspace | null | undefined>(undefined);
  if (initialLocalSync.current === undefined) {
    initialLocalSync.current = loadLocalWorkspaceSync();
  }
  const [workspace, setWorkspace] = useState<GradebookWorkspace>(() => {
    const base =
      initialLocalSync.current && initialLocalSync.current.classes.length > 0
        ? initialLocalSync.current
        : (hydrateWorkspace(createSeedWorkspace()) ?? createSeedWorkspace());
    return mergeNewerLocalUiPrefs(base, loadUiMenuPrefs()).workspace;
  });
  const [hydrated, setHydrated] = useState(() =>
    Boolean(initialLocalSync.current && initialLocalSync.current.classes.length > 0)
  );
  const [undoStack, setUndoStack] = useState<
    Array<{ workspace: GradebookWorkspace; focusCell: CellFocusTarget | null }>
  >([]);
  const undoStackRef = useRef<
    Array<{ workspace: GradebookWorkspace; focusCell: CellFocusTarget | null }>
  >([]);
  undoStackRef.current = undoStack;

  const [aspectUndoStack, setAspectUndoStack] = useState<AspectUndoSnapshot[]>([]);
  const aspectUndoStackRef = useRef<AspectUndoSnapshot[]>([]);
  aspectUndoStackRef.current = aspectUndoStack;
  const aspectTxBeforeRef = useRef<AspectUndoSnapshot | null>(null);

  const [lastUndoneTarget, setLastUndoneTarget] = useState<UndoneCellTarget | null>(null);
  const undoneSeqRef = useRef(0);
  const [pendingNavTarget, setPendingNavTarget] = useState<GridNavigationTarget | null>(null);
  const navSeqRef = useRef(0);

  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(isFirebaseConfigured);
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>(() =>
    isFirebaseConfigured ? 'CHECKING' : 'UNLOCKED'
  );
  const [vaultNotice, setVaultNotice] = useState<string | null>(null);
  const pendingVaultEnvelopeRef = useRef<EncryptedEnvelope | null>(null);
  const pendingLegacyWorkspaceRef = useRef<GradebookWorkspace | null>(null);
  const unsubDbRef = useRef<(() => void) | null>(null);
  const vaultStatusRef = useRef<VaultStatus>(vaultStatus);
  vaultStatusRef.current = vaultStatus;
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [hasPendingSync, setHasPendingSync] = useState<boolean>(
    () => loadSyncMeta().hasPendingLocalChanges
  );
  const [syncConflicts, setSyncConflicts] = useState<SyncCellConflict[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'local'
  );
  const [syncError, setSyncError] = useState<string | null>(null);

  const cloudWriteTimer = useRef<number | null>(null);
  const pendingCloudUserRef = useRef<string | null>(null);
  const lastRemoteUpdatedAtRef = useRef<string | null>(null);
  const lastWrittenUpdatedAtRef = useRef<string | null>(null);
  const cloudReadyRef = useRef(false);
  const reconcilingRef = useRef(false);
  const cloudWriteInFlightRef = useRef(false);
  const cloudWriteQueuedRef = useRef(false);
  const dataMutationSeqRef = useRef(0);
  const lastCloudHandledDataSeqRef = useRef(0);
  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const workspaceRef = useRef<GradebookWorkspace>(workspace);
  workspaceRef.current = workspace;

  const initialBackupMeta = useMemo(() => loadLocalBackupMeta(), []);
  const backupDirHandleRef = useRef<BackupDirectoryHandle | null>(null);
  const lastBackedUpUpdatedAtRef = useRef<string | null>(initialBackupMeta.lastBackedUpUpdatedAt);
  const autoBackupTimerRef = useRef<number | null>(null);
  const [autoBackup, setAutoBackup] = useState<GradebookContextValue['autoBackup']>(() => ({
    supported: isDirectoryPickerSupported(),
    status: isDirectoryPickerSupported()
      ? initialBackupMeta.folderName
        ? 'NEEDS_PERMISSION'
        : 'UNCONFIGURED'
      : 'UNSUPPORTED',
    folderName: initialBackupMeta.folderName,
    lastSavedAt: initialBackupMeta.lastSavedAt,
    error: null,
  }));

  const markLocalDirty = useCallback(() => {
    const prevMeta = loadSyncMeta();
    if (!prevMeta.hasPendingLocalChanges) {
      saveSyncMeta({
        ...prevMeta,
        hasPendingLocalChanges: true,
        pendingSince: new Date().toISOString(),
      });
    }
    setHasPendingSync(true);
  }, []);

  const markCloudSynced = useCallback((uid: string, syncedWs: GradebookWorkspace) => {
    saveSyncMeta({
      lastSyncedAt: syncedWs.updatedAt,
      lastSyncedUid: uid,
      hasPendingLocalChanges: false,
      pendingSince: null,
    });
    setHasPendingSync(false);
    void saveSyncBaseWorkspace(syncedWs);
  }, []);

  /**
   * Conflict-proof serialized cloud write:
   * - Never blindly overwrites Firebase RTDB from a stale/sleeping tab.
   * - Always verifies `updatedAt` via pre-check + server-side `runTransaction`.
   * - On divergence, snapshots both sides locally and merges automatically (3-way) before committing.
   */
  const safeSyncWorkspaceToCloud = useCallback(
    async (
      uid: string,
      snapshot: GradebookWorkspace,
      snapshotDataSeq: number,
      explicitExpectedRemoteTs?: string | null
    ) => {
      if (!isFirebaseConfigured) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      if (cloudWriteInFlightRef.current) {
        cloudWriteQueuedRef.current = true;
        return;
      }

      cloudWriteInFlightRef.current = true;
      setSyncStatus('syncing');

      try {
        const expectedTs =
          explicitExpectedRemoteTs !== undefined
            ? explicitExpectedRemoteTs
            : lastRemoteUpdatedAtRef.current;

        const outcome = await executeSafeCloudWrite({
          localWorkspace: snapshot,
          expectedRemoteUpdatedAt: expectedTs,
          loadBaseWorkspace: loadSyncBaseWorkspace,
          onBeforeMerge: async (localWs, remoteWs) => {
            await savePreMergeBackup(localWs);
            await pushLocalSafetySnapshot(localWs, 'pre-merge-local');
            await pushLocalSafetySnapshot(remoteWs, 'pre-merge-remote');
          },
          attemptSave: (candidate, expected) =>
            saveFirebaseWorkspaceIfUnchanged(uid, candidate, expected),
        });

        const finalWs = outcome.workspace;
        lastWrittenUpdatedAtRef.current = finalWs.updatedAt;
        lastRemoteUpdatedAtRef.current = finalWs.updatedAt;
        lastCloudHandledDataSeqRef.current = Math.max(
          lastCloudHandledDataSeqRef.current,
          snapshotDataSeq
        );

        if (outcome.mergedWithRemote) {
          const deviceSafe = preserveDeviceLocalLayoutAndNav(finalWs, workspaceRef.current);
          workspaceRef.current = deviceSafe;
          setWorkspace(deviceSafe);
          await saveLocalWorkspace(deviceSafe);
          if (outcome.cellConflicts.length > 0) {
            setSyncConflicts(outcome.cellConflicts);
            setSyncNotice(
              `Fusión automática segura con ${outcome.cellConflicts.length} celda(s) editadas a la vez en dos dispositivos. Ningún dato se ha perdido.`
            );
          } else if (outcome.hadDivergence) {
            setSyncNotice(
              'Cambios combinados automáticamente con la versión más reciente de la nube sin perder ningún dato.'
            );
          }
        } else {
          await saveLocalWorkspace(finalWs);
        }

        markCloudSynced(uid, finalWs);
        setSyncStatus('synced');
        setSyncError(null);
      } catch (err) {
        if (err instanceof VaultLockedError) {
          setSyncStatus('local');
          setSyncError(null);
        } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setSyncStatus('offline');
          setSyncError(null);
        } else {
          setSyncStatus('error');
          setSyncError(err instanceof Error ? err.message : 'Error al guardar en la nube');
        }
      } finally {
        cloudWriteInFlightRef.current = false;
        if (cloudWriteQueuedRef.current && userRef.current?.uid === uid) {
          cloudWriteQueuedRef.current = false;
          const newest = workspaceRef.current;
          const newestSeq = dataMutationSeqRef.current;
          if (newestSeq !== lastCloudHandledDataSeqRef.current) {
            void safeSyncWorkspaceToCloud(uid, newest, newestSeq);
          }
        }
      }
    },
    [markCloudSynced]
  );

  /**
   * Safe 3-way reconciliation between local workspace (possibly edited offline) and cloud workspace.
   * Never silently wipes out offline grades: merges per-book, per-column, per-student & per-cell.
   */
  const reconcileWithCloud = useCallback(
    async (uid: string, incomingRemote?: GradebookWorkspace | null) => {
      if (!isFirebaseConfigured || reconcilingRef.current || cloudWriteInFlightRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      reconcilingRef.current = true;
      setSyncStatus('syncing');
      try {
        const remote =
          incomingRemote !== undefined ? incomingRemote : await loadFirebaseWorkspace(uid);
        const localLatest = workspaceRef.current;
        const meta = loadSyncMeta();
        const sameAccount = !meta.lastSyncedUid || meta.lastSyncedUid === uid;
        const localHasPending = meta.hasPendingLocalChanges && sameAccount;

        if (remote && remote.classes.length > 0) {
          if (localHasPending) {
            // Fast path: remote did not change since our last sync -> transaction-safe upload
            if (meta.lastSyncedAt && remote.updatedAt === meta.lastSyncedAt) {
              const outcome = await executeSafeCloudWrite({
                localWorkspace: localLatest,
                expectedRemoteUpdatedAt: remote.updatedAt,
                loadBaseWorkspace: loadSyncBaseWorkspace,
                onBeforeMerge: async (lWs, rWs) => {
                  await savePreMergeBackup(lWs);
                  await pushLocalSafetySnapshot(lWs, 'reconcile-local');
                  await pushLocalSafetySnapshot(rWs, 'reconcile-remote');
                },
                attemptSave: (cand, exp) => saveFirebaseWorkspaceIfUnchanged(uid, cand, exp),
              });
              const finalWs = outcome.workspace;
              lastWrittenUpdatedAtRef.current = finalWs.updatedAt;
              lastRemoteUpdatedAtRef.current = finalWs.updatedAt;
              lastCloudHandledDataSeqRef.current = dataMutationSeqRef.current;
              if (outcome.mergedWithRemote) {
                const deviceSafe = preserveDeviceLocalLayoutAndNav(finalWs, localLatest);
                workspaceRef.current = deviceSafe;
                setWorkspace(deviceSafe);
                await saveLocalWorkspace(deviceSafe);
              } else {
                await saveLocalWorkspace(finalWs);
              }
              markCloudSynced(uid, finalWs);
              setSyncNotice('Cambios realizados sin conexión sincronizados en la nube.');
            } else {
              // Both devices edited -> 3-way semantic merge preserving both sides + atomic commit!
              const baseWs = await loadSyncBaseWorkspace();
              await savePreMergeBackup(localLatest);
              await pushLocalSafetySnapshot(localLatest, 'reconcile-diverge-local');
              await pushLocalSafetySnapshot(remote, 'reconcile-diverge-remote');
              const merged = mergeWorkspaces3Way(baseWs, localLatest, remote);
              const outcome = await executeSafeCloudWrite({
                localWorkspace: merged.workspace,
                expectedRemoteUpdatedAt: remote.updatedAt,
                loadBaseWorkspace: loadSyncBaseWorkspace,
                onBeforeMerge: async (lWs, rWs) => {
                  await pushLocalSafetySnapshot(lWs, 'reconcile-retry-local');
                  await pushLocalSafetySnapshot(rWs, 'reconcile-retry-remote');
                },
                attemptSave: (cand, exp) => saveFirebaseWorkspaceIfUnchanged(uid, cand, exp),
              });
              const finalWs = outcome.workspace;
              lastWrittenUpdatedAtRef.current = finalWs.updatedAt;
              lastRemoteUpdatedAtRef.current = finalWs.updatedAt;
              lastCloudHandledDataSeqRef.current = dataMutationSeqRef.current;
              const deviceSafe = preserveDeviceLocalLayoutAndNav(finalWs, localLatest);
              workspaceRef.current = deviceSafe;
              setWorkspace(deviceSafe);
              await saveLocalWorkspace(deviceSafe);
              markCloudSynced(uid, finalWs);

              const conflicts =
                outcome.cellConflicts.length > 0 ? outcome.cellConflicts : merged.cellConflicts;
              if (conflicts.length > 0) {
                setSyncConflicts(conflicts);
                setSyncNotice(
                  `Fusión completada con ${conflicts.length} celda(s) editadas en dos dispositivos. Puedes revisarlas en Cuenta y Sincronización.`
                );
              } else if (merged.hadDivergence || outcome.hadDivergence) {
                setSyncNotice(
                  'Cambios sin conexión combinados automáticamente con los de tus otros dispositivos sin perder ningún dato.'
                );
              }
            }
          } else {
            // No pending local edits -> accept remote DATA only while keeping 100% of device-local aspect, widths & active screens
            const deviceSafeWs = preserveDeviceLocalLayoutAndNav(remote, localLatest);
            lastRemoteUpdatedAtRef.current = remote.updatedAt;
            lastWrittenUpdatedAtRef.current = remote.updatedAt;
            lastCloudHandledDataSeqRef.current = dataMutationSeqRef.current;
            workspaceRef.current = deviceSafeWs;
            setWorkspace(deviceSafeWs);
            await saveLocalWorkspace(deviceSafeWs);
            markCloudSynced(uid, remote);
          }
        } else {
          // Remote branch is empty (first sign-in): upload local workspace safely (aborts if remote appeared concurrently!)
          const toUpload = (await loadLocalWorkspace()) ?? localLatest;
          const outcome = await executeSafeCloudWrite({
            localWorkspace: toUpload,
            expectedRemoteUpdatedAt: null,
            loadBaseWorkspace: loadSyncBaseWorkspace,
            onBeforeMerge: async (lWs, rWs) => {
              await pushLocalSafetySnapshot(lWs, 'first-upload-local');
              await pushLocalSafetySnapshot(rWs, 'first-upload-remote');
            },
            attemptSave: (cand, exp) => saveFirebaseWorkspaceIfUnchanged(uid, cand, exp),
          });
          const finalWs = outcome.workspace;
          lastWrittenUpdatedAtRef.current = finalWs.updatedAt;
          lastRemoteUpdatedAtRef.current = finalWs.updatedAt;
          lastCloudHandledDataSeqRef.current = dataMutationSeqRef.current;
          workspaceRef.current = finalWs;
          setWorkspace(finalWs);
          await saveLocalWorkspace(finalWs);
          markCloudSynced(uid, finalWs);
        }

        cloudReadyRef.current = true;
        setSyncStatus('synced');
        setSyncError(null);
      } catch (err) {
        if (err instanceof VaultLockedError) {
          setSyncStatus('local');
          setSyncError(null);
        } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setSyncStatus('offline');
          setSyncError(null);
        } else {
          setSyncStatus('error');
          setSyncError(err instanceof Error ? err.message : 'Error de sincronización');
        }
      } finally {
        reconcilingRef.current = false;
      }
    },
    [markCloudSynced]
  );

  // Track online / offline connectivity & auto-reconcile pending offline changes when reconnected or resumed
  useEffect(() => {
    let lastResumeCheck = 0;
    const handleOnline = () => {
      setIsOnline(true);
      if (userRef.current && isFirebaseConfigured && vaultStatusRef.current === 'UNLOCKED') {
        void reconcileWithCloud(userRef.current.uid);
      } else {
        setSyncStatus('local');
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
      setSyncError(null);
    };
    const handleWakeSync = () => {
      if (document.visibilityState !== 'visible') return;
      if (
        !navigator.onLine ||
        !userRef.current ||
        !isFirebaseConfigured ||
        !cloudReadyRef.current ||
        vaultStatusRef.current !== 'UNLOCKED'
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastResumeCheck < 4_000) return;
      lastResumeCheck = now;
      void reconcileWithCloud(userRef.current.uid);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleWakeSync);
    document.addEventListener('visibilitychange', handleWakeSync);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleWakeSync);
      document.removeEventListener('visibilitychange', handleWakeSync);
    };
  }, [reconcileWithCloud]);

  const attachCloudSubscription = useCallback(
    (uid: string) => {
      if (unsubDbRef.current) {
        unsubDbRef.current();
        unsubDbRef.current = null;
      }
      unsubDbRef.current = subscribeFirebaseWorkspace(
        uid,
        (remoteWs) => {
          if (
            remoteWs.updatedAt === lastWrittenUpdatedAtRef.current ||
            remoteWs.updatedAt === lastRemoteUpdatedAtRef.current
          ) {
            return;
          }
          void reconcileWithCloud(uid, remoteWs);
        },
        (err) => {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setSyncStatus('offline');
          } else {
            setSyncStatus('error');
            setSyncError(err.message);
          }
        },
        (newEnvelope) => {
          // Master passphrase was rotated on another device -> lock cleanly and ask for new key
          pendingVaultEnvelopeRef.current = newEnvelope;
          clearActiveVaultSession();
          void clearPersistedVaultSession();
          cloudReadyRef.current = false;
          setWorkspace(createSeedWorkspace());
          setUndoStack([]);
          setVaultNotice('La contraseña maestra cambió en otro dispositivo. Introduce la nueva contraseña para desbloquear.');
          setVaultStatus('LOCKED');
        }
      );
    },
    [reconcileWithCloud]
  );

  // Hydrate offline IDB workspace fallback when synchronous localStorage had no workspace
  useEffect(() => {
    if (hydrated) return;
    let alive = true;
    void (async () => {
      const encEnv = await loadLocalEncryptedEnvelope();
      if (!alive) return;
      if (encEnv && !getActiveVaultSession()) {
        pendingVaultEnvelopeRef.current = encEnv;
        setHydrated(true);
        return;
      }
      const local = await loadLocalWorkspace();
      if (!alive) return;
      if (local && local.classes.length > 0) {
        const next = mergeNewerLocalUiPrefs(local, loadUiMenuPrefs()).workspace;
        setWorkspace(next);
        workspaceRef.current = next;
      }
      setHydrated(true);
    })();
    return () => {
      alive = false;
    };
  }, [hydrated]);

  // Optional Firebase Auth + E2EE Vault Gate + Realtime Sync (offline 3-way merge)
  useEffect(() => {
    if (!isFirebaseConfigured || !firebaseAuth) {
      setAuthLoading(false);
      setVaultStatus('UNLOCKED');
      setSyncStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'local');
      return;
    }

    // Complete any pending OAuth redirect (used automatically on iPadOS/iOS standalone PWAs)
    void getRedirectResult(firebaseAuth).catch(() => {
      // ignore if no pending redirect
    });

    const resolveSessionForEnvelope = async (
      env: EncryptedEnvelope,
      expectedScope?: string
    ) => {
      const scope = expectedScope ?? env.scope;
      const inRam = getActiveVaultSession();
      if (inRam && inRam.scope === scope && inRam.salt === env.salt) {
        return inRam;
      }
      return restorePersistedVaultSession(scope, env.salt);
    };

    const unsubAuth = onAuthStateChanged(firebaseAuth, async (nextUser) => {
      cloudReadyRef.current = false;
      lastRemoteUpdatedAtRef.current = null;
      lastWrittenUpdatedAtRef.current = null;
      setUser(nextUser);
      setAuthLoading(false);

      if (unsubDbRef.current) {
        unsubDbRef.current();
        unsubDbRef.current = null;
      }

      if (!nextUser) {
        const localEnc = await loadLocalEncryptedEnvelope();
        if (localEnc) {
          pendingVaultEnvelopeRef.current = localEnc;
          const restored = await resolveSessionForEnvelope(localEnc, localEnc.scope);
          if (restored) {
            const localWs = await loadLocalWorkspace();
            if (localWs && localWs.classes.length > 0) {
              const mergedLocal = mergeNewerLocalUiPrefs(localWs, loadUiMenuPrefs()).workspace;
              workspaceRef.current = mergedLocal;
              setWorkspace(mergedLocal);
            }
            setVaultStatus('UNLOCKED');
          } else {
            setVaultStatus('LOCKED');
          }
        } else {
          setVaultStatus('UNLOCKED');
        }
        setSyncStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'local');
        setSyncError(null);
        return;
      }

      setVaultStatus('CHECKING');
      setVaultNotice(null);

      // Offline boot with signed-in user: unlock from encrypted IndexedDB copy
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        const localEnc = await loadLocalEncryptedEnvelope();
        if (localEnc && localEnc.scope === nextUser.uid) {
          pendingVaultEnvelopeRef.current = localEnc;
          const activeSession = await resolveSessionForEnvelope(localEnc, nextUser.uid);
          if (activeSession) {
            const localWs = await loadLocalWorkspace();
            if (localWs && localWs.classes.length > 0) {
              const mergedLocal = mergeNewerLocalUiPrefs(localWs, loadUiMenuPrefs()).workspace;
              workspaceRef.current = mergedLocal;
              setWorkspace(mergedLocal);
            }
            setVaultStatus('UNLOCKED');
          } else {
            setWorkspace(createSeedWorkspace());
            setVaultStatus('LOCKED');
          }
        } else {
          setVaultNotice('Sin conexión. Conéctate a internet la primera vez en este dispositivo para descargar y descifrar tu cuaderno.');
          setVaultStatus('LOCKED');
        }
        return;
      }

      try {
        const remoteState = await inspectFirebaseWorkspace(nextUser.uid);
        if (remoteState.kind === 'ENCRYPTED') {
          pendingVaultEnvelopeRef.current = remoteState.envelope;
          pendingLegacyWorkspaceRef.current = null;
          const activeSession = await resolveSessionForEnvelope(
            remoteState.envelope,
            nextUser.uid
          );
          if (activeSession) {
            try {
              const decryptedRemote = await decryptWithSessionKey<Partial<GradebookWorkspace>>(
                remoteState.envelope,
                activeSession,
                nextUser.uid
              );
              const hydratedRemote = hydrateWorkspace(decryptedRemote);
              if (hydratedRemote) {
                const localDecrypted = await loadLocalWorkspace();
                const baseDisplay =
                  localDecrypted && loadSyncMeta().hasPendingLocalChanges
                    ? localDecrypted
                    : hydratedRemote;
                const uiMerged = mergeNewerLocalUiPrefs(baseDisplay, loadUiMenuPrefs()).workspace;
                workspaceRef.current = uiMerged;
                setWorkspace(uiMerged);
                await saveLocalWorkspace(uiMerged);
                setVaultStatus('UNLOCKED');
                await reconcileWithCloud(nextUser.uid, hydratedRemote);
                attachCloudSubscription(nextUser.uid);
                return;
              }
            } catch {
              clearActiveVaultSession();
              await clearPersistedVaultSession();
            }
          }
          setWorkspace(createSeedWorkspace());
          setVaultStatus('LOCKED');
        } else if (remoteState.kind === 'LEGACY_PLAINTEXT') {
          pendingLegacyWorkspaceRef.current = remoteState.workspace;
          pendingVaultEnvelopeRef.current = null;
          setWorkspace(createSeedWorkspace());
          setVaultNotice(
            'Hemos detectado tu cuaderno en la nube sin cifrar todavía. Crea tu contraseña maestra para cifrarlo entero ahora mismo sin perder ningún dato.'
          );
          setVaultStatus('NEEDS_SETUP');
        } else {
          pendingLegacyWorkspaceRef.current = null;
          pendingVaultEnvelopeRef.current = null;
          setVaultStatus('NEEDS_SETUP');
        }
      } catch (err) {
        setSyncStatus('error');
        setSyncError(err instanceof Error ? err.message : 'Error al comprobar la bóveda en Firebase');
        const localEnc = await loadLocalEncryptedEnvelope();
        if (localEnc) {
          pendingVaultEnvelopeRef.current = localEnc;
          const restored = await resolveSessionForEnvelope(localEnc, nextUser.uid);
          if (restored) {
            const localWs = await loadLocalWorkspace();
            if (localWs && localWs.classes.length > 0) {
              const mergedLocal = mergeNewerLocalUiPrefs(localWs, loadUiMenuPrefs()).workspace;
              workspaceRef.current = mergedLocal;
              setWorkspace(mergedLocal);
            }
            setVaultStatus('UNLOCKED');
          } else {
            setVaultStatus('LOCKED');
          }
        } else {
          setVaultStatus('UNLOCKED');
        }
      }
    });

    return () => {
      unsubAuth();
      if (unsubDbRef.current) {
        unsubDbRef.current();
        unsubDbRef.current = null;
      }
    };
  }, [reconcileWithCloud, attachCloudSubscription]);

  // Save locally & debounce cloud sync (ONLY when vault is unlocked!)
  useEffect(() => {
    if (!hydrated || vaultStatus !== 'UNLOCKED') return;
    void saveLocalWorkspace(workspace);

    if (user && isFirebaseConfigured) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSyncStatus('offline');
        return;
      }
      if (!cloudReadyRef.current) return;

      // Skip cloud write-back when state was just applied from RTDB or when only local UI/aspect changed
      if (
        dataMutationSeqRef.current === lastCloudHandledDataSeqRef.current ||
        workspace.updatedAt === lastRemoteUpdatedAtRef.current ||
        workspace.updatedAt === lastWrittenUpdatedAtRef.current
      ) {
        return;
      }

      if (cloudWriteTimer.current) window.clearTimeout(cloudWriteTimer.current);
      setSyncStatus('syncing');
      const snapshot = workspace;
      const snapshotDataSeq = dataMutationSeqRef.current;
      pendingCloudUserRef.current = user.uid;
      cloudWriteTimer.current = window.setTimeout(() => {
        cloudWriteTimer.current = null;
        pendingCloudUserRef.current = null;
        void safeSyncWorkspaceToCloud(user.uid, snapshot, snapshotDataSeq);
      }, 400);
    }
  }, [workspace, hydrated, vaultStatus, user, safeSyncWorkspaceToCloud]);

  useEffect(() => {
    const flushNow = () => {
      const latest = workspaceRef.current;
      saveUiMenuPrefs(latest);
      if (cloudWriteTimer.current && pendingCloudUserRef.current) {
        window.clearTimeout(cloudWriteTimer.current);
        cloudWriteTimer.current = null;
        const uid = pendingCloudUserRef.current;
        pendingCloudUserRef.current = null;
        void safeSyncWorkspaceToCloud(uid, latest, dataMutationSeqRef.current);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [safeSyncWorkspaceToCloud]);

  const isTemplateMode = workspace.activeMode === 'TEMPLATE';

  const activeBook = useMemo(() => {
    if (isTemplateMode) {
      return (
        workspace.templates.find((t) => t.id === workspace.activeTemplateId) ??
        workspace.templates[0] ??
        null
      );
    }
    return (
      workspace.classes.find((c) => c.id === workspace.activeClassId) ??
      workspace.classes[0] ??
      null
    );
  }, [workspace, isTemplateMode]);

  const activeTab = useMemo(() => {
    if (!activeBook) return null;
    const savedId = workspace.activeTabByBook[activeBook.id];
    const sorted = [...activeBook.tabs].sort((a, b) => a.orderIndex - b.orderIndex);
    return sorted.find((t) => t.id === savedId) ?? sorted[0] ?? null;
  }, [activeBook, workspace.activeTabByBook]);

  const globalTabKey: FixedTabKey = useMemo(
    () => resolveInitialGlobalTabKey(workspace),
    [workspace]
  );

  const pushAspectUndo = useCallback((snapshot: AspectUndoSnapshot) => {
    const next = [...aspectUndoStackRef.current.slice(-39), snapshot];
    aspectUndoStackRef.current = next;
    setAspectUndoStack(next);
  }, []);

  const beginAspectChange = useCallback(() => {
    if (aspectTxBeforeRef.current) return;
    aspectTxBeforeRef.current = captureAspectSnapshot(workspaceRef.current);
    const finishTx = () => {
      const before = aspectTxBeforeRef.current;
      aspectTxBeforeRef.current = null;
      if (!before) return;
      const after = captureAspectSnapshot(workspaceRef.current);
      if (!aspectSnapshotsEqual(before, after)) {
        pushAspectUndo(before);
      }
    };
    window.addEventListener('pointerup', finishTx, { once: true });
    window.addEventListener('pointercancel', finishTx, { once: true });
  }, [pushAspectUndo]);

  const commit = useCallback(
    (
      updater: (prev: GradebookWorkspace) => GradebookWorkspace,
      recordUndo = true,
      focusHint?: { studentId: string; columnId: string } | null
    ) => {
      const prev = workspaceRef.current;
      const nextRaw = updater(prev);
      const nextWs = recordUndo
        ? {
            ...nextRaw,
            updatedAt: new Date().toISOString(),
          }
        : {
            ...nextRaw,
            updatedAt: prev.updatedAt,
          };
      if (recordUndo) {
        let resolvedFocus: CellFocusTarget | null = null;
        if (focusHint) {
          const loc = resolveBookIdAndTabIdForColumn(prev, focusHint.columnId);
          if (loc) {
            resolvedFocus = {
              bookId: loc.bookId,
              tabId: loc.tabId,
              studentId: focusHint.studentId,
              columnId: focusHint.columnId,
            };
          }
        }
        const nextUndo = [
          ...undoStackRef.current.slice(-39),
          { workspace: prev, focusCell: resolvedFocus },
        ];
        undoStackRef.current = nextUndo;
        setUndoStack(nextUndo);
        dataMutationSeqRef.current += 1;
        markLocalDirty();
      }
      workspaceRef.current = nextWs;
      setWorkspace(nextWs);
    },
    [markLocalDirty]
  );

  const mutateBookById = useCallback(
    (
      bookId: string | undefined,
      mutator: (book: ClassBook, ws: GradebookWorkspace) => ClassBook,
      recordUndo = true,
      focusHint?: { studentId: string; columnId: string } | null
    ) => {
      commit(
        (prev) => {
          if (bookId) {
            if (prev.classes.some((c) => c.id === bookId)) {
              return {
                ...prev,
                classes: prev.classes.map((c) => (c.id === bookId ? mutator(c, prev) : c)),
              };
            }
            if (prev.templates.some((t) => t.id === bookId)) {
              return {
                ...prev,
                templates: prev.templates.map((t) => (t.id === bookId ? mutator(t, prev) : t)),
              };
            }
            return prev;
          }
          if (prev.activeMode === 'TEMPLATE') {
            const targetId = prev.activeTemplateId ?? prev.templates[0]?.id;
            if (!targetId) return prev;
            return {
              ...prev,
              templates: prev.templates.map((t) => (t.id === targetId ? mutator(t, prev) : t)),
            };
          }
          const targetId = prev.activeClassId ?? prev.classes[0]?.id;
          if (!targetId) return prev;
          return {
            ...prev,
            classes: prev.classes.map((c) => (c.id === targetId ? mutator(c, prev) : c)),
          };
        },
        recordUndo,
        focusHint
      );
    },
    [commit]
  );

  const mutateActiveBook = useCallback(
    (
      mutator: (book: ClassBook, ws: GradebookWorkspace) => ClassBook,
      recordUndo = true,
      focusHint?: { studentId: string; columnId: string } | null
    ) => {
      mutateBookById(undefined, mutator, recordUndo, focusHint);
    },
    [mutateBookById]
  );

  const navigateToTarget = useCallback<GradebookContextValue['navigateToTarget']>(
    (target) => {
      commit((prev) => {
        const targetClass = prev.classes.find((c) => c.id === target.bookId);
        if (!targetClass) return prev;
        const targetTab =
          targetClass.tabs.find((t) => t.id === target.tabId) ?? targetClass.tabs[0];
        if (!targetTab) return prev;

        // Automatically expand folder if the target column is inside a collapsed folder
        // and uncollapse group if target student belongs to a collapsed group
        let nextClasses = prev.classes;
        const folderIdToOpen =
          target.folderId ??
          (target.columnId
            ? targetTab.columns.find((c) => c.id === target.columnId)?.folderId ?? null
            : null);

        const targetStudent = target.studentId
          ? targetClass.students.find((s) => s.id === target.studentId)
          : undefined;
        const studentGroupKey =
          targetStudent && targetClass.groupByGroups
            ? (getStudentActiveGroup(targetStudent, targetClass) ?? '__unassigned__')
            : null;
        const needsGroupUncollapse =
          Boolean(studentGroupKey) &&
          Boolean(targetClass.collapsedGroups?.includes(studentGroupKey!));

        const folderIdsToOpen = new Set<string>();
        if (folderIdToOpen) {
          folderIdsToOpen.add(folderIdToOpen);
          for (const anc of getFolderAncestors(targetTab, folderIdToOpen)) {
            folderIdsToOpen.add(anc.id);
          }
        }
        const needsFolderOpen = Array.from(folderIdsToOpen).some(
          (fid) => targetTab.folders.find((f) => f.id === fid)?.isCollapsed
        );

        if (needsFolderOpen || needsGroupUncollapse) {
          nextClasses = prev.classes.map((c) =>
            c.id !== target.bookId
              ? c
              : {
                  ...c,
                  ...(needsGroupUncollapse
                    ? {
                        collapsedGroups: (c.collapsedGroups ?? []).filter(
                          (g) => g !== studentGroupKey
                        ),
                      }
                    : {}),
                  ...(needsFolderOpen
                    ? {
                        tabs: c.tabs.map((t) =>
                          t.id !== targetTab.id
                            ? t
                            : {
                                ...t,
                                folders: t.folders.map((f) =>
                                  folderIdsToOpen.has(f.id) ? { ...f, isCollapsed: false } : f
                                ),
                              }
                        ),
                      }
                    : {}),
                }
          );
        }

        return {
          ...prev,
          activeMode: 'CLASS',
          activeClassId: target.bookId,
          activeTabByBook: {
            ...prev.activeTabByBook,
            [target.bookId]: targetTab.id,
          },
          classes: nextClasses,
        };
      }, false);

      navSeqRef.current += 1;
      setPendingNavTarget({
        ...target,
        seq: navSeqRef.current,
      });
    },
    [commit]
  );

  const undo = useCallback(() => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const entry = stack[stack.length - 1];
    const nextStack = stack.slice(0, -1);
    undoStackRef.current = nextStack;
    setUndoStack(nextStack);

    const currentWs = workspaceRef.current;
    // Always preserve current aspect settings/widths on Data Undo
    const restored = preserveCurrentAspectOnDataUndo(entry.workspace, currentWs);
    const resolvedTarget =
      entry.focusCell ?? findFirstChangedCellTarget(currentWs, restored);

    let finalWs: GradebookWorkspace = {
      ...restored,
      updatedAt: new Date().toISOString(),
    };

    if (resolvedTarget) {
      const isTpl = finalWs.templates.some((t) => t.id === resolvedTarget.bookId);
      const bookExists = isTpl || finalWs.classes.some((c) => c.id === resolvedTarget.bookId);
      if (bookExists) {
        finalWs = {
          ...finalWs,
          activeMode: isTpl ? 'TEMPLATE' : 'CLASS',
          activeClassId: isTpl ? finalWs.activeClassId : resolvedTarget.bookId,
          activeTemplateId: isTpl ? resolvedTarget.bookId : finalWs.activeTemplateId,
          activeTabByBook: resolvedTarget.tabId
            ? { ...finalWs.activeTabByBook, [resolvedTarget.bookId]: resolvedTarget.tabId }
            : finalWs.activeTabByBook,
        };
      }
    }

    dataMutationSeqRef.current += 1;
    workspaceRef.current = finalWs;
    setWorkspace(finalWs);
    markLocalDirty();

    if (resolvedTarget) {
      undoneSeqRef.current += 1;
      setLastUndoneTarget({ ...resolvedTarget, seq: undoneSeqRef.current });
    }
  }, [markLocalDirty]);

  const undoAspect = useCallback(() => {
    aspectTxBeforeRef.current = null;
    const stack = aspectUndoStackRef.current;
    if (stack.length === 0) return;
    const snapshot = stack[stack.length - 1];
    const nextStack = stack.slice(0, -1);
    aspectUndoStackRef.current = nextStack;
    setAspectUndoStack(nextStack);
    commit((prev) => applyAspectSnapshot(prev, snapshot), false);
  }, [commit]);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    if (!firebaseAuth) return;
    await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    if (!firebaseAuth) return;
    await sendPasswordResetEmail(firebaseAuth, email.trim());
  }, []);

  const signInWithGoogle = useCallback(async () => {
    if (!firebaseAuth || !googleAuthProvider) return;
    const isStandalonePwa =
      typeof window !== 'undefined' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((window.navigator as { standalone?: boolean }).standalone));
    const isIosUa =
      typeof navigator !== 'undefined' &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

    if (isStandalonePwa && isIosUa) {
      await signInWithRedirect(firebaseAuth, googleAuthProvider);
      return;
    }
    try {
      await signInWithPopup(firebaseAuth, googleAuthProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        await signInWithRedirect(firebaseAuth, googleAuthProvider);
      } else {
        throw err;
      }
    }
  }, []);

  const setupEncryptedVault = useCallback(
    async (passphrase: string) => {
      const currentUser = userRef.current;
      const scope = currentUser?.uid ?? 'local';
      const sourceWs =
        pendingLegacyWorkspaceRef.current ??
        (await loadLocalWorkspace()) ??
        workspaceRef.current;
      const cleanWs = sanitizeForRtdb({
        ...sourceWs,
        updatedAt: sourceWs.updatedAt || new Date().toISOString(),
      });

      const { envelope, session } = await createEncryptedVault(
        cleanWs,
        passphrase,
        scope,
        cleanWs.updatedAt
      );
      setActiveVaultSession(session);
      await persistVaultSession(session);
      pendingVaultEnvelopeRef.current = envelope;
      pendingLegacyWorkspaceRef.current = null;

      if (currentUser && isFirebaseConfigured && navigator.onLine) {
        await saveFirebaseEncryptedEnvelopeDirect(currentUser.uid, envelope);
        lastWrittenUpdatedAtRef.current = cleanWs.updatedAt;
        lastRemoteUpdatedAtRef.current = cleanWs.updatedAt;
        lastCloudHandledDataSeqRef.current = dataMutationSeqRef.current;
        markCloudSynced(currentUser.uid, cleanWs);
      }

      await purgeUnencryptedLocalArtifacts();
      const uiMerged = mergeNewerLocalUiPrefs(cleanWs, loadUiMenuPrefs()).workspace;
      workspaceRef.current = uiMerged;
      setWorkspace(uiMerged);
      await saveLocalWorkspace(uiMerged);
      await saveSyncBaseWorkspace(cleanWs);
      cloudReadyRef.current = true;
      setVaultNotice(null);
      setVaultStatus('UNLOCKED');
      setSyncStatus(currentUser && navigator.onLine ? 'synced' : 'local');
      setSyncNotice('Cifrado total (E2EE) activado. Todos tus datos en la nube y en este dispositivo están protegidos con AES-256.');

      if (currentUser && isFirebaseConfigured && navigator.onLine) {
        attachCloudSubscription(currentUser.uid);
      }
    },
    [markCloudSynced, attachCloudSubscription]
  );

  const unlockVault = useCallback(
    async (passphrase: string) => {
      const currentUser = userRef.current;
      let env = pendingVaultEnvelopeRef.current;
      if (!env && currentUser && isFirebaseConfigured && navigator.onLine) {
        const remoteState = await inspectFirebaseWorkspace(currentUser.uid);
        if (remoteState.kind === 'ENCRYPTED') {
          env = remoteState.envelope;
          pendingVaultEnvelopeRef.current = env;
        }
      }
      if (!env) {
        env = await loadLocalEncryptedEnvelope();
        if (env) pendingVaultEnvelopeRef.current = env;
      }
      if (!env) {
        throw new Error('No se encontró ninguna bóveda cifrada. Conéctate a internet para sincronizar.');
      }

      const { data, session } = await unlockEncryptedEnvelope<Partial<GradebookWorkspace>>(
        env,
        passphrase,
        currentUser?.uid
      );
      const hydratedWs = hydrateWorkspace(data);
      if (!hydratedWs) {
        throw new Error('Los datos descifrados no tienen un formato de cuaderno válido.');
      }

      setActiveVaultSession(session);
      await persistVaultSession(session);
      await purgeUnencryptedLocalArtifacts();

      const localDecrypted = await loadLocalWorkspace();
      const baseDisplay =
        localDecrypted && loadSyncMeta().hasPendingLocalChanges ? localDecrypted : hydratedWs;
      const uiMerged = mergeNewerLocalUiPrefs(baseDisplay, loadUiMenuPrefs()).workspace;
      workspaceRef.current = uiMerged;
      setWorkspace(uiMerged);
      await saveLocalWorkspace(uiMerged);
      setVaultNotice(null);
      setVaultStatus('UNLOCKED');

      if (currentUser && isFirebaseConfigured && navigator.onLine) {
        await reconcileWithCloud(currentUser.uid, hydratedWs);
        attachCloudSubscription(currentUser.uid);
      } else {
        setSyncStatus(navigator.onLine ? 'local' : 'offline');
      }
    },
    [reconcileWithCloud, attachCloudSubscription]
  );

  const lockVault = useCallback(async () => {
    // Flush any pending encrypted cloud write while the RAM key is still loaded
    if (cloudWriteTimer.current && pendingCloudUserRef.current) {
      window.clearTimeout(cloudWriteTimer.current);
      cloudWriteTimer.current = null;
      const uid = pendingCloudUserRef.current;
      pendingCloudUserRef.current = null;
      await safeSyncWorkspaceToCloud(uid, workspaceRef.current, dataMutationSeqRef.current);
    }
    if (unsubDbRef.current) {
      unsubDbRef.current();
      unsubDbRef.current = null;
    }
    const localEnc = await loadLocalEncryptedEnvelope();
    if (localEnc) pendingVaultEnvelopeRef.current = localEnc;

    clearActiveVaultSession();
    await clearPersistedVaultSession();
    cloudReadyRef.current = false;
    setUndoStack([]);
    setAspectUndoStack([]);
    const emptySeed = createSeedWorkspace();
    workspaceRef.current = emptySeed;
    setWorkspace(emptySeed);
    setVaultNotice(null);
    setVaultStatus('LOCKED');
  }, [safeSyncWorkspaceToCloud]);

  const rotateVaultPassphrase = useCallback(
    async (currentPassphrase: string, newPassphrase: string) => {
      const currentUser = userRef.current;
      const scope = currentUser?.uid ?? 'local';
      const env = pendingVaultEnvelopeRef.current ?? (await loadLocalEncryptedEnvelope());
      if (env) {
        // Verify current passphrase first
        await unlockEncryptedEnvelope(env, currentPassphrase, currentUser?.uid);
      }
      const cleanWs = sanitizeForRtdb({
        ...workspaceRef.current,
        updatedAt: new Date().toISOString(),
      });
      const { envelope: nextEnv, session: nextSession } = await createEncryptedVault(
        cleanWs,
        newPassphrase,
        scope,
        cleanWs.updatedAt
      );
      setActiveVaultSession(nextSession);
      await persistVaultSession(nextSession);
      pendingVaultEnvelopeRef.current = nextEnv;
      if (currentUser && isFirebaseConfigured && navigator.onLine) {
        await saveFirebaseEncryptedEnvelopeDirect(currentUser.uid, nextEnv);
        lastWrittenUpdatedAtRef.current = cleanWs.updatedAt;
        lastRemoteUpdatedAtRef.current = cleanWs.updatedAt;
        markCloudSynced(currentUser.uid, cleanWs);
      }
      await purgeUnencryptedLocalArtifacts();
      workspaceRef.current = cleanWs;
      setWorkspace(cleanWs);
      await saveLocalWorkspace(cleanWs);
      await saveSyncBaseWorkspace(cleanWs);
      setSyncNotice('Contraseña maestra actualizada correctamente.');
    },
    [markCloudSynced]
  );

  // Automatic inactivity lock (48 hours) with persisted non-extractable session touch
  useEffect(() => {
    if (vaultStatus !== 'UNLOCKED' || !user || !getActiveVaultSession()) return;
    let lastActivityAt = Date.now();
    let lastTouchAt = lastActivityAt;

    const checkInactivity = () => {
      if (Date.now() - lastActivityAt >= VAULT_AUTO_LOCK_MS) {
        void lockVault();
      }
    };

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastActivityAt >= VAULT_AUTO_LOCK_MS) {
        void lockVault();
        return;
      }
      lastActivityAt = now;
      if (now - lastTouchAt >= VAULT_ACTIVITY_TOUCH_INTERVAL_MS) {
        lastTouchAt = now;
        void touchPersistedVaultSession(now);
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkInactivity();
      }
    };

    const intervalId = window.setInterval(checkInactivity, 5 * 60 * 1000);
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
    for (const ev of events) {
      window.addEventListener(ev, recordActivity, { passive: true });
    }
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      for (const ev of events) {
        window.removeEventListener(ev, recordActivity);
      }
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [vaultStatus, user, lockVault]);

  const signOutGoogle = useCallback(async () => {
    if (cloudWriteTimer.current) {
      window.clearTimeout(cloudWriteTimer.current);
      cloudWriteTimer.current = null;
    }
    pendingCloudUserRef.current = null;
    if (unsubDbRef.current) {
      unsubDbRef.current();
      unsubDbRef.current = null;
    }
    clearActiveVaultSession();
    await clearPersistedVaultSession();
    pendingVaultEnvelopeRef.current = null;
    pendingLegacyWorkspaceRef.current = null;
    cloudReadyRef.current = false;
    setUndoStack([]);
    setAspectUndoStack([]);
    await clearLocalWorkspace();
    const emptySeed = createSeedWorkspace();
    workspaceRef.current = emptySeed;
    setWorkspace(emptySeed);
    setVaultNotice(null);
    if (firebaseAuth) {
      await signOut(firebaseAuth);
    }
    setVaultStatus('UNLOCKED');
  }, []);

  const pushLocalToCloud = useCallback(async () => {
    if (!user || !isFirebaseConfigured) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSyncStatus('offline');
      return;
    }
    // Always use conflict-safe merge + atomic transaction instead of blind overwrite!
    await safeSyncWorkspaceToCloud(user.uid, workspaceRef.current, dataMutationSeqRef.current);
  }, [user, safeSyncWorkspaceToCloud]);

  const reconcileCloudNow = useCallback(async () => {
    if (!userRef.current || !isFirebaseConfigured) return;
    await reconcileWithCloud(userRef.current.uid);
  }, [reconcileWithCloud]);

  const resolveSyncConflict = useCallback(
    (conflictId: string, choice: 'LOCAL' | 'REMOTE') => {
      const target = syncConflicts.find((c) => c.id === conflictId);
      if (!target) return;
      commit((prev) => {
        const applyToBook = (b: ClassBook): ClassBook => {
          if (b.id !== target.bookId) return b;
          const k = cellKey(target.studentId, target.columnId);
          const nextCells = { ...b.cells };
          const chosenCell = choice === 'LOCAL' ? target.localCell : target.remoteCell;
          if (chosenCell) {
            nextCells[k] = chosenCell;
          } else {
            delete nextCells[k];
          }
          return recalculateBook({ ...b, cells: nextCells }, prev.rubrics);
        };
        return {
          ...prev,
          classes: prev.classes.map(applyToBook),
          templates: prev.templates.map(applyToBook),
        };
      }, true);
      setSyncConflicts((prev) => prev.filter((c) => c.id !== conflictId));
    },
    [syncConflicts, commit]
  );

  const dismissSyncConflicts = useCallback(() => {
    setSyncConflicts([]);
    setSyncNotice(null);
  }, []);

  const setActiveMode = useCallback(
    (mode: 'CLASS' | 'TEMPLATE') => {
      commit(
        (prev) => {
          const nextClassId = prev.activeClassId ?? prev.classes[0]?.id ?? null;
          let nextActiveTabByBook = prev.activeTabByBook;
          if (mode === 'CLASS' && prev.activeMode === 'TEMPLATE' && nextClassId) {
            const targetClass = prev.classes.find((c) => c.id === nextClassId);
            const targetTab = findFixedTabInBook(targetClass, resolveInitialGlobalTabKey(prev));
            if (targetTab) {
              nextActiveTabByBook = { ...prev.activeTabByBook, [nextClassId]: targetTab.id };
            }
          }
          return {
            ...prev,
            activeMode: mode,
            activeClassId: nextClassId,
            activeTemplateId: prev.activeTemplateId ?? prev.templates[0]?.id ?? null,
            activeTabByBook: nextActiveTabByBook,
          };
        },
        false
      );
    },
    [commit]
  );

  const selectClass = useCallback(
    (classId: string) => {
      commit((prev) => {
        const targetClass = prev.classes.find((c) => c.id === classId);
        const targetTab = findFixedTabInBook(targetClass, resolveInitialGlobalTabKey(prev));
        return {
          ...prev,
          activeMode: 'CLASS',
          activeClassId: classId,
          activeTabByBook: targetTab
            ? { ...prev.activeTabByBook, [classId]: targetTab.id }
            : prev.activeTabByBook,
        };
      }, false);
    },
    [commit]
  );

  const selectTemplate = useCallback(
    (templateId: string) => {
      commit((prev) => ({ ...prev, activeMode: 'TEMPLATE', activeTemplateId: templateId }), false);
    },
    [commit]
  );

  const selectTab = useCallback(
    (tabId: string) => {
      commit((prev) => {
        const bookId =
          prev.activeMode === 'TEMPLATE'
            ? (prev.activeTemplateId ?? prev.templates[0]?.id)
            : (prev.activeClassId ?? prev.classes[0]?.id);
        if (!bookId) return prev;
        return {
          ...prev,
          activeTabByBook: { ...prev.activeTabByBook, [bookId]: tabId },
        };
      }, false);
    },
    [commit]
  );

  const selectGlobalTab = useCallback(
    (key: FixedTabKey) => {
      commit((prev) => {
        const nextActiveTabByBook: Record<string, string> = { ...prev.activeTabByBook };
        for (const cls of prev.classes) {
          const targetTab = findFixedTabInBook(cls, key);
          if (targetTab) {
            nextActiveTabByBook[cls.id] = targetTab.id;
          }
        }
        return {
          ...prev,
          activeTabByBook: nextActiveTabByBook,
          settings: {
            ...prev.settings,
            globalTabKey: key,
          },
        };
      }, false);
    },
    [commit]
  );

  const updateSettings = useCallback(
    (patch: Partial<ViewSettings>) => {
      if (isAspectSettingsPatch(patch) && !aspectTxBeforeRef.current) {
        const before = captureAspectSnapshot(workspaceRef.current);
        commit((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }), false);
        const after = captureAspectSnapshot(workspaceRef.current);
        if (!aspectSnapshotsEqual(before, after)) {
          pushAspectUndo(before);
        }
        return;
      }
      commit((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }), false);
    },
    [commit, pushAspectUndo]
  );

  // One-time device migration: compact default cell grade font size (15 px -> 12.5 px)
  useEffect(() => {
    if (!hydrated || typeof window === 'undefined') return;
    const key = 'cuaderno_grade_font_default_v2';
    try {
      if (localStorage.getItem(key) === '1') return;
      localStorage.setItem(key, '1');
      if (workspaceRef.current.settings.gradeFontSize === 15) {
        commit(
          (prev) => ({
            ...prev,
            settings: { ...prev.settings, gradeFontSize: 12.5 },
          }),
          false
        );
      }
    } catch {
      // ignore storage errors
    }
  }, [hydrated, commit]);

const DEFAULT_GLOBAL_SUMMARY_ROWS: ColumnSummaryMetric[] = ['MEAN', 'PASS_PCT'];

function resolveGlobalSummaryRows(ws: GradebookWorkspace): ColumnSummaryMetric[] {
  if (ws.settings.globalSummaryRows) {
    return [...ws.settings.globalSummaryRows];
  }
  const currentId =
    ws.activeMode === 'TEMPLATE'
      ? (ws.activeTemplateId ?? ws.templates[0]?.id)
      : (ws.activeClassId ?? ws.classes[0]?.id);
  const active =
    ws.classes.find((c) => c.id === currentId) ??
    ws.templates.find((t) => t.id === currentId) ??
    ws.classes[0];
  return [...(active?.summaryRows ?? DEFAULT_GLOBAL_SUMMARY_ROWS)];
}

  const createBook = useCallback<GradebookContextValue['createBook']>(
    (kind, data) => {
      const isTpl = kind === 'TEMPLATE';
      const bookId = makeId(isTpl ? 'tpl' : 'cls');
      const tabId = makeId('tab');
      const colId = makeId('col');

      const initialCol: ColumnEntity = {
        id: colId,
        folderId: null,
        title: 'Actividad 1',
        color: '#DBEAFE',
        width: 80,
        orderIndex: 0,
        type: 'NUMERIC',
        headerOrientation: 'HORIZONTAL',
        minValue: 0,
        maxValue: 10,
        decimals: 2,
        passThreshold: 5,
        colorMode: 'CELL_BG',
      };

      const initialTabs: TabEntity[] = isTpl
        ? [
            {
              id: tabId,
              title: 'Evaluación Modelo',
              color: '#DBEAFE',
              orderIndex: 0,
              folders: [],
              columns: [initialCol],
            },
          ]
        : createDefaultFixedTabs(bookId, { initialEval1Columns: [initialCol] });

      const newBook: ClassBook = {
        id: bookId,
        name: data.name.trim() || (isTpl ? 'Nueva Plantilla' : 'Nueva Clase'),
        subject: data.subject.trim() || (isTpl ? 'Borrador reutilizable' : 'Asignatura'),
        school: !isTpl && data.school?.trim() ? data.school.trim() : undefined,
        tutor: !isTpl && data.tutor?.trim() ? data.tutor.trim() : undefined,
        year: data.year?.trim() || (isTpl ? 'Plantilla' : '2026-2027'),
        color: data.color || '#3B82F6',
        passThreshold: 5,
        sortMode: 'LAST_ASC',
        isTemplate: isTpl,
        students: isTpl
          ? [
              {
                id: makeId('st'),
                firstName: 'Alumno',
                lastName: 'Modelo 1',
                group: 'Modelo',
                tags: [],
                orderIndex: 0,
              },
            ]
          : [],
        tabs: initialTabs,
        cells: {},
      };

      commit((prev) => {
        const syncedNewBook: ClassBook = {
          ...newBook,
          summaryRows: resolveGlobalSummaryRows(prev),
        };
        const initialActiveTabId = isTpl
          ? tabId
          : (findFixedTabInBook(syncedNewBook, resolveInitialGlobalTabKey(prev))?.id ??
            syncedNewBook.tabs[0]?.id ??
            tabId);
        return {
          ...prev,
          activeMode: kind,
          activeClassId: isTpl ? prev.activeClassId : bookId,
          activeTemplateId: isTpl ? bookId : prev.activeTemplateId,
          activeTabByBook: { ...prev.activeTabByBook, [bookId]: initialActiveTabId },
          classes: isTpl ? prev.classes : [...prev.classes, syncedNewBook],
          templates: isTpl ? [...prev.templates, syncedNewBook] : prev.templates,
        };
      });
      return newBook;
    },
    [commit]
  );

  const updateBook = useCallback<GradebookContextValue['updateBook']>(
    (bookId, patch) => {
      if (isAspectBookPatch(patch)) {
        const before = !aspectTxBeforeRef.current ? captureAspectSnapshot(workspaceRef.current) : null;
        commit(
          (prev) => ({
            ...prev,
            classes: prev.classes.map((c) => (c.id === bookId ? { ...c, ...patch } : c)),
            templates: prev.templates.map((t) => (t.id === bookId ? { ...t, ...patch } : t)),
          }),
          false
        );
        if (before) {
          const after = captureAspectSnapshot(workspaceRef.current);
          if (!aspectSnapshotsEqual(before, after)) pushAspectUndo(before);
        }
        return;
      }
      commit((prev) => ({
        ...prev,
        classes: prev.classes.map((c) => (c.id === bookId ? { ...c, ...patch } : c)),
        templates: prev.templates.map((t) => (t.id === bookId ? { ...t, ...patch } : t)),
      }));
    },
    [commit, pushAspectUndo]
  );

  const deleteBook = useCallback<GradebookContextValue['deleteBook']>(
    (bookId) => {
      commit((prev) => {
        const isCls = prev.classes.some((c) => c.id === bookId);
        if (isCls) {
          if (prev.classes.length <= 1) return prev;
          const remaining = prev.classes.filter((c) => c.id !== bookId);
          return {
            ...prev,
            classes: remaining,
            activeClassId:
              prev.activeClassId === bookId ? (remaining[0]?.id ?? null) : prev.activeClassId,
          };
        }
        const remainingTpl = prev.templates.filter((t) => t.id !== bookId);
        return {
          ...prev,
          templates: remainingTpl,
          activeTemplateId:
            prev.activeTemplateId === bookId
              ? (remainingTpl[0]?.id ?? null)
              : prev.activeTemplateId,
          activeMode:
            prev.activeMode === 'TEMPLATE' && remainingTpl.length === 0 ? 'CLASS' : prev.activeMode,
        };
      });
    },
    [commit]
  );

  const instantiateTemplateAsClass = useCallback<
    GradebookContextValue['instantiateTemplateAsClass']
  >(
    (templateId, name, subject, color) => {
      const tpl = workspace.templates.find((t) => t.id === templateId);
      if (!tpl) return;
      const newCls = createClassBookFromTemplate(tpl, name, subject, color);
      commit((prev) => {
        const initialTabId =
          findFixedTabInBook(newCls, resolveInitialGlobalTabKey(prev))?.id ??
          newCls.tabs[0]?.id ??
          '';
        return {
          ...prev,
          activeMode: 'CLASS',
          activeClassId: newCls.id,
          activeTabByBook: { ...prev.activeTabByBook, [newCls.id]: initialTabId },
          classes: [...prev.classes, { ...newCls, summaryRows: resolveGlobalSummaryRows(prev) }],
        };
      });
    },
    [workspace.templates, commit]
  );

  const saveBookAsTemplate = useCallback<GradebookContextValue['saveBookAsTemplate']>(
    (sourceClassId, templateName) => {
      const src = workspace.classes.find((c) => c.id === sourceClassId);
      if (!src) return null;
      const tpl: ClassBook = {
        id: makeId('tpl'),
        name: templateName?.trim() || `Plantilla: ${src.name}`,
        subject: src.subject,
        year: 'Plantilla',
        color: src.color,
        passThreshold: src.passThreshold,
        sortMode: src.sortMode,
        isTemplate: true,
        students: [
          {
            id: makeId('st'),
            firstName: 'Alumno',
            lastName: 'Modelo 1',
            group: 'Modelo',
            tags: [],
            orderIndex: 0,
          },
        ],
        tabs: cloneTabsWithRemappedIds(src.tabs),
        cells: {},
      };
      commit((prev) => ({
        ...prev,
        activeMode: 'TEMPLATE',
        activeTemplateId: tpl.id,
        activeTabByBook: { ...prev.activeTabByBook, [tpl.id]: tpl.tabs[0]?.id ?? '' },
        templates: [...prev.templates, { ...tpl, summaryRows: resolveGlobalSummaryRows(prev) }],
      }));
      return tpl;
    },
    [workspace.classes, commit]
  );

  const applyTemplateTabsToClass = useCallback<GradebookContextValue['applyTemplateTabsToClass']>(
    (templateId, targetClassId) => {
      commit((prev) => {
        const tpl = prev.templates.find((t) => t.id === templateId);
        const target = prev.classes.find((c) => c.id === targetClassId);
        if (!tpl || !target) return prev;
        const clonedTabs = cloneTabsWithRemappedIds(tpl.tabs).map((t, i) => ({
          ...t,
          orderIndex: target.tabs.length + i,
        }));
        const nextBook = recalculateBook(
          { ...target, tabs: [...target.tabs, ...clonedTabs] },
          prev.rubrics
        );
        return {
          ...prev,
          activeMode: 'CLASS',
          activeClassId: targetClassId,
          activeTabByBook: {
            ...prev.activeTabByBook,
            [targetClassId]: clonedTabs[0]?.id ?? prev.activeTabByBook[targetClassId],
          },
          classes: prev.classes.map((c) => (c.id === targetClassId ? nextBook : c)),
        };
      });
    },
    [commit]
  );

  const copyColumnToTarget = useCallback<GradebookContextValue['copyColumnToTarget']>(
    (sourceBookId, columnId, targetClassId, targetTabId, options) => {
      commit((prev) => {
        const srcBook =
          prev.classes.find((c) => c.id === sourceBookId) ??
          prev.templates.find((t) => t.id === sourceBookId);
        const srcCol = srcBook?.tabs.flatMap((t) => t.columns).find((c) => c.id === columnId);
        if (!srcCol) return prev;

        const mode = options?.mode ?? 'ADD';
        const replaceId = mode === 'REPLACE' ? options?.replaceColumnId : undefined;

        const mutateBook = (book: ClassBook): ClassBook => {
          if (book.id !== targetClassId) return book;

          let nextCells = { ...book.cells };
          let createdColId: string | null = null;

          let nextTabs = book.tabs.map((tab) => {
            if (tab.id !== targetTabId) return tab;

            if (replaceId) {
              const oldCol = tab.columns.find((c) => c.id === replaceId);
              if (oldCol) {
                // Remove old column cells
                for (const k of Object.keys(nextCells)) {
                  if (k.endsWith(`::${replaceId}`)) delete nextCells[k];
                }
                const targetFolderId =
                  options?.targetFolderId !== undefined ? options.targetFolderId : oldCol.folderId;
                const clonedCol = cloneSingleColumn(srcCol, oldCol.orderIndex, targetFolderId);
                createdColId = clonedCol.id;

                const currentOrder = getCanonicalItemOrder(tab);
                const nextOrder =
                  targetFolderId === null
                    ? currentOrder.map((id) => (id === replaceId ? clonedCol.id : id))
                    : currentOrder.filter((id) => id !== replaceId);
                if (targetFolderId === null && !nextOrder.includes(clonedCol.id)) {
                  nextOrder.push(clonedCol.id);
                }

                const nextCols = tab.columns.map((c) => (c.id === replaceId ? clonedCol : c));
                return syncTabOrderIndices({ ...tab, columns: nextCols }, nextOrder);
              }
            }

            const targetFolderId = options?.targetFolderId ?? null;
            const clonedCol = cloneSingleColumn(srcCol, tab.columns.length, targetFolderId);
            createdColId = clonedCol.id;
            const currentOrder = getCanonicalItemOrder(tab);
            const nextOrder =
              targetFolderId === null ? [...currentOrder, clonedCol.id] : currentOrder;
            return syncTabOrderIndices(
              { ...tab, columns: [...tab.columns, clonedCol] },
              nextOrder
            );
          });

          // If a column was replaced, seamlessly remap any AVERAGE formulas referencing the old column
          if (replaceId && createdColId) {
            const newId = createdColId;
            nextTabs = nextTabs.map((tab) => ({
              ...tab,
              columns: tab.columns.map((c) => {
                if (!c.averageConfig?.sourceColumnIds.includes(replaceId)) return c;
                const nextWeights = { ...c.averageConfig.weights };
                if (nextWeights[replaceId] !== undefined) {
                  nextWeights[newId] = nextWeights[replaceId];
                  delete nextWeights[replaceId];
                }
                return {
                  ...c,
                  averageConfig: {
                    ...c.averageConfig,
                    sourceColumnIds: c.averageConfig.sourceColumnIds.map((id) =>
                      id === replaceId ? newId : id
                    ),
                    weights: nextWeights,
                  },
                };
              }),
            }));
          }

          return recalculateBook(
            pruneOrphanAverageSources({ ...book, tabs: nextTabs, cells: nextCells }).book,
            prev.rubrics
          );
        };

        return {
          ...prev,
          classes: prev.classes.map(mutateBook),
          templates: prev.templates.map(mutateBook),
        };
      });
    },
    [commit]
  );

  const copyColumnsToTargets = useCallback<GradebookContextValue['copyColumnsToTargets']>(
    (sourceBookId, targets) => {
      const nonEmptyTargets = targets.filter((t) => t.items.length > 0);
      if (nonEmptyTargets.length === 0) return;

      commit((prev) => {
        const srcBook =
          prev.classes.find((c) => c.id === sourceBookId) ??
          prev.templates.find((t) => t.id === sourceBookId);
        if (!srcBook) return prev;

        const srcColsMap = new Map(
          srcBook.tabs.flatMap((t) => t.columns).map((c) => [c.id, c] as const)
        );

        const targetsByBookId = new Map<string, typeof nonEmptyTargets>();
        for (const t of nonEmptyTargets) {
          const arr = targetsByBookId.get(t.targetClassId) ?? [];
          arr.push(t);
          targetsByBookId.set(t.targetClassId, arr);
        }

        const mutateBook = (book: ClassBook): ClassBook => {
          const bookTargets = targetsByBookId.get(book.id);
          if (!bookTargets || bookTargets.length === 0) return book;

          let nextCells = { ...book.cells };
          let nextTabs = book.tabs;
          const replacedIdMap = new Map<string, string>();

          for (const target of bookTargets) {
            const resolvedItems = target.items
              .map((item) => {
                const srcCol = srcColsMap.get(item.columnId);
                return srcCol ? { ...item, srcCol } : null;
              })
              .filter((x): x is NonNullable<typeof x> => x !== null);
            if (resolvedItems.length === 0) continue;

            const clonedBatch = cloneColumnBatch(
              resolvedItems.map((i) => i.srcCol),
              0,
              target.targetFolderId ?? null
            );

            nextTabs = nextTabs.map((tab) => {
              if (tab.id !== target.targetTabId) return tab;

              let nextCols = [...tab.columns];
              let nextOrder = getCanonicalItemOrder(tab);

              resolvedItems.forEach((item, idx) => {
                const clonedBase = clonedBatch[idx];
                const replaceId = item.mode === 'REPLACE' ? item.replaceColumnId : undefined;

                if (replaceId) {
                  const oldCol = nextCols.find((c) => c.id === replaceId);
                  if (oldCol) {
                    for (const k of Object.keys(nextCells)) {
                      if (k.endsWith(`::${replaceId}`)) delete nextCells[k];
                    }
                    const effectiveFolderId =
                      target.targetFolderId !== undefined
                        ? target.targetFolderId
                        : oldCol.folderId;
                    const clonedCol: ColumnEntity = {
                      ...clonedBase,
                      folderId: effectiveFolderId,
                      orderIndex: oldCol.orderIndex,
                    };
                    replacedIdMap.set(replaceId, clonedCol.id);

                    nextOrder =
                      effectiveFolderId === null
                        ? nextOrder.map((id) => (id === replaceId ? clonedCol.id : id))
                        : nextOrder.filter((id) => id !== replaceId);
                    if (effectiveFolderId === null && !nextOrder.includes(clonedCol.id)) {
                      nextOrder.push(clonedCol.id);
                    }
                    nextCols = nextCols.map((c) => (c.id === replaceId ? clonedCol : c));
                    return;
                  }
                }

                const effectiveFolderId = target.targetFolderId ?? null;
                const clonedCol: ColumnEntity = {
                  ...clonedBase,
                  folderId: effectiveFolderId,
                  orderIndex: nextCols.length,
                };
                nextCols.push(clonedCol);
                if (effectiveFolderId === null) {
                  nextOrder = [...nextOrder, clonedCol.id];
                }
              });

              return syncTabOrderIndices({ ...tab, columns: nextCols }, nextOrder);
            });
          }

          if (replacedIdMap.size > 0) {
            nextTabs = nextTabs.map((tab) => ({
              ...tab,
              columns: tab.columns.map((c) => {
                if (!c.averageConfig) return c;
                const needsRemap = c.averageConfig.sourceColumnIds.some((id) =>
                  replacedIdMap.has(id)
                );
                if (!needsRemap) return c;
                const nextWeights = { ...c.averageConfig.weights };
                for (const [oldId, newId] of replacedIdMap.entries()) {
                  if (nextWeights[oldId] !== undefined) {
                    nextWeights[newId] = nextWeights[oldId];
                    delete nextWeights[oldId];
                  }
                }
                return {
                  ...c,
                  averageConfig: {
                    ...c.averageConfig,
                    sourceColumnIds: c.averageConfig.sourceColumnIds.map(
                      (id) => replacedIdMap.get(id) ?? id
                    ),
                    weights: nextWeights,
                  },
                };
              }),
            }));
          }

          return recalculateBook(
            pruneOrphanAverageSources({ ...book, tabs: nextTabs, cells: nextCells }).book,
            prev.rubrics
          );
        };

        return {
          ...prev,
          classes: prev.classes.map(mutateBook),
          templates: prev.templates.map(mutateBook),
        };
      });
    },
    [commit]
  );

  const copyColumnsToTarget = useCallback<GradebookContextValue['copyColumnsToTarget']>(
    (sourceBookId, items, targetClassId, targetTabId, options) => {
      copyColumnsToTargets(sourceBookId, [
        {
          targetClassId,
          targetTabId,
          targetFolderId: options?.targetFolderId ?? null,
          items,
        },
      ]);
    },
    [copyColumnsToTargets]
  );

  const copyFolderToTarget = useCallback<GradebookContextValue['copyFolderToTarget']>(
    (sourceBookId, sourceTabId, folderId, targetClassId, targetTabId, options) => {
      commit((prev) => {
        const srcBook =
          prev.classes.find((c) => c.id === sourceBookId) ??
          prev.templates.find((t) => t.id === sourceBookId);
        const srcTab = srcBook?.tabs.find((t) => t.id === sourceTabId);
        const srcFolder = srcTab?.folders.find((f) => f.id === folderId);
        if (!srcTab || !srcFolder) return prev;

        const mode = options?.mode ?? 'ADD';
        const replaceId = mode === 'REPLACE' ? options?.replaceFolderId : undefined;

        const mutateBook = (book: ClassBook): ClassBook => {
          if (book.id !== targetClassId) return book;
          const nextCells = { ...book.cells };

          const nextTabs = book.tabs.map((tab) => {
            if (tab.id !== targetTabId) return tab;

            const currentOrder = getCanonicalItemOrder(tab);

            if (replaceId && tab.folders.some((f) => f.id === replaceId)) {
              const replaceParentId = getValidParentFolderId(tab, replaceId);
              const oldSubtreeFolderIds = new Set<string>([
                replaceId,
                ...getFolderDescendantIds(tab, replaceId),
              ]);
              const oldChildIds = new Set(
                tab.columns
                  .filter((c) => c.folderId && oldSubtreeFolderIds.has(c.folderId))
                  .map((c) => c.id)
              );
              for (const k of Object.keys(nextCells)) {
                const colPart = k.split('::')[1];
                if (colPart && (oldChildIds.has(colPart) || oldSubtreeFolderIds.has(colPart))) {
                  delete nextCells[k];
                }
              }

              const {
                rootFolder: clonedRoot,
                folders: clonedFolders,
                columns: clonedCols,
              } = cloneFolderSubtree(
                srcTab,
                srcFolder.id,
                tab.folders.length,
                tab.columns.length,
                replaceParentId
              );

              const remainingFolders = tab.folders.filter((f) => !oldSubtreeFolderIds.has(f.id));
              const remainingCols = tab.columns.filter(
                (c) => !c.folderId || !oldSubtreeFolderIds.has(c.folderId)
              );
              const nextOrder = replaceParentId
                ? currentOrder
                : currentOrder.map((id) => (id === replaceId ? clonedRoot.id : id));

              return syncTabOrderIndices(
                {
                  ...tab,
                  folders: [...remainingFolders, ...clonedFolders],
                  columns: [...remainingCols, ...clonedCols],
                },
                nextOrder
              );
            }

            const {
              rootFolder: clonedRoot,
              folders: clonedFolders,
              columns: clonedCols,
            } = cloneFolderSubtree(
              srcTab,
              srcFolder.id,
              tab.folders.length,
              tab.columns.length,
              null
            );
            const nextOrder = [...currentOrder, clonedRoot.id];

            return syncTabOrderIndices(
              {
                ...tab,
                folders: [...tab.folders, ...clonedFolders],
                columns: [...tab.columns, ...clonedCols],
              },
              nextOrder
            );
          });

          return recalculateBook(
            pruneOrphanAverageSources({ ...book, tabs: nextTabs, cells: nextCells }).book,
            prev.rubrics
          );
        };

        return {
          ...prev,
          classes: prev.classes.map(mutateBook),
          templates: prev.templates.map(mutateBook),
        };
      });
    },
    [commit]
  );

  const copyTabToTarget = useCallback<GradebookContextValue['copyTabToTarget']>(
    (sourceBookId, sourceTabId, targetClassId, options) => {
      commit((prev) => {
        const srcBook =
          prev.classes.find((c) => c.id === sourceBookId) ??
          prev.templates.find((t) => t.id === sourceBookId);
        const srcTab = srcBook?.tabs.find((t) => t.id === sourceTabId);
        if (!srcTab) return prev;

        const mode = options?.mode ?? 'ADD';
        const replaceId = mode === 'REPLACE' ? options?.replaceTabId : undefined;
        let replacementNewTabId: string | null = null;

        const mutateBook = (book: ClassBook): ClassBook => {
          if (book.id !== targetClassId) return book;
          const nextCells = { ...book.cells };

          if (replaceId) {
            const oldTab = book.tabs.find((t) => t.id === replaceId);
            if (oldTab) {
              const oldColIds = new Set(oldTab.columns.map((c) => c.id));
              for (const k of Object.keys(nextCells)) {
                const colPart = k.split('::')[1];
                if (colPart && oldColIds.has(colPart)) delete nextCells[k];
              }
              const clonedBase = cloneTabEntity(srcTab, oldTab.orderIndex);
              const cloned: TabEntity =
                !book.isTemplate && isFixedTab(oldTab, false)
                  ? {
                      ...clonedBase,
                      id: oldTab.id,
                      title: oldTab.title,
                      orderIndex: oldTab.orderIndex,
                      fixedKey: oldTab.fixedKey,
                    }
                  : clonedBase;
              replacementNewTabId = cloned.id;
              const nextTabs = book.tabs.map((t) => (t.id === replaceId ? cloned : t));
              return recalculateBook(
            pruneOrphanAverageSources({ ...book, tabs: nextTabs, cells: nextCells }).book,
            prev.rubrics
          );
            }
          }

          const cloned = cloneTabEntity(srcTab, book.tabs.length);
          return recalculateBook(
            { ...book, tabs: [...book.tabs, cloned], cells: nextCells },
            prev.rubrics
          );
        };

        const nextClasses = prev.classes.map(mutateBook);
        const nextTemplates = prev.templates.map(mutateBook);
        const nextActiveTabByBook = { ...prev.activeTabByBook };
        if (replaceId && replacementNewTabId && nextActiveTabByBook[targetClassId] === replaceId) {
          nextActiveTabByBook[targetClassId] = replacementNewTabId;
        }

        return {
          ...prev,
          activeTabByBook: nextActiveTabByBook,
          classes: nextClasses,
          templates: nextTemplates,
        };
      });
    },
    [commit]
  );

  // =====================================================================
  // Tabs CRUD & Drag Reordering
  // =====================================================================
  const addTab = useCallback<GradebookContextValue['addTab']>(
    (title, color) => {
      if (!activeBook) return null;
        const newTab: TabEntity = {
          id: makeId('tab'),
          title: title.trim() || `Pestaña ${activeBook.tabs.length + 1}`,
          color: color || '#DBEAFE',
          orderIndex: activeBook.isTemplate
            ? activeBook.tabs.length
            : Math.max(activeBook.tabs.length, FIXED_TABS.length),
          folders: [],
          columns: [
            {
              id: makeId('col'),
              folderId: null,
              title: 'Actividad 1',
              color: color || '#DBEAFE',
              width: 80,
              orderIndex: 0,
              type: 'NUMERIC',
              headerOrientation: 'HORIZONTAL',
              minValue: 0,
              maxValue: 10,
              decimals: 2,
              passThreshold: activeBook.passThreshold,
              colorMode: 'CELL_BG',
            },
          ],
        };

      mutateActiveBook((book) => ({
        ...book,
        tabs: [...book.tabs, newTab],
      }));
      selectTab(newTab.id);
      return newTab;
    },
    [activeBook, mutateActiveBook, selectTab]
  );

  const updateTab = useCallback<GradebookContextValue['updateTab']>(
    (tabId, patch) => {
      mutateActiveBook((book) => ({
        ...book,
        tabs: book.tabs.map((t) => {
          if (t.id !== tabId) return t;
          if (!book.isTemplate && isFixedTab(t, false)) {
            // Fixed tabs are non-editable (title, color, position & identity stay immutable;
            // only unlocking a previously locked legacy tab is permitted if explicitly passed)
            if (typeof patch.isLocked === 'boolean') {
              return { ...t, isLocked: patch.isLocked };
            }
            return t;
          }
          const { fixedKey: _ignoredFixedKey, ...safePatch } = patch;
          return { ...t, ...safePatch };
        }),
      }));
    },
    [mutateActiveBook]
  );

  const duplicateTab = useCallback<GradebookContextValue['duplicateTab']>(
    (tabId, includeGrades) => {
      if (!activeBook) return;
      const srcTab = activeBook.tabs.find((t) => t.id === tabId);
      if (!srcTab) return;
      const cloned = cloneTabEntity(srcTab, activeBook.tabs.length);
      cloned.title = `${srcTab.title} (Copia)`;

      mutateActiveBook((book, ws) => {
        const nextCells = { ...book.cells };
        if (includeGrades) {
          srcTab.columns.forEach((origCol, idx) => {
            const newCol = cloned.columns[idx];
            if (!newCol) return;
            for (const st of book.students) {
              const cell = book.cells[cellKey(st.id, origCol.id)];
              if (cell) {
                nextCells[cellKey(st.id, newCol.id)] = structuredClone(cell);
              }
            }
          });
        }
        return recalculateBook({ ...book, tabs: [...book.tabs, cloned], cells: nextCells }, ws.rubrics);
      });
      selectTab(cloned.id);
    },
    [activeBook, mutateActiveBook, selectTab]
  );

  const deleteTab = useCallback<GradebookContextValue['deleteTab']>(
    (tabId) => {
      mutateActiveBook((book, ws) => {
        if (book.tabs.length <= 1) return book;
        const target = book.tabs.find((t) => t.id === tabId);
        if (!target || (!book.isTemplate && isFixedTab(target, false))) return book;
        const remaining = book.tabs
          .filter((t) => t.id !== tabId)
          .sort((a, b) => a.orderIndex - b.orderIndex);
        const reindexed = book.isTemplate
          ? remaining.map((t, idx) => ({ ...t, orderIndex: idx }))
          : ensureFixedTabsForBook({ ...book, tabs: remaining }).tabs;
        const { book: pruned } = pruneOrphanAverageSources({ ...book, tabs: reindexed });
        return recalculateBook(pruned, ws.rubrics);
      });
    },
    [mutateActiveBook]
  );

  const reorderTabs = useCallback<GradebookContextValue['reorderTabs']>(
    (draggedTabId, targetTabId) => {
      if (draggedTabId === targetTabId) return;
      mutateActiveBook((book) => {
        const sorted = [...book.tabs].sort((a, b) => a.orderIndex - b.orderIndex);
        const from = sorted.findIndex((t) => t.id === draggedTabId);
        const to = sorted.findIndex((t) => t.id === targetTabId);
        if (from < 0 || to < 0) return book;
        if (
          !book.isTemplate &&
          (isFixedTab(sorted[from], false) || isFixedTab(sorted[to], false))
        ) {
          return book;
        }
        const [moved] = sorted.splice(from, 1);
        sorted.splice(to, 0, moved);
        return {
          ...book,
          tabs: sorted.map((t, idx) => ({
            ...t,
            orderIndex:
              !book.isTemplate && isFixedTab(t, false)
                ? (FIXED_TABS.find((f) => f.key === t.fixedKey)?.orderIndex ?? idx)
                : idx,
          })),
        };
      });
    },
    [mutateActiveBook]
  );

  // =====================================================================
  // Folders CRUD
  // =====================================================================
  const addFolder = useCallback<GradebookContextValue['addFolder']>(
    (title, color, parentFolderId = null) => {
      if (!activeTab) return null;
      const validParent =
        parentFolderId && activeTab.folders.some((f) => f.id === parentFolderId)
          ? parentFolderId
          : null;
      const maxExistingOrder = Math.max(
        ...activeTab.folders.map((f) => f.orderIndex),
        ...activeTab.columns.map((c) => c.orderIndex),
        -1
      );
      const fld: FolderEntity = {
        id: makeId('fld'),
        ...(validParent ? { parentFolderId: validParent } : {}),
        title: title.trim() || 'Nueva Carpeta',
        color: color || '#FFFFFF',
        width: 80,
        orderIndex: maxExistingOrder + 1,
        isCollapsed: false,
        summaryMode: 'ARITHMETIC_MEAN',
        ignoreEmpty: true,
        colorMode: 'CELL_BG',
      };
      mutateActiveBook((book, ws) => {
        const nextBook: ClassBook = {
          ...book,
          tabs: book.tabs.map((t) => {
            if (t.id !== activeTab.id) return t;
            const ancestorIds = validParent
              ? new Set<string>([validParent, ...getFolderAncestors(t, validParent).map((a) => a.id)])
              : new Set<string>();
            const expandedFolders =
              ancestorIds.size > 0
                ? t.folders.map((f) => (ancestorIds.has(f.id) ? { ...f, isCollapsed: false } : f))
                : t.folders;
            const currentOrder = getCanonicalItemOrder(t);
            const nextOrder = validParent ? currentOrder : [...currentOrder, fld.id];
            return syncTabOrderIndices(
              { ...t, folders: [...expandedFolders, fld] },
              nextOrder
            );
          }),
        };
        return recalculateBook(nextBook, ws.rubrics);
      });
      return fld;
    },
    [activeTab, mutateActiveBook]
  );

  const updateFolder = useCallback<GradebookContextValue['updateFolder']>(
    (tabId, folderId, patch) => {
      mutateActiveBook((book, ws) => {
        const nextBook: ClassBook = {
          ...book,
          tabs: book.tabs.map((t) => {
            if (t.id !== tabId) return t;
            const existing = t.folders.find((f) => f.id === folderId);
            if (!existing) return t;

            const prevParentId = getValidParentFolderId(t, folderId);
            let nextParentId = prevParentId;
            let parentChanged = false;

            if (patch.parentFolderId !== undefined) {
              const requested = patch.parentFolderId || null;
              if (
                requested === null ||
                (requested !== folderId &&
                  t.folders.some((f) => f.id === requested) &&
                  !isFolderDescendantOf(t, requested, folderId))
              ) {
                nextParentId = requested;
                parentChanged = nextParentId !== prevParentId;
              }
            }

            const maxExistingOrder = Math.max(
              ...t.folders.map((f) => f.orderIndex),
              ...t.columns.map((c) => c.orderIndex),
              -1
            );
            const ancestorIdsToExpand =
              parentChanged && nextParentId
                ? new Set<string>([
                    nextParentId,
                    ...getFolderAncestors(t, nextParentId).map((a) => a.id),
                  ])
                : new Set<string>();

            const nextFolders = t.folders.map((f) => {
              if (f.id === folderId) {
                const updated: FolderEntity = {
                  ...f,
                  ...patch,
                  ...(parentChanged ? { orderIndex: maxExistingOrder + 1 } : {}),
                };
                if (nextParentId) {
                  updated.parentFolderId = nextParentId;
                } else {
                  delete updated.parentFolderId;
                }
                return updated;
              }
              if (ancestorIdsToExpand.has(f.id)) {
                return { ...f, isCollapsed: false };
              }
              return f;
            });

            if (!parentChanged) {
              return { ...t, folders: nextFolders };
            }

            const currentOrder = getCanonicalItemOrder(t);
            let nextOrder = currentOrder.filter((id) => id !== folderId);
            if (nextParentId === null) {
              // Moving out to top level: insert right after former root ancestor so it stays nearby
              const prevAncestors = getFolderAncestors(t, folderId);
              const formerRootId = prevAncestors[0]?.id ?? prevParentId;
              const prevRootIdx = formerRootId ? nextOrder.indexOf(formerRootId) : -1;
              if (prevRootIdx >= 0) {
                nextOrder.splice(prevRootIdx + 1, 0, folderId);
              } else {
                nextOrder.push(folderId);
              }
            }
            return syncTabOrderIndices({ ...t, folders: nextFolders }, nextOrder);
          }),
        };
        return recalculateBook(nextBook, ws.rubrics);
      });
    },
    [mutateActiveBook]
  );

  const toggleFolderCollapse = useCallback<GradebookContextValue['toggleFolderCollapse']>(
    (tabId, folderId) => {
      mutateActiveBook(
        (book) => ({
          ...book,
          tabs: book.tabs.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  folders: t.folders.map((f) =>
                    f.id === folderId ? { ...f, isCollapsed: !f.isCollapsed } : f
                  ),
                }
              : t
          ),
        }),
        false
      );
    },
    [mutateActiveBook]
  );

  const deleteFolder = useCallback<GradebookContextValue['deleteFolder']>(
    (tabId, folderId) => {
      mutateActiveBook((book, ws) => {
        const suffix = `::${folderId}`;
        const nextCells = { ...book.cells };
        for (const k of Object.keys(nextCells)) {
          if (k.endsWith(suffix)) {
            delete nextCells[k];
          }
        }
        return recalculateBook(
          pruneOrphanAverageSources({
            ...book,
            cells: nextCells,
            tabs: book.tabs.map((t) => {
              if (t.id !== tabId) return t;
              const promotedParentId = getValidParentFolderId(t, folderId);
              const directChildren = getFolderDirectChildren(t, folderId);
              const directChildIds = directChildren.map((ch) =>
                ch.kind === 'COL' ? ch.col.id : ch.folder.id
              );
              const currentOrder = getCanonicalItemOrder(t);
              const nextOrder =
                promotedParentId === null
                  ? currentOrder.flatMap((id) => (id === folderId ? directChildIds : [id]))
                  : currentOrder;

              const nextFolders = t.folders
                .filter((f) => f.id !== folderId)
                .map((f) => {
                  if (getValidParentFolderId(t, f.id) !== folderId) return f;
                  const promoted = { ...f };
                  if (promotedParentId) {
                    promoted.parentFolderId = promotedParentId;
                  } else {
                    delete promoted.parentFolderId;
                  }
                  return promoted;
                });

              const nextCols = t.columns.map((c) =>
                c.folderId === folderId ? { ...c, folderId: promotedParentId } : c
              );

              return syncTabOrderIndices(
                {
                  ...t,
                  folders: nextFolders,
                  columns: nextCols,
                },
                nextOrder
              );
            }),
          }).book,
          ws.rubrics
        );
      });
    },
    [mutateActiveBook]
  );

  const stepFolder = useCallback<GradebookContextValue['stepFolder']>(
    (tabId, folderId, dir) => {
      mutateActiveBook((book) => ({
        ...book,
        tabs: book.tabs.map((t) =>
          t.id === tabId ? stepFolderHorizontally(t, folderId, dir) : t
        ),
      }));
    },
    [mutateActiveBook]
  );

  // =====================================================================
  // Columns CRUD, Resize & Drag Reorder
  // =====================================================================
  const addColumn = useCallback<GradebookContextValue['addColumn']>(
    (colData) => {
      if (!activeTab) return null;
      const newCol: ColumnEntity = {
        ...colData,
        id: makeId('col'),
        orderIndex: activeTab.columns.length,
      };
      mutateActiveBook((book, ws) => {
        const nextBook: ClassBook = {
          ...book,
          tabs: book.tabs.map((t) => {
            if (t.id !== activeTab.id) return t;
            const currentOrder = getCanonicalItemOrder(t);
            const nextOrder =
              newCol.folderId === null ? [...currentOrder, newCol.id] : currentOrder;
            return syncTabOrderIndices({ ...t, columns: [...t.columns, newCol] }, nextOrder);
          }),
        };
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
      return newCol;
    },
    [activeTab, mutateActiveBook]
  );

  const addQuickRecurringColumn = useCallback<GradebookContextValue['addQuickRecurringColumn']>(
    (kind, overrideFolderId) => {
      if (!activeBook || !activeTab || activeTab.isLocked) return null;
      const spec = buildQuickRecurringColumnPayload(activeTab, kind, {
        overrideFolderId,
        defaultColumnWidth: workspace.settings.defaultColumnWidth,
        passThreshold: activeBook.passThreshold ?? 5,
      });
      const newCol: ColumnEntity = {
        ...spec.payload,
        id: makeId('col'),
        orderIndex: activeTab.columns.length,
      };
      const expandSet = new Set(spec.ancestorFolderIdsToExpand);

      mutateActiveBook((book, ws) => {
        const nextBook: ClassBook = {
          ...book,
          tabs: book.tabs.map((t) => {
            if (t.id !== activeTab.id) return t;
            const nextFolders = t.folders.map((f) =>
              expandSet.has(f.id) ? { ...f, isCollapsed: false } : f
            );
            let nextColumns = [...t.columns, newCol];

            // For VISADO inside Convivencia, insert before modulator (+/- 0.5) columns so Visados stay grouped together
            if (spec.insertBeforeModulator && newCol.folderId) {
              const siblings = t.columns
                .filter((c) => c.folderId === newCol.folderId)
                .sort((a, b) => a.orderIndex - b.orderIndex);
              const firstModIdx = siblings.findIndex((c) => isBaseModulatorDeltaColumn(c));
              if (firstModIdx >= 0) {
                const orderedSiblings = [
                  ...siblings.slice(0, firstModIdx),
                  newCol,
                  ...siblings.slice(firstModIdx),
                ];
                const orderRank = new Map(orderedSiblings.map((c, idx) => [c.id, idx]));
                nextColumns = nextColumns.map((c) =>
                  orderRank.has(c.id) ? { ...c, orderIndex: orderRank.get(c.id)! } : c
                );
              }
            }

            const currentOrder = getCanonicalItemOrder(t);
            const nextOrder =
              newCol.folderId === null ? [...currentOrder, newCol.id] : currentOrder;
            return syncTabOrderIndices(
              { ...t, folders: nextFolders, columns: nextColumns },
              nextOrder
            );
          }),
        };
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
      return newCol;
    },
    [activeBook, activeTab, workspace.settings.defaultColumnWidth, mutateActiveBook]
  );

  const updateColumn = useCallback<GradebookContextValue['updateColumn']>(
    (columnId, patch, bookId) => {
      mutateBookById(bookId, (book, ws) => {
        const nextBook: ClassBook = {
          ...book,
          tabs: book.tabs.map((t) => {
            const existing = t.columns.find((c) => c.id === columnId);
            if (!existing) return t;
            const updatedCols = t.columns.map((c) =>
              c.id === columnId ? { ...c, ...patch } : c
            );
            if (patch.folderId === undefined || patch.folderId === existing.folderId) {
              return { ...t, columns: updatedCols };
            }
            const currentOrder = getCanonicalItemOrder(t);
            let nextOrder = currentOrder.filter((id) => id !== columnId);
            if (patch.folderId === null) {
              // Moving out of folder -> insert right after former folder so it stays nearby
              const prevFolderIdx = existing.folderId ? nextOrder.indexOf(existing.folderId) : -1;
              if (prevFolderIdx >= 0) {
                nextOrder.splice(prevFolderIdx + 1, 0, columnId);
              } else {
                nextOrder.push(columnId);
              }
            }
            return syncTabOrderIndices({ ...t, columns: updatedCols }, nextOrder);
          }),
        };
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
    },
    [mutateBookById]
  );

  const deleteColumn = useCallback<GradebookContextValue['deleteColumn']>(
    (columnId) => {
      mutateActiveBook((book, ws) => {
        const nextCells = { ...book.cells };
        for (const k of Object.keys(nextCells)) {
          if (k.endsWith(`::${columnId}`)) delete nextCells[k];
        }
        const nextBook: ClassBook = {
          ...book,
          cells: nextCells,
          tabs: book.tabs.map((t) => {
            if (!t.columns.some((c) => c.id === columnId)) return t;
            const nextOrder = getCanonicalItemOrder(t).filter((id) => id !== columnId);
            return syncTabOrderIndices(
              { ...t, columns: t.columns.filter((c) => c.id !== columnId) },
              nextOrder
            );
          }),
        };
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
    },
    [mutateActiveBook]
  );

  const duplicateColumn = useCallback<GradebookContextValue['duplicateColumn']>(
    (columnId, includeGrades) => {
      mutateActiveBook((book, ws) => {
        const tab = book.tabs.find((t) => t.columns.some((c) => c.id === columnId));
        const src = tab?.columns.find((c) => c.id === columnId);
        if (!tab || !src) return book;

        const copy = cloneSingleColumn(src, tab.columns.length, src.folderId);
        copy.title = `${src.title} (Copia)`;
        const nextCells = { ...book.cells };
        if (includeGrades) {
          for (const st of book.students) {
            const c = book.cells[cellKey(st.id, src.id)];
            if (c) nextCells[cellKey(st.id, copy.id)] = structuredClone(c);
          }
        }
        const nextBook: ClassBook = {
          ...book,
          cells: nextCells,
          tabs: book.tabs.map((t) => {
            if (t.id !== tab.id) return t;
            const currentOrder = getCanonicalItemOrder(t);
            const nextOrder = [...currentOrder];
            if (copy.folderId === null) {
              const srcIdx = nextOrder.indexOf(src.id);
              if (srcIdx >= 0) nextOrder.splice(srcIdx + 1, 0, copy.id);
              else nextOrder.push(copy.id);
            }
            return syncTabOrderIndices({ ...t, columns: [...t.columns, copy] }, nextOrder);
          }),
        };
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
    },
    [mutateActiveBook]
  );

  const resizeColumn = useCallback<GradebookContextValue['resizeColumn']>(
    (columnId, width) => {
      const before = !aspectTxBeforeRef.current ? captureAspectSnapshot(workspaceRef.current) : null;
      mutateActiveBook(
        (book) => ({
          ...book,
          tabs: book.tabs.map((t) => ({
            ...t,
            columns: t.columns.map((c) => {
              if (c.id !== columnId) return c;
              const minW = c.type === 'TEXT' ? MIN_TEXT_COLUMN_WIDTH : 36;
              const maxW = c.type === 'TEXT' ? MAX_TEXT_COLUMN_WIDTH : 360;
              return { ...c, width: Math.max(minW, Math.min(maxW, Math.round(width))) };
            }),
          })),
        }),
        false
      );
      if (before) {
        const after = captureAspectSnapshot(workspaceRef.current);
        if (!aspectSnapshotsEqual(before, after)) pushAspectUndo(before);
      }
    },
    [mutateActiveBook, pushAspectUndo]
  );

  const resizeFolder = useCallback<GradebookContextValue['resizeFolder']>(
    (tabId, folderId, width) => {
      const clamped = Math.max(38, Math.min(280, Math.round(width)));
      const before = !aspectTxBeforeRef.current ? captureAspectSnapshot(workspaceRef.current) : null;
      mutateActiveBook(
        (book) => ({
          ...book,
          tabs: book.tabs.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  folders: t.folders.map((f) =>
                    f.id === folderId ? { ...f, width: clamped } : f
                  ),
                }
              : t
          ),
        }),
        false
      );
      if (before) {
        const after = captureAspectSnapshot(workspaceRef.current);
        if (!aspectSnapshotsEqual(before, after)) pushAspectUndo(before);
      }
    },
    [mutateActiveBook, pushAspectUndo]
  );

  // =====================================================================
  // Bottom Summary Rows (global across all classes, templates, and tabs)
  // =====================================================================
  const addSummaryRow = useCallback<GradebookContextValue['addSummaryRow']>(
    (metric) => {
      commit((prev) => {
        const current = resolveGlobalSummaryRows(prev);
        if (current.length >= 25) return prev;
        const nextRows = [...current, metric];
        return {
          ...prev,
          settings: { ...prev.settings, globalSummaryRows: nextRows },
          classes: prev.classes.map((b) => ({ ...b, summaryRows: nextRows })),
          templates: prev.templates.map((b) => ({ ...b, summaryRows: nextRows })),
        };
      });
    },
    [commit]
  );

  const updateGlobalSummaryRow = useCallback<GradebookContextValue['updateGlobalSummaryRow']>(
    (rowIndex, metric, clearColumnOverrides = false) => {
      commit((prev) => {
        const current = resolveGlobalSummaryRows(prev);
        if (rowIndex < 0 || rowIndex >= 25) return prev;
        while (current.length <= rowIndex) current.push('NONE');
        current[rowIndex] = metric;

        const applyBookSummaryUpdate = (book: ClassBook): ClassBook => {
          const nextTabs = clearColumnOverrides
            ? book.tabs.map((t) => ({
                ...t,
                columns: t.columns.map((c) => {
                  if (!c.summaryRowOverrides || !(rowIndex in c.summaryRowOverrides)) return c;
                  const copy = { ...c.summaryRowOverrides };
                  delete copy[rowIndex];
                  return { ...c, summaryRowOverrides: copy };
                }),
                folders: t.folders.map((f) => {
                  if (!f.summaryRowOverrides || !(rowIndex in f.summaryRowOverrides)) return f;
                  const copy = { ...f.summaryRowOverrides };
                  delete copy[rowIndex];
                  return { ...f, summaryRowOverrides: copy };
                }),
              }))
            : book.tabs;

          return {
            ...book,
            summaryRows: current,
            tabs: nextTabs,
          };
        };

        return {
          ...prev,
          settings: { ...prev.settings, globalSummaryRows: current },
          classes: prev.classes.map(applyBookSummaryUpdate),
          templates: prev.templates.map(applyBookSummaryUpdate),
        };
      });
    },
    [commit]
  );

  const removeSummaryRow = useCallback<GradebookContextValue['removeSummaryRow']>(
    (rowIndex) => {
      commit((prev) => {
        const current = resolveGlobalSummaryRows(prev);
        if (rowIndex < 0 || rowIndex >= current.length) return prev;
        current.splice(rowIndex, 1);

        const shiftOverrides = (
          overrides?: Record<number, ColumnSummaryMetric>
        ): Record<number, ColumnSummaryMetric> | undefined => {
          if (!overrides) return undefined;
          const next: Record<number, ColumnSummaryMetric> = {};
          for (const [kStr, val] of Object.entries(overrides)) {
            const k = Number(kStr);
            if (k < rowIndex) next[k] = val;
            else if (k > rowIndex) next[k - 1] = val;
          }
          return Object.keys(next).length > 0 ? next : undefined;
        };

        const applyBookSummaryRemoval = (book: ClassBook): ClassBook => ({
          ...book,
          summaryRows: current,
          tabs: book.tabs.map((t) => ({
            ...t,
            columns: t.columns.map((c) => ({
              ...c,
              summaryRowOverrides: shiftOverrides(c.summaryRowOverrides),
            })),
            folders: t.folders.map((f) => ({
              ...f,
              summaryRowOverrides: shiftOverrides(f.summaryRowOverrides),
            })),
          })),
        });

        return {
          ...prev,
          settings: { ...prev.settings, globalSummaryRows: current },
          classes: prev.classes.map(applyBookSummaryRemoval),
          templates: prev.templates.map(applyBookSummaryRemoval),
        };
      });
    },
    [commit]
  );

  const setColumnSummaryOverride = useCallback<GradebookContextValue['setColumnSummaryOverride']>(
    (target, rowIndex, metric) => {
      mutateActiveBook((book) => {
        const applyOverride = (
          prev?: Record<number, ColumnSummaryMetric>
        ): Record<number, ColumnSummaryMetric> | undefined => {
          const next = { ...(prev ?? {}) };
          if (metric === null) {
            delete next[rowIndex];
          } else {
            next[rowIndex] = metric;
          }
          return Object.keys(next).length > 0 ? next : undefined;
        };

        return {
          ...book,
          tabs: book.tabs.map((t) => {
            if (target.kind === 'COL') {
              return {
                ...t,
                columns: t.columns.map((c) =>
                  c.id === target.id
                    ? { ...c, summaryRowOverrides: applyOverride(c.summaryRowOverrides) }
                    : c
                ),
              };
            }
            if (t.id !== target.tabId) return t;
            return {
              ...t,
              folders: t.folders.map((f) =>
                f.id === target.id
                  ? { ...f, summaryRowOverrides: applyOverride(f.summaryRowOverrides) }
                  : f
              ),
            };
          }),
        };
      });
    },
    [mutateActiveBook]
  );

  const applyUniformColumnWidth = useCallback<GradebookContextValue['applyUniformColumnWidth']>(
    (width, scope = 'TAB') => {
      const clamped = Math.max(36, Math.min(360, Math.round(width)));
      const tabId = activeTab?.id;
      const before = !aspectTxBeforeRef.current ? captureAspectSnapshot(workspaceRef.current) : null;
      commit((prev) => {
        const targetBookId =
          prev.activeMode === 'TEMPLATE'
            ? (prev.activeTemplateId ?? prev.templates[0]?.id)
            : (prev.activeClassId ?? prev.classes[0]?.id);
        const updateBookCols = (book: ClassBook): ClassBook => {
          if (scope !== 'ALL' && book.id !== targetBookId) return book;
          return {
            ...book,
            tabs: book.tabs.map((t) =>
              scope === 'ALL' || scope === 'BOOK' || t.id === tabId
                ? {
                    ...t,
                    columns: t.columns.map((c) =>
                      c.type === 'TEXT' ? c : { ...c, width: clamped }
                    ),
                  }
                : t
            ),
          };
        };
        return {
          ...prev,
          settings: { ...prev.settings, defaultColumnWidth: clamped },
          classes: prev.classes.map(updateBookCols),
          templates: prev.templates.map(updateBookCols),
        };
      }, false);
      if (before) {
        const after = captureAspectSnapshot(workspaceRef.current);
        if (!aspectSnapshotsEqual(before, after)) pushAspectUndo(before);
      }
    },
    [activeTab?.id, commit, pushAspectUndo]
  );

  const applyUniformFolderWidth = useCallback<GradebookContextValue['applyUniformFolderWidth']>(
    (width, scope = 'TAB') => {
      const clamped = Math.max(38, Math.min(280, Math.round(width)));
      const tabId = activeTab?.id;
      const before = !aspectTxBeforeRef.current ? captureAspectSnapshot(workspaceRef.current) : null;
      commit((prev) => {
        const targetBookId =
          prev.activeMode === 'TEMPLATE'
            ? (prev.activeTemplateId ?? prev.templates[0]?.id)
            : (prev.activeClassId ?? prev.classes[0]?.id);
        const updateBookFolders = (book: ClassBook): ClassBook =>
          book.id !== targetBookId
            ? book
            : {
                ...book,
                tabs: book.tabs.map((t) =>
                  scope === 'BOOK' || t.id === tabId
                    ? { ...t, folders: t.folders.map((f) => ({ ...f, width: clamped })) }
                    : t
                ),
              };
        return {
          ...prev,
          settings: { ...prev.settings, defaultFolderWidth: clamped },
          classes: prev.classes.map(updateBookFolders),
          templates: prev.templates.map(updateBookFolders),
        };
      }, false);
      if (before) {
        const after = captureAspectSnapshot(workspaceRef.current);
        if (!aspectSnapshotsEqual(before, after)) pushAspectUndo(before);
      }
    },
    [activeTab?.id, commit, pushAspectUndo]
  );

  // =====================================================================
  // Per-Group Bottom Summary Rows (configuring one configures ALL groups)
  // =====================================================================
  const addGroupSummaryRow = useCallback<GradebookContextValue['addGroupSummaryRow']>(
    (metric) => {
      mutateActiveBook((book) => {
        const current = book.groupSummaryRows ?? (['MEAN'] as ColumnSummaryMetric[]);
        if (current.length >= 25) return book;
        return {
          ...book,
          groupSummaryRows: [...current, metric],
        };
      });
    },
    [mutateActiveBook]
  );

  const updateGlobalGroupSummaryRow = useCallback<
    GradebookContextValue['updateGlobalGroupSummaryRow']
  >(
    (rowIndex, metric, clearColumnOverrides = false) => {
      mutateActiveBook((book) => {
        const current = [...(book.groupSummaryRows ?? (['MEAN'] as ColumnSummaryMetric[]))];
        if (rowIndex < 0 || rowIndex >= 25) return book;
        while (current.length <= rowIndex) current.push('NONE');
        current[rowIndex] = metric;

        const nextTabs = clearColumnOverrides
          ? book.tabs.map((t) => ({
              ...t,
              columns: t.columns.map((c) => {
                if (!c.groupSummaryRowOverrides || !(rowIndex in c.groupSummaryRowOverrides))
                  return c;
                const copy = { ...c.groupSummaryRowOverrides };
                delete copy[rowIndex];
                return { ...c, groupSummaryRowOverrides: copy };
              }),
              folders: t.folders.map((f) => {
                if (!f.groupSummaryRowOverrides || !(rowIndex in f.groupSummaryRowOverrides))
                  return f;
                const copy = { ...f.groupSummaryRowOverrides };
                delete copy[rowIndex];
                return { ...f, groupSummaryRowOverrides: copy };
              }),
            }))
          : book.tabs;

        return {
          ...book,
          groupSummaryRows: current,
          tabs: nextTabs,
        };
      });
    },
    [mutateActiveBook]
  );

  const removeGroupSummaryRow = useCallback<GradebookContextValue['removeGroupSummaryRow']>(
    (rowIndex) => {
      mutateActiveBook((book) => {
        const current = [...(book.groupSummaryRows ?? (['MEAN'] as ColumnSummaryMetric[]))];
        if (rowIndex < 0 || rowIndex >= current.length) return book;
        current.splice(rowIndex, 1);

        const shiftOverrides = (
          overrides?: Record<number, ColumnSummaryMetric>
        ): Record<number, ColumnSummaryMetric> | undefined => {
          if (!overrides) return undefined;
          const next: Record<number, ColumnSummaryMetric> = {};
          for (const [kStr, val] of Object.entries(overrides)) {
            const k = Number(kStr);
            if (k < rowIndex) next[k] = val;
            else if (k > rowIndex) next[k - 1] = val;
          }
          return Object.keys(next).length > 0 ? next : undefined;
        };

        return {
          ...book,
          groupSummaryRows: current,
          tabs: book.tabs.map((t) => ({
            ...t,
            columns: t.columns.map((c) => ({
              ...c,
              groupSummaryRowOverrides: shiftOverrides(c.groupSummaryRowOverrides),
            })),
            folders: t.folders.map((f) => ({
              ...f,
              groupSummaryRowOverrides: shiftOverrides(f.groupSummaryRowOverrides),
            })),
          })),
        };
      });
    },
    [mutateActiveBook]
  );

  const setColumnGroupSummaryOverride = useCallback<
    GradebookContextValue['setColumnGroupSummaryOverride']
  >(
    (target, rowIndex, metric) => {
      mutateActiveBook((book) => {
        const applyOverride = (
          prev?: Record<number, ColumnSummaryMetric>
        ): Record<number, ColumnSummaryMetric> | undefined => {
          const next = { ...(prev ?? {}) };
          if (metric === null) {
            delete next[rowIndex];
          } else {
            next[rowIndex] = metric;
          }
          return Object.keys(next).length > 0 ? next : undefined;
        };

        return {
          ...book,
          tabs: book.tabs.map((t) => {
            if (target.kind === 'COL') {
              return {
                ...t,
                columns: t.columns.map((c) =>
                  c.id === target.id
                    ? { ...c, groupSummaryRowOverrides: applyOverride(c.groupSummaryRowOverrides) }
                    : c
                ),
              };
            }
            if (t.id !== target.tabId) return t;
            return {
              ...t,
              folders: t.folders.map((f) =>
                f.id === target.id
                  ? { ...f, groupSummaryRowOverrides: applyOverride(f.groupSummaryRowOverrides) }
                  : f
              ),
            };
          }),
        };
      });
    },
    [mutateActiveBook]
  );

  const moveItemInActiveTab = useCallback<GradebookContextValue['moveItemInActiveTab']>(
    (drag, target) => {
      if (!activeTab) return;
      mutateActiveBook((book) => ({
        ...book,
        tabs: book.tabs.map((t) => (t.id === activeTab.id ? moveItemInTab(t, drag, target) : t)),
      }));
    },
    [activeTab, mutateActiveBook]
  );

  const stepColumn = useCallback<GradebookContextValue['stepColumn']>(
    (columnId, dir) => {
      mutateActiveBook((book) => ({
        ...book,
        tabs: book.tabs.map((t) =>
          t.columns.some((c) => c.id === columnId) ? stepColumnHorizontally(t, columnId, dir) : t
        ),
      }));
    },
    [mutateActiveBook]
  );

  const reorderColumn = useCallback<GradebookContextValue['reorderColumn']>(
    (draggedColId, targetColId, targetFolderId) => {
      if (draggedColId === targetColId) return;
      mutateActiveBook((book) => ({
        ...book,
        tabs: book.tabs.map((t) => {
          if (!t.columns.some((c) => c.id === draggedColId)) return t;
          if (targetFolderId !== undefined && targetFolderId !== null) {
            return moveItemInTab(
              t,
              { kind: 'COL', id: draggedColId },
              { kind: 'COL', id: targetColId }
            );
          }
          return moveItemInTab(
            t,
            { kind: 'COL', id: draggedColId },
            { kind: 'COL', id: targetColId }
          );
        }),
      }));
    },
    [mutateActiveBook]
  );

  const moveColumnToFolder = useCallback<GradebookContextValue['moveColumnToFolder']>(
    (columnId, folderId) => {
      mutateActiveBook((book) => ({
        ...book,
        tabs: book.tabs.map((t) => {
          const existing = t.columns.find((c) => c.id === columnId);
          if (!existing) return t;
          if (folderId === null) {
            const currentOrder = getCanonicalItemOrder(t).filter((id) => id !== columnId);
            const prevIdx = existing.folderId ? currentOrder.indexOf(existing.folderId) : -1;
            if (prevIdx >= 0) currentOrder.splice(prevIdx + 1, 0, columnId);
            else currentOrder.push(columnId);
            return syncTabOrderIndices(
              {
                ...t,
                columns: t.columns.map((c) => (c.id === columnId ? { ...c, folderId: null } : c)),
              },
              currentOrder
            );
          }
          return moveItemInTab(
            t,
            { kind: 'COL', id: columnId },
            { kind: 'FOLDER', id: folderId, position: 'INSIDE' }
          );
        }),
      }));
    },
    [mutateActiveBook]
  );

  const moveColumnsToTab = useCallback<GradebookContextValue['moveColumnsToTab']>(
    (columnIds, targetTabId, targetFolderId = null) => {
      if (columnIds.length === 0) return;
      mutateActiveBook((book, ws) => {
        const targetTab = book.tabs.find((t) => t.id === targetTabId);
        if (!targetTab) return book;
        const effectiveFolderId =
          targetFolderId && targetTab.folders.some((f) => f.id === targetFolderId)
            ? targetFolderId
            : null;

        const idSet = new Set(columnIds);
        const movingCols: ColumnEntity[] = [];
        for (const tab of book.tabs) {
          if (tab.id === targetTabId) continue;
          const ordered = [...tab.columns].sort((a, b) => a.orderIndex - b.orderIndex);
          for (const col of ordered) {
            if (idSet.has(col.id)) movingCols.push(col);
          }
        }
        if (movingCols.length === 0) return book;
        const movingIdSet = new Set(movingCols.map((c) => c.id));

        const nextTabs = book.tabs.map((t) => {
          if (t.id === targetTabId) {
            const addedCols = movingCols.map((col, idx) => ({
              ...col,
              folderId: effectiveFolderId,
              orderIndex: t.columns.length + idx,
            }));
            const currentOrder = getCanonicalItemOrder(t);
            const nextOrder =
              effectiveFolderId === null
                ? [...currentOrder, ...addedCols.map((c) => c.id)]
                : currentOrder;
            return syncTabOrderIndices({ ...t, columns: [...t.columns, ...addedCols] }, nextOrder);
          }
          if (t.columns.some((c) => movingIdSet.has(c.id))) {
            const nextOrder = getCanonicalItemOrder(t).filter((id) => !movingIdSet.has(id));
            return syncTabOrderIndices(
              { ...t, columns: t.columns.filter((c) => !movingIdSet.has(c.id)) },
              nextOrder
            );
          }
          return t;
        });

        return recalculateBook({ ...book, tabs: nextTabs }, ws.rubrics);
      });
    },
    [mutateActiveBook]
  );

  const moveColumnToTab = useCallback<GradebookContextValue['moveColumnToTab']>(
    (columnId, targetTabId, targetFolderId = null) => {
      moveColumnsToTab([columnId], targetTabId, targetFolderId);
    },
    [moveColumnsToTab]
  );

  // =====================================================================
  // Students CRUD & Reorder
  // =====================================================================
  const addStudent = useCallback<GradebookContextValue['addStudent']>(
    (data) => {
      if (!activeBook) return null;
      const st: StudentEntity = {
        ...data,
        id: makeId('st'),
        orderIndex: activeBook.students.length,
      };
      mutateActiveBook((book, ws) => {
        let nextBook: ClassBook = { ...book, students: [...book.students, st] };
        const cleanGroup = st.group?.trim();
        if (cleanGroup && book.groupCategories && book.groupCategories.length > 0) {
          const { categories } = ensureGroupCategories(book);
          const defaultCat = categories[0];
          const hasGroup = defaultCat.groups.some(
            (g) => g.name.trim().toLowerCase() === cleanGroup.toLowerCase()
          );
          const nextCatGroups = hasGroup
            ? defaultCat.groups
            : [
                ...defaultCat.groups,
                {
                  id: makeId('grp'),
                  name: cleanGroup,
                  color: getGroupDefaultColor(cleanGroup),
                  orderIndex: defaultCat.groups.length,
                },
              ];
          const updatedCat: GroupCategoryDef = {
            ...defaultCat,
            groups: nextCatGroups,
            assignments: { ...defaultCat.assignments, [st.id]: cleanGroup },
          };
          nextBook = {
            ...nextBook,
            groups: nextCatGroups,
            groupCategories: [updatedCat, ...categories.slice(1)],
          };
        }
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
      return st;
    },
    [activeBook, mutateActiveBook]
  );

  const bulkImportStudents = useCallback<GradebookContextValue['bulkImportStudents']>(
    (incoming, mode) => {
      if (!activeBook || incoming.length === 0) return;
      mutateActiveBook((book, ws) => {
        let nextStudents: StudentEntity[];
        let addedStudents: StudentEntity[];
        if (mode === 'REPLACE') {
          addedStudents = incoming.map((s, idx) => ({
            id: makeId('st'),
            firstName: s.firstName,
            lastName: s.lastName,
            group: s.group,
            tags: [],
            orderIndex: idx,
          }));
          nextStudents = addedStudents;
        } else {
          const startIndex = book.students.length;
          addedStudents = incoming.map((s, idx) => ({
            id: makeId('st'),
            firstName: s.firstName,
            lastName: s.lastName,
            group: s.group,
            tags: [],
            orderIndex: startIndex + idx,
          }));
          nextStudents = [...book.students, ...addedStudents];
        }

        let nextBook: ClassBook = { ...book, students: nextStudents };
        if (book.groupCategories && book.groupCategories.length > 0) {
          const { categories } = ensureGroupCategories(book);
          const validIds = new Set(nextStudents.map((s) => s.id));
          const updatedCategories = categories.map((cat, idx) => {
            const cleanedAssignments: Record<string, string> = {};
            for (const [sid, grp] of Object.entries(cat.assignments)) {
              if (validIds.has(sid)) cleanedAssignments[sid] = grp;
            }
            if (idx !== 0) {
              return { ...cat, assignments: cleanedAssignments };
            }
            const nextGroups = [...cat.groups];
            for (const st of addedStudents) {
              const cleanGroup = st.group?.trim();
              if (!cleanGroup) continue;
              cleanedAssignments[st.id] = cleanGroup;
              if (
                !nextGroups.some((g) => g.name.trim().toLowerCase() === cleanGroup.toLowerCase())
              ) {
                nextGroups.push({
                  id: makeId('grp'),
                  name: cleanGroup,
                  color: getGroupDefaultColor(cleanGroup),
                  orderIndex: nextGroups.length,
                });
              }
            }
            return { ...cat, groups: nextGroups, assignments: cleanedAssignments };
          });
          nextBook = {
            ...nextBook,
            groups: updatedCategories[0]?.groups,
            groupCategories: updatedCategories,
          };
        }
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
    },
    [activeBook, mutateActiveBook]
  );

  const updateStudent = useCallback<GradebookContextValue['updateStudent']>(
    (studentId, patch) => {
      mutateActiveBook((book) => {
        const nextStudents = book.students.map((s) =>
          s.id === studentId ? { ...s, ...patch } : s
        );
        if ('group' in patch && book.groupCategories && book.groupCategories.length > 0) {
          const { categories, activeCategory } = ensureGroupCategories(book);
          const nextAssignments = { ...activeCategory.assignments };
          const cleanGrp = patch.group?.trim();
          if (cleanGrp) nextAssignments[studentId] = cleanGrp;
          else delete nextAssignments[studentId];
          return {
            ...book,
            students: nextStudents,
            groupCategories: categories.map((c) =>
              c.id === activeCategory.id ? { ...c, assignments: nextAssignments } : c
            ),
          };
        }
        return {
          ...book,
          students: nextStudents,
        };
      });
    },
    [mutateActiveBook]
  );

  const deleteStudent = useCallback<GradebookContextValue['deleteStudent']>(
    (studentId) => {
      mutateActiveBook((book, ws) => {
        const nextCells = { ...book.cells };
        for (const k of Object.keys(nextCells)) {
          if (k.startsWith(`${studentId}::`)) delete nextCells[k];
        }
        const nextCategories = book.groupCategories?.map((cat) => {
          const nextAssignments = { ...cat.assignments };
          delete nextAssignments[studentId];
          return { ...cat, assignments: nextAssignments };
        });
        return recalculateBook(
          {
            ...book,
            students: book.students.filter((s) => s.id !== studentId),
            ...(nextCategories ? { groupCategories: nextCategories } : {}),
            cells: nextCells,
          },
          ws.rubrics
        );
      });
    },
    [mutateActiveBook]
  );

  const reorderStudents = useCallback<GradebookContextValue['reorderStudents']>(
    (orderedIds, groupReassignment) => {
      const rank = new Map(orderedIds.map((id, idx) => [id, idx]));
      mutateActiveBook((book) => {
        const nextStudents = book.students.map((s) => {
          const nextOrder = rank.get(s.id) ?? s.orderIndex;
          if (groupReassignment && groupReassignment.studentId === s.id) {
            return {
              ...s,
              orderIndex: nextOrder,
              group: groupReassignment.group || undefined,
            };
          }
          return { ...s, orderIndex: nextOrder };
        });

        if (groupReassignment && book.groupCategories && book.groupCategories.length > 0) {
          const { categories, activeCategory } = ensureGroupCategories(book);
          const nextAssignments = { ...activeCategory.assignments };
          if (groupReassignment.group?.trim()) {
            nextAssignments[groupReassignment.studentId] = groupReassignment.group.trim();
          } else {
            delete nextAssignments[groupReassignment.studentId];
          }
          return {
            ...book,
            sortMode: 'MANUAL',
            students: nextStudents,
            groupCategories: categories.map((c) =>
              c.id === activeCategory.id ? { ...c, assignments: nextAssignments } : c
            ),
          };
        }

        return {
          ...book,
          sortMode: 'MANUAL',
          students: nextStudents,
        };
      });
    },
    [mutateActiveBook]
  );

  // =====================================================================
  // Student Groups & Multiple Group Categories CRUD
  // =====================================================================
  const createGroupCategory = useCallback<GradebookContextValue['createGroupCategory']>(
    (name) => {
      const clean = name.trim();
      if (!clean || !activeBook) return null;
      const newCat: GroupCategoryDef = {
        id: makeId('gcat'),
        name: clean,
        groups: [],
        assignments: {},
      };
      mutateActiveBook((book) => {
        const { categories } = ensureGroupCategories(book);
        return {
          ...book,
          groupCategories: [...categories, newCat],
          activeGroupCategoryId: newCat.id,
          collapsedGroups: [],
        };
      });
      return newCat;
    },
    [activeBook, mutateActiveBook]
  );

  const renameGroupCategory = useCallback<GradebookContextValue['renameGroupCategory']>(
    (categoryId, name) => {
      const clean = name.trim();
      if (!clean) return;
      mutateActiveBook((book) => {
        const { categories, activeCategory } = ensureGroupCategories(book);
        return {
          ...book,
          groupCategories: categories.map((c) =>
            c.id === categoryId ? { ...c, name: clean } : c
          ),
          activeGroupCategoryId: book.activeGroupCategoryId ?? activeCategory.id,
        };
      });
    },
    [mutateActiveBook]
  );

  const deleteGroupCategory = useCallback<GradebookContextValue['deleteGroupCategory']>(
    (categoryId) => {
      mutateActiveBook((book) => {
        const { categories, activeCategory } = ensureGroupCategories(book);
        if (categories.length <= 1) return book;
        const remaining = categories.filter((c) => c.id !== categoryId);
        const nextActive =
          activeCategory.id === categoryId ? remaining[0] : activeCategory;
        return {
          ...book,
          groupCategories: remaining,
          activeGroupCategoryId: nextActive.id,
          collapsedGroups: [],
        };
      });
    },
    [mutateActiveBook]
  );

  const selectGroupCategory = useCallback<GradebookContextValue['selectGroupCategory']>(
    (categoryId) => {
      mutateActiveBook((book) => {
        const { categories } = ensureGroupCategories(book);
        const target = categories.find((c) => c.id === categoryId);
        if (!target) return book;
        return {
          ...book,
          groupCategories: categories,
          activeGroupCategoryId: target.id,
          collapsedGroups: [],
        };
      });
    },
    [mutateActiveBook]
  );

  const upsertStudentGroup = useCallback<GradebookContextValue['upsertStudentGroup']>(
    (name, color, previousName) => {
      const cleanName = name.trim();
      if (!cleanName) return;

      mutateActiveBook((book) => {
        const { categories, activeCategory } = ensureGroupCategories(book);
        const current = getEffectiveBookGroups(book);
        const prevLow = previousName?.trim().toLowerCase();
        const targetLow = cleanName.toLowerCase();

        let nextGroups: StudentGroupDef[];
        if (prevLow && current.some((g) => g.name.trim().toLowerCase() === prevLow)) {
          nextGroups = current.map((g) =>
            g.name.trim().toLowerCase() === prevLow
              ? { ...g, name: cleanName, color: color || g.color }
              : g
          );
        } else if (current.some((g) => g.name.trim().toLowerCase() === targetLow)) {
          nextGroups = current.map((g) =>
            g.name.trim().toLowerCase() === targetLow
              ? { ...g, name: cleanName, color: color || g.color }
              : g
          );
        } else {
          nextGroups = [
            ...current,
            {
              id: makeId('grp'),
              name: cleanName,
              color: color || getGroupDefaultColor(cleanName),
              orderIndex: current.length,
            },
          ];
        }

        const deduped: StudentGroupDef[] = [];
        const seen = new Set<string>();
        for (const g of nextGroups) {
          const low = g.name.trim().toLowerCase();
          if (seen.has(low)) continue;
          seen.add(low);
          deduped.push({ ...g, orderIndex: deduped.length });
        }

        const nextAssignments = { ...activeCategory.assignments };
        if (prevLow) {
          for (const [sid, gVal] of Object.entries(nextAssignments)) {
            if (gVal.trim().toLowerCase() === prevLow) {
              nextAssignments[sid] = cleanName;
            }
          }
        }

        const nextCategories = categories.map((c) =>
          c.id === activeCategory.id
            ? { ...c, groups: deduped, assignments: nextAssignments }
            : c
        );

        const isDefaultCat = activeCategory.id === categories[0]?.id;
        const nextStudents = isDefaultCat
          ? book.students.map((s) => ({
              ...s,
              group: nextAssignments[s.id] || undefined,
            }))
          : book.students;

        const nextCollapsed =
          prevLow && book.collapsedGroups
            ? book.collapsedGroups.map((k) =>
                k.trim().toLowerCase() === prevLow ? cleanName : k
              )
            : book.collapsedGroups;

        return {
          ...book,
          groups: isDefaultCat ? deduped : book.groups,
          groupCategories: nextCategories,
          activeGroupCategoryId: activeCategory.id,
          students: nextStudents,
          collapsedGroups: nextCollapsed,
        };
      });
    },
    [mutateActiveBook]
  );

  const deleteStudentGroup = useCallback<GradebookContextValue['deleteStudentGroup']>(
    (groupName) => {
      const targetLow = groupName.trim().toLowerCase();
      if (!targetLow) return;
      mutateActiveBook((book) => {
        const { categories, activeCategory } = ensureGroupCategories(book);
        const current = getEffectiveBookGroups(book);
        const nextGroups = current
          .filter((g) => g.name.trim().toLowerCase() !== targetLow)
          .map((g, idx) => ({ ...g, orderIndex: idx }));

        const nextAssignments: Record<string, string> = {};
        for (const [sid, gVal] of Object.entries(activeCategory.assignments)) {
          if (gVal.trim().toLowerCase() !== targetLow) {
            nextAssignments[sid] = gVal;
          }
        }

        const nextCategories = categories.map((c) =>
          c.id === activeCategory.id
            ? { ...c, groups: nextGroups, assignments: nextAssignments }
            : c
        );

        const isDefaultCat = activeCategory.id === categories[0]?.id;
        const nextStudents = isDefaultCat
          ? book.students.map((s) => ({
              ...s,
              group: nextAssignments[s.id] || undefined,
            }))
          : book.students;

        const nextCollapsed = book.collapsedGroups?.filter(
          (k) => k.trim().toLowerCase() !== targetLow
        );
        return {
          ...book,
          groups: isDefaultCat ? nextGroups : book.groups,
          groupCategories: nextCategories,
          activeGroupCategoryId: activeCategory.id,
          students: nextStudents,
          collapsedGroups: nextCollapsed,
        };
      });
    },
    [mutateActiveBook]
  );

  const reorderStudentGroups = useCallback<GradebookContextValue['reorderStudentGroups']>(
    (orderedNames) => {
      const rank = new Map(orderedNames.map((n, i) => [n.trim().toLowerCase(), i]));
      mutateActiveBook((book) => {
        const { categories, activeCategory } = ensureGroupCategories(book);
        const current = getEffectiveBookGroups(book);
        const nextGroups = [...current]
          .sort((a, b) => {
            const ra = rank.get(a.name.trim().toLowerCase()) ?? a.orderIndex + 1000;
            const rb = rank.get(b.name.trim().toLowerCase()) ?? b.orderIndex + 1000;
            return ra - rb;
          })
          .map((g, idx) => ({ ...g, orderIndex: idx }));
        const nextCategories = categories.map((c) =>
          c.id === activeCategory.id ? { ...c, groups: nextGroups } : c
        );
        const isDefaultCat = activeCategory.id === categories[0]?.id;
        return {
          ...book,
          groups: isDefaultCat ? nextGroups : book.groups,
          groupCategories: nextCategories,
          activeGroupCategoryId: activeCategory.id,
        };
      });
    },
    [mutateActiveBook]
  );

  const assignStudentsToGroup = useCallback<GradebookContextValue['assignStudentsToGroup']>(
    (studentIds, groupName) => {
      if (studentIds.length === 0) return;
      const cleanName = groupName?.trim() || undefined;

      mutateActiveBook((book) => {
        const { categories, activeCategory } = ensureGroupCategories(book);
        const current = getEffectiveBookGroups(book);
        let nextGroups = current;
        if (
          cleanName &&
          !current.some((g) => g.name.trim().toLowerCase() === cleanName.toLowerCase())
        ) {
          nextGroups = [
            ...current,
            {
              id: makeId('grp'),
              name: cleanName,
              color: getGroupDefaultColor(cleanName),
              orderIndex: current.length,
            },
          ];
        }

        const nextAssignments = { ...activeCategory.assignments };
        for (const sid of studentIds) {
          if (cleanName) nextAssignments[sid] = cleanName;
          else delete nextAssignments[sid];
        }

        const nextCategories = categories.map((c) =>
          c.id === activeCategory.id
            ? { ...c, groups: nextGroups, assignments: nextAssignments }
            : c
        );

        const isDefaultCat = activeCategory.id === categories[0]?.id;
        const nextStudents = isDefaultCat
          ? book.students.map((s) => ({
              ...s,
              group: nextAssignments[s.id] || undefined,
            }))
          : book.students;

        return {
          ...book,
          groups: isDefaultCat ? nextGroups : book.groups,
          groupCategories: nextCategories,
          activeGroupCategoryId: activeCategory.id,
          students: nextStudents,
        };
      });
    },
    [mutateActiveBook]
  );

  const toggleGroupCollapsed = useCallback<GradebookContextValue['toggleGroupCollapsed']>(
    (groupKey) => {
      mutateActiveBook((book) => {
        const prev = book.collapsedGroups ?? [];
        const exists = prev.includes(groupKey);
        const next = exists ? prev.filter((k) => k !== groupKey) : [...prev, groupKey];
        return {
          ...book,
          collapsedGroups: next,
        };
      }, false);
    },
    [mutateActiveBook]
  );

  // =====================================================================
  // Cells CRUD
  // =====================================================================
  const normalizeCellTargetId = (rawId: string): string =>
    rawId.startsWith('fld-sum-') ? rawId.slice(8) : rawId;

  const applySingleCellInput = (
    bookSnapshot: ClassBook,
    nextCells: Record<string, ClassBook['cells'][string]>,
    colMap: Map<string, ColumnEntity>,
    folderMap: Map<string, { folder: FolderEntity; childCols: ColumnEntity[]; tabLocked: boolean }>,
    studentId: string,
    rawTargetId: string,
    grade: number | null,
    comment: string,
    options?: {
      preserveExistingGrade?: boolean;
      preserveExistingComment?: boolean;
      clearPendingAdjustment?: boolean;
      hasExplicitPendingAdjustment?: boolean;
      pendingAdjustment?: number;
      appliedAdjustment?: number;
      preAdjustmentGrade?: number;
      keepRubricAuto?: boolean;
    }
  ) => {
    const targetId = normalizeCellTargetId(rawTargetId);
    const k = cellKey(studentId, targetId);
    const prev = nextCells[k];

    let cleanComment = comment.trim();
    if (options?.preserveExistingComment && prev?.comment) {
      cleanComment = prev.comment;
    }

    let targetGrade = grade;
    if (options?.preserveExistingGrade && prev?.grade !== null && prev?.grade !== undefined) {
      targetGrade = prev.grade;
    }

    const col = colMap.get(targetId);
    if (col) {
      if (col.isLocked || col.type === 'AVERAGE') return;

      if (col.type === 'TEXT') {
        if (!cleanComment) {
          delete nextCells[k];
        } else {
          nextCells[k] = {
            grade: null,
            comment: cleanComment,
          };
        }
        return;
      }

      const prevPending =
        !options?.clearPendingAdjustment &&
        typeof prev?.pendingAdjustment === 'number' &&
        Number.isFinite(prev.pendingAdjustment) &&
        prev.pendingAdjustment !== 0
          ? prev.pendingAdjustment
          : undefined;

      const resolvePendingOutput = (enteringNumericGrade: boolean): number | undefined => {
        if (options?.hasExplicitPendingAdjustment) {
          return options.pendingAdjustment && options.pendingAdjustment !== 0
            ? options.pendingAdjustment
            : undefined;
        }
        if (options?.clearPendingAdjustment) return undefined;
        return enteringNumericGrade ? undefined : prevPending;
      };

      if (col.type === 'RUBRIC') {
        if (options?.hasExplicitPendingAdjustment && options?.keepRubricAuto && prev?.rubricEval) {
          const nextPending = resolvePendingOutput(false);
          nextCells[k] = {
            grade: targetGrade,
            comment: cleanComment,
            rubricEval: prev.rubricEval,
            manualOverride: undefined,
            pendingAdjustment: nextPending,
          };
        } else if (options?.hasExplicitPendingAdjustment && targetGrade === null) {
          const nextPending = resolvePendingOutput(false);
          if (!prev?.rubricEval && !cleanComment && !nextPending) {
            delete nextCells[k];
          } else {
            nextCells[k] = {
              grade: null,
              comment: cleanComment,
              rubricEval: prev?.rubricEval,
              manualOverride: prev?.manualOverride,
              pendingAdjustment: nextPending,
            };
          }
        } else if (options?.preserveExistingGrade || (targetGrade === null && (cleanComment || prevPending))) {
          const nextPending = resolvePendingOutput(false);
          if (prev?.grade === null && !prev?.rubricEval && !cleanComment && !nextPending) {
            delete nextCells[k];
          } else {
            nextCells[k] = {
              grade: prev?.grade ?? null,
              comment: cleanComment,
              rubricEval: prev?.rubricEval,
              manualOverride: prev?.manualOverride,
              pendingAdjustment: nextPending,
              appliedAdjustment: prev?.appliedAdjustment,
              preAdjustmentGrade: prev?.preAdjustmentGrade,
              ...(prev?.ignorePendingIncompleteRubric ? { ignorePendingIncompleteRubric: true } : {}),
              ...(prev?.ignorePendingManualOverride ? { ignorePendingManualOverride: true } : {}),
            };
          }
        } else if (targetGrade !== null) {
          const clampedBase = clampGradeForColumn(targetGrade, col);
          const adjustedTarget =
            !options?.hasExplicitPendingAdjustment && prevPending
              ? applyCounterDelta(targetGrade, prevPending, col)
              : targetGrade;
          const finalGrade = clampGradeForColumn(adjustedTarget, col);
          const nextApplied = options?.hasExplicitPendingAdjustment
            ? options.appliedAdjustment
            : prevPending;
          const nextPre = options?.hasExplicitPendingAdjustment
            ? options.preAdjustmentGrade
            : prevPending && clampedBase !== null
              ? clampedBase
              : undefined;
          const unchangedRubricGrade =
            Boolean(prev?.rubricEval) &&
            !prev?.manualOverride &&
            prev?.grade !== null &&
            prev?.grade !== undefined &&
            finalGrade !== null &&
            Math.abs(finalGrade - prev.grade) < 1e-6;
          nextCells[k] = {
            grade: finalGrade,
            comment: cleanComment,
            rubricEval: prev?.rubricEval,
            manualOverride: unchangedRubricGrade ? undefined : true,
            pendingAdjustment: resolvePendingOutput(true),
            appliedAdjustment: nextApplied,
            preAdjustmentGrade: nextPre,
          };
        } else {
          delete nextCells[k];
        }
        return;
      }

      // NUMERIC column
      const clampedBaseNumeric = targetGrade !== null ? clampGradeForColumn(targetGrade, col) : null;
      const adjustedNumeric =
        !options?.hasExplicitPendingAdjustment && targetGrade !== null && prevPending
          ? applyCounterDelta(targetGrade, prevPending, col)
          : targetGrade;
      const finalGrade = adjustedNumeric !== null ? clampGradeForColumn(adjustedNumeric, col) : null;
      const nextPending = resolvePendingOutput(finalGrade !== null);
      const nextAppliedNumeric =
        finalGrade !== null
          ? options?.hasExplicitPendingAdjustment
            ? options.appliedAdjustment
            : prevPending
          : undefined;
      const nextPreNumeric =
        finalGrade !== null
          ? options?.hasExplicitPendingAdjustment
            ? options.preAdjustmentGrade
            : prevPending && clampedBaseNumeric !== null
              ? clampedBaseNumeric
              : undefined
          : undefined;
      if (finalGrade === null && !cleanComment && !nextPending && !prev?.ignorePendingMissing) {
        delete nextCells[k];
      } else {
        nextCells[k] = {
          ...prev,
          grade: finalGrade,
          comment: cleanComment,
          pendingAdjustment: nextPending,
          appliedAdjustment: nextAppliedNumeric,
          preAdjustmentGrade: nextPreNumeric,
          ...(finalGrade !== null ? { ignorePendingMissing: undefined } : {}),
        };
      }
      return;
    }

    // Folder summary column cell (editable calculated cell with upstream auto-recalc tracking)
    const fldInfo = folderMap.get(targetId);
    if (!fldInfo || fldInfo.tabLocked) return;
    const { folder, childCols } = fldInfo;
    const baseChild = childCols[0];
    const fMin = baseChild ? baseChild.minValue : 0;
    const fMax = baseChild ? baseChild.maxValue : 10;

    if (options?.preserveExistingGrade || (targetGrade === null && cleanComment)) {
      const hasPrevGrade = prev?.grade !== null && prev?.grade !== undefined;
      if (!hasPrevGrade && !prev?.manualOverride && !prev?.autoRecalcNotice && !cleanComment) {
        delete nextCells[k];
      } else {
        nextCells[k] = {
          grade: prev?.grade ?? null,
          comment: cleanComment,
          manualOverride: prev?.manualOverride,
          manualSourceSignature: prev?.manualSourceSignature,
          autoRecalcNotice: prev?.autoRecalcNotice,
          ...(prev?.ignorePendingManualOverride ? { ignorePendingManualOverride: true } : {}),
        };
      }
    } else if (targetGrade !== null) {
      const clamped = roundTo(Math.max(fMin, Math.min(fMax, targetGrade)), 2);
      nextCells[k] = {
        grade: clamped,
        comment: cleanComment,
        manualOverride: true,
        manualSourceSignature: computeFolderSourceSignature(
          folder,
          childCols,
          studentId,
          bookSnapshot
        ),
        autoRecalcNotice: undefined,
      };
    } else {
      delete nextCells[k];
    }
  };

  const buildBookColumnAndFolderMaps = (book: ClassBook) => {
    const colMap = new Map<string, ColumnEntity>();
    const folderMap = new Map<
      string,
      { folder: FolderEntity; childCols: ColumnEntity[]; tabLocked: boolean }
    >();
    for (const tab of book.tabs) {
      const tabLocked = Boolean(tab.isLocked);
      for (const col of tab.columns) colMap.set(col.id, col);
      for (const folder of tab.folders) {
        const childCols = tab.columns
          .filter((c) => c.folderId === folder.id)
          .sort((a, b) => a.orderIndex - b.orderIndex);
        folderMap.set(folder.id, { folder, childCols, tabLocked });
      }
    }
    return { colMap, folderMap };
  };

  const setCellData = useCallback<GradebookContextValue['setCellData']>(
    (studentId, columnId, grade, comment, options) => {
      mutateBookById(
        options?.bookId,
        (book, ws) => {
          const { colMap, folderMap } = buildBookColumnAndFolderMaps(book);
          const nextCells = { ...book.cells };
          applySingleCellInput(
            book,
            nextCells,
            colMap,
            folderMap,
            studentId,
            columnId,
            grade,
            comment,
            options
          );
          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        { studentId, columnId }
      );
    },
    [mutateBookById]
  );

  const setCellRubricEval = useCallback<GradebookContextValue['setCellRubricEval']>(
    (studentId, columnId, rubricEval, comment, preserveManualOverride = false, bookId) => {
      mutateBookById(
        bookId,
        (book, ws) => {
          const k = cellKey(studentId, columnId);
          const prev = book.cells[k];
          const cleanComment = comment !== undefined ? comment.trim() : (prev?.comment ?? '');
          const hasSelections = Object.keys(rubricEval.selections ?? {}).length > 0;
          const keepManual = preserveManualOverride && Boolean(prev?.manualOverride);
          const nextCells = { ...book.cells };

          const keepPending =
            typeof prev?.pendingAdjustment === 'number' && prev.pendingAdjustment !== 0
              ? prev.pendingAdjustment
              : undefined;

          const selectionsUnchanged =
            JSON.stringify(prev?.rubricEval?.selections ?? {}) ===
            JSON.stringify(rubricEval.selections ?? {});

          if (!hasSelections && !cleanComment && !keepManual && !keepPending) {
            delete nextCells[k];
          } else {
            nextCells[k] = {
              grade: keepManual ? (prev?.grade ?? null) : null,
              comment: cleanComment,
              rubricEval,
              manualOverride: keepManual ? prev?.manualOverride : undefined,
              ...(keepPending ? { pendingAdjustment: keepPending } : {}),
              ...(keepManual && prev?.ignorePendingManualOverride
                ? { ignorePendingManualOverride: true }
                : {}),
              ...(selectionsUnchanged && prev?.ignorePendingIncompleteRubric
                ? { ignorePendingIncompleteRubric: true }
                : {}),
            };
          }
          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        { studentId, columnId }
      );
    },
    [mutateBookById]
  );

  const toggleColumnRubricExpanded = useCallback<
    GradebookContextValue['toggleColumnRubricExpanded']
  >(
    (columnId) => {
      mutateActiveBook((book) => {
        return {
          ...book,
          tabs: book.tabs.map((t) => ({
            ...t,
            columns: t.columns.map((c) =>
              c.id === columnId ? { ...c, rubricExpanded: !c.rubricExpanded } : c
            ),
          })),
        };
      }, false);
    },
    [mutateActiveBook]
  );

  const setRubricCriterionForStudents = useCallback<
    GradebookContextValue['setRubricCriterionForStudents']
  >(
    (studentIds, columnId, rubricId, criterionId, levelId) => {
      if (studentIds.length === 0) return;
      mutateActiveBook(
        (book, ws) => {
          const nextCells = { ...book.cells };
          for (const studentId of studentIds) {
            const k = cellKey(studentId, columnId);
            const prev = nextCells[k];
            const prevSelections = prev?.rubricEval?.selections ?? {};
            const nextSelections: RubricCellEval['selections'] = { ...prevSelections };
            if (levelId) {
              nextSelections[criterionId] = { levelId };
            } else {
              delete nextSelections[criterionId];
            }
            const cleanComment = prev?.comment ?? '';
            const hasSelections = Object.keys(nextSelections).length > 0;
            const keepPending =
              typeof prev?.pendingAdjustment === 'number' && prev.pendingAdjustment !== 0
                ? prev.pendingAdjustment
                : undefined;
            if (!hasSelections && !cleanComment && !keepPending) {
              delete nextCells[k];
            } else {
              nextCells[k] = {
                grade: null,
                comment: cleanComment,
                rubricEval: { rubricId, selections: nextSelections },
                ...(keepPending ? { pendingAdjustment: keepPending } : {}),
              };
            }
          }
          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        studentIds.length === 1 ? { studentId: studentIds[0], columnId } : null
      );
    },
    [mutateActiveBook]
  );

  const setRubricEvalForStudents = useCallback<
    GradebookContextValue['setRubricEvalForStudents']
  >(
    (studentIds, columnId, rubricId, selections, options) => {
      if (studentIds.length === 0) return;
      mutateBookById(
        options?.bookId,
        (book, ws) => {
          const nextCells = { ...book.cells };
          const touched = options?.touchedCriteriaIds;
          const cleanBatchComment = options?.comment?.trim();

          for (const studentId of studentIds) {
            const k = cellKey(studentId, columnId);
            const prev = nextCells[k];
            let nextSelections: RubricCellEval['selections'];
            if (touched) {
              nextSelections = { ...(prev?.rubricEval?.selections ?? {}) };
              for (const critId of touched) {
                if (selections[critId]?.levelId) {
                  nextSelections[critId] = { ...selections[critId] };
                } else {
                  delete nextSelections[critId];
                }
              }
            } else {
              nextSelections = structuredClone(selections);
            }

            const cleanComment =
              cleanBatchComment !== undefined && cleanBatchComment.length > 0
                ? cleanBatchComment
                : (prev?.comment ?? '');
            const hasSelections = Object.keys(nextSelections).length > 0;
            const keepPending =
              typeof prev?.pendingAdjustment === 'number' && prev.pendingAdjustment !== 0
                ? prev.pendingAdjustment
                : undefined;

            if (!hasSelections && !cleanComment && !keepPending) {
              delete nextCells[k];
            } else {
              nextCells[k] = {
                grade: null,
                comment: cleanComment,
                rubricEval: { rubricId, selections: nextSelections },
                ...(keepPending ? { pendingAdjustment: keepPending } : {}),
              };
            }
          }
          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        studentIds.length === 1 ? { studentId: studentIds[0], columnId } : null
      );
    },
    [mutateBookById]
  );

  const clearCell = useCallback<GradebookContextValue['clearCell']>(
    (studentId, rawColumnId, bookId) => {
      const columnId = normalizeCellTargetId(rawColumnId);
      mutateBookById(
        bookId,
        (book, ws) => {
          const k = cellKey(studentId, columnId);
          const nextCells = { ...book.cells };
          delete nextCells[k];
          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        { studentId, columnId }
      );
    },
    [mutateBookById]
  );

  const setMultipleCellsData = useCallback<GradebookContextValue['setMultipleCellsData']>(
    (targets, grade, comment, options) => {
      if (targets.length === 0) return;
      mutateActiveBook(
        (book, ws) => {
          const { colMap, folderMap } = buildBookColumnAndFolderMaps(book);
          const nextCells = { ...book.cells };

          for (const { studentId, columnId } of targets) {
            applySingleCellInput(
              book,
              nextCells,
              colMap,
              folderMap,
              studentId,
              columnId,
              grade,
              comment,
              options
            );
          }

          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        targets[0]
      );
    },
    [mutateActiveBook]
  );

  const applyCellsBatch = useCallback<GradebookContextValue['applyCellsBatch']>(
    (entries) => {
      if (entries.length === 0) return;
      mutateActiveBook(
        (book, ws) => {
          const { colMap, folderMap } = buildBookColumnAndFolderMaps(book);
          const nextCells = { ...book.cells };

          for (const entry of entries) {
            applySingleCellInput(
              book,
              nextCells,
              colMap,
              folderMap,
              entry.studentId,
              entry.columnId,
              entry.grade,
              entry.comment,
              entry.hasExplicitPendingAdjustment
                ? {
                    hasExplicitPendingAdjustment: true,
                    pendingAdjustment: entry.pendingAdjustment,
                    appliedAdjustment: entry.appliedAdjustment,
                    preAdjustmentGrade: entry.preAdjustmentGrade,
                    keepRubricAuto: entry.keepRubricAuto,
                  }
                : undefined
            );
          }

          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        { studentId: entries[0].studentId, columnId: entries[0].columnId }
      );
    },
    [mutateActiveBook]
  );

  const restoreOriginalGrades = useCallback<GradebookContextValue['restoreOriginalGrades']>(
    (targets) => {
      if (targets.length === 0) return;
      mutateActiveBook(
        (book, ws) => {
          const { colMap } = buildBookColumnAndFolderMaps(book);
          const nextCells = { ...book.cells };
          let changed = false;

          for (const { studentId, columnId } of targets) {
            const col = colMap.get(columnId);
            if (!col || col.isLocked || col.type === 'AVERAGE' || col.type === 'TEXT') continue;
            const k = cellKey(studentId, col.id);
            const prev = nextCells[k];
            if (!prev) continue;

            const hasPending =
              typeof prev.pendingAdjustment === 'number' &&
              Number.isFinite(prev.pendingAdjustment) &&
              prev.pendingAdjustment !== 0;
            const hasApplied =
              typeof prev.appliedAdjustment === 'number' &&
              Number.isFinite(prev.appliedAdjustment) &&
              prev.appliedAdjustment !== 0;
            const hasPre =
              typeof prev.preAdjustmentGrade === 'number' &&
              Number.isFinite(prev.preAdjustmentGrade);

            if (!hasPending && !hasApplied && !hasPre) continue;

            changed = true;
            if (col.type === 'RUBRIC' && prev.rubricEval && !prev.manualOverride) {
              nextCells[k] = {
                grade: prev.grade,
                comment: prev.comment ?? '',
                rubricEval: prev.rubricEval,
              };
            } else if (hasPre) {
              const restoredGrade = clampGradeForColumn(prev.preAdjustmentGrade!, col);
              nextCells[k] = {
                grade: restoredGrade,
                comment: prev.comment ?? '',
                ...(prev.rubricEval ? { rubricEval: prev.rubricEval } : {}),
                ...(prev.manualOverride ? { manualOverride: true } : {}),
              };
            } else if ((prev.comment ?? '').trim() || prev.rubricEval) {
              nextCells[k] = {
                grade: prev.grade,
                comment: prev.comment ?? '',
                ...(prev.rubricEval ? { rubricEval: prev.rubricEval } : {}),
                ...(prev.manualOverride ? { manualOverride: true } : {}),
              };
            } else {
              delete nextCells[k];
            }
          }

          if (!changed) return book;
          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        targets[0]
      );
    },
    [mutateActiveBook]
  );

  const clearMultipleCells = useCallback<GradebookContextValue['clearMultipleCells']>(
    (targets) => {
      if (targets.length === 0) return;
      mutateActiveBook(
        (book, ws) => {
          const { colMap, folderMap } = buildBookColumnAndFolderMaps(book);
          const nextCells = { ...book.cells };
          for (const { studentId, columnId: rawColumnId } of targets) {
            const columnId = normalizeCellTargetId(rawColumnId);
            const col = colMap.get(columnId);
            if (col) {
              if (col.isLocked || col.type === 'AVERAGE') continue;
              delete nextCells[cellKey(studentId, columnId)];
              continue;
            }
            const fld = folderMap.get(columnId);
            if (fld && !fld.tabLocked) {
              delete nextCells[cellKey(studentId, columnId)];
            }
          }
          return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
        },
        true,
        targets[0]
      );
    },
    [mutateActiveBook]
  );

  const clearColumnCells = useCallback<GradebookContextValue['clearColumnCells']>(
    (columnId) => {
      mutateActiveBook((book, ws) => {
        const suffix = `::${columnId}`;
        const nextCells = { ...book.cells };
        let changed = false;
        for (const k of Object.keys(nextCells)) {
          if (k.endsWith(suffix)) {
            delete nextCells[k];
            changed = true;
          }
        }
        if (!changed) return book;
        return recalculateBook({ ...book, cells: nextCells }, ws.rubrics);
      });
    },
    [mutateActiveBook]
  );

  const fillEmptyGradesWithNP = useCallback<GradebookContextValue['fillEmptyGradesWithNP']>(
    (columnIds, bookId, options) => {
      const ws = workspaceRef.current;
      const currentBook = bookId
        ? (ws.classes.find((c) => c.id === bookId) ?? ws.templates.find((t) => t.id === bookId))
        : ws.activeMode === 'TEMPLATE'
          ? ws.templates.find((t) => t.id === (ws.activeTemplateId ?? ws.templates[0]?.id))
          : ws.classes.find((c) => c.id === (ws.activeClassId ?? ws.classes[0]?.id));
      if (!currentBook) return { filledCount: 0, affectedColumnCount: 0 };

      const preview = fillColumnsEmptyWithNP(currentBook, columnIds, ws.rubrics, options);
      if (preview.filledCount === 0) {
        return { filledCount: 0, affectedColumnCount: 0 };
      }

      mutateBookById(
        bookId,
        (book, curWs) => fillColumnsEmptyWithNP(book, columnIds, curWs.rubrics, options).book,
        true,
        preview.firstTarget
      );

      return {
        filledCount: preview.filledCount,
        affectedColumnCount: preview.affectedColumnCount,
      };
    },
    [mutateBookById]
  );

  const importGradesToBookColumn = useCallback<
    GradebookContextValue['importGradesToBookColumn']
  >(
    ({ bookId, tabId, target, entries }) => {
      const ws = workspaceRef.current;
      const targetBook = ws.classes.find((c) => c.id === bookId);
      if (!targetBook) return null;
      const targetTab = targetBook.tabs.find((t) => t.id === tabId);
      if (!targetTab || targetTab.isLocked) return null;

      let resolvedColId = '';
      if (target.mode === 'NEW') {
        resolvedColId = makeId('col');
      } else {
        const existing = targetTab.columns.find((c) => c.id === target.columnId);
        if (!existing || existing.isLocked || existing.type === 'AVERAGE') return null;
        resolvedColId = existing.id;
      }

      let writtenCount = 0;
      mutateBookById(bookId, (book, curWs) => {
        let nextTabs = book.tabs;
        let targetCol: ColumnEntity | undefined;

        if (target.mode === 'NEW') {
          const newCol: ColumnEntity = {
            id: resolvedColId,
            folderId: target.folderId ?? null,
            title: target.title.trim() || 'Plickers',
            date: target.date?.trim() || undefined,
            color: target.color ?? '#FFFFFF',
            width: curWs.settings.defaultColumnWidth ?? 108,
            orderIndex: targetTab.columns.length,
            type: 'NUMERIC',
            headerOrientation: 'HORIZONTAL',
            isLocked: false,
            minValue: 0,
            maxValue: 10,
            decimals: 2,
            passThreshold: book.passThreshold ?? 5,
            colorMode: 'CELL_BG',
          };
          targetCol = newCol;
          nextTabs = book.tabs.map((t) => {
            if (t.id !== tabId) return t;
            const currentOrder = getCanonicalItemOrder(t);
            const nextOrder =
              newCol.folderId === null ? [...currentOrder, newCol.id] : currentOrder;
            return syncTabOrderIndices({ ...t, columns: [...t.columns, newCol] }, nextOrder);
          });
        } else {
          targetCol = book.tabs
            .find((t) => t.id === tabId)
            ?.columns.find((c) => c.id === resolvedColId);
        }

        if (!targetCol) return book;

        const nextCells = { ...book.cells };
        for (const entry of entries) {
          const k = cellKey(entry.studentId, resolvedColId);
          const cleanComment = (entry.comment ?? '').trim();
          const clamped =
            entry.grade !== null ? clampGradeForColumn(entry.grade, targetCol) : null;
          if (clamped === null && !cleanComment) continue;
          const prev = nextCells[k];
          nextCells[k] = {
            ...prev,
            grade: clamped,
            comment: cleanComment || (prev?.comment ?? ''),
            pendingAdjustment: clamped !== null ? undefined : prev?.pendingAdjustment,
          };
          writtenCount += 1;
        }

        return recalculateBook({ ...book, tabs: nextTabs, cells: nextCells }, curWs.rubrics);
      });

      return { columnId: resolvedColId, writtenCount };
    },
    [mutateBookById]
  );

  const restoreFolderCellCalculation = useCallback<
    GradebookContextValue['restoreFolderCellCalculation']
  >(
    (studentId, rawFolderId, bookId) => {
      const folderId = normalizeCellTargetId(rawFolderId);
      const ws = workspaceRef.current;
      const currentBook = bookId
        ? (ws.classes.find((c) => c.id === bookId) ?? ws.templates.find((t) => t.id === bookId))
        : ws.activeMode === 'TEMPLATE'
          ? ws.templates.find((t) => t.id === (ws.activeTemplateId ?? ws.templates[0]?.id))
          : ws.classes.find((c) => c.id === (ws.activeClassId ?? ws.classes[0]?.id));
      if (!currentBook) return;
      const preview = restoreFolderCellsCalculation(currentBook, folderId, ws.rubrics, [studentId]);
      if (preview.restoredCount === 0) return;
      mutateBookById(
        bookId,
        (book, curWs) => restoreFolderCellsCalculation(book, folderId, curWs.rubrics, [studentId]).book,
        true,
        { studentId, columnId: folderId }
      );
    },
    [mutateBookById]
  );

  const restoreFolderCalculation = useCallback<
    GradebookContextValue['restoreFolderCalculation']
  >(
    (folderId) => {
      const ws = workspaceRef.current;
      const currentBook =
        ws.activeMode === 'TEMPLATE'
          ? ws.templates.find((t) => t.id === (ws.activeTemplateId ?? ws.templates[0]?.id))
          : ws.classes.find((c) => c.id === (ws.activeClassId ?? ws.classes[0]?.id));
      if (!currentBook) return 0;
      const preview = restoreFolderCellsCalculation(currentBook, folderId, ws.rubrics);
      if (preview.restoredCount === 0) return 0;
      mutateActiveBook(
        (book, curWs) => restoreFolderCellsCalculation(book, folderId, curWs.rubrics).book,
        true
      );
      return preview.restoredCount;
    },
    [mutateActiveBook]
  );

  const restoreRubricCellCalculation = useCallback<
    GradebookContextValue['restoreRubricCellCalculation']
  >(
    (studentId, columnId, bookId) => {
      mutateBookById(
        bookId,
        (book, curWs) => {
          const k = cellKey(studentId, columnId);
          const prev = book.cells[k];
          if (!prev?.manualOverride) return book;
          const nextCells = { ...book.cells };
          const hasSelections = Boolean(
            prev.rubricEval && Object.keys(prev.rubricEval.selections ?? {}).length > 0
          );
          const cleanComment = (prev.comment ?? '').trim();
          const keepPending =
            typeof prev.pendingAdjustment === 'number' && prev.pendingAdjustment !== 0
              ? prev.pendingAdjustment
              : undefined;

          if (!hasSelections && !cleanComment && !keepPending) {
            delete nextCells[k];
          } else {
            nextCells[k] = {
              grade: null,
              comment: cleanComment,
              ...(prev.rubricEval ? { rubricEval: prev.rubricEval } : {}),
              ...(keepPending ? { pendingAdjustment: keepPending } : {}),
              ...(prev.ignorePendingIncompleteRubric ? { ignorePendingIncompleteRubric: true } : {}),
            };
          }
          return recalculateBook({ ...book, cells: nextCells }, curWs.rubrics);
        },
        true,
        { studentId, columnId }
      );
    },
    [mutateBookById]
  );

  const setCellPendingIgnore = useCallback<GradebookContextValue['setCellPendingIgnore']>(
    (studentId, rawTargetId, patch, bookId) => {
      const targetId = normalizeCellTargetId(rawTargetId);
      mutateBookById(
        bookId,
        (book) => {
          const k = cellKey(studentId, targetId);
          const prev = book.cells[k];
          if (!prev && !patch.ignorePendingMissing) return book;
          const base: CellEntity = prev ?? { grade: null, comment: '' };
          const nextCell: CellEntity = {
            ...base,
            ...(patch.ignorePendingMissing !== undefined
              ? {
                  ignorePendingMissing: patch.ignorePendingMissing ? true : undefined,
                }
              : {}),
            ...(patch.ignorePendingIncompleteRubric !== undefined
              ? {
                  ignorePendingIncompleteRubric: patch.ignorePendingIncompleteRubric
                    ? true
                    : undefined,
                }
              : {}),
            ...(patch.ignorePendingManualOverride !== undefined
              ? {
                  ignorePendingManualOverride: patch.ignorePendingManualOverride
                    ? true
                    : undefined,
                }
              : {}),
          };
          const nextCells = { ...book.cells };
          const isEmpty =
            (nextCell.grade === null || nextCell.grade === undefined) &&
            !(nextCell.comment ?? '').trim() &&
            !nextCell.rubricEval &&
            !nextCell.manualOverride &&
            !nextCell.autoRecalcNotice &&
            !nextCell.pendingAdjustment &&
            !nextCell.ignorePendingMissing &&
            !nextCell.ignorePendingIncompleteRubric &&
            !nextCell.ignorePendingManualOverride;
          if (isEmpty) {
            delete nextCells[k];
          } else {
            nextCells[k] = nextCell;
          }
          return {
            ...book,
            cells: nextCells,
          };
        },
        true
      );
    },
    [mutateBookById]
  );

  const setMultipleCellsPendingIgnore = useCallback<
    GradebookContextValue['setMultipleCellsPendingIgnore']
  >(
    (bookId, targets, patch) => {
      if (targets.length === 0) return;
      mutateBookById(
        bookId,
        (book) => {
          const nextCells = { ...book.cells };
          for (const item of targets) {
            const targetId = normalizeCellTargetId(item.targetId);
            const k = cellKey(item.studentId, targetId);
            const prev = nextCells[k];
            if (!prev && !patch.ignorePendingMissing) continue;
            const base: CellEntity = prev ?? { grade: null, comment: '' };
            const nextCell: CellEntity = {
              ...base,
              ...(patch.ignorePendingMissing !== undefined
                ? { ignorePendingMissing: patch.ignorePendingMissing ? true : undefined }
                : {}),
              ...(patch.ignorePendingIncompleteRubric !== undefined
                ? {
                    ignorePendingIncompleteRubric: patch.ignorePendingIncompleteRubric
                      ? true
                      : undefined,
                  }
                : {}),
              ...(patch.ignorePendingManualOverride !== undefined
                ? {
                    ignorePendingManualOverride: patch.ignorePendingManualOverride
                      ? true
                      : undefined,
                  }
                : {}),
            };
            const isEmpty =
              (nextCell.grade === null || nextCell.grade === undefined) &&
              !(nextCell.comment ?? '').trim() &&
              !nextCell.rubricEval &&
              !nextCell.manualOverride &&
              !nextCell.autoRecalcNotice &&
              !nextCell.pendingAdjustment &&
              !nextCell.ignorePendingMissing &&
              !nextCell.ignorePendingIncompleteRubric &&
              !nextCell.ignorePendingManualOverride;
            if (isEmpty) delete nextCells[k];
            else nextCells[k] = nextCell;
          }
          return { ...book, cells: nextCells };
        },
        true
      );
    },
    [mutateBookById]
  );

  const restoreMultipleManualOverrides = useCallback<
    GradebookContextValue['restoreMultipleManualOverrides']
  >(
    (bookId, targets) => {
      if (targets.length === 0) return;
      mutateBookById(
        bookId,
        (book, curWs) => {
          let nextBook = book;
          const folderTargets = new Map<string, string[]>();
          const rubricTargets: Array<{ studentId: string; columnId: string }> = [];

          for (const t of targets) {
            const tid = normalizeCellTargetId(t.targetId);
            if (t.targetKind === 'FOLDER') {
              const arr = folderTargets.get(tid) ?? [];
              arr.push(t.studentId);
              folderTargets.set(tid, arr);
            } else {
              rubricTargets.push({ studentId: t.studentId, columnId: tid });
            }
          }

          for (const [folderId, studentIds] of folderTargets.entries()) {
            nextBook = restoreFolderCellsCalculation(
              nextBook,
              folderId,
              curWs.rubrics,
              studentIds
            ).book;
          }

          if (rubricTargets.length > 0) {
            const nextCells = { ...nextBook.cells };
            for (const rt of rubricTargets) {
              const k = cellKey(rt.studentId, rt.columnId);
              const prev = nextCells[k];
              if (!prev?.manualOverride) continue;
              const hasSelections = Boolean(
                prev.rubricEval && Object.keys(prev.rubricEval.selections ?? {}).length > 0
              );
              const cleanComment = (prev.comment ?? '').trim();
              const keepPending =
                typeof prev.pendingAdjustment === 'number' && prev.pendingAdjustment !== 0
                  ? prev.pendingAdjustment
                  : undefined;

              if (!hasSelections && !cleanComment && !keepPending) {
                delete nextCells[k];
              } else {
                nextCells[k] = {
                  grade: null,
                  comment: cleanComment,
                  ...(prev.rubricEval ? { rubricEval: prev.rubricEval } : {}),
                  ...(keepPending ? { pendingAdjustment: keepPending } : {}),
                  ...(prev.ignorePendingIncompleteRubric
                    ? { ignorePendingIncompleteRubric: true }
                    : {}),
                };
              }
            }
            nextBook = recalculateBook({ ...nextBook, cells: nextCells }, curWs.rubrics);
          }

          return nextBook;
        },
        true
      );
    },
    [mutateBookById]
  );

  const acceptMultipleAutoRecalcs = useCallback<
    GradebookContextValue['acceptMultipleAutoRecalcs']
  >(
    (bookId, targets) => {
      if (targets.length === 0) return;
      mutateBookById(
        bookId,
        (book, curWs) => {
          let nextBook = book;
          const byFolder = new Map<string, string[]>();
          for (const t of targets) {
            const fid = normalizeCellTargetId(t.folderId);
            const arr = byFolder.get(fid) ?? [];
            arr.push(t.studentId);
            byFolder.set(fid, arr);
          }
          for (const [fid, sids] of byFolder.entries()) {
            nextBook = restoreFolderCellsCalculation(nextBook, fid, curWs.rubrics, sids).book;
          }
          return nextBook;
        },
        true
      );
    },
    [mutateBookById]
  );

  const clearMultiplePendingAdjustments = useCallback<
    GradebookContextValue['clearMultiplePendingAdjustments']
  >(
    (bookId, targets) => {
      if (targets.length === 0) return;
      mutateBookById(
        bookId,
        (book) => {
          const nextCells = { ...book.cells };
          for (const t of targets) {
            const k = cellKey(t.studentId, t.columnId);
            const prev = nextCells[k];
            if (!prev) continue;
            const cleanComment = (prev.comment ?? '').trim();
            const hasGrade = prev.grade !== null && prev.grade !== undefined;
            if (!hasGrade && !cleanComment && !prev.rubricEval && !prev.ignorePendingMissing) {
              delete nextCells[k];
            } else {
              nextCells[k] = {
                ...prev,
                pendingAdjustment: undefined,
              };
            }
          }
          return { ...book, cells: nextCells };
        },
        true
      );
    },
    [mutateBookById]
  );

  const markColumnsEducamosDone = useCallback<GradebookContextValue['markColumnsEducamosDone']>(
    (bookId, columnIds) => {
      const idSet = new Set(columnIds);
      if (idSet.size === 0) return;
      mutateBookById(bookId, (book) => ({
        ...book,
        tabs: book.tabs.map((t) => ({
          ...t,
          columns: t.columns.map((c) =>
            idSet.has(c.id)
              ? { ...c, educamos: createEducamosDoneTracking(c, book.students, book.cells) }
              : c
          ),
        })),
      }));
    },
    [mutateBookById]
  );

  const updateColumnsBatch = useCallback<GradebookContextValue['updateColumnsBatch']>(
    (bookId, columnIds, patch) => {
      const idSet = new Set(columnIds);
      if (idSet.size === 0) return;
      mutateBookById(bookId, (book, ws) => {
        const nextBook: ClassBook = {
          ...book,
          tabs: book.tabs.map((t) => ({
            ...t,
            columns: t.columns.map((c) => (idSet.has(c.id) ? { ...c, ...patch } : c)),
          })),
        };
        return recalculateBook(pruneOrphanAverageSources(nextBook).book, ws.rubrics);
      });
    },
    [mutateBookById]
  );

  const recalculateActiveBook = useCallback(() => {
    mutateActiveBook((book, ws) => recalculateBook(book, ws.rubrics), false);
  }, [mutateActiveBook]);

  // =====================================================================
  // Rubrics CRUD
  // =====================================================================
  const saveRubric = useCallback<GradebookContextValue['saveRubric']>(
    (rubric) => {
      const normalized: RubricEntity = {
        ...rubric,
        levels: normalizeRubricLevels(rubric.levels),
      };
      let saved = normalized;
      commit((prev) => {
        const exists = prev.rubrics.some((r) => r.id === normalized.id);
        let nextRubrics: RubricEntity[];
        if (exists) {
          nextRubrics = prev.rubrics.map((r) => (r.id === normalized.id ? normalized : r));
        } else {
          saved = { ...normalized, id: normalized.id || makeId('rub') };
          nextRubrics = [...prev.rubrics, saved];
        }
        return {
          ...prev,
          rubrics: nextRubrics,
          classes: prev.classes.map((c) => recalculateBook(c, nextRubrics)),
          templates: prev.templates.map((t) => recalculateBook(t, nextRubrics)),
        };
      });
      return saved;
    },
    [commit]
  );

  const deleteRubric = useCallback<GradebookContextValue['deleteRubric']>(
    (rubricId) => {
      commit((prev) => {
        if (prev.rubrics.length <= 1) return prev;
        return {
          ...prev,
          rubrics: prev.rubrics.filter((r) => r.id !== rubricId),
        };
      });
    },
    [commit]
  );

  const setColumnLomloeCriteria = useCallback<
    GradebookContextValue['setColumnLomloeCriteria']
  >(
    (columnId, criteriaIds, bookId) => {
      const unique = Array.from(new Set(criteriaIds.filter(Boolean)));
      updateColumn(columnId, { lomloeCriteriaIds: unique }, bookId);
    },
    [updateColumn]
  );

  const setFolderLomloeCriteria = useCallback<
    GradebookContextValue['setFolderLomloeCriteria']
  >(
    (tabId, folderId, criteriaIds) => {
      const unique = Array.from(new Set(criteriaIds.filter(Boolean)));
      updateFolder(tabId, folderId, { lomloeCriteriaIds: unique });
    },
    [updateFolder]
  );

  const saveLomloeCurriculum = useCallback<
    GradebookContextValue['saveLomloeCurriculum']
  >(
    (curriculum) => {
      commit((prev) => {
        const current =
          prev.lomloeCurricula && prev.lomloeCurricula.length > 0
            ? prev.lomloeCurricula
            : DEFAULT_LOMLOE_RELIGION_CURRICULA;
        const exists = current.some((c) => c.id === curriculum.id);
        const nextCurricula = exists
          ? current.map((c) => (c.id === curriculum.id ? curriculum : c))
          : [...current, curriculum];
        return {
          ...prev,
          lomloeCurricula: nextCurricula,
        };
      });
    },
    [commit]
  );

  const deleteLomloeCurriculum = useCallback<
    GradebookContextValue['deleteLomloeCurriculum']
  >(
    (curriculumId) => {
      commit((prev) => {
        const current =
          prev.lomloeCurricula && prev.lomloeCurricula.length > 0
            ? prev.lomloeCurricula
            : DEFAULT_LOMLOE_RELIGION_CURRICULA;
        if (current.length <= 1) return prev;
        return {
          ...prev,
          lomloeCurricula: current.filter((c) => c.id !== curriculumId),
        };
      });
    },
    [commit]
  );

  const resetDefaultLomloeCurricula = useCallback(() => {
    commit((prev) => ({
      ...prev,
      lomloeKeyCompetences: DEFAULT_LOMLOE_KEY_COMPETENCES.map((kc) => ({ ...kc })),
      lomloeCurricula: DEFAULT_LOMLOE_RELIGION_CURRICULA.map((cur) => ({
        ...cur,
        specificCompetences: cur.specificCompetences.map((ce) => ({
          ...ce,
          keyCompetenceIds: [...ce.keyCompetenceIds],
        })),
        criteria: cur.criteria.map((cr) => ({ ...cr })),
      })),
    }));
  }, [commit]);

  const updateLomloeKeyCompetences = useCallback<
    GradebookContextValue['updateLomloeKeyCompetences']
  >(
    (competences) => {
      commit((prev) => ({
        ...prev,
        lomloeKeyCompetences: competences,
      }));
    },
    [commit]
  );

  const setColumnEducamosStatus = useCallback<
    GradebookContextValue['setColumnEducamosStatus']
  >(
    (columnId, status, bookId) => {
      mutateBookById(bookId, (book) => ({
        ...book,
        tabs: book.tabs.map((t) => ({
          ...t,
          columns: t.columns.map((c) => {
            if (c.id !== columnId) return c;
            if (status === 'PENDING') {
              return {
                ...c,
                excludeFromEducamos: undefined,
                educamos: createEducamosPendingTracking(),
              };
            }
            return {
              ...c,
              excludeFromEducamos: undefined,
              educamos: createEducamosDoneTracking(c, book.students, book.cells),
            };
          }),
        })),
      }));
    },
    [mutateBookById]
  );

  const markCellEducamosUpdated = useCallback<
    GradebookContextValue['markCellEducamosUpdated']
  >(
    (studentId, columnId, bookId) => {
      mutateBookById(
        bookId,
        (book) => ({
          ...book,
          tabs: book.tabs.map((t) => ({
            ...t,
            columns: t.columns.map((c) => {
              if (c.id !== columnId || c.educamos?.status !== 'DONE') return c;
              return {
                ...c,
                educamos: markEducamosCellSynced(
                  c,
                  studentId,
                  book.cells[cellKey(studentId, columnId)]
                ),
              };
            }),
          })),
        }),
        true,
        { studentId, columnId }
      );
    },
    [mutateBookById]
  );

  const addPendingTask = useCallback<GradebookContextValue['addPendingTask']>(
    (data) => {
      const cleanTitle = data.title.trim();
      if (!cleanTitle) return null;
      const newTask: PendingTaskItem = {
        id: makeId('task'),
        title: cleanTitle,
        ...(data.notes?.trim() ? { notes: data.notes.trim() } : {}),
        ...(data.bookId ? { bookId: data.bookId } : {}),
        ...(data.dueDate?.trim() ? { dueDate: data.dueDate.trim() } : {}),
        completed: false,
        createdAt: new Date().toISOString(),
      };
      commit((prev) => ({
        ...prev,
        pendingTasks: [newTask, ...(prev.pendingTasks ?? [])],
      }));
      return newTask;
    },
    [commit]
  );

  const updatePendingTask = useCallback<GradebookContextValue['updatePendingTask']>(
    (taskId, patch) => {
      commit((prev) => ({
        ...prev,
        pendingTasks: (prev.pendingTasks ?? []).map((t) =>
          t.id === taskId ? { ...t, ...patch } : t
        ),
      }));
    },
    [commit]
  );

  const togglePendingTask = useCallback<GradebookContextValue['togglePendingTask']>(
    (taskId) => {
      commit((prev) => ({
        ...prev,
        pendingTasks: (prev.pendingTasks ?? []).map((t) => {
          if (t.id !== taskId) return t;
          const nextCompleted = !t.completed;
          return {
            ...t,
            completed: nextCompleted,
            completedAt: nextCompleted ? new Date().toISOString() : undefined,
          };
        }),
      }));
    },
    [commit]
  );

  const deletePendingTask = useCallback<GradebookContextValue['deletePendingTask']>(
    (taskId) => {
      commit((prev) => ({
        ...prev,
        pendingTasks: (prev.pendingTasks ?? []).filter((t) => t.id !== taskId),
      }));
    },
    [commit]
  );

  const clearCompletedPendingTasks = useCallback(() => {
    commit((prev) => ({
      ...prev,
      pendingTasks: (prev.pendingTasks ?? []).filter((t) => !t.completed),
    }));
  }, [commit]);

  const runAutoBackupWrite = useCallback(async (handle: BackupDirectoryHandle, ws: GradebookWorkspace) => {
    setAutoBackup((prev) => ({ ...prev, status: 'SAVING', error: null }));
    try {
      const meta = await writeBackupToDirectory(handle, ws);
      lastBackedUpUpdatedAtRef.current = meta.lastBackedUpUpdatedAt;
      setAutoBackup((prev) => ({
        ...prev,
        status: 'ACTIVE',
        folderName: meta.folderName ?? handle.name,
        lastSavedAt: meta.lastSavedAt,
        error: null,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar la copia en la carpeta.';
      const isPermErr =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setAutoBackup((prev) => ({
        ...prev,
        status: isPermErr ? 'NEEDS_PERMISSION' : 'ERROR',
        error: isPermErr ? null : msg,
      }));
    }
  }, []);

  // Load saved backup directory handle on startup and inspect existing permission
  useEffect(() => {
    if (!isDirectoryPickerSupported()) return;
    let cancelled = false;
    (async () => {
      const handle = await loadBackupDirHandle();
      if (cancelled || !handle) return;
      backupDirHandleRef.current = handle;
      const perm = await queryBackupFolderPermission(handle);
      if (cancelled) return;
      setAutoBackup((prev) => ({
        ...prev,
        supported: true,
        status: perm === 'granted' ? 'ACTIVE' : 'NEEDS_PERMISSION',
        folderName: handle.name || prev.folderName,
        error: null,
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Automatically overwrite `Mi Cuaderno.json` in background when data changes or remote sync lands
  useEffect(() => {
    if (!hydrated || autoBackup.status !== 'ACTIVE') return;
    const handle = backupDirHandleRef.current;
    if (!handle) return;
    if (workspace.updatedAt === lastBackedUpUpdatedAtRef.current) return;

    if (autoBackupTimerRef.current) window.clearTimeout(autoBackupTimerRef.current);
    const snapshot = workspace;
    autoBackupTimerRef.current = window.setTimeout(() => {
      autoBackupTimerRef.current = null;
      void runAutoBackupWrite(handle, snapshot);
    }, 1800);

    return () => {
      if (autoBackupTimerRef.current) {
        window.clearTimeout(autoBackupTimerRef.current);
        autoBackupTimerRef.current = null;
      }
    };
  }, [hydrated, autoBackup.status, workspace, runAutoBackupWrite]);

  // Flush pending local file backup if user hides/leaves tab right after editing
  useEffect(() => {
    const flushPendingBackup = () => {
      if (autoBackupTimerRef.current && backupDirHandleRef.current) {
        window.clearTimeout(autoBackupTimerRef.current);
        autoBackupTimerRef.current = null;
        void writeBackupToDirectory(backupDirHandleRef.current, workspaceRef.current)
          .then((meta) => {
            lastBackedUpUpdatedAtRef.current = meta.lastBackedUpUpdatedAt;
          })
          .catch(() => {
            // ignore background flush failure on unload
          });
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushPendingBackup();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const configureAutoBackupFolder = useCallback(async (): Promise<boolean> => {
    if (!isDirectoryPickerSupported()) return false;
    try {
      const handle = await pickBackupFolder();
      if (!handle) return false;
      backupDirHandleRef.current = handle;
      await runAutoBackupWrite(handle, workspaceRef.current);
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      setAutoBackup((prev) => ({
        ...prev,
        status: backupDirHandleRef.current ? 'ERROR' : 'UNCONFIGURED',
        error: err instanceof Error ? err.message : 'No se pudo configurar la carpeta de copias.',
      }));
      return false;
    }
  }, [runAutoBackupWrite]);

  const reactivateAutoBackup = useCallback(async (): Promise<boolean> => {
    const handle = backupDirHandleRef.current ?? (await loadBackupDirHandle());
    if (!handle) {
      return configureAutoBackupFolder();
    }
    backupDirHandleRef.current = handle;
    const perm = await ensureBackupFolderPermission(handle, true);
    if (perm === 'granted') {
      await runAutoBackupWrite(handle, workspaceRef.current);
      return true;
    }
    setAutoBackup((prev) => ({
      ...prev,
      status: 'NEEDS_PERMISSION',
      folderName: handle.name || prev.folderName,
    }));
    return false;
  }, [configureAutoBackupFolder, runAutoBackupWrite]);

  const disableAutoBackupFolder = useCallback(async (): Promise<void> => {
    if (autoBackupTimerRef.current) {
      window.clearTimeout(autoBackupTimerRef.current);
      autoBackupTimerRef.current = null;
    }
    backupDirHandleRef.current = null;
    lastBackedUpUpdatedAtRef.current = null;
    await clearBackupDirHandle();
    setAutoBackup({
      supported: isDirectoryPickerSupported(),
      status: isDirectoryPickerSupported() ? 'UNCONFIGURED' : 'UNSUPPORTED',
      folderName: null,
      lastSavedAt: null,
      error: null,
    });
  }, []);

  const saveManualBackup = useCallback(async (): Promise<'FOLDER' | 'DOWNLOAD'> => {
    const handle = backupDirHandleRef.current ?? (await loadBackupDirHandle());
    if (handle) {
      backupDirHandleRef.current = handle;
      const perm = await ensureBackupFolderPermission(handle, true);
      if (perm === 'granted') {
        await runAutoBackupWrite(handle, workspaceRef.current);
        return 'FOLDER';
      }
    }
    await downloadBackupFile(workspaceRef.current);
    const meta = loadLocalBackupMeta();
    setAutoBackup((prev) => ({
      ...prev,
      lastSavedAt: meta.lastSavedAt,
    }));
    return 'DOWNLOAD';
  }, [runAutoBackupWrite]);

  const loadDemoData = useCallback(() => {
    const seeded = hydrateWorkspace(createSeedWorkspace()) ?? createSeedWorkspace();
    setUndoStack([]);
    dataMutationSeqRef.current += 1;
    markLocalDirty();
    setWorkspace(seeded);
    saveLocalWorkspace(seeded);
  }, [markLocalDirty]);

  const restoreBackup = useCallback<GradebookContextValue['restoreBackup']>((backup) => {
    const hydrated = hydrateWorkspace(backup);
    if (!hydrated) {
      throw new Error('El archivo no contiene un formato válido de copia de seguridad del cuaderno.');
    }
    const validated: GradebookWorkspace = {
      ...hydrated,
      settings: {
        ...createSeedWorkspace().settings,
        ...(hydrated.settings || {}),
      },
      updatedAt: new Date().toISOString(),
    };
    setUndoStack([]);
    dataMutationSeqRef.current += 1;
    markLocalDirty();
    setWorkspace(validated);
    saveLocalWorkspace(validated);
  }, [markLocalDirty]);

  const resetAll = useCallback(() => {
    const seeded = hydrateWorkspace(createSeedWorkspace()) ?? createSeedWorkspace();
    const blankClsId = makeId('cls');
    const initialCol: ColumnEntity = {
      id: makeId('col'),
      folderId: null,
      title: 'Actividad 1',
      color: '#DBEAFE',
      width: 80,
      orderIndex: 0,
      type: 'NUMERIC',
      headerOrientation: 'HORIZONTAL',
      minValue: 0,
      maxValue: 10,
      decimals: 2,
      passThreshold: 5,
      colorMode: 'CELL_BG',
    };
    const blankTabs = createDefaultFixedTabs(blankClsId, { initialEval1Columns: [initialCol] });
    const defaultEvalTabId =
      blankTabs.find((t) => t.fixedKey === DEFAULT_GLOBAL_TAB_KEY)?.id ?? blankTabs[0].id;
    const blankWs: GradebookWorkspace = {
      ...seeded,
      activeMode: 'CLASS',
      activeClassId: blankClsId,
      activeTabByBook: { [blankClsId]: defaultEvalTabId },
      settings: {
        ...seeded.settings,
        globalTabKey: DEFAULT_GLOBAL_TAB_KEY,
      },
      classes: [
        {
          id: blankClsId,
          name: 'Mi Clase',
          subject: 'Asignatura',
          year: '2026-2027',
          color: '#3B82F6',
          passThreshold: 5,
          sortMode: 'LAST_ASC',
          students: [],
          tabs: blankTabs,
          cells: {},
        },
      ],
      updatedAt: new Date().toISOString(),
    };
    setUndoStack([]);
    clearLocalWorkspace().then(() => {
      setWorkspace(blankWs);
      saveLocalWorkspace(blankWs);
    });
  }, []);

  const value: GradebookContextValue = {
    workspace,
    activeBook,
    activeTab,
    globalTabKey,
    isTemplateMode,
    user,
    authLoading,
    vaultStatus,
    vaultNotice,
    setupEncryptedVault,
    unlockVault,
    lockVault,
    rotateVaultPassphrase,
    syncStatus,
    syncError,
    isOnline,
    hasPendingSync,
    syncConflicts,
    syncNotice,
    isFirebaseConfigured,
    signInWithEmail,
    sendPasswordReset,
    signInWithGoogle,
    signOutGoogle,
    pushLocalToCloud,
    reconcileCloudNow,
    resolveSyncConflict,
    dismissSyncConflicts,
    setActiveMode,
    selectClass,
    selectTemplate,
    selectTab,
    selectGlobalTab,
    updateSettings,
    pendingNavTarget,
    navigateToTarget,
    canUndo: undoStack.length > 0,
    undo,
    lastUndoneTarget,
    canUndoAspect: aspectUndoStack.length > 0,
    undoAspect,
    beginAspectChange,
    createBook,
    updateBook,
    deleteBook,
    instantiateTemplateAsClass,
    saveBookAsTemplate,
    applyTemplateTabsToClass,
    copyColumnToTarget,
    copyColumnsToTarget,
    copyColumnsToTargets,
    copyFolderToTarget,
    copyTabToTarget,
    addTab,
    updateTab,
    duplicateTab,
    deleteTab,
    reorderTabs,
    addFolder,
    updateFolder,
    toggleFolderCollapse,
    deleteFolder,
    stepFolder,
    resizeFolder,
    addColumn,
    addQuickRecurringColumn,
    updateColumn,
    deleteColumn,
    clearColumnCells,
    duplicateColumn,
    resizeColumn,
    reorderColumn,
    moveItemInActiveTab,
    stepColumn,
    moveColumnToFolder,
    moveColumnToTab,
    moveColumnsToTab,
    applyUniformColumnWidth,
    applyUniformFolderWidth,
    addSummaryRow,
    updateGlobalSummaryRow,
    removeSummaryRow,
    setColumnSummaryOverride,
    addGroupSummaryRow,
    updateGlobalGroupSummaryRow,
    removeGroupSummaryRow,
    setColumnGroupSummaryOverride,
    addStudent,
    bulkImportStudents,
    updateStudent,
    deleteStudent,
    reorderStudents,
    createGroupCategory,
    renameGroupCategory,
    deleteGroupCategory,
    selectGroupCategory,
    upsertStudentGroup,
    deleteStudentGroup,
    reorderStudentGroups,
    assignStudentsToGroup,
    toggleGroupCollapsed,
    setCellData,
    setMultipleCellsData,
    applyCellsBatch,
    restoreOriginalGrades,
    setCellRubricEval,
    toggleColumnRubricExpanded,
    setRubricCriterionForStudents,
    setRubricEvalForStudents,
    clearCell,
    clearMultipleCells,
    fillEmptyGradesWithNP,
    importGradesToBookColumn,
    restoreFolderCellCalculation,
    restoreFolderCalculation,
    restoreRubricCellCalculation,
    setCellPendingIgnore,
    setMultipleCellsPendingIgnore,
    restoreMultipleManualOverrides,
    acceptMultipleAutoRecalcs,
    clearMultiplePendingAdjustments,
    markColumnsEducamosDone,
    updateColumnsBatch,
    recalculateActiveBook,
    saveRubric,
    deleteRubric,
    setColumnLomloeCriteria,
    setFolderLomloeCriteria,
    saveLomloeCurriculum,
    deleteLomloeCurriculum,
    resetDefaultLomloeCurricula,
    updateLomloeKeyCompetences,
    setColumnEducamosStatus,
    markCellEducamosUpdated,
    addPendingTask,
    updatePendingTask,
    togglePendingTask,
    deletePendingTask,
    clearCompletedPendingTasks,
    autoBackup,
    configureAutoBackupFolder,
    reactivateAutoBackup,
    disableAutoBackupFolder,
    saveManualBackup,
    loadDemoData,
    restoreBackup,
    resetAll,
  };

  return <GradebookContext.Provider value={value}>{children}</GradebookContext.Provider>;
};

export function useGradebook(): GradebookContextValue {
  const ctx = useContext(GradebookContext);
  if (!ctx) throw new Error('useGradebook debe usarse dentro de GradebookProvider');
  return ctx;
}
