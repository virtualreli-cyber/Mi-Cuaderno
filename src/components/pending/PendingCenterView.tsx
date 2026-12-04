import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Building2,
  Calculator,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ClipboardCopy,
  EyeOff,
  FileX2,
  Folder,
  GraduationCap,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { blendWithWhite, SCHOOL_DEFAULT_COLORS } from '../../constants/colors';
import { resolveStudentTags } from '../../constants/studentTags';
import { useGradebook } from '../../context/GradebookContext';
import {
  DEFAULT_LOMLOE_KEY_COMPETENCES,
  DEFAULT_LOMLOE_RELIGION_CURRICULA,
} from '../../data/lomloeReligion';
import {
  clampGradeForColumn,
  formatGrade,
  organizeStudentsForGrid,
  parseMixedInput,
} from '../../engine/gradeMath';
import { resolveBookCurriculum } from '../../engine/lomloe';
import {
  buildColumnAlphabeticalCopyText,
  collectPendingItems,
  compareCoursesAscending,
  groupPendingAlerts,
  type PendingAlertGroup,
  type PendingEducamosOutdatedColumn,
  type PendingEducamosUnsyncedColumn,
  type PendingIncompleteRubricColumn,
  type PendingMissingGradesColumn,
  type PendingMissingLomloeColumn,
  type PendingOverdueEmptyColumn,
} from '../../engine/pendingItems';
import { useDeviceProfile } from '../../hooks/useDeviceProfile';
import type {
  ClassBook,
  ColumnEntity,
  FolderEntity,
  StudentEntity,
} from '../../types/gradebook';
import { StudentTagIcon } from '../common/StudentTagIcon';
import { LomloeCriteriaPickerPopover } from '../lomloe/LomloeCriteriaPickerPopover';
import {
  buildEducamosCommentsTransferItem,
  buildEducamosTransferItem,
  createEducamosTransferBatch,
  sendBatchToEducamosExtension,
  type EducamosTransferItem,
} from '../../services/educamosBridge';

type PendingFilterTab =
  | 'IMMEDIATE'
  | 'EDUCAMOS'
  | 'EVALUATION'
  | 'ALERTS'
  | 'TASKS'
  | 'PLANNING';

type GroupByMode = 'CATEGORY' | 'CLASS';

const PENDING_PREFS_STORAGE_KEY = 'cuaderno_pending_center_prefs_v1';
const VALID_FILTER_TABS: readonly PendingFilterTab[] = [
  'IMMEDIATE',
  'EDUCAMOS',
  'EVALUATION',
  'ALERTS',
  'TASKS',
  'PLANNING',
];

interface PendingCenterPrefs {
  activeFilter: PendingFilterTab;
  groupBy: GroupByMode;
  selectedSchool: string;
  selectedBookId: string;
  selectedTabNorm: string;
  searchQuery: string;
  includeLockedTabs: boolean;
  showMutedPanel: boolean;
  showMutedEducamosPanel: boolean;
  showMutedRubricsPanel: boolean;
  showMutedManualPanel: boolean;
  showCompletedTasks: boolean;
}

const DEFAULT_PENDING_PREFS: PendingCenterPrefs = {
  activeFilter: 'IMMEDIATE',
  groupBy: 'CATEGORY',
  selectedSchool: 'ALL',
  selectedBookId: 'ALL',
  selectedTabNorm: 'ALL',
  searchQuery: '',
  includeLockedTabs: false,
  showMutedPanel: false,
  showMutedEducamosPanel: false,
  showMutedRubricsPanel: false,
  showMutedManualPanel: false,
  showCompletedTasks: false,
};

function loadPendingCenterPrefs(): PendingCenterPrefs {
  try {
    const raw = localStorage.getItem(PENDING_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PENDING_PREFS;
    const parsed = JSON.parse(raw) as Partial<PendingCenterPrefs>;
    return {
      activeFilter:
        parsed.activeFilter && VALID_FILTER_TABS.includes(parsed.activeFilter)
          ? parsed.activeFilter
          : DEFAULT_PENDING_PREFS.activeFilter,
      groupBy:
        parsed.groupBy === 'CLASS' || parsed.groupBy === 'CATEGORY'
          ? parsed.groupBy
          : DEFAULT_PENDING_PREFS.groupBy,
      selectedSchool:
        typeof parsed.selectedSchool === 'string' && parsed.selectedSchool
          ? parsed.selectedSchool
          : 'ALL',
      selectedBookId:
        typeof parsed.selectedBookId === 'string' && parsed.selectedBookId
          ? parsed.selectedBookId
          : 'ALL',
      selectedTabNorm:
        typeof parsed.selectedTabNorm === 'string' && parsed.selectedTabNorm
          ? parsed.selectedTabNorm
          : 'ALL',
      searchQuery: typeof parsed.searchQuery === 'string' ? parsed.searchQuery : '',
      includeLockedTabs: Boolean(parsed.includeLockedTabs),
      showMutedPanel: Boolean(parsed.showMutedPanel),
      showMutedEducamosPanel: Boolean(parsed.showMutedEducamosPanel),
      showMutedRubricsPanel: Boolean(parsed.showMutedRubricsPanel),
      showMutedManualPanel: Boolean(parsed.showMutedManualPanel),
      showCompletedTasks: Boolean(parsed.showCompletedTasks),
    };
  } catch {
    return DEFAULT_PENDING_PREFS;
  }
}

interface PendingCenterViewProps {
  onBackToBook: () => void;
  onOpenCellModal: (student: StudentEntity, column: ColumnEntity, bookId: string) => void;
  onOpenRubricGrader: (
    student: StudentEntity,
    column: ColumnEntity,
    bookId: string,
    students: StudentEntity[]
  ) => void;
  onOpenLomloeManager: () => void;
  onOpenAuth: () => void;
}

function normalizeTabKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatDateShort(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function getLocalTodayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const PendingCenterView: React.FC<PendingCenterViewProps> = ({
  onBackToBook,
  onOpenCellModal,
  onOpenRubricGrader,
  onOpenLomloeManager,
  onOpenAuth,
}) => {
  const device = useDeviceProfile();
  const {
    workspace,
    activeBook,
    syncConflicts,
    canUndo,
    undo,
    setCellData,
    updateColumn,
    fillEmptyGradesWithNP,
    restoreFolderCellCalculation,
    restoreRubricCellCalculation,
    setCellPendingIgnore,
    setMultipleCellsPendingIgnore,
    restoreMultipleManualOverrides,
    acceptMultipleAutoRecalcs,
    clearMultiplePendingAdjustments,
    markColumnsEducamosDone,
    updateColumnsBatch,
    setColumnLomloeCriteria,
    setColumnEducamosStatus,
    markCellEducamosUpdated,
    addPendingTask,
    togglePendingTask,
    deletePendingTask,
    clearCompletedPendingTasks,
    navigateToTarget,
  } = useGradebook();

  const initialPrefs = useMemo(() => loadPendingCenterPrefs(), []);

  const [activeFilter, setActiveFilter] = useState<PendingFilterTab>(initialPrefs.activeFilter);
  const [groupBy, setGroupBy] = useState<GroupByMode>(initialPrefs.groupBy);
  const [selectedSchool, setSelectedSchool] = useState<string>(initialPrefs.selectedSchool);
  const [selectedBookId, setSelectedBookId] = useState<string>(initialPrefs.selectedBookId);
  const [selectedTabNorm, setSelectedTabNorm] = useState<string>(initialPrefs.selectedTabNorm);
  const [searchQuery, setSearchQuery] = useState(initialPrefs.searchQuery);
  const [includeLockedTabs, setIncludeLockedTabs] = useState(initialPrefs.includeLockedTabs);

  // Per-card expanded state for large missing-student lists
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [showMutedPanel, setShowMutedPanel] = useState(initialPrefs.showMutedPanel);
  const [showMutedEducamosPanel, setShowMutedEducamosPanel] = useState(
    initialPrefs.showMutedEducamosPanel
  );
  const [showMutedRubricsPanel, setShowMutedRubricsPanel] = useState(
    initialPrefs.showMutedRubricsPanel
  );
  const [showMutedManualPanel, setShowMutedManualPanel] = useState(
    initialPrefs.showMutedManualPanel
  );
  const [showCompletedTasks, setShowCompletedTasks] = useState(initialPrefs.showCompletedTasks);

  useEffect(() => {
    try {
      const payload: PendingCenterPrefs = {
        activeFilter,
        groupBy,
        selectedSchool,
        selectedBookId,
        selectedTabNorm,
        searchQuery,
        includeLockedTabs,
        showMutedPanel,
        showMutedEducamosPanel,
        showMutedRubricsPanel,
        showMutedManualPanel,
        showCompletedTasks,
      };
      localStorage.setItem(PENDING_PREFS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    activeFilter,
    groupBy,
    selectedSchool,
    selectedBookId,
    selectedTabNorm,
    searchQuery,
    includeLockedTabs,
    showMutedPanel,
    showMutedEducamosPanel,
    showMutedRubricsPanel,
    showMutedManualPanel,
    showCompletedTasks,
  ]);

  // If a persisted class filter points to a deleted class, reset it safely
  useEffect(() => {
    if (
      selectedBookId !== 'ALL' &&
      !workspace.classes.some((c) => c.id === selectedBookId)
    ) {
      setSelectedBookId('ALL');
    }
  }, [selectedBookId, workspace.classes]);

  // Inline quick grade inputs keyed by `${bookId}::${columnId}::${studentId}`
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, string>>({});
  const inlineInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Manual task creation state
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskNotes, setNewTaskNotes] = useState('');
  const [newTaskBookId, setNewTaskBookId] = useState<string>('');
  const [newTaskDueDate, setNewTaskDueDate] = useState<string>('');
  const [showNewTaskExtras, setShowNewTaskExtras] = useState(false);

  // Inline LOMLOE picker popover state
  const [lomloePopover, setLomloePopover] = useState<{
    bookId: string;
    column: ColumnEntity;
    anchorRect: { top: number; left: number; width: number; bottom: number };
  } | null>(null);
  const [copiedLomloeIds, setCopiedLomloeIds] = useState<string[]>([]);

  // Discreet toast feedback
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2800);
  };

  // Support Ctrl/Cmd + Z undo directly inside PendingCenterView when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'z') return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable)
      ) {
        return;
      }
      if (!canUndo) return;
      e.preventDefault();
      undo();
      showToast('Último cambio deshecho');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canUndo, undo]);

  const todayISO = useMemo(() => getLocalTodayISO(), []);

  const snapshot = useMemo(
    () =>
      collectPendingItems(workspace, {
        includeLockedTabs,
        todayISO,
        syncConflictsCount: syncConflicts.length,
      }),
    [workspace, includeLockedTabs, todayISO, syncConflicts.length]
  );

  const bookMap = useMemo(
    () => new Map<string, ClassBook>(workspace.classes.map((c) => [c.id, c])),
    [workspace.classes]
  );

  const keyCompetences = useMemo(
    () =>
      workspace.lomloeKeyCompetences && workspace.lomloeKeyCompetences.length > 0
        ? workspace.lomloeKeyCompetences
        : DEFAULT_LOMLOE_KEY_COMPETENCES,
    [workspace.lomloeKeyCompetences]
  );

  const curricula = useMemo(
    () =>
      workspace.lomloeCurricula && workspace.lomloeCurricula.length > 0
        ? workspace.lomloeCurricula
        : DEFAULT_LOMLOE_RELIGION_CURRICULA,
    [workspace.lomloeCurricula]
  );

  // Available schools & tabs for scope filters
  const schoolOptions = useMemo(() => {
    const preferredOrder = ['Ribarroja', 'Manises'];
    const found = new Set<string>();
    for (const c of workspace.classes) {
      found.add(c.school?.trim() || 'Otras clases');
    }
    const ordered: string[] = [];
    for (const p of preferredOrder) {
      if (found.has(p)) ordered.push(p);
    }
    for (const s of found) {
      if (!ordered.includes(s) && s !== 'Otras clases') ordered.push(s);
    }
    if (found.has('Otras clases')) ordered.push('Otras clases');
    return ordered;
  }, [workspace.classes]);

  const tabOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of workspace.classes) {
      for (const t of c.tabs) {
        if (t.isLocked && !includeLockedTabs) continue;
        const k = normalizeTabKey(t.title);
        if (k && !map.has(k)) map.set(k, t.title.trim());
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [workspace.classes, includeLockedTabs]);

  const classOptionsForSchool = useMemo(() => {
    const base =
      selectedSchool === 'ALL'
        ? workspace.classes
        : workspace.classes.filter(
            (c) => (c.school?.trim() || 'Otras clases') === selectedSchool
          );
    return [...base].sort((a, b) => compareCoursesAscending(a.name, b.name));
  }, [workspace.classes, selectedSchool]);

  const normSearch = searchQuery.trim().toLowerCase();

  const matchesScope = (
    item: {
      bookId?: string | null;
      school?: string;
      tabTitle?: string;
    },
    extraSearchTexts: string[] = []
  ): boolean => {
    if (selectedSchool !== 'ALL') {
      if (!item.school || item.school !== selectedSchool) return false;
    }
    if (selectedBookId !== 'ALL') {
      if (!item.bookId || item.bookId !== selectedBookId) return false;
    }
    if (selectedTabNorm !== 'ALL' && item.tabTitle !== undefined) {
      if (normalizeTabKey(item.tabTitle) !== selectedTabNorm) return false;
    }
    if (normSearch) {
      const hay = extraSearchTexts.join(' ').toLowerCase();
      if (!hay.includes(normSearch)) return false;
    }
    return true;
  };

  // Filtered datasets
  const filtered = useMemo(() => {
    const educamosOutdated = snapshot.educamosOutdated.filter((item) =>
      matchesScope(item, [
        item.bookName,
        item.tabTitle,
        item.folderTitle ?? '',
        item.column.title,
        ...item.dirtyStudents.map((d) => `${d.student.lastName} ${d.student.firstName}`),
      ])
    );
    const educamosPending = snapshot.educamosPending.filter((item) =>
      matchesScope(item, [
        item.bookName,
        item.tabTitle,
        item.folderTitle ?? '',
        item.column.title,
      ])
    );
    const missingGrades = snapshot.missingGrades.filter((item) =>
      matchesScope(item, [
        item.bookName,
        item.tabTitle,
        item.folderTitle ?? '',
        item.column.title,
        ...item.missingStudents.map(
          (m) => `${m.student.lastName} ${m.student.firstName} ${m.comment}`
        ),
      ])
    );
    const incompleteRubrics = snapshot.incompleteRubrics.filter((item) =>
      matchesScope(item, [
        item.bookName,
        item.tabTitle,
        item.folderTitle ?? '',
        item.column.title,
        item.rubricTitle,
        ...item.incompleteStudents.map((s) => `${s.student.lastName} ${s.student.firstName}`),
      ])
    );
    const alerts = snapshot.alerts.filter((item) => {
      const colOrFolderTitle =
        item.kind === 'AUTO_RECALC'
          ? item.folder.title
          : item.kind === 'MANUAL_OVERRIDE'
            ? (item.folder?.title ?? item.column?.title ?? '')
            : item.column.title;
      const commentTxt = item.kind === 'AUTO_RECALC' ? '' : item.comment;
      return matchesScope(item, [
        item.bookName,
        item.tabTitle,
        colOrFolderTitle,
        `${item.student.lastName} ${item.student.firstName}`,
        commentTxt,
      ]);
    });
    const overdueEmpty = snapshot.overdueEmpty.filter((item) =>
      matchesScope(item, [
        item.bookName,
        item.tabTitle,
        item.folderTitle ?? '',
        item.column.title,
        item.date,
      ])
    );
    const missingLomloe = snapshot.missingLomloe.filter((item) =>
      matchesScope(item, [
        item.bookName,
        item.tabTitle,
        item.folderTitle ?? '',
        item.column.title,
        item.curriculumName,
      ])
    );
    const filterManualTask = (task: (typeof snapshot.activeManualTasks)[number]) => {
      const linkedBook = task.bookId ? bookMap.get(task.bookId) : undefined;
      const school = linkedBook ? linkedBook.school?.trim() || 'Otras clases' : undefined;
      if (selectedSchool !== 'ALL' && school !== selectedSchool) return false;
      if (selectedBookId !== 'ALL' && task.bookId !== selectedBookId) return false;
      if (normSearch) {
        const hay = `${task.title} ${task.notes ?? ''} ${linkedBook?.name ?? ''}`.toLowerCase();
        if (!hay.includes(normSearch)) return false;
      }
      return true;
    };
    const activeManualTasks = snapshot.activeManualTasks.filter(filterManualTask);
    const completedManualTasks = snapshot.completedManualTasks.filter(filterManualTask);

    return {
      educamosOutdated,
      educamosPending,
      missingGrades,
      incompleteRubrics,
      alerts,
      overdueEmpty,
      missingLomloe,
      activeManualTasks,
      completedManualTasks,
    };
  }, [
    snapshot,
    selectedSchool,
    selectedBookId,
    selectedTabNorm,
    normSearch,
    bookMap,
  ]);

  const alertGroups = useMemo(() => groupPendingAlerts(filtered.alerts), [filtered.alerts]);

  const filteredCounts = {
    educamos: filtered.educamosOutdated.length + filtered.educamosPending.length,
    evaluation: filtered.missingGrades.length + filtered.incompleteRubrics.length,
    alerts: filtered.alerts.length,
    tasks: filtered.activeManualTasks.length,
    planning: filtered.overdueEmpty.length + filtered.missingLomloe.length,
    immediate:
      filtered.educamosOutdated.length +
      filtered.educamosPending.length +
      filtered.missingGrades.length +
      filtered.incompleteRubrics.length +
      filtered.alerts.length +
      filtered.activeManualTasks.length,
  };

  const formatStudentName = (st: StudentEntity): string =>
    workspace.settings.nameFormat === 'FIRST_LAST'
      ? `${st.firstName} ${st.lastName}`
      : `${st.lastName}, ${st.firstName}`;

  const handleJumpToGrid = (target: {
    bookId: string;
    tabId: string;
    columnId?: string;
    folderId?: string | null;
    studentId?: string;
  }) => {
    navigateToTarget(target);
    onBackToBook();
  };

  const handleCopyColumnGrades = async (bookId: string, col: ColumnEntity) => {
    const book = bookMap.get(bookId);
    if (!book) return;
    const text = buildColumnAlphabeticalCopyText(book, col);
    const ok = await copyTextToClipboard(text);
    showToast(
      ok
        ? `Notas de «${col.title}» copiadas (A–Z por apellidos)`
        : 'No se pudo copiar al portapapeles'
    );
  };

  const handleSendSingleToEducamos = async (
    bookId: string,
    col: ColumnEntity,
    mode: 'FULL' | 'DIFF_ONLY'
  ) => {
    const book = bookMap.get(bookId);
    if (!book) return;
    const item =
      col.type === 'TEXT'
        ? buildEducamosCommentsTransferItem(book, col, mode)
        : buildEducamosTransferItem(book, col, mode);
    const entryCount =
      item.itemKind === 'COMMENTS' ? (item.comments?.length ?? 0) : item.grades.length;
    if (entryCount === 0) {
      showToast(
        col.type === 'TEXT'
          ? `No hay comentarios para enviar en «${col.title}»`
          : `No hay notas para enviar en «${col.title}»`
      );
      return;
    }
    const batch = createEducamosTransferBatch({
      label: `${book.name} · ${col.title}`,
      items: [item],
      mergeStrategy: 'UPSERT',
    });
    const res = await sendBatchToEducamosExtension(batch);
    if (res.deliveredToExtension || res.syncedToCloud) {
      const cloudNote = res.syncedToCloud ? ' · disponible en todos los espacios' : '';
      showToast(
        mode === 'DIFF_ONLY'
          ? `«${col.title}»: ${res.studentEntryCount} ${
              res.studentEntryCount === 1 ? 'cambio enviado' : 'cambios enviados'
            } a Educamos${cloudNote}`
          : `«${col.title}» enviada a Educamos (${res.studentEntryCount} alumnos${cloudNote})`
      );
    } else if (res.copiedToClipboard) {
      showToast('Extensión no detectada: lote copiado al portapapeles como respaldo');
    } else {
      showToast('No se detectó la extensión de Educamos en este navegador');
    }
  };

  const handleSendBatchToEducamos = async (
    outdatedItems: PendingEducamosOutdatedColumn[],
    pendingItems: PendingEducamosUnsyncedColumn[],
    customLabel?: string,
    replaceSchool?: string
  ) => {
    const transferItems: EducamosTransferItem[] = [];
    for (const item of outdatedItems) {
      const book = bookMap.get(item.bookId);
      if (!book) continue;
      transferItems.push(
        item.column.type === 'TEXT'
          ? buildEducamosCommentsTransferItem(book, item.column, 'DIFF_ONLY')
          : buildEducamosTransferItem(book, item.column, 'DIFF_ONLY')
      );
    }
    for (const item of pendingItems) {
      const book = bookMap.get(item.bookId);
      if (!book) continue;
      transferItems.push(
        item.column.type === 'TEXT'
          ? buildEducamosCommentsTransferItem(book, item.column, 'FULL')
          : buildEducamosTransferItem(book, item.column, 'FULL')
      );
    }
    if (transferItems.length === 0) {
      showToast('No hay columnas pendientes para enviar a Educamos');
      return;
    }
    const uniqueBooks = new Set(transferItems.map((i) => i.bookId)).size;
    const label =
      customLabel ||
      (selectedSchool !== 'ALL'
        ? `Pendientes de ${selectedSchool} (${transferItems.length} col.)`
        : `Pendientes Educamos (${transferItems.length} col. · ${uniqueBooks} ${
            uniqueBooks === 1 ? 'curso' : 'cursos'
          })`);
    const batch = createEducamosTransferBatch({
      label,
      items: transferItems,
      mergeStrategy: replaceSchool ? 'REPLACE_ALL' : 'UPSERT',
      replaceSchool,
    });
    const res = await sendBatchToEducamosExtension(batch);
    if (res.deliveredToExtension || res.syncedToCloud) {
      const cloudNote = res.syncedToCloud ? ' · disponible en Ribarroja y Manises' : '';
      showToast(
        `Lote enviado a Educamos: ${res.itemCount} ${
          res.itemCount === 1 ? 'columna' : 'columnas'
        } (${uniqueBooks} ${uniqueBooks === 1 ? 'curso' : 'cursos'}${cloudNote})`
      );
    } else if (res.copiedToClipboard) {
      showToast(
        `Extensión no detectada: lote de ${res.itemCount} col. copiado al portapapeles`
      );
    } else {
      showToast('No se detectó la extensión de Educamos en este navegador');
    }
  };

  const handleSaveInlineGrade = (
    bookId: string,
    col: ColumnEntity,
    student: StudentEntity,
    draftKey: string,
    nextFocusKey?: string
  ) => {
    const raw = (gradeDrafts[draftKey] ?? '').trim();
    if (!raw) return;
    const parsed = parseMixedInput(raw);
    const clamped =
      parsed.grade !== null ? clampGradeForColumn(parsed.grade, col) : null;
    if (clamped === null && !parsed.comment) return;

    setCellData(student.id, col.id, clamped, parsed.comment, {
      bookId,
      preserveExistingComment: !parsed.comment,
    });
    setGradeDrafts((prev) => {
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
    showToast(
      clamped !== null
        ? `${student.lastName}: ${formatGrade(clamped, col.decimals)} guardado`
        : `${student.lastName}: comentario guardado`
    );
    if (nextFocusKey) {
      requestAnimationFrame(() => {
        inlineInputRefs.current[nextFocusKey]?.focus();
      });
    }
  };

  const handleQuickNP = (bookId: string, col: ColumnEntity, student: StudentEntity) => {
    const zero = clampGradeForColumn(0, col) ?? 0;
    setCellData(student.id, col.id, zero, 'NP', { bookId });
    showToast(`${student.lastName}: 0 (NP) guardado`);
  };

  const handleOpenRubricForBook = (bookId: string, col: ColumnEntity, student: StudentEntity) => {
    const book = bookMap.get(bookId);
    if (!book) return;
    const tab = book.tabs.find((t) => t.columns.some((c) => c.id === col.id)) ?? book.tabs[0] ?? null;
    const sorted = organizeStudentsForGrid(book, tab, '').visibleStudents;
    onOpenRubricGrader(student, col, bookId, sorted);
  };

  const handleOpenFolderEditModal = (
    bookId: string,
    folder: FolderEntity,
    student: StudentEntity
  ) => {
    const syntheticCol: ColumnEntity = {
      id: folder.id,
      folderId: null,
      title: `Carpeta: ${folder.title}`,
      color: folder.color,
      width: folder.width ?? 80,
      orderIndex: folder.orderIndex,
      type: 'NUMERIC',
      minValue: 0,
      maxValue: 10,
      decimals: 2,
      passThreshold: bookMap.get(bookId)?.passThreshold ?? 5,
      colorMode: folder.colorMode ?? 'NONE',
    };
    onOpenCellModal(student, syntheticCol, bookId);
  };

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    const created = addPendingTask({
      title: newTaskTitle,
      notes: newTaskNotes || undefined,
      bookId: newTaskBookId || null,
      dueDate: newTaskDueDate || undefined,
    });
    if (!created) return;
    setNewTaskTitle('');
    setNewTaskNotes('');
    setNewTaskDueDate('');
    setShowNewTaskExtras(false);
    showToast('Tarea añadida a Pendientes');
  };

  const hasActiveScopeFilters =
    selectedSchool !== 'ALL' ||
    selectedBookId !== 'ALL' ||
    selectedTabNorm !== 'ALL' ||
    Boolean(normSearch);

  const resetScopeFilters = () => {
    setSelectedSchool('ALL');
    setSelectedBookId('ALL');
    setSelectedTabNorm('ALL');
    setSearchQuery('');
  };

  // =========================================================================
  // Reusable Card Renderers
  // =========================================================================
  const renderBookBadge = (bookName: string, bookColor: string, tabTitle?: string, folderTitle?: string | null) => (
    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
      <span
        style={{
          backgroundColor: blendWithWhite(bookColor, 0.65),
          borderColor: blendWithWhite(bookColor, 0.25),
        }}
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold text-slate-900 shrink-0"
      >
        <span
          className="w-2 h-2 rounded-full border border-black/15 shrink-0"
          style={{ backgroundColor: bookColor }}
        />
        <span>{bookName}</span>
      </span>
      {tabTitle && (
        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold">
          {tabTitle}
        </span>
      )}
      {folderTitle && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100/80 text-slate-500 text-[11px] font-medium">
          <Folder className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="truncate max-w-[140px]">{folderTitle}</span>
        </span>
      )}
    </div>
  );

  const renderEducamosOutdatedCard = (item: PendingEducamosOutdatedColumn) => (
    <div
      key={`ed-out::${item.bookId}::${item.column.id}`}
      className="rounded-2xl border border-orange-200/90 bg-white shadow-2xs overflow-hidden"
    >
      <div className="px-3.5 py-2.5 bg-orange-50/70 border-b border-orange-200/70 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          {renderBookBadge(item.bookName, item.bookColor, item.tabTitle, item.folderTitle)}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-slate-900">{item.column.title}</span>
            <span className="px-2 py-0.5 rounded-full bg-orange-500 text-white text-[10.5px] font-bold tabular-nums">
              {item.dirtyStudents.length}{' '}
              {item.column.type === 'TEXT'
                ? item.dirtyStudents.length === 1
                  ? 'comentario cambiado'
                  : 'comentarios cambiados'
                : item.dirtyStudents.length === 1
                  ? 'nota cambiada'
                  : 'notas cambiadas'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleSendSingleToEducamos(item.bookId, item.column, 'DIFF_ONLY')}
            title="Enviar solo las notas cambiadas de esta columna a la extensión de Educamos"
            className="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Enviar cambios</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyColumnGrades(item.bookId, item.column)}
            title="Copiar todas las notas de esta columna en orden alfabético (A–Z)"
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Copiar A–Z</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setColumnEducamosStatus(item.column.id, 'DONE', item.bookId);
              showToast(`«${item.column.title}» actualizada en Educamos`);
            }}
            className="px-3 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Actualizar toda la columna</span>
          </button>
          <button
            type="button"
            onClick={() => {
              updateColumn(item.column.id, { excludeFromEducamos: true }, item.bookId);
              showToast(`«${item.column.title}» marcada como «No Educamos»`);
            }}
            title="Excluir esta columna de Educamos (no contará ni aparecerá en pendientes de Educamos)"
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1 transition-colors"
          >
            <Ban className="w-3.5 h-3.5" aria-hidden="true" />
            <span>No Educamos</span>
          </button>
          <button
            type="button"
            onClick={() =>
              handleJumpToGrid({
                bookId: item.bookId,
                tabId: item.tabId,
                columnId: item.column.id,
                folderId: item.folderId,
              })
            }
            title="Ir a esta columna en el cuaderno"
            className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
          >
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="divide-y divide-slate-100">
        {item.dirtyStudents.map(({ student, previousGrade, currentGrade, previousComment, currentComment }) => {
          const isTextCol = item.column.type === 'TEXT';
          const prevStr = isTextCol
            ? previousComment
              ? `«${previousComment.slice(0, 32)}${previousComment.length > 32 ? '…' : ''}»`
              : '(vacío)'
            : previousGrade !== null
              ? formatGrade(previousGrade, item.column.decimals)
              : '—';
          const currStr = isTextCol
            ? currentComment
              ? `«${currentComment.slice(0, 32)}${currentComment.length > 32 ? '…' : ''}»`
              : '(vacío)'
            : currentGrade !== null
              ? formatGrade(currentGrade, item.column.decimals)
              : '—';
          return (
            <div
              key={student.id}
              className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-orange-50/30 transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xs font-semibold text-slate-800 truncate">
                  {formatStudentName(student)}
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-orange-100/80 text-orange-900 text-xs font-bold tabular-nums shrink-0">
                  {prevStr} → {currStr}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    markCellEducamosUpdated(student.id, item.column.id, item.bookId);
                    showToast(`${student.lastName} marcado como actualizado en Educamos`);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-orange-300 bg-white hover:bg-orange-600 hover:text-white hover:border-orange-600 text-orange-800 text-xs font-semibold flex items-center gap-1 transition-colors"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Actualizado</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleJumpToGrid({
                      bookId: item.bookId,
                      tabId: item.tabId,
                      columnId: item.column.id,
                      folderId: item.folderId,
                      studentId: student.id,
                    })
                  }
                  title="Ver celda en el cuaderno"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderEducamosPendingCard = (item: PendingEducamosUnsyncedColumn) => (
    <div
      key={`ed-pend::${item.bookId}::${item.column.id}`}
      className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-2.5 hover:border-emerald-300 transition-colors"
    >
      <div className="min-w-0 space-y-1">
        {renderBookBadge(item.bookName, item.bookColor, item.tabTitle, item.folderTitle)}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-slate-900">{item.column.title}</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums ${
              item.isComplete
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {item.isComplete
              ? `Lista · ${item.gradedCount}/${item.totalStudents}${item.column.type === 'TEXT' ? ' com.' : ''}`
              : `En curso · ${item.gradedCount}/${item.totalStudents}${item.column.type === 'TEXT' ? ' com.' : ''}`}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => void handleSendSingleToEducamos(item.bookId, item.column, 'FULL')}
          title="Enviar esta columna completa a la extensión de Educamos"
          className="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
        >
          <Send className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Enviar</span>
        </button>
        <button
          type="button"
          onClick={() => void handleCopyColumnGrades(item.bookId, item.column)}
          title="Copiar notas de esta columna en orden alfabético por apellidos (A–Z)"
          className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
        >
          <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Copiar A–Z</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setColumnEducamosStatus(item.column.id, 'DONE', item.bookId);
            showToast(`«${item.column.title}» marcada como pasada a Educamos`);
          }}
          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
        >
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Marcar pasada</span>
        </button>
        <button
          type="button"
          onClick={() => {
            updateColumn(item.column.id, { excludeFromEducamos: true }, item.bookId);
            showToast(`«${item.column.title}» marcada como «No Educamos»`);
          }}
          title="Excluir esta columna de Educamos (no contará ni aparecerá en pendientes de Educamos)"
          className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1 transition-colors"
        >
          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
          <span>No Educamos</span>
        </button>
        <button
          type="button"
          onClick={() =>
            handleJumpToGrid({
              bookId: item.bookId,
              tabId: item.tabId,
              columnId: item.column.id,
              folderId: item.folderId,
            })
          }
          title="Ir a esta columna en el cuaderno"
          className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
        >
          <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  const renderMissingGradesCard = (item: PendingMissingGradesColumn) => {
    const cardKey = `miss::${item.bookId}::${item.column.id}`;
    const defaultExpanded = item.missingStudents.length <= 6;
    const isExpanded = expandedCards[cardKey] ?? defaultExpanded;
    const pct = Math.round((item.gradedCount / Math.max(1, item.totalStudents)) * 100);

    return (
      <div
        key={cardKey}
        className="rounded-2xl border border-blue-200/80 bg-white shadow-2xs overflow-hidden"
      >
        <div className="px-3.5 py-2.5 bg-blue-50/50 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            {renderBookBadge(item.bookName, item.bookColor, item.tabTitle, item.folderTitle)}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setExpandedCards((prev) => ({ ...prev, [cardKey]: !isExpanded }))
                }
                className="inline-flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-blue-700 transition-colors text-left"
              >
                {isExpanded ? (
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                )}
                <span>{item.column.title}</span>
              </button>
              <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10.5px] font-bold tabular-nums">
                Faltan {item.missingStudents.length} de {item.totalStudents}
              </span>
              <div className="hidden sm:flex items-center gap-1.5">
                <div className="w-20 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-blue-500 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="text-[10.5px] text-slate-500 tabular-nums">{pct}%</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const res = fillEmptyGradesWithNP([item.column.id], item.bookId, {
                  excludeIgnoredMissing: true,
                });
                if (res.filledCount > 0) {
                  showToast(
                    `${res.filledCount} celdas rellenadas con 0 (NP) · Ctrl/Cmd+Z para deshacer`
                  );
                }
              }}
              title="Rellenar todos los alumnos sin nota de esta columna con 0 (NP)"
              className="px-2.5 py-1.5 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-xs font-semibold flex items-center gap-1 transition-colors"
            >
              <FileX2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>0 NP ({item.missingStudents.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                updateColumn(item.column.id, { ignorePendingMissing: true }, item.bookId);
                showToast(`«${item.column.title}» omitida de «Por evaluar»`);
              }}
              title="Omitir toda esta columna de «Por evaluar» (útil para tareas voluntarias o recuperaciones)"
              data-ignore-missing-col={item.column.id}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1 transition-colors"
            >
              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Omitir</span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleJumpToGrid({
                  bookId: item.bookId,
                  tabId: item.tabId,
                  columnId: item.column.id,
                  folderId: item.folderId,
                })
              }
              title="Ir a esta columna en el cuaderno"
              className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
            >
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="divide-y divide-slate-100">
            {item.missingStudents.map((entry, idx) => {
              const draftKey = `${item.bookId}::${item.column.id}::${entry.student.id}`;
              const nextEntry = item.missingStudents[idx + 1];
              const nextKey = nextEntry
                ? `${item.bookId}::${item.column.id}::${nextEntry.student.id}`
                : undefined;
              const tags = resolveStudentTags(entry.student.tags);

              return (
                <div
                  key={entry.student.id}
                  className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50/80 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-800">
                        {formatStudentName(entry.student)}
                      </span>
                      {tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag.rawKey}
                          title={tag.label}
                          style={{
                            color: tag.color,
                            backgroundColor: tag.bgColor,
                            borderColor: tag.borderColor,
                          }}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold"
                        >
                          <StudentTagIcon name={tag.iconName} className="w-3 h-3 shrink-0" />
                          <span className="hidden sm:inline">{tag.shortLabel}</span>
                        </span>
                      ))}
                      {entry.pendingAdjustment !== undefined && (
                        <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-bold tabular-nums">
                          {entry.pendingAdjustment > 0 ? '+' : ''}
                          {String(entry.pendingAdjustment).replace('.', ',')} en cola
                        </span>
                      )}
                    </div>
                    {entry.comment && (
                      <div className="text-[11px] text-slate-500 flex items-center gap-1">
                        <MessageSquare className="w-3 h-3 shrink-0 text-slate-400" />
                        <span className="truncate italic">«{entry.comment}»</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.column.type === 'RUBRIC' ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            handleOpenRubricForBook(item.bookId, item.column, entry.student)
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                        >
                          <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Evaluar rúbrica</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickNP(item.bookId, item.column, entry.student)}
                          title="Poner 0 y comentario NP"
                          className="px-2 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors"
                        >
                          NP
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-1">
                          <input
                            ref={(el) => {
                              inlineInputRefs.current[draftKey] = el;
                            }}
                            type="text"
                            inputMode="decimal"
                            value={gradeDrafts[draftKey] ?? ''}
                            onChange={(e) =>
                              setGradeDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveInlineGrade(
                                  item.bookId,
                                  item.column,
                                  entry.student,
                                  draftKey,
                                  nextKey
                                );
                              }
                            }}
                            placeholder={`Nota (${item.column.minValue}–${item.column.maxValue})`}
                            aria-label={`Nota para ${formatStudentName(entry.student)} en ${item.column.title}`}
                            className={`${
                              device.isTouch ? 'h-9 w-28 text-sm' : 'h-8 w-28 text-xs'
                            } px-2.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 tabular-nums`}
                          />
                          {(gradeDrafts[draftKey] ?? '').trim().length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleSaveInlineGrade(
                                  item.bookId,
                                  item.column,
                                  entry.student,
                                  draftKey,
                                  nextKey
                                )
                              }
                              title="Guardar nota"
                              className="h-8 px-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleQuickNP(item.bookId, item.column, entry.student)}
                          title="Poner 0 y comentario NP"
                          className="h-8 px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors"
                        >
                          NP
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCellModal(entry.student, item.column, item.bookId)
                          }
                          title="Abrir teclado numérico y comentarios"
                          className="h-8 w-8 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center transition-colors"
                        >
                          <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCellPendingIgnore(
                          entry.student.id,
                          item.column.id,
                          { ignorePendingMissing: true },
                          item.bookId
                        );
                        showToast(
                          `${entry.student.lastName} omitido de «${item.column.title}»`
                        );
                      }}
                      title="Omitir solo a este alumno de «Por evaluar»"
                      data-ignore-missing-cell={`${item.column.id}::${entry.student.id}`}
                      className="px-2 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1 transition-colors"
                    >
                      <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Ignorar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToGrid({
                          bookId: item.bookId,
                          tabId: item.tabId,
                          columnId: item.column.id,
                          folderId: item.folderId,
                          studentId: entry.student.id,
                        })
                      }
                      title="Ver celda en el cuaderno"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderIncompleteRubricCard = (item: PendingIncompleteRubricColumn) => (
    <div
      key={`rub-inc::${item.bookId}::${item.column.id}`}
      className="rounded-2xl border border-purple-200/90 bg-white shadow-2xs overflow-hidden"
    >
      <div className="px-3.5 py-2.5 bg-purple-50/60 border-b border-purple-100 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          {renderBookBadge(item.bookName, item.bookColor, item.tabTitle, item.folderTitle)}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-slate-900">{item.column.title}</span>
            <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[10.5px] font-bold">
              {item.incompleteStudents.length}{' '}
              {item.incompleteStudents.length === 1 ? 'rúbrica a medias' : 'rúbricas a medias'}
            </span>
            <span className="text-[11px] text-purple-700/80">
              (criterios sin marcar = 0)
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              updateColumn(item.column.id, { ignorePendingIncompleteRubric: true }, item.bookId);
              showToast(`«${item.column.title}» omitida de «Rúbricas incompletas»`);
            }}
            title="Omitir toda esta columna de «Rúbricas incompletas»"
            aria-label={`Omitir ${item.column.title} de rúbricas incompletas`}
            data-ignore-incomplete-rubric-col={item.column.id}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1 transition-colors"
          >
            <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Omitir</span>
          </button>
          <button
            type="button"
            onClick={() =>
              handleJumpToGrid({
                bookId: item.bookId,
                tabId: item.tabId,
                columnId: item.column.id,
                folderId: item.folderId,
              })
            }
            title="Ir a esta columna en el cuaderno"
            className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
          >
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="divide-y divide-slate-100">
        {item.incompleteStudents.map((stEntry) => (
          <div
            key={stEntry.student.id}
            className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-purple-50/25 transition-colors"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-800">
                {formatStudentName(stEntry.student)}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-purple-100/80 text-purple-900 text-[11px] font-bold tabular-nums">
                {stEntry.evaluatedCount}/{stEntry.totalCriteria} criterios
              </span>
              {stEntry.currentGrade !== null && (
                <span className="text-xs text-slate-500 tabular-nums">
                  Nota actual: <strong className="text-slate-700">{formatGrade(stEntry.currentGrade, item.column.decimals)}</strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCellPendingIgnore(
                    stEntry.student.id,
                    item.column.id,
                    { ignorePendingIncompleteRubric: true },
                    item.bookId
                  );
                  showToast(
                    `Aviso ocultado para ${stEntry.student.lastName} en «${item.column.title}»`
                  );
                }}
                title="Ocultar aviso de rúbrica incompleta solo para este alumno"
                aria-label={`Ocultar aviso de rúbrica incompleta de ${formatStudentName(stEntry.student)}`}
                data-ignore-incomplete-rubric-cell={`${item.column.id}::${stEntry.student.id}`}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1 transition-colors"
              >
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ignorar</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleOpenRubricForBook(item.bookId, item.column, stEntry.student)
                }
                className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Completar rúbrica</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  const renderAlertGroupCard = (grp: PendingAlertGroup) => {
    const defaultExpanded = grp.entries.length <= 6;
    const isExpanded = expandedCards[grp.id] ?? defaultExpanded;

    if (grp.kind === 'MANUAL_OVERRIDE_GROUP') {
      const targetId = grp.targetKind === 'FOLDER' ? grp.folder!.id : grp.column!.id;
      const targetTitle =
        grp.targetKind === 'FOLDER'
          ? `Carpeta «${grp.folder!.title}»`
          : `Rúbrica «${grp.column!.title}»`;
      return (
        <div
          key={grp.id}
          data-manual-override-group={grp.id}
          className="rounded-2xl border border-amber-200 bg-white shadow-2xs overflow-hidden"
        >
          <div className="px-3.5 py-2.5 bg-amber-50/60 border-b border-amber-100 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              {renderBookBadge(grp.bookName, grp.bookColor, grp.tabTitle, grp.folderTitle)}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCards((prev) => ({ ...prev, [grp.id]: !isExpanded }))
                  }
                  className="inline-flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-amber-800 transition-colors text-left"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <span>{targetTitle}</span>
                </button>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10.5px] font-bold tabular-nums">
                  {grp.entries.length}{' '}
                  {grp.entries.length === 1 ? 'nota manual' : 'notas manuales'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMultipleCellsPendingIgnore(
                    grp.bookId,
                    grp.entries.map((e) => ({ studentId: e.student.id, targetId })),
                    { ignorePendingManualOverride: true }
                  );
                  showToast(
                    `${grp.entries.length} ${
                      grp.entries.length === 1 ? 'aviso ocultado' : 'avisos ocultados'
                    } (notas manuales conservadas)`
                  );
                }}
                title="Ocultar todos los avisos de esta tarea/carpeta manteniendo las notas manuales"
                data-ignore-manual-group={grp.id}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1 transition-colors"
              >
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ocultar todos ({grp.entries.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  restoreMultipleManualOverrides(
                    grp.bookId,
                    grp.entries.map((e) => ({
                      studentId: e.student.id,
                      targetKind: grp.targetKind,
                      targetId,
                    }))
                  );
                  showToast(`Cálculo automático restituido en ${targetTitle}`);
                }}
                title="Descartar notas manuales y restaurar el cálculo automático en toda esta tarea/carpeta"
                className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Restituir todos</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleJumpToGrid({
                    bookId: grp.bookId,
                    tabId: grp.tabId,
                    ...(grp.column ? { columnId: grp.column.id } : {}),
                    ...(grp.folder ? { folderId: grp.folder.id } : grp.folderId ? { folderId: grp.folderId } : {}),
                  })
                }
                title="Ir al cuaderno"
                className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
              >
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {isExpanded && (
            <div className="divide-y divide-slate-100">
              {grp.entries.map((entry) => (
                <div
                  key={entry.alertId}
                  data-manual-override-alert={entry.alertId}
                  className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-amber-50/25 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        {formatStudentName(entry.student)}
                      </span>
                      {entry.manualGrade !== null && (
                        <span className="text-xs font-bold text-slate-800 tabular-nums">
                          Manual: {formatGrade(entry.manualGrade, grp.decimals)}
                          {entry.computedGrade !== null && (
                            <span className="font-normal text-slate-500">
                              {' '}
                              (calculada: {formatGrade(entry.computedGrade, grp.decimals)})
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    {entry.comment && (
                      <div className="text-[11px] text-slate-500 italic">«{entry.comment}»</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setCellPendingIgnore(
                          entry.student.id,
                          targetId,
                          { ignorePendingManualOverride: true },
                          grp.bookId
                        );
                        showToast('Aviso ocultado (la nota manual se conserva)');
                      }}
                      title="Ocultar solo este aviso manteniendo la nota manual"
                      data-ignore-manual-override={entry.alertId}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1 transition-colors"
                    >
                      <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ocultar aviso</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (grp.targetKind === 'FOLDER' && grp.folder) {
                          restoreFolderCellCalculation(entry.student.id, grp.folder.id, grp.bookId);
                        } else if (grp.targetKind === 'RUBRIC' && grp.column) {
                          restoreRubricCellCalculation(entry.student.id, grp.column.id, grp.bookId);
                        }
                        showToast('Cálculo automático restituido');
                      }}
                      title="Descartar la nota manual y restaurar el cálculo automático"
                      className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Restituir</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (grp.targetKind === 'FOLDER' && grp.folder) {
                          handleOpenFolderEditModal(grp.bookId, grp.folder, entry.student);
                        } else if (grp.targetKind === 'RUBRIC' && grp.column) {
                          handleOpenRubricForBook(grp.bookId, grp.column, entry.student);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToGrid({
                          bookId: grp.bookId,
                          tabId: grp.tabId,
                          ...(grp.column ? { columnId: grp.column.id } : {}),
                          ...(grp.folder
                            ? { folderId: grp.folder.id }
                            : grp.folderId
                              ? { folderId: grp.folderId }
                              : {}),
                          studentId: entry.student.id,
                        })
                      }
                      title="Ver celda en el cuaderno"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (grp.kind === 'AUTO_RECALC_GROUP') {
      return (
        <div
          key={grp.id}
          data-auto-recalc-group={grp.id}
          className="rounded-2xl border border-amber-200 bg-white shadow-2xs overflow-hidden"
        >
          <div className="px-3.5 py-2.5 bg-amber-50/60 border-b border-amber-100 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              {renderBookBadge(grp.bookName, grp.bookColor, grp.tabTitle)}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCards((prev) => ({ ...prev, [grp.id]: !isExpanded }))
                  }
                  className="inline-flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-amber-800 transition-colors text-left"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <span>Carpeta «{grp.folder.title}»</span>
                </button>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10.5px] font-bold tabular-nums">
                  <RotateCcw className="w-3 h-3" />
                  {grp.entries.length}{' '}
                  {grp.entries.length === 1 ? 'nota recalculada' : 'notas recalculadas'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  acceptMultipleAutoRecalcs(
                    grp.bookId,
                    grp.entries.map((e) => ({
                      studentId: e.student.id,
                      folderId: grp.folder.id,
                    }))
                  );
                  showToast(
                    `${grp.entries.length} ${
                      grp.entries.length === 1 ? 'recálculo aceptado' : 'recálculos aceptados'
                    }`
                  );
                }}
                className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1 transition-colors"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Aceptar todos ({grp.entries.length})</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleJumpToGrid({
                    bookId: grp.bookId,
                    tabId: grp.tabId,
                    folderId: grp.folder.id,
                  })
                }
                title="Ir a esta carpeta en el cuaderno"
                className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
              >
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {isExpanded && (
            <div className="divide-y divide-slate-100">
              {grp.entries.map((entry) => (
                <div
                  key={entry.alertId}
                  className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-amber-50/25 transition-colors"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-slate-800">
                      {formatStudentName(entry.student)}
                    </span>
                    {entry.currentGrade !== null && (
                      <span className="text-xs font-bold text-slate-700 tabular-nums">
                        Nuevo valor: {formatGrade(entry.currentGrade, 2)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        restoreFolderCellCalculation(entry.student.id, grp.folder.id, grp.bookId);
                        showToast('Aviso de recálculo confirmado');
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Aceptar y quitar aviso</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleOpenFolderEditModal(grp.bookId, grp.folder, entry.student)
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                    >
                      Editar nota
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToGrid({
                          bookId: grp.bookId,
                          tabId: grp.tabId,
                          folderId: grp.folder.id,
                          studentId: entry.student.id,
                        })
                      }
                      title="Ver en el cuaderno"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (grp.kind === 'PENDING_ADJUSTMENT_GROUP') {
      return (
        <div
          key={grp.id}
          data-pending-adj-group={grp.id}
          className="rounded-2xl border border-amber-200 bg-white shadow-2xs overflow-hidden"
        >
          <div className="px-3.5 py-2.5 bg-amber-50/50 border-b border-amber-100 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              {renderBookBadge(grp.bookName, grp.bookColor, grp.tabTitle, grp.folderTitle)}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCards((prev) => ({ ...prev, [grp.id]: !isExpanded }))
                  }
                  className="inline-flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-amber-800 transition-colors text-left"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <span>{grp.column.title}</span>
                </button>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10.5px] font-bold tabular-nums">
                  {grp.entries.length}{' '}
                  {grp.entries.length === 1 ? 'ajuste en cola' : 'ajustes en cola'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  clearMultiplePendingAdjustments(
                    grp.bookId,
                    grp.entries.map((e) => ({
                      studentId: e.student.id,
                      columnId: grp.column.id,
                    }))
                  );
                  showToast(`Ajustes en cola eliminados de «${grp.column.title}»`);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold transition-colors"
              >
                Quitar ajustes ({grp.entries.length})
              </button>
              <button
                type="button"
                onClick={() =>
                  handleJumpToGrid({
                    bookId: grp.bookId,
                    tabId: grp.tabId,
                    columnId: grp.column.id,
                    folderId: grp.folderId,
                  })
                }
                title="Ir a esta columna"
                className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
              >
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {isExpanded && (
            <div className="divide-y divide-slate-100">
              {grp.entries.map((entry) => {
                const draftKey = `alert-adj::${entry.alertId}`;
                return (
                  <div
                    key={entry.alertId}
                    className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-amber-50/25 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-800">
                          {formatStudentName(entry.student)}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold tabular-nums">
                          Ajuste {entry.pendingAdjustment > 0 ? '+' : ''}
                          {String(entry.pendingAdjustment).replace('.', ',')} pt
                        </span>
                      </div>
                      {entry.comment && (
                        <div className="text-[11px] text-slate-500 italic">«{entry.comment}»</div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {grp.column.type === 'RUBRIC' ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleOpenRubricForBook(grp.bookId, grp.column, entry.student)
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
                        >
                          Evaluar rúbrica
                        </button>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={gradeDrafts[draftKey] ?? ''}
                            onChange={(e) =>
                              setGradeDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveInlineGrade(
                                  grp.bookId,
                                  grp.column,
                                  entry.student,
                                  draftKey
                                );
                              }
                            }}
                            placeholder="Poner nota..."
                            className="h-8 w-24 px-2 rounded-xl border border-slate-300 bg-white text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400/40"
                          />
                          {(gradeDrafts[draftKey] ?? '').trim().length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleSaveInlineGrade(
                                  grp.bookId,
                                  grp.column,
                                  entry.student,
                                  draftKey
                                )
                              }
                              className="h-8 px-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setCellData(entry.student.id, grp.column.id, null, entry.comment, {
                            bookId: grp.bookId,
                            clearPendingAdjustment: true,
                          });
                          showToast('Ajuste en cola eliminado');
                        }}
                        className="px-2.5 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                      >
                        Quitar ajuste
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleJumpToGrid({
                            bookId: grp.bookId,
                            tabId: grp.tabId,
                            columnId: grp.column.id,
                            folderId: grp.folderId,
                            studentId: entry.student.id,
                          })
                        }
                        title="Ir a la celda"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    // COMMENT_WITHOUT_GRADE_GROUP
    return (
      <div
        key={grp.id}
        data-comment-without-grade-group={grp.id}
        className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden"
      >
        <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            {renderBookBadge(grp.bookName, grp.bookColor, grp.tabTitle, grp.folderTitle)}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setExpandedCards((prev) => ({ ...prev, [grp.id]: !isExpanded }))
                }
                className="inline-flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-blue-700 transition-colors text-left"
              >
                {isExpanded ? (
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                )}
                <span>{grp.column.title}</span>
              </button>
              <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[10.5px] font-bold tabular-nums">
                {grp.entries.length}{' '}
                {grp.entries.length === 1 ? 'comentario sin nota' : 'comentarios sin nota'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const res = fillEmptyGradesWithNP([grp.column.id], grp.bookId, {
                  excludeIgnoredMissing: true,
                });
                if (res.filledCount > 0) {
                  showToast(`${res.filledCount} celdas rellenadas con 0 (NP)`);
                }
              }}
              title="Poner 0 (NP) a las celdas sin nota de esta columna"
              className="px-2.5 py-1.5 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-xs font-semibold flex items-center gap-1 transition-colors"
            >
              <FileX2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>0 NP a todos ({grp.entries.length})</span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleJumpToGrid({
                  bookId: grp.bookId,
                  tabId: grp.tabId,
                  columnId: grp.column.id,
                  folderId: grp.folderId,
                })
              }
              title="Ir a esta columna"
              className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="divide-y divide-slate-100">
            {grp.entries.map((entry) => {
              const draftKey = `alert-com::${entry.alertId}`;
              return (
                <div
                  key={entry.alertId}
                  className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50/80 transition-colors"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-slate-800">
                      {formatStudentName(entry.student)}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium italic">
                      <MessageSquare className="w-3 h-3 text-slate-400" />«{entry.comment}»
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {grp.column.type === 'RUBRIC' ? (
                      <button
                        type="button"
                        onClick={() =>
                          handleOpenRubricForBook(grp.bookId, grp.column, entry.student)
                        }
                        className="px-2.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
                      >
                        Evaluar rúbrica
                      </button>
                    ) : (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={gradeDrafts[draftKey] ?? ''}
                          onChange={(e) =>
                            setGradeDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveInlineGrade(
                                grp.bookId,
                                grp.column,
                                entry.student,
                                draftKey
                              );
                            }
                          }}
                          placeholder="Poner nota..."
                          className="h-8 w-24 px-2 rounded-xl border border-slate-300 bg-white text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                        />
                        {(gradeDrafts[draftKey] ?? '').trim().length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              handleSaveInlineGrade(
                                grp.bookId,
                                grp.column,
                                entry.student,
                                draftKey
                              )
                            }
                            className="h-8 px-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => handleQuickNP(grp.bookId, grp.column, entry.student)}
                      className="h-8 px-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-200 text-slate-700 text-xs font-bold"
                    >
                      NP
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToGrid({
                          bookId: grp.bookId,
                          tabId: grp.tabId,
                          columnId: grp.column.id,
                          folderId: grp.folderId,
                          studentId: entry.student.id,
                        })
                      }
                      title="Ir a la celda"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderOverdueEmptyCard = (item: PendingOverdueEmptyColumn) => (
    <div
      key={`overdue::${item.bookId}::${item.column.id}`}
      className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-2.5"
    >
      <div className="min-w-0 space-y-1">
        {renderBookBadge(item.bookName, item.bookColor, item.tabTitle, item.folderTitle)}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-slate-900">{item.column.title}</span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10.5px] font-bold">
            <CalendarClock className="w-3 h-3" />
            {item.daysOverdue === 0
              ? `Hoy (${formatDateShort(item.date)})`
              : `Hace ${item.daysOverdue} ${item.daysOverdue === 1 ? 'día' : 'días'} (${formatDateShort(item.date)})`}
          </span>
          <span className="text-[11px] text-slate-500">0/{item.totalStudents} corregidos</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <label className="inline-flex items-center gap-1 px-2 py-1 rounded-xl border border-slate-200 bg-slate-50 text-[11px] text-slate-600">
          <span>Fecha:</span>
          <input
            type="date"
            value={item.date}
            onChange={(e) => {
              if (!e.target.value) return;
              updateColumn(item.column.id, { date: e.target.value }, item.bookId);
              showToast(`Fecha de «${item.column.title}» actualizada`);
            }}
            className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none"
          />
        </label>
        <button
          type="button"
          onClick={() =>
            handleJumpToGrid({
              bookId: item.bookId,
              tabId: item.tabId,
              columnId: item.column.id,
              folderId: item.folderId,
            })
          }
          className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1 transition-colors"
        >
          <span>Empezar a corregir</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  const renderMissingLomloeCard = (item: PendingMissingLomloeColumn) => (
    <div
      key={`lomloe::${item.bookId}::${item.column.id}`}
      className="rounded-2xl border border-indigo-200/80 bg-white px-3.5 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-2.5"
    >
      <div className="min-w-0 space-y-1">
        {renderBookBadge(item.bookName, item.bookColor, item.tabTitle, item.folderTitle)}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-slate-900">{item.column.title}</span>
          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[10.5px] font-semibold">
            Sin criterios LOMLOE
          </span>
          <span className="text-[11px] text-slate-500">
            {item.gradedCount}/{item.totalStudents} evaluados
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setLomloePopover({
              bookId: item.bookId,
              column: item.column,
              anchorRect: { top: r.top, left: r.left, width: r.width, bottom: r.bottom },
            });
          }}
          className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
        >
          <GraduationCap className="w-3.5 h-3.5" />
          <span>Asignar criterios</span>
        </button>
        <button
          type="button"
          onClick={() =>
            handleJumpToGrid({
              bookId: item.bookId,
              tabId: item.tabId,
              columnId: item.column.id,
              folderId: item.folderId,
            })
          }
          title="Ir a la columna"
          className="p-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600"
        >
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  const renderManualTasksSection = (compact = false) => (
    <section className="space-y-2.5">
      {!compact && (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <ListChecks className="w-4 h-4 text-teal-600" />
            <span>Mis tareas y recordatorios ({filtered.activeManualTasks.length})</span>
          </h2>
          {filtered.completedManualTasks.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCompletedTasks((v) => !v)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              {showCompletedTasks
                ? 'Ocultar completadas'
                : `Ver completadas (${filtered.completedManualTasks.length})`}
            </button>
          )}
        </div>
      )}

      {/* Quick Add Task Form */}
      <form
        onSubmit={handleCreateTask}
        className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs space-y-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            onFocus={() => setShowNewTaskExtras(true)}
            placeholder="Añadir recordatorio o tarea rápida (ej. Hablar con tutor de 2º ESO B)..."
            aria-label="Nueva tarea o recordatorio"
            className="flex-1 min-w-[200px] h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-400"
          />
          <button
            type="submit"
            disabled={!newTaskTitle.trim()}
            className="h-9 px-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Añadir</span>
          </button>
        </div>

        {(showNewTaskExtras || newTaskTitle.trim().length > 0) && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <select
              value={newTaskBookId}
              onChange={(e) => setNewTaskBookId(e.target.value)}
              aria-label="Vincular tarea a una clase"
              className="h-8 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 focus:outline-none"
            >
              <option value="">General (sin clase)</option>
              {workspace.classes.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name}
                  {cls.school ? ` (${cls.school})` : ''}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={newTaskDueDate}
              onChange={(e) => setNewTaskDueDate(e.target.value)}
              aria-label="Fecha límite opcional"
              className="h-8 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none"
            />

            <input
              type="text"
              value={newTaskNotes}
              onChange={(e) => setNewTaskNotes(e.target.value)}
              placeholder="Nota adicional (opcional)..."
              className="flex-1 min-w-[160px] h-8 px-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs focus:outline-none"
            />
          </div>
        )}
      </form>

      {/* Active Tasks List */}
      {filtered.activeManualTasks.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 shadow-2xs overflow-hidden">
          {filtered.activeManualTasks.map((task) => {
            const linkedBook = task.bookId ? bookMap.get(task.bookId) : undefined;
            const isOverdue = Boolean(task.dueDate && task.dueDate < todayISO);
            const isToday = Boolean(task.dueDate && task.dueDate === todayISO);
            return (
              <div
                key={task.id}
                className="px-3.5 py-2.5 flex items-start justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      togglePendingTask(task.id);
                      showToast('Tarea completada');
                    }}
                    aria-label={`Completar tarea ${task.title}`}
                    className="mt-0.5 w-5 h-5 rounded-md border-2 border-teal-500/70 hover:bg-teal-50 flex items-center justify-center shrink-0 transition-colors"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs sm:text-sm font-semibold text-slate-800 break-words">
                      {task.title}
                    </div>
                    {task.notes && (
                      <div className="text-xs text-slate-500 break-words">{task.notes}</div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {linkedBook && (
                        <button
                          type="button"
                          onClick={() => {
                            const firstTab = linkedBook.tabs[0];
                            if (firstTab) {
                              handleJumpToGrid({ bookId: linkedBook.id, tabId: firstTab.id });
                            }
                          }}
                          style={{
                            backgroundColor: blendWithWhite(linkedBook.color, 0.65),
                            borderColor: blendWithWhite(linkedBook.color, 0.25),
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10.5px] font-bold text-slate-800 hover:brightness-95"
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: linkedBook.color }}
                          />
                          <span>{linkedBook.name}</span>
                        </button>
                      )}
                      {task.dueDate && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                            isOverdue
                              ? 'bg-rose-50 text-rose-700 border border-rose-200'
                              : isToday
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <CalendarClock className="w-3 h-3" />
                          <span>
                            {isToday ? 'Hoy' : formatDateShort(task.dueDate)}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    deletePendingTask(task.id);
                    showToast('Tarea eliminada');
                  }}
                  title="Eliminar tarea"
                  aria-label={`Eliminar tarea ${task.title}`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Completed Tasks List */}
      {showCompletedTasks && filtered.completedManualTasks.length > 0 && (
        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Completadas ({filtered.completedManualTasks.length})
            </span>
            <button
              type="button"
              onClick={() => {
                clearCompletedPendingTasks();
                setShowCompletedTasks(false);
                showToast('Tareas completadas limpiadas');
              }}
              className="text-[11px] font-semibold text-rose-600 hover:underline"
            >
              Limpiar completadas
            </button>
          </div>
          <div className="space-y-1">
            {filtered.completedManualTasks.map((task) => (
              <div
                key={task.id}
                className="px-2.5 py-1.5 rounded-xl bg-white/80 border border-slate-200/60 flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => togglePendingTask(task.id)}
                  className="flex items-center gap-2 text-left min-w-0 flex-1"
                >
                  <span className="w-4 h-4 rounded-md bg-teal-600 text-white flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <span className="text-xs text-slate-400 line-through truncate">
                    {task.title}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => deletePendingTask(task.id)}
                  className="p-1 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );

  // =========================================================================
  // Group-by-Class Aggregation
  // =========================================================================
  const itemsGroupedByClass = useMemo(() => {
    if (groupBy !== 'CLASS') return [];
    const showEducamos = activeFilter === 'IMMEDIATE' || activeFilter === 'EDUCAMOS';
    const showEval = activeFilter === 'IMMEDIATE' || activeFilter === 'EVALUATION';
    const showAlerts = activeFilter === 'IMMEDIATE' || activeFilter === 'ALERTS';
    const showTasks = activeFilter === 'IMMEDIATE' || activeFilter === 'TASKS';
    const showPlanning = activeFilter === 'PLANNING';

    return [...workspace.classes]
      .sort((a, b) => compareCoursesAscending(a.name, b.name))
      .map((cls) => {
        const edOut = showEducamos
          ? filtered.educamosOutdated.filter((x) => x.bookId === cls.id)
          : [];
        const edPend = showEducamos
          ? filtered.educamosPending.filter((x) => x.bookId === cls.id)
          : [];
        const miss = showEval
          ? filtered.missingGrades.filter((x) => x.bookId === cls.id)
          : [];
        const rubInc = showEval
          ? filtered.incompleteRubrics.filter((x) => x.bookId === cls.id)
          : [];
        const al = showAlerts ? filtered.alerts.filter((x) => x.bookId === cls.id) : [];
        const alGroups = groupPendingAlerts(al);
        const manualGroups = alGroups.filter((g) => g.kind === 'MANUAL_OVERRIDE_GROUP');
        const recalcGroups = alGroups.filter((g) => g.kind === 'AUTO_RECALC_GROUP');
        const adjGroups = alGroups.filter((g) => g.kind === 'PENDING_ADJUSTMENT_GROUP');
        const commentGroups = alGroups.filter((g) => g.kind === 'COMMENT_WITHOUT_GRADE_GROUP');
        const tasks = showTasks
          ? filtered.activeManualTasks.filter((t) => t.bookId === cls.id)
          : [];
        const over = showPlanning
          ? filtered.overdueEmpty.filter((x) => x.bookId === cls.id)
          : [];
        const lom = showPlanning
          ? filtered.missingLomloe.filter((x) => x.bookId === cls.id)
          : [];
        const total =
          edOut.length +
          edPend.length +
          miss.length +
          rubInc.length +
          al.length +
          tasks.length +
          over.length +
          lom.length;
        return {
          cls,
          edOut,
          edPend,
          miss,
          rubInc,
          al,
          manualGroups,
          recalcGroups,
          adjGroups,
          commentGroups,
          tasks,
          over,
          lom,
          total,
        };
      })
      .filter((entry) => entry.total > 0);
  }, [groupBy, activeFilter, workspace.classes, filtered]);

  const unlinkedManualTasks = useMemo(
    () => filtered.activeManualTasks.filter((t) => !t.bookId || !bookMap.has(t.bookId)),
    [filtered.activeManualTasks, bookMap]
  );

  // =========================================================================
  // Filter Tab Configuration
  // =========================================================================
  const filterTabs: Array<{
    id: PendingFilterTab;
    label: string;
    count: number;
    activeClass: string;
  }> = [
    {
      id: 'IMMEDIATE',
      label: 'Inmediatos',
      count: filteredCounts.immediate,
      activeClass: 'bg-slate-900 text-white border-slate-900',
    },
    {
      id: 'EDUCAMOS',
      label: 'Educamos',
      count: filteredCounts.educamos,
      activeClass: 'bg-orange-600 text-white border-orange-600',
    },
    {
      id: 'EVALUATION',
      label: 'Por evaluar',
      count: filteredCounts.evaluation,
      activeClass: 'bg-blue-600 text-white border-blue-600',
    },
    {
      id: 'ALERTS',
      label: 'Avisos',
      count: filteredCounts.alerts,
      activeClass: 'bg-amber-600 text-white border-amber-600',
    },
    {
      id: 'TASKS',
      label: 'Mis tareas',
      count: filteredCounts.tasks,
      activeClass: 'bg-teal-600 text-white border-teal-600',
    },
    {
      id: 'PLANNING',
      label: 'LOMLOE y fechas',
      count: filteredCounts.planning,
      activeClass: 'bg-indigo-600 text-white border-indigo-600',
    },
  ];

  const isCurrentTabEmpty =
    (activeFilter === 'IMMEDIATE' &&
      filteredCounts.immediate === 0 &&
      syncConflicts.length === 0) ||
    (activeFilter === 'EDUCAMOS' && filteredCounts.educamos === 0) ||
    (activeFilter === 'EVALUATION' && filteredCounts.evaluation === 0) ||
    (activeFilter === 'ALERTS' && filteredCounts.alerts === 0) ||
    (activeFilter === 'PLANNING' && filteredCounts.planning === 0);

  return (
    <div
      data-pending-center="true"
      className="flex-1 min-h-0 flex flex-col bg-slate-50 overflow-hidden relative"
    >
      {/* Floating action toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-2xl bg-slate-900 text-white text-xs font-semibold shadow-xl flex items-center gap-2.5 animate-in fade-in"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
          {canUndo && (
            <button
              type="button"
              onClick={() => {
                undo();
                setToastMsg(null);
              }}
              className="ml-1 px-2 py-0.5 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-bold flex items-center gap-1"
            >
              <Undo2 className="w-3 h-3" />
              <span>Deshacer</span>
            </button>
          )}
        </div>
      )}

      {/* Top Sticky Header */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToBook}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>
                {activeBook ? `Volver a ${activeBook.name}` : 'Volver al cuaderno'}
              </span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-orange-600 shrink-0" />
                <h1 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                  Centro de Pendientes
                </h1>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                {snapshot.counts.immediateTotal === 0
                  ? '¡Todo lo inmediato está al día!'
                  : `${snapshot.counts.immediateTotal} ${
                      snapshot.counts.immediateTotal === 1
                        ? 'pendiente inmediato'
                        : 'pendientes inmediatos'
                    }`}
                {snapshot.counts.planning > 0
                  ? ` · ${snapshot.counts.planning} en LOMLOE y fechas`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Group-by toggle */}
            <div
              role="group"
              aria-label="Agrupación de pendientes"
              className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200/80"
            >
              <button
                type="button"
                onClick={() => setGroupBy('CATEGORY')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                  groupBy === 'CATEGORY'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Por tipo
              </button>
              <button
                type="button"
                onClick={() => setGroupBy('CLASS')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                  groupBy === 'CLASS'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Por clase
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIncludeLockedTabs((v) => !v)}
              aria-pressed={includeLockedTabs}
              title="Las pestañas bloqueadas suelen corresponder a evaluaciones cerradas"
              className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                includeLockedTabs
                  ? 'bg-slate-800 border-slate-800 text-white'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {includeLockedTabs ? 'Con pest. bloqueadas' : 'Ocultar bloqueadas'}
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {filterTabs.map((t) => {
            const isActive = activeFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveFilter(t.id)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-all shrink-0 ${
                  isActive
                    ? `${t.activeClass} shadow-2xs`
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10.5px] tabular-nums ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : t.count > 0
                        ? 'bg-slate-100 text-slate-800'
                        : 'bg-slate-50 text-slate-400'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Scope Filters Row */}
        <div className="flex flex-wrap items-center gap-2">
          {schoolOptions.length > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedSchool('ALL');
                  setSelectedBookId('ALL');
                }}
                className={`px-2.5 py-1 rounded-xl border text-xs font-semibold transition-colors ${
                  selectedSchool === 'ALL'
                    ? 'bg-slate-800 border-slate-800 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Todos
              </button>
              {schoolOptions.map((school) => {
                const accent = SCHOOL_DEFAULT_COLORS[school] ?? '#CBD5E1';
                const active = selectedSchool === school;
                return (
                  <button
                    key={school}
                    type="button"
                    onClick={() => {
                      setSelectedSchool(school);
                      setSelectedBookId('ALL');
                    }}
                    style={
                      active
                        ? { backgroundColor: accent, borderColor: accent }
                        : { backgroundColor: blendWithWhite(accent, 0.78) }
                    }
                    className={`px-2.5 py-1 rounded-xl border text-xs font-bold flex items-center gap-1 transition-all ${
                      active ? 'text-slate-950 ring-1 ring-black/10' : 'border-slate-200 text-slate-700'
                    }`}
                  >
                    <Building2 className="w-3 h-3 opacity-75" />
                    <span>{school}</span>
                  </button>
                );
              })}
            </div>
          )}

          <select
            value={selectedBookId}
            onChange={(e) => setSelectedBookId(e.target.value)}
            aria-label="Filtrar por clase"
            className="h-8 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="ALL">Todas las clases ({classOptionsForSchool.length})</option>
            {classOptionsForSchool.map((cls) => {
              const cnt = snapshot.immediateCountByBookId[cls.id] ?? 0;
              return (
                <option key={cls.id} value={cls.id}>
                  {cls.name} {cnt > 0 ? `(${cnt})` : ''}
                </option>
              );
            })}
          </select>

          {activeBook && !activeBook.isTemplate && selectedBookId !== activeBook.id && (
            <button
              type="button"
              onClick={() => {
                setSelectedSchool('ALL');
                setSelectedBookId(activeBook.id);
              }}
              className="h-8 px-2.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold transition-colors"
            >
              Solo {activeBook.name}
            </button>
          )}

          {tabOptions.length > 1 && (
            <select
              value={selectedTabNorm}
              onChange={(e) => setSelectedTabNorm(e.target.value)}
              aria-label="Filtrar por evaluación o pestaña"
              className="h-8 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">Todas las evaluaciones</option>
              {tabOptions.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          )}

          <div className="relative flex-1 min-w-[170px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar alumno, columna o clase..."
              aria-label="Buscar en pendientes"
              className="h-8 w-full pl-8 pr-7 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {hasActiveScopeFilters && (
            <button
              type="button"
              onClick={resetScopeFilters}
              className="h-8 px-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-5xl mx-auto space-y-6 pb-12">
          {/* Active Local Scope Filter Reminder */}
          {hasActiveScopeFilters && snapshot.counts.immediateTotal > filteredCounts.immediate && (
            <div className="rounded-2xl border border-blue-200 bg-blue-50/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950">
              <span>
                Mostrando <strong>{filteredCounts.immediate}</strong> de{' '}
                <strong>{snapshot.counts.immediateTotal}</strong> avisos totales por los filtros
                activos en este espacio.
              </span>
              <button
                type="button"
                onClick={resetScopeFilters}
                className="px-3 py-1 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold transition-colors"
              >
                Ver todos los avisos
              </button>
            </div>
          )}

          {/* Sync Conflicts Priority Banner */}
          {syncConflicts.length > 0 && (
            <div className="rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                <div>
                  <div className="text-sm font-bold text-rose-950">
                    {syncConflicts.length}{' '}
                    {syncConflicts.length === 1
                      ? 'conflicto de sincronización por revisar'
                      : 'conflictos de sincronización por revisar'}
                  </div>
                  <div className="text-xs text-rose-800">
                    Se editaron las mismas celdas en dos dispositivos sin conexión.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                Revisar conflictos
              </button>
            </div>
          )}

          {/* Empty State */}
          {isCurrentTabEmpty && (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="text-base font-extrabold text-slate-900">
                {hasActiveScopeFilters
                  ? 'No hay pendientes con estos filtros'
                  : activeFilter === 'PLANNING'
                    ? 'Todo planificado y conectado a LOMLOE'
                    : '¡Todo al día en esta sección!'}
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {hasActiveScopeFilters
                  ? 'Prueba a limpiar los filtros de clase, centro o búsqueda para ver el resto del cuaderno.'
                  : 'No hay notas pendientes de pasar a Educamos, columnas a medias ni avisos activos.'}
              </p>
              {hasActiveScopeFilters && (
                <button
                  type="button"
                  onClick={resetScopeFilters}
                  className="mt-2 px-3.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                >
                  Ver todos los pendientes
                </button>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* VIEW MODE 1: GROUPED BY CATEGORY                                */}
          {/* =============================================================== */}
          {groupBy === 'CATEGORY' && (
            <>
              {/* 1. EDUCAMOS */}
              {(activeFilter === 'IMMEDIATE' || activeFilter === 'EDUCAMOS') &&
                filteredCounts.educamos > 0 && (
                  <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <span className="w-5 h-5 rounded-md bg-orange-500 text-white text-[10px] font-black inline-flex items-center justify-center">
                          E
                        </span>
                        <span>Educamos ({filteredCounts.educamos})</span>
                      </h2>
                      <button
                        type="button"
                        onClick={() =>
                          void handleSendBatchToEducamos(
                            filtered.educamosOutdated,
                            filtered.educamosPending,
                            undefined,
                            selectedSchool !== 'ALL' ? selectedSchool : undefined
                          )
                        }
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          Enviar lote a Educamos ({filteredCounts.educamos})
                        </span>
                      </button>
                    </div>

                    {filtered.educamosOutdated.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="text-xs font-bold text-orange-800">
                          Cambios posteriores al paso ({filtered.educamosOutdated.length})
                        </div>
                        {filtered.educamosOutdated.map(renderEducamosOutdatedCard)}
                      </div>
                    )}

                    {filtered.educamosPending.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-bold text-emerald-800">
                          Columnas con notas sin pasar ({filtered.educamosPending.length})
                        </div>
                        {filtered.educamosPending.map(renderEducamosPendingCard)}
                      </div>
                    )}
                  </section>
                )}

              {/* 2. ALUMNOS POR EVALUAR & RÚBRICAS INCOMPLETAS */}
              {(activeFilter === 'IMMEDIATE' || activeFilter === 'EVALUATION') &&
                filteredCounts.evaluation > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <ClipboardCheck className="w-4 h-4 text-blue-600" />
                      <span>Alumnos por evaluar ({filteredCounts.evaluation})</span>
                    </h2>

                    {filtered.missingGrades.length > 0 && (
                      <div className="space-y-2.5">
                        {filtered.missingGrades.map(renderMissingGradesCard)}
                      </div>
                    )}

                    {filtered.incompleteRubrics.length > 0 && (
                      <div className="space-y-2.5 pt-1">
                        <div className="text-xs font-bold text-purple-800">
                          Rúbricas incompletas ({filtered.incompleteRubrics.length})
                        </div>
                        {filtered.incompleteRubrics.map(renderIncompleteRubricCard)}
                      </div>
                    )}
                  </section>
                )}

              {/* 3. AVISOS DEL CUADERNO */}
              {(activeFilter === 'IMMEDIATE' || activeFilter === 'ALERTS') &&
                alertGroups.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-600" />
                      <span>Avisos y revisiones ({filtered.alerts.length})</span>
                    </h2>
                    <div className="space-y-2.5">{alertGroups.map(renderAlertGroupCard)}</div>
                  </section>
                )}

              {/* 4. MIS TAREAS MANUALES */}
              {(activeFilter === 'IMMEDIATE' || activeFilter === 'TASKS') &&
                renderManualTasksSection(false)}

              {/* 5. PLANIFICACIÓN (FECHAS VENCIDAS + LOMLOE) */}
              {activeFilter === 'PLANNING' && (
                <>
                  {filtered.overdueEmpty.length > 0 && (
                    <section className="space-y-2.5">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <CalendarClock className="w-4 h-4 text-rose-600" />
                        <span>
                          Fechas pasadas sin corregir ({filtered.overdueEmpty.length})
                        </span>
                      </h2>
                      <div className="space-y-2">
                        {filtered.overdueEmpty.map(renderOverdueEmptyCard)}
                      </div>
                    </section>
                  )}

                  {filtered.missingLomloe.length > 0 && (
                    <section className="space-y-2.5">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <GraduationCap className="w-4 h-4 text-indigo-600" />
                        <span>
                          Columnas evaluadas sin criterios LOMLOE ({filtered.missingLomloe.length})
                        </span>
                      </h2>
                      <div className="space-y-2">
                        {filtered.missingLomloe.map(renderMissingLomloeCard)}
                      </div>
                    </section>
                  )}
                </>
              )}
            </>
          )}

          {/* =============================================================== */}
          {/* VIEW MODE 2: GROUPED BY CLASS                                   */}
          {/* =============================================================== */}
          {groupBy === 'CLASS' && (
            <div className="space-y-5">
              {(activeFilter === 'IMMEDIATE' || activeFilter === 'EDUCAMOS') &&
                filteredCounts.educamos > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5">
                    <div className="text-xs font-semibold text-indigo-950">
                      {filteredCounts.educamos}{' '}
                      {filteredCounts.educamos === 1
                        ? 'columna lista'
                        : 'columnas listas'}{' '}
                      para pasar a Educamos
                      {selectedSchool !== 'ALL' ? ` (${selectedSchool})` : ''}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleSendBatchToEducamos(
                          filtered.educamosOutdated,
                          filtered.educamosPending,
                          undefined,
                          selectedSchool !== 'ALL' ? selectedSchool : undefined
                        )
                      }
                      className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Enviar lote completo a Educamos</span>
                    </button>
                  </div>
                )}

              {(activeFilter === 'IMMEDIATE' || activeFilter === 'TASKS') &&
                renderManualTasksSection(true)}

              {itemsGroupedByClass.map((group) => {
                const educamosColIds = [
                  ...group.edOut.map((x) => x.column.id),
                  ...group.edPend.map((x) => x.column.id),
                ];
                const missingColIds = group.miss.map((x) => x.column.id);
                const missingTotalStudents = group.miss.reduce(
                  (acc, x) => acc + x.missingStudents.length,
                  0
                );
                const rubIncColIds = group.rubInc.map((x) => x.column.id);
                const manualTargets = group.manualGroups.flatMap((g) => {
                  if (g.kind !== 'MANUAL_OVERRIDE_GROUP') return [];
                  const targetId = g.targetKind === 'FOLDER' ? g.folder!.id : g.column!.id;
                  return g.entries.map((e) => ({
                    studentId: e.student.id,
                    targetId,
                    targetKind: g.targetKind,
                  }));
                });
                const recalcTargets = group.recalcGroups.flatMap((g) =>
                  g.kind === 'AUTO_RECALC_GROUP'
                    ? g.entries.map((e) => ({
                        studentId: e.student.id,
                        folderId: g.folder.id,
                      }))
                    : []
                );
                const adjTargets = group.adjGroups.flatMap((g) =>
                  g.kind === 'PENDING_ADJUSTMENT_GROUP'
                    ? g.entries.map((e) => ({
                        studentId: e.student.id,
                        columnId: g.column.id,
                      }))
                    : []
                );

                return (
                <section
                  key={group.cls.id}
                  data-pending-class-card={group.cls.id}
                  className="rounded-3xl border border-slate-200 bg-white/80 overflow-hidden shadow-2xs"
                >
                  <div
                    style={{
                      backgroundColor: blendWithWhite(group.cls.color, 0.72),
                      borderBottomColor: blendWithWhite(group.cls.color, 0.3),
                    }}
                    className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full border border-black/15 shrink-0"
                        style={{ backgroundColor: group.cls.color }}
                      />
                      <h2 className="text-sm font-extrabold text-slate-900 truncate">
                        {group.cls.name}
                      </h2>
                      {group.cls.school && (
                        <span className="px-2 py-0.5 rounded-full bg-white/80 text-[10.5px] font-bold text-slate-600">
                          {group.cls.school}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {educamosColIds.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void handleSendBatchToEducamos(
                                group.edOut,
                                group.edPend,
                                `${group.cls.name} (${educamosColIds.length} col.)`
                              )
                            }
                            className="px-2.5 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-2xs transition-colors"
                          >
                            <Send className="w-3 h-3" aria-hidden="true" />
                            <span>Enviar curso ({educamosColIds.length})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              markColumnsEducamosDone(group.cls.id, educamosColIds);
                              showToast(
                                `${educamosColIds.length} ${
                                  educamosColIds.length === 1 ? 'columna marcada' : 'columnas marcadas'
                                } como actualizadas en Educamos`
                              );
                            }}
                            title="Marcar todas las columnas de Educamos de esta clase como pasadas/actualizadas"
                            data-class-mark-educamos-done={group.cls.id}
                            className="px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-2xs transition-colors"
                          >
                            <Check className="w-3 h-3" aria-hidden="true" />
                            <span>Educamos al día</span>
                          </button>
                        </>
                      )}
                      {missingColIds.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const res = fillEmptyGradesWithNP(missingColIds, group.cls.id, {
                                excludeIgnoredMissing: true,
                              });
                              if (res.filledCount > 0) {
                                showToast(
                                  `${res.filledCount} celdas rellenadas con 0 (NP) en ${group.cls.name}`
                                );
                              }
                            }}
                            title="Rellenar con 0 (NP) todas las notas faltantes de esta clase"
                            data-class-fill-np={group.cls.id}
                            className="px-2.5 py-1 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-[11px] font-bold flex items-center gap-1 transition-colors"
                          >
                            <FileX2 className="w-3 h-3" aria-hidden="true" />
                            <span>0 NP ({missingTotalStudents})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateColumnsBatch(group.cls.id, missingColIds, {
                                ignorePendingMissing: true,
                              });
                              showToast(
                                `${missingColIds.length} columnas omitidas de «Por evaluar» en ${group.cls.name}`
                              );
                            }}
                            title="Ignorar todas las columnas con notas faltantes de esta clase"
                            data-class-ignore-missing={group.cls.id}
                            className="px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold flex items-center gap-1 transition-colors"
                          >
                            <EyeOff className="w-3 h-3" aria-hidden="true" />
                            <span>Omitir faltantes</span>
                          </button>
                        </>
                      )}
                      {rubIncColIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            updateColumnsBatch(group.cls.id, rubIncColIds, {
                              ignorePendingIncompleteRubric: true,
                            });
                            showToast(
                              `Rúbricas incompletas omitidas en ${group.cls.name}`
                            );
                          }}
                          title="Ignorar todas las rúbricas incompletas de esta clase"
                          data-class-ignore-rubrics={group.cls.id}
                          className="px-2.5 py-1 rounded-xl border border-purple-200 bg-white hover:bg-purple-50 text-purple-800 text-[11px] font-semibold flex items-center gap-1 transition-colors"
                        >
                          <EyeOff className="w-3 h-3" aria-hidden="true" />
                          <span>Omitir rúbricas ({rubIncColIds.length})</span>
                        </button>
                      )}
                      {manualTargets.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setMultipleCellsPendingIgnore(
                              group.cls.id,
                              manualTargets.map((t) => ({
                                studentId: t.studentId,
                                targetId: t.targetId,
                              })),
                              { ignorePendingManualOverride: true }
                            );
                            showToast(
                              `${manualTargets.length} avisos de notas manuales ocultados en ${group.cls.name}`
                            );
                          }}
                          title="Ocultar todos los avisos de notas manuales de esta clase (conservando las notas)"
                          data-class-ignore-manual={group.cls.id}
                          className="px-2.5 py-1 rounded-xl border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 text-[11px] font-semibold flex items-center gap-1 transition-colors"
                        >
                          <EyeOff className="w-3 h-3" aria-hidden="true" />
                          <span>Ocultar manuales ({manualTargets.length})</span>
                        </button>
                      )}
                      {recalcTargets.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            acceptMultipleAutoRecalcs(group.cls.id, recalcTargets);
                            showToast(
                              `${recalcTargets.length} recálculos aceptados en ${group.cls.name}`
                            );
                          }}
                          className="px-2.5 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center gap-1 transition-colors"
                        >
                          <Check className="w-3 h-3" aria-hidden="true" />
                          <span>Aceptar recálculos ({recalcTargets.length})</span>
                        </button>
                      )}
                      {adjTargets.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            clearMultiplePendingAdjustments(group.cls.id, adjTargets);
                            showToast(
                              `Ajustes en cola eliminados en ${group.cls.name}`
                            );
                          }}
                          className="px-2.5 py-1 rounded-xl border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 text-[11px] font-semibold transition-colors"
                        >
                          Quitar ajustes ({adjTargets.length})
                        </button>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-white text-slate-800 text-xs font-bold tabular-nums">
                        {group.total}
                      </span>
                    </div>
                  </div>

                  {/* Strictly separated homogeneous sections inside each class */}
                  <div className="p-3.5 space-y-4">
                    {group.edOut.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-orange-800">
                          Educamos · Por actualizar ({group.edOut.length})
                        </div>
                        {group.edOut.map(renderEducamosOutdatedCard)}
                      </div>
                    )}
                    {group.edPend.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                          Educamos · Por subir ({group.edPend.length})
                        </div>
                        {group.edPend.map(renderEducamosPendingCard)}
                      </div>
                    )}
                    {group.miss.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-blue-800">
                          Por evaluar · Faltan notas ({group.miss.length})
                        </div>
                        {group.miss.map(renderMissingGradesCard)}
                      </div>
                    )}
                    {group.rubInc.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-purple-800">
                          Rúbricas incompletas ({group.rubInc.length})
                        </div>
                        {group.rubInc.map(renderIncompleteRubricCard)}
                      </div>
                    )}
                    {group.manualGroups.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                          Notas modificadas manualmente ({group.manualGroups.length})
                        </div>
                        {group.manualGroups.map(renderAlertGroupCard)}
                      </div>
                    )}
                    {group.recalcGroups.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                          Carpetas recalculadas ({group.recalcGroups.length})
                        </div>
                        {group.recalcGroups.map(renderAlertGroupCard)}
                      </div>
                    )}
                    {group.adjGroups.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
                          Ajustes en cola ({group.adjGroups.length})
                        </div>
                        {group.adjGroups.map(renderAlertGroupCard)}
                      </div>
                    )}
                    {group.commentGroups.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                          Comentarios sin nota ({group.commentGroups.length})
                        </div>
                        {group.commentGroups.map(renderAlertGroupCard)}
                      </div>
                    )}
                    {group.over.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700">
                          Fechas pasadas sin corregir ({group.over.length})
                        </div>
                        {group.over.map(renderOverdueEmptyCard)}
                      </div>
                    )}
                    {group.lom.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                          Sin criterios LOMLOE ({group.lom.length})
                        </div>
                        {group.lom.map(renderMissingLomloeCard)}
                      </div>
                    )}
                    {group.tasks.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-teal-800">
                          Mis tareas ({group.tasks.length})
                        </div>
                        {group.tasks.map((task) => (
                          <div
                            key={task.id}
                            className="rounded-2xl border border-teal-200 bg-teal-50/40 px-3.5 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <button
                                type="button"
                                onClick={() => {
                                  togglePendingTask(task.id);
                                  showToast('Tarea completada');
                                }}
                                className="w-4 h-4 rounded-md border-2 border-teal-600 bg-white shrink-0"
                                aria-label={`Completar ${task.title}`}
                              />
                              <span className="text-xs font-semibold text-slate-800 truncate">
                                {task.title}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => deletePendingTask(task.id)}
                              className="p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
                );
              })}

              {(activeFilter === 'IMMEDIATE' || activeFilter === 'TASKS') &&
                unlinkedManualTasks.length > 0 && (
                  <div className="text-xs text-slate-500 px-1">
                    Las tareas generales (sin clase asignada) se muestran arriba en el bloque de recordatorios.
                  </div>
                )}
            </div>
          )}

          {/* Discreet footers for excluded Educamos columns, muted missing-grade columns/cells, muted incomplete rubrics & muted manual overrides */}
          {(snapshot.mutedEducamosColumns.length > 0 ||
            snapshot.mutedColumns.length > 0 ||
            snapshot.mutedMissingCells.length > 0 ||
            snapshot.mutedIncompleteRubricColumns.length > 0 ||
            snapshot.mutedIncompleteRubricCells.length > 0 ||
            snapshot.mutedManualOverrideCells.length > 0) && (
            <div className="pt-4 border-t border-slate-200/80 space-y-3">
              {snapshot.mutedEducamosColumns.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowMutedEducamosPanel((v) => !v)}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1.5"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>
                      {snapshot.mutedEducamosColumns.length}{' '}
                      {snapshot.mutedEducamosColumns.length === 1
                        ? 'columna marcada como «No Educamos»'
                        : 'columnas marcadas como «No Educamos»'}
                    </span>
                    {showMutedEducamosPanel ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {showMutedEducamosPanel && (
                    <div className="mt-2 space-y-1.5">
                      {snapshot.mutedEducamosColumns.map((m) => (
                        <div
                          key={`muted-ed::${m.bookId}::${m.column.id}`}
                          className="px-3 py-2 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="font-bold text-slate-700">{m.bookName}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-500">{m.tabTitle}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-700 font-medium truncate">
                              {m.column.title}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              updateColumn(
                                m.column.id,
                                { excludeFromEducamos: undefined },
                                m.bookId
                              );
                              showToast(`«${m.column.title}» reactivada para Educamos`);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 font-semibold shrink-0"
                          >
                            Activar Educamos
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {(snapshot.mutedColumns.length > 0 || snapshot.mutedMissingCells.length > 0) && (() => {
                const totalMutedEval =
                  snapshot.mutedColumns.length + snapshot.mutedMissingCells.length;
                return (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowMutedPanel((v) => !v)}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1.5"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>
                      {totalMutedEval}{' '}
                      {totalMutedEval === 1
                        ? 'elemento omitido de «Por evaluar»'
                        : 'elementos omitidos de «Por evaluar»'}
                    </span>
                    {showMutedPanel ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {showMutedPanel && (
                    <div className="mt-2 space-y-1.5">
                      {snapshot.mutedColumns.map((m) => (
                        <div
                          key={`muted::${m.bookId}::${m.column.id}`}
                          className="px-3 py-2 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">
                              Columna
                            </span>
                            <span className="font-bold text-slate-700">{m.bookName}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600 truncate">{m.column.title}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              updateColumn(m.column.id, { ignorePendingMissing: false }, m.bookId);
                              showToast(`«${m.column.title}» restaurada en «Por evaluar»`);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold shrink-0"
                          >
                            Restaurar
                          </button>
                        </div>
                      ))}
                      {snapshot.mutedMissingCells.map((m) => (
                        <div
                          key={`muted-miss-cell::${m.bookId}::${m.column.id}::${m.student.id}`}
                          className="px-3 py-2 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                              Alumno
                            </span>
                            <span className="font-bold text-slate-700">{m.bookName}</span>
                            <span className="text-slate-400">·</span>
                            <span className="font-semibold text-slate-800">
                              {formatStudentName(m.student)}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600 truncate">{m.column.title}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setCellPendingIgnore(
                                m.student.id,
                                m.column.id,
                                { ignorePendingMissing: false },
                                m.bookId
                              );
                              showToast(
                                `${m.student.lastName} restaurado en «${m.column.title}»`
                              );
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold shrink-0"
                          >
                            Restaurar
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                );
              })()}

              {(snapshot.mutedIncompleteRubricColumns.length > 0 ||
                snapshot.mutedIncompleteRubricCells.length > 0) && (() => {
                const totalMutedRubrics =
                  snapshot.mutedIncompleteRubricColumns.length +
                  snapshot.mutedIncompleteRubricCells.length;
                return (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowMutedRubricsPanel((v) => !v)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1.5"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>
                        {totalMutedRubrics}{' '}
                        {totalMutedRubrics === 1
                          ? 'aviso oculto de rúbrica incompleta'
                          : 'avisos ocultos de rúbricas incompletas'}
                      </span>
                      {showMutedRubricsPanel ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {showMutedRubricsPanel && (
                      <div className="mt-2 space-y-1.5">
                        {snapshot.mutedIncompleteRubricColumns.map((m) => (
                          <div
                            key={`muted-rub-col::${m.bookId}::${m.column.id}`}
                            className="px-3 py-2 rounded-xl border border-purple-200/70 bg-white flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-bold">
                                Columna
                              </span>
                              <span className="font-bold text-slate-700">{m.bookName}</span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600 truncate">
                                {m.column.title} ({m.incompleteCount})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                updateColumn(
                                  m.column.id,
                                  { ignorePendingIncompleteRubric: undefined },
                                  m.bookId
                                );
                                showToast(
                                  `«${m.column.title}» restaurada en «Rúbricas incompletas»`
                                );
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold shrink-0"
                            >
                              Restaurar
                            </button>
                          </div>
                        ))}
                        {snapshot.mutedIncompleteRubricCells.map((m) => (
                          <div
                            key={`muted-rub-cell::${m.bookId}::${m.column.id}::${m.student.id}`}
                            className="px-3 py-2 rounded-xl border border-purple-200/70 bg-white flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-bold">
                                {m.evaluatedCount}/{m.totalCriteria}
                              </span>
                              <span className="font-bold text-slate-700">{m.bookName}</span>
                              <span className="text-slate-400">·</span>
                              <span className="font-semibold text-slate-800">
                                {formatStudentName(m.student)}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600 truncate">{m.column.title}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setCellPendingIgnore(
                                  m.student.id,
                                  m.column.id,
                                  { ignorePendingIncompleteRubric: false },
                                  m.bookId
                                );
                                showToast(
                                  `Aviso de ${m.student.lastName} restaurado en «Rúbricas incompletas»`
                                );
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold shrink-0"
                            >
                              Restaurar
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {snapshot.mutedManualOverrideCells.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowMutedManualPanel((v) => !v)}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1.5"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>
                      {snapshot.mutedManualOverrideCells.length}{' '}
                      {snapshot.mutedManualOverrideCells.length === 1
                        ? 'aviso oculto de nota modificada manualmente'
                        : 'avisos ocultos de notas modificadas manualmente'}
                    </span>
                    {showMutedManualPanel ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {showMutedManualPanel && (
                    <div className="mt-2 space-y-1.5">
                      {snapshot.mutedManualOverrideCells.map((m) => {
                        const targetId =
                          m.targetKind === 'FOLDER' ? m.folder!.id : m.column!.id;
                        const targetTitle =
                          m.targetKind === 'FOLDER'
                            ? `Carpeta ${m.folder!.title}`
                            : m.column!.title;
                        return (
                          <div
                            key={`muted-manual::${m.id}`}
                            className="px-3 py-2 rounded-xl border border-amber-200/70 bg-white flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                Manual
                              </span>
                              <span className="font-bold text-slate-700">{m.bookName}</span>
                              <span className="text-slate-400">·</span>
                              <span className="font-semibold text-slate-800">
                                {formatStudentName(m.student)}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600 truncate">{targetTitle}</span>
                              {m.manualGrade !== null && (
                                <span className="font-bold text-slate-700 tabular-nums">
                                  ({formatGrade(m.manualGrade, m.decimals)})
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setCellPendingIgnore(
                                  m.student.id,
                                  targetId,
                                  { ignorePendingManualOverride: false },
                                  m.bookId
                                );
                                showToast(
                                  `Aviso de nota manual de ${m.student.lastName} restaurado`
                                );
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold shrink-0"
                            >
                              Restaurar
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Inline LOMLOE Criteria Picker Popover */}
      {lomloePopover && (() => {
        const targetBook = bookMap.get(lomloePopover.bookId);
        const liveCol =
          targetBook?.tabs
            .flatMap((t) => t.columns)
            .find((c) => c.id === lomloePopover.column.id) ?? lomloePopover.column;
        const curr = resolveBookCurriculum(targetBook, curricula);
        return (
          <LomloeCriteriaPickerPopover
            column={liveCol}
            curriculum={curr}
            keyCompetences={keyCompetences}
            anchorRect={lomloePopover.anchorRect}
            clipboardCriteriaIds={copiedLomloeIds}
            onChangeCriteria={(ids) => {
              setColumnLomloeCriteria(liveCol.id, ids, lomloePopover.bookId);
              if (ids.length > 0) {
                showToast(`Criterios LOMLOE guardados en «${liveCol.title}»`);
              }
            }}
            onCopyCriteria={(ids) => {
              setCopiedLomloeIds(ids);
              showToast('Criterios LOMLOE copiados');
            }}
            onOpenLomloeManager={() => {
              setLomloePopover(null);
              onOpenLomloeManager();
            }}
            onClose={() => setLomloePopover(null)}
          />
        );
      })()}
    </div>
  );
};
