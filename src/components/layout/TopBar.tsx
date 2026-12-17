import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Cloud,
  CloudOff,
  Dices,
  Download,
  FileBarChart2,
  FileSpreadsheet,
  Globe,
  GraduationCap,
  HardDrive,
  History,
  Layers,
  LayoutDashboard,
  Lock,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  Sparkles,
  Undo2,
  User,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { blendWithWhite, SCHOOL_DEFAULT_COLORS } from '../../constants/colors';
import { useGradebook } from '../../context/GradebookContext';
import { FIXED_TABS } from '../../engine/fixedTabs';
import {
  getEffectiveBookGroups,
  getStudentActiveGroup,
  organizeStudentsForGrid,
} from '../../engine/gradeMath';
import { drawNextFromCycle } from '../../engine/randomPicker';
import { useDeviceProfile } from '../../hooks/useDeviceProfile';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { usePwaUpdateStatus } from '../../services/pwaUpdater';
import type { ClassBook } from '../../types/gradebook';
import { Modal } from '../common/Modal';

const CLASS_MENU_COLLAPSED_STORAGE_KEY = 'cuaderno_topbar_collapsed_sections_v1';
const RANDOM_DECKS_STORAGE_KEY = 'cuaderno_random_decks_v1';

interface RandomDeckEntry {
  remainingIds: string[];
  lastPickedId: string | null;
}

type RandomDeckStore = Record<string, RandomDeckEntry>;

function loadRandomDeckStore(): RandomDeckStore {
  try {
    const raw = localStorage.getItem(RANDOM_DECKS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed as RandomDeckStore;
      }
    }
  } catch {
    // ignore storage read errors
  }
  return {};
}

function saveRandomDeckStore(store: RandomDeckStore): void {
  try {
    localStorage.setItem(RANDOM_DECKS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage write errors
  }
}

function loadCollapsedMenuSections(): Set<string> {
  try {
    const raw = localStorage.getItem(CLASS_MENU_COLLAPSED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((item): item is string => typeof item === 'string'));
      }
    }
  } catch {
    // ignore storage read errors
  }
  return new Set();
}

interface TopBarProps {
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  drawerOpen?: boolean;
  onToggleDrawer?: () => void;
  showPendingView: boolean;
  showCoverView: boolean;
  showReportsView: boolean;
  pendingImmediateCount: number;
  pendingEducamosCount: number;
  pendingCountByBookId: Record<string, number>;
  onTogglePendingView: () => void;
  onToggleCoverView: () => void;
  onToggleReportsView: () => void;
  onCloseSpecialViews: () => void;
  onOpenAuth: () => void;
  onOpenViewSettings: () => void;
  onOpenLomloeManager: () => void;
  onOpenBackup: () => void;
  onOpenGlobalSearch: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  searchQuery,
  onChangeSearch,
  drawerOpen = false,
  onToggleDrawer,
  showPendingView,
  showCoverView,
  showReportsView,
  pendingImmediateCount,
  pendingEducamosCount,
  pendingCountByBookId,
  onTogglePendingView,
  onToggleCoverView,
  onToggleReportsView,
  onCloseSpecialViews,
  onOpenAuth,
  onOpenViewSettings,
  onOpenLomloeManager,
  onOpenBackup,
  onOpenGlobalSearch,
}) => {
  const device = useDeviceProfile();
  const pwa = usePwaInstall();
  const {
    workspace,
    activeBook,
    activeTab,
    globalTabKey,
    isTemplateMode,
    updateSettings,
    selectClass,
    selectTemplate,
    selectGlobalTab,
    canUndo,
    undo,
    canUndoAspect,
    undoAspect,
    user,
    vaultStatus,
    lockVault,
    syncStatus,
    isOnline,
    hasPendingSync,
    syncConflicts,
    isFirebaseConfigured,
    autoBackup,
    loadDemoData,
  } = useGradebook();

  const pwaUpdate = usePwaUpdateStatus();
  const sidebarOpen = device.isOverlaySidebar ? drawerOpen : workspace.settings.sidebarVisible;
  const [classMenuOpen, setClassMenuOpen] = useState(false);
  const [collapsedMenuSections, setCollapsedMenuSections] = useState<Set<string>>(() =>
    loadCollapsedMenuSections()
  );
  const toggleMenuSection = (sectionKey: string) => {
    setCollapsedMenuSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionKey)) next.delete(sectionKey);
      else next.add(sectionKey);
      try {
        localStorage.setItem(CLASS_MENU_COLLAPSED_STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // ignore storage write errors
      }
      return next;
    });
  };
  const [localSearchOpen, setLocalSearchOpen] = useState(false);
  const [localSearchHighlightIdx, setLocalSearchHighlightIdx] = useState(0);
  const localSearchInputRef = useRef<HTMLInputElement>(null);
  const localSearchListRef = useRef<HTMLDivElement>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [globalTabMenuOpen, setGlobalTabMenuOpen] = useState(false);
  const [globalTabMenuPos, setGlobalTabMenuPos] = useState<{ top: number; right: number }>({
    top: 56,
    right: 12,
  });
  const globalTabTriggerRef = useRef<HTMLButtonElement>(null);
  const globalTabMenuRef = useRef<HTMLDivElement>(null);
  const [randomModal, setRandomModal] = useState<
    | {
        kind: 'STUDENT';
        pickedId: string;
        pickedLabel: string;
        groupName?: string;
        roundIndex: number;
        totalCount: number;
        remainingAfterDraw: number;
        cycleCompleted: boolean;
      }
    | {
        kind: 'GROUP';
        pickedId: string;
        pickedLabel: string;
        color: string;
        members: string[];
        roundIndex: number;
        totalCount: number;
        remainingAfterDraw: number;
        cycleCompleted: boolean;
      }
    | null
  >(null);

  const pickRandomStudent = (forceReset = false) => {
    if (!activeBook) return;
    const activeStudents = activeBook.students.filter((s) => !s.isHidden);
    if (activeStudents.length === 0) {
      window.alert('No hay alumnos visibles en esta clase para elegir al azar.');
      return;
    }
    const deckKey = `student::${activeBook.id}`;
    const store = loadRandomDeckStore();
    const prevEntry = !forceReset ? store[deckKey] : undefined;
    const draw = drawNextFromCycle(
      activeStudents,
      prevEntry?.remainingIds ?? [],
      prevEntry?.lastPickedId ?? undefined
    );
    if (!draw) return;

    store[deckKey] = {
      remainingIds: draw.remainingIds,
      lastPickedId: draw.picked.id,
    };
    saveRandomDeckStore(store);

    const picked = draw.picked;
    const pickedLabel =
      workspace.settings.nameFormat === 'FIRST_LAST'
        ? `${picked.firstName} ${picked.lastName}`
        : `${picked.lastName}, ${picked.firstName}`;
    const groupName = getStudentActiveGroup(picked, activeBook);

    window.dispatchEvent(
      new CustomEvent('cuaderno:highlight-student', { detail: { studentId: picked.id } })
    );

    setRandomModal({
      kind: 'STUDENT',
      pickedId: picked.id,
      pickedLabel,
      groupName,
      roundIndex: draw.positionInCycle,
      totalCount: draw.cycleTotal,
      remainingAfterDraw: draw.remainingIds.length,
      cycleCompleted: draw.remainingIds.length === 0,
    });
  };

  const pickRandomGroup = (forceReset = false) => {
    if (!activeBook) return;
    const activeStudents = activeBook.students.filter((s) => !s.isHidden);
    const effectiveGroups = getEffectiveBookGroups(activeBook);
    const membersByGroup = new Map<string, string[]>();
    for (const st of activeStudents) {
      const grp = getStudentActiveGroup(st, activeBook);
      if (!grp) continue;
      const label =
        workspace.settings.nameFormat === 'FIRST_LAST'
          ? `${st.firstName} ${st.lastName}`
          : `${st.lastName}, ${st.firstName}`;
      const list = membersByGroup.get(grp) ?? [];
      list.push(label);
      membersByGroup.set(grp, list);
    }

    const candidates = effectiveGroups
      .filter((g) => (membersByGroup.get(g.name)?.length ?? 0) > 0)
      .map((g) => ({
        id: g.name,
        name: g.name,
        color: g.color,
        members: membersByGroup.get(g.name) ?? [],
      }));

    if (candidates.length === 0) {
      window.alert('No hay grupos con alumnos asignados en esta clase.');
      return;
    }

    const deckKey = `group::${activeBook.id}::${activeBook.activeGroupCategoryId ?? 'default'}`;
    const store = loadRandomDeckStore();
    const prevEntry = !forceReset ? store[deckKey] : undefined;
    const draw = drawNextFromCycle(
      candidates,
      prevEntry?.remainingIds ?? [],
      prevEntry?.lastPickedId ?? undefined
    );
    if (!draw) return;

    store[deckKey] = {
      remainingIds: draw.remainingIds,
      lastPickedId: draw.picked.id,
    };
    saveRandomDeckStore(store);

    window.dispatchEvent(
      new CustomEvent('cuaderno:highlight-group', { detail: { groupName: draw.picked.name } })
    );

    setRandomModal({
      kind: 'GROUP',
      pickedId: draw.picked.id,
      pickedLabel: draw.picked.name,
      color: draw.picked.color,
      members: draw.picked.members,
      roundIndex: draw.positionInCycle,
      totalCount: draw.cycleTotal,
      remainingAfterDraw: draw.remainingIds.length,
      cycleCompleted: draw.remainingIds.length === 0,
    });
  };
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 56, left: 60 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const mobileMoreRef = useRef<HTMLDivElement>(null);
  const overflowBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const onDown = (e: PointerEvent) => {
      if (mobileMoreRef.current?.contains(e.target as Node)) return;
      if (overflowBtnRef.current?.contains(e.target as Node)) return;
      setMobileMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMoreOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileMoreOpen]);

  const updateGlobalTabMenuPosition = () => {
    const rect = globalTabTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const top = Math.min(window.innerHeight - 220, rect.bottom + 6);
    const right = Math.max(8, window.innerWidth - rect.right);
    setGlobalTabMenuPos({ top, right });
  };

  useEffect(() => {
    if (!globalTabMenuOpen) return;
    updateGlobalTabMenuPosition();
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        globalTabTriggerRef.current?.contains(target) ||
        globalTabMenuRef.current?.contains(target)
      ) {
        return;
      }
      setGlobalTabMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setGlobalTabMenuOpen(false);
        globalTabTriggerRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updateGlobalTabMenuPosition);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updateGlobalTabMenuPosition);
    };
  }, [globalTabMenuOpen]);

  const groupedClasses = useMemo(() => {
    const groups = new Map<string, ClassBook[]>();
    const preferredOrder = ['Ribarroja', 'Manises'];

    for (const cls of workspace.classes) {
      const key = cls.school?.trim() || '__OTHER__';
      const arr = groups.get(key) ?? [];
      arr.push(cls);
      groups.set(key, arr);
    }

    const orderedKeys: string[] = [];
    for (const k of preferredOrder) {
      if (groups.has(k)) orderedKeys.push(k);
    }
    for (const k of groups.keys()) {
      if (!orderedKeys.includes(k) && k !== '__OTHER__') orderedKeys.push(k);
    }
    if (groups.has('__OTHER__')) orderedKeys.push('__OTHER__');

    return orderedKeys.map((key) => ({
      key,
      label: key === '__OTHER__' ? 'Otras clases' : key,
      classes: groups.get(key) ?? [],
    }));
  }, [workspace.classes]);

  const updateMenuPosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = Math.min(310, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.left));
    const top = Math.min(window.innerHeight - 160, rect.bottom + 6);
    setMenuPos({ top, left });
  };

  useEffect(() => {
    if (!classMenuOpen) return;
    updateMenuPosition();

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setClassMenuOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setClassMenuOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', updateMenuPosition);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', updateMenuPosition);
    };
  }, [classMenuOpen]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]') ?? []
    );
    if (items.length === 0) return;
    e.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = 0;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'ArrowDown') next = cur < 0 ? 0 : (cur + 1) % items.length;
    else if (e.key === 'ArrowUp') next = cur <= 0 ? items.length - 1 : cur - 1;
    items[next]?.focus({ preventScroll: true });
  };

  const isCompactToolbar = device.isMobile || device.isTablet;
  const compactBtnSize = device.isMobile ? 'w-9 h-9' : 'w-10 h-10';
  const iconBtnSize = device.isTouch ? 'w-10 h-10' : 'w-8 h-8';
  const searchBtnSize = isCompactToolbar ? compactBtnSize : iconBtnSize;
  const hasLocalSearch = searchQuery.trim().length > 0;
  const syncHasAlert = syncConflicts.length > 0 || !isOnline || (hasPendingSync && Boolean(user));
  const backupNeedsAttention = autoBackup.status === 'NEEDS_PERMISSION';
  const overflowHasAlert =
    syncHasAlert || pwaUpdate.updateAvailable || (device.isTablet && backupNeedsAttention);
  const activeGlobalTabDef = FIXED_TABS.find((ft) => ft.key === globalTabKey) ?? FIXED_TABS[1];

  const localSearchTotalCount = useMemo(() => {
    if (!activeBook) return 0;
    return activeBook.students.filter((s) => !s.isHidden).length;
  }, [activeBook]);

  const localSearchMatches = useMemo(() => {
    if (!activeBook || !localSearchOpen) return [];
    return organizeStudentsForGrid(activeBook, activeTab, searchQuery).visibleStudents;
  }, [activeBook, activeTab, searchQuery, localSearchOpen]);

  useEffect(() => {
    if (!localSearchOpen) return;
    setLocalSearchHighlightIdx(0);
    if (!device.isTouch) {
      requestAnimationFrame(() => {
        localSearchInputRef.current?.focus();
      });
    }
  }, [localSearchOpen, device.isTouch]);

  useEffect(() => {
    setLocalSearchHighlightIdx(0);
  }, [searchQuery]);

  useEffect(() => {
    if (!localSearchOpen || localSearchMatches.length === 0) return;
    const rowEl = localSearchListRef.current?.querySelector<HTMLElement>(
      `[data-local-search-idx="${localSearchHighlightIdx}"]`
    );
    rowEl?.scrollIntoView({ block: 'nearest' });
  }, [localSearchHighlightIdx, localSearchOpen, localSearchMatches.length]);

  const handleJumpToLocalStudent = (studentId: string) => {
    if (showPendingView || showCoverView || showReportsView) onCloseSpecialViews();
    setLocalSearchOpen(false);
    requestAnimationFrame(() => {
      window.dispatchEvent(
        new CustomEvent('cuaderno:highlight-student', { detail: { studentId } })
      );
    });
  };

  const renderGlobalSearchButton = (sizeClass: string) => (
    <button
      type="button"
      onClick={onOpenGlobalSearch}
      data-global-search-btn="topbar"
      title="Buscar alumnos, tareas o carpetas en todas las clases (Ctrl/⌘ + K)"
      aria-label="Buscar en todas las clases"
      className={`${sizeClass} shrink-0 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 hover:border-blue-300 text-blue-700 flex items-center justify-center transition-colors`}
    >
      <span className="relative inline-flex items-center justify-center" aria-hidden="true">
        <Search className="w-4 h-4 shrink-0" />
        <Globe className="w-2.5 h-2.5 absolute -bottom-1 -right-1 text-blue-700 bg-blue-50 rounded-full" />
      </span>
    </button>
  );

  const renderSearchButtons = () => (
    <div role="group" aria-label="Buscar" className="shrink-0 flex items-center gap-1">
      <button
        type="button"
        onClick={() => setLocalSearchOpen(true)}
        disabled={!activeBook}
        data-local-search-btn="topbar"
        title={
          hasLocalSearch
            ? `Buscar en esta clase · Filtro activo: «${searchQuery.trim()}»`
            : 'Buscar alumno en esta clase'
        }
        aria-label={
          hasLocalSearch
            ? `Buscar en esta clase (filtro activo: ${searchQuery.trim()})`
            : 'Buscar alumno en esta clase'
        }
        aria-pressed={localSearchOpen || hasLocalSearch}
        className={`relative ${searchBtnSize} shrink-0 rounded-xl border flex items-center justify-center transition-colors disabled:opacity-35 ${
          localSearchOpen || hasLocalSearch
            ? 'bg-blue-50 border-blue-300 text-blue-700 hover:bg-blue-100'
            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
        }`}
      >
        <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
        {hasLocalSearch && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 w-2 h-2 rounded-full bg-blue-600 ring-2 ring-white"
          />
        )}
      </button>

      {renderGlobalSearchButton(searchBtnSize)}
    </div>
  );

  const renderCoverButton = (sizeClass: string) => (
    <button
      type="button"
      onClick={onToggleCoverView}
      aria-pressed={showCoverView}
      data-cover-btn="topbar"
      title="Portada del cuaderno: resumen de colegios, cursos, medias y competencias"
      aria-label="Portada del cuaderno"
      className={`${sizeClass} shrink-0 rounded-xl border flex items-center justify-center transition-colors ${
        showCoverView
          ? 'bg-blue-600 border-blue-600 text-white shadow-2xs'
          : 'border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-300 text-blue-600'
      }`}
    >
      <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />
    </button>
  );

  const renderReportsButton = (sizeClass: string) => (
    <button
      type="button"
      onClick={onToggleReportsView}
      aria-pressed={showReportsView}
      data-reports-btn="topbar"
      title="Centro de Informes configurables y exportación a PDF"
      aria-label="Centro de Informes"
      className={`${sizeClass} shrink-0 rounded-xl border flex items-center justify-center transition-colors ${
        showReportsView
          ? 'bg-indigo-600 border-indigo-600 text-white shadow-2xs'
          : 'border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-300 text-indigo-600'
      }`}
    >
      <FileBarChart2 className="w-4 h-4 shrink-0" aria-hidden="true" />
    </button>
  );

  const renderPendingButton = (heightClass: string, showFullLabel: boolean) => (
    <button
      type="button"
      onClick={onTogglePendingView}
      aria-pressed={showPendingView}
      data-pending-btn="topbar"
      title={
        pendingEducamosCount > 0
          ? `Centro de Pendientes: ${pendingEducamosCount} cambio(s) pendiente(s) de Educamos`
          : pendingImmediateCount > 0
            ? 'Centro de Pendientes: hay avisos o alumnos por evaluar (Educamos al día)'
            : 'Centro de Pendientes: todo lo inmediato está al día'
      }
      aria-label={
        pendingEducamosCount > 0
          ? `Centro de Pendientes (${pendingEducamosCount} pendientes de Educamos)`
          : pendingImmediateCount > 0
            ? 'Centro de Pendientes (hay avisos o alumnos por evaluar)'
            : 'Centro de Pendientes (todo al día)'
      }
      className={`relative ${heightClass} shrink-0 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-bold transition-colors ${
        showPendingView
          ? 'bg-amber-600 border-amber-600 text-white shadow-2xs'
          : pendingImmediateCount > 0
            ? 'bg-amber-50 border-amber-300 hover:bg-amber-100 text-amber-900'
            : 'bg-white border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 text-slate-700'
      }`}
    >
      <ClipboardCheck
        className={`w-4 h-4 shrink-0 ${
          showPendingView
            ? 'text-white'
            : pendingImmediateCount > 0
              ? 'text-amber-600'
              : 'text-emerald-600'
        }`}
        aria-hidden="true"
      />
      {showFullLabel && <span className="hidden xl:inline">Pendientes</span>}
      {pendingEducamosCount > 0 ? (
        <span
          className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-extrabold tabular-nums ${
            showPendingView ? 'bg-white/25 text-white' : 'bg-amber-600 text-white'
          }`}
        >
          {pendingEducamosCount > 99 ? '99+' : pendingEducamosCount}
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={`w-2 h-2 rounded-full ${
            showPendingView
              ? 'bg-white/80'
              : pendingImmediateCount > 0
                ? 'bg-amber-500'
                : 'bg-emerald-500'
          }`}
        />
      )}
    </button>
  );

  const renderRandomStudentButton = (sizeClass: string) => (
    <button
      type="button"
      onClick={() => pickRandomStudent()}
      disabled={!activeBook}
      title="Elegir alumno al azar (sin repetir hasta completar la vuelta)"
      aria-label="Alumno al azar"
      data-random-student-btn="topbar"
      className={`${sizeClass} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 disabled:opacity-35 text-amber-600 flex items-center justify-center transition-colors`}
    >
      <Dices className="w-4 h-4 shrink-0" aria-hidden="true" />
    </button>
  );

  const renderSyncButton = (sizeClass: string) => (
    <>
      {user && vaultStatus === 'UNLOCKED' && (
        <button
          type="button"
          onClick={() => void lockVault()}
          aria-label="Bloquear cuaderno cifrado"
          title="Bloquear cuaderno (cifrado E2EE activo)"
          className={`${sizeClass} shrink-0 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200/80 text-slate-700 flex items-center justify-center transition-colors`}
        >
          <Lock className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
        </button>
      )}
      <button
      type="button"
      onClick={onOpenAuth}
      aria-label={
        !isOnline
          ? 'Sin conexión: cambios guardados en el dispositivo'
          : syncConflicts.length > 0
            ? `${syncConflicts.length} conflicto(s) de sincronización por revisar`
            : user && isFirebaseConfigured
              ? `Cuenta conectada: ${user.displayName ?? user.email ?? 'Firebase'}`
              : isFirebaseConfigured
                ? 'Iniciar sesión o sincronizar con Firebase'
                : 'Modo local (sin Firebase configurado)'
      }
      title={
        !isOnline
          ? 'Sin conexión · Los cambios se guardan en el dispositivo y se sincronizarán al recuperar Wi-Fi'
          : syncConflicts.length > 0
            ? `${syncConflicts.length} celda(s) editadas en dos dispositivos — pulsa para revisar`
            : user && isFirebaseConfigured
              ? `Conectado (${syncStatus === 'syncing' ? 'Guardando...' : hasPendingSync ? 'Pendiente de subir' : user.email ?? 'Firebase'})`
              : isFirebaseConfigured
                ? 'Entrar / Sincronizar con Firebase'
                : 'Modo Local · Estado de sincronización'
      }
      className={`relative ${sizeClass} shrink-0 rounded-xl border flex items-center justify-center transition-colors ${
        !isOnline
          ? 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
          : syncConflicts.length > 0
            ? 'bg-rose-50 border-rose-300 text-rose-700 hover:bg-rose-100'
            : user && isFirebaseConfigured
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
              : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200/70'
      }`}
    >
      {!isOnline ? (
        <WifiOff className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
      ) : user && isFirebaseConfigured ? (
        <Cloud className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
      ) : isFirebaseConfigured ? (
        <UserCheck className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
      ) : (
        <CloudOff className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
      )}
      {syncHasAlert && (
        <span
          aria-hidden="true"
          className={`absolute top-1 right-1 w-2 h-2 rounded-full ${
            syncConflicts.length > 0 ? 'bg-rose-500' : 'bg-amber-500'
          }`}
        />
      )}
    </button>
    </>
  );

  return (
    <>
    <header
      style={{
        paddingTop: 'var(--safe-top)',
        paddingLeft: 'max(0.5rem, var(--safe-left))',
        paddingRight: 'max(0.5rem, var(--safe-right))',
      }}
      className="min-h-14 w-full shrink-0 bg-white border-b border-slate-200 flex items-center justify-between gap-1.5 sm:gap-2.5 flex-nowrap overflow-hidden select-none z-40 relative"
    >
      {/* Left zone: fixed sidebar toggle + generous truncating class/template selector */}
      <div className="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-2.5 overflow-hidden">
        <button
          type="button"
          onClick={() => {
            if (device.isOverlaySidebar && onToggleDrawer) {
              onToggleDrawer();
            } else {
              updateSettings({ sidebarVisible: !sidebarOpen });
            }
          }}
          title={sidebarOpen ? 'Ocultar menú lateral' : 'Mostrar menú lateral'}
          aria-label={sidebarOpen ? 'Ocultar menú lateral' : 'Mostrar menú lateral'}
          aria-pressed={sidebarOpen}
          className={`${isCompactToolbar ? compactBtnSize : iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center justify-center transition-colors`}
        >
          {sidebarOpen ? (
            <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
          ) : (
            <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        <div className="hidden sm:block w-px h-6 bg-slate-200 shrink-0" aria-hidden="true" />

        {activeBook ? (
          <div className="flex-1 min-w-0 flex items-center overflow-hidden">
            <button
              ref={triggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={classMenuOpen}
              aria-controls="topbar-class-menu"
              onClick={() => {
                setGlobalTabMenuOpen(false);
                setMobileMoreOpen(false);
                if (!classMenuOpen) updateMenuPosition();
                setClassMenuOpen((v) => !v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  updateMenuPosition();
                  setClassMenuOpen(true);
                  requestAnimationFrame(() => {
                    menuRef.current
                      ?.querySelector<HTMLButtonElement>('button[role="menuitem"]')
                      ?.focus({ preventScroll: true });
                  });
                }
              }}
              title="Cambiar de clase o plantilla"
              className={`min-w-0 max-w-full flex items-center gap-1.5 sm:gap-2 px-1.5 sm:px-2.5 py-1 min-h-[40px] rounded-xl text-left transition-colors overflow-hidden ${
                classMenuOpen ? 'bg-slate-100 ring-1 ring-slate-200' : 'hover:bg-slate-100/80'
              }`}
            >
              <span
                className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full shrink-0 border border-black/10"
                style={{ backgroundColor: activeBook.color }}
              />
              <div className="min-w-0 flex-1 overflow-hidden">
                <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                  <h1 className="text-[13px] sm:text-sm font-bold text-slate-900 truncate leading-tight min-w-0">
                    {activeBook.name}
                  </h1>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                      classMenuOpen ? 'rotate-180 text-blue-600' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {!isTemplateMode && activeBook.school && (
                    <span
                      className={`hidden md:inline-block px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide shrink-0 border ${
                        activeBook.school === 'Ribarroja'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : activeBook.school === 'Manises'
                            ? 'bg-blue-50 text-blue-800 border-blue-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {activeBook.school}
                    </span>
                  )}
                  {isTemplateMode && (
                    <span className="hidden md:inline-block px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase tracking-wide shrink-0">
                      Plantilla
                    </span>
                  )}
                </div>
                <p className="text-[10.5px] sm:text-[11px] text-slate-500 truncate leading-tight">
                  {activeBook.subject || '\u00A0'}
                  {activeBook.year ? ` · ${activeBook.year}` : ''}
                </p>
              </div>
            </button>

            {classMenuOpen &&
              createPortal(
                <div
                  ref={menuRef}
                  id="topbar-class-menu"
                  role="menu"
                  aria-label="Cambiar de clase o plantilla"
                  onKeyDown={handleMenuKeyDown}
                  style={{ top: menuPos.top, left: menuPos.left }}
                  className="fixed z-50 w-[min(310px,calc(100vw-16px))] max-h-[min(72vh,540px)] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl p-2 space-y-2.5 text-xs select-none"
                >
                  <div
                    data-global-tab-selector="class-menu"
                    className="p-1.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1"
                  >
                    <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 px-0.5">
                      <Layers className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />
                      <span>Abrir siempre en pestaña</span>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Selector global de pestaña"
                      className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg bg-slate-200/70"
                    >
                      {FIXED_TABS.map((ft) => {
                        const selected = globalTabKey === ft.key;
                        return (
                          <button
                            key={ft.key}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            data-global-tab-option={ft.key}
                            onClick={(e) => {
                              e.stopPropagation();
                              selectGlobalTab(ft.key);
                            }}
                            title={`Al cambiar de clase abrir «${ft.title}»`}
                            className={`py-1 px-1 rounded-md text-[10.5px] font-bold transition-all truncate ${
                              selected
                                ? 'bg-blue-600 text-white shadow-2xs'
                                : 'text-slate-700 hover:bg-white/80'
                            }`}
                          >
                            {ft.key === 'GENERAL' ? 'General' : ft.compactLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {groupedClasses.map((grp) => {
                    const accentHex = SCHOOL_DEFAULT_COLORS[grp.key] ?? '#CBD5E1';
                    const isSectionCollapsed = collapsedMenuSections.has(grp.key);
                    return (
                      <div key={grp.key} className="space-y-1">
                        <button
                          type="button"
                          aria-expanded={!isSectionCollapsed}
                          data-topbar-section-toggle={grp.key}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMenuSection(grp.key);
                          }}
                          style={{
                            backgroundColor: blendWithWhite(accentHex, 0.72),
                            borderColor: blendWithWhite(accentHex, 0.35),
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-700 hover:brightness-97 transition-all"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {isSectionCollapsed ? (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            )}
                            <Building2 className="w-3 h-3 opacity-75 shrink-0" />
                            <span className="truncate">{grp.label}</span>
                          </span>
                          <span className="text-[10px] tabular-nums opacity-75 shrink-0">
                            {grp.classes.length}
                          </span>
                        </button>
                        {!isSectionCollapsed && (
                          <div className="space-y-0.5">
                            {grp.classes.map((cls) => {
                              const isCurrent = !isTemplateMode && activeBook.id === cls.id;
                              return (
                                <button
                                  key={cls.id}
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    selectClass(cls.id);
                                    onCloseSpecialViews();
                                    setClassMenuOpen(false);
                                    triggerRef.current?.focus({ preventScroll: true });
                                  }}
                                  style={{
                                    backgroundColor: isCurrent
                                      ? blendWithWhite(cls.color, 0.55)
                                      : undefined,
                                  }}
                                  className={`w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors ${
                                    isCurrent
                                      ? 'font-bold text-slate-900 ring-1 ring-blue-300'
                                      : 'text-slate-700 hover:bg-slate-100 font-medium'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                                      style={{ backgroundColor: cls.color }}
                                    />
                                    <span className="truncate">{cls.name}</span>
                                  </span>
                                  <span className="flex items-center gap-1.5 shrink-0">
                                    {(pendingCountByBookId[cls.id] ?? 0) > 0 && (
                                      <span
                                        title={`${pendingCountByBookId[cls.id]} nota(s) pendiente(s) en la pestaña activa de este curso`}
                                        className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold tabular-nums"
                                      >
                                        {pendingCountByBookId[cls.id]}
                                      </span>
                                    )}
                                    <span className="text-[10px] text-slate-400 tabular-nums">
                                      {cls.students.length} al.
                                    </span>
                                    {isCurrent && !showPendingView && !showCoverView && !showReportsView && (
                                      <Check className="w-3.5 h-3.5 text-blue-600" />
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {workspace.templates.length > 0 && (() => {
                    const isTemplatesCollapsed = collapsedMenuSections.has('__TEMPLATES__');
                    return (
                      <div className="pt-1.5 border-t border-slate-200 space-y-1">
                        <button
                          type="button"
                          aria-expanded={!isTemplatesCollapsed}
                          data-topbar-section-toggle="__TEMPLATES__"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMenuSection('__TEMPLATES__');
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100/70 flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-emerald-800 transition-colors"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {isTemplatesCollapsed ? (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            )}
                            <FileSpreadsheet className="w-3 h-3 shrink-0" />
                            <span>Plantillas</span>
                          </span>
                          <span className="text-[10px] tabular-nums shrink-0">
                            {workspace.templates.length}
                          </span>
                        </button>
                        {!isTemplatesCollapsed && (
                          <div className="space-y-0.5">
                            {workspace.templates.map((tpl) => {
                              const isCurrent = isTemplateMode && activeBook.id === tpl.id;
                              return (
                                <button
                                  key={tpl.id}
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    selectTemplate(tpl.id);
                                    onCloseSpecialViews();
                                    setClassMenuOpen(false);
                                    triggerRef.current?.focus({ preventScroll: true });
                                  }}
                                  className={`w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors ${
                                    isCurrent
                                      ? 'bg-emerald-50 font-bold text-emerald-950 ring-1 ring-emerald-300'
                                      : 'text-slate-700 hover:bg-slate-100 font-medium'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                                      style={{ backgroundColor: tpl.color }}
                                    />
                                    <span className="truncate">{tpl.name}</span>
                                  </span>
                                  {isCurrent && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>,
                document.body
              )}
          </div>
        ) : (
          <div className="flex-1 min-w-0 text-sm font-bold text-slate-700 truncate">
            Cuaderno del Profesor
          </div>
        )}
      </div>

      {/* Right zone: Tablet compact toolbar (essential buttons + global tab dropdown + general menu), Mobile compact bar, OR Desktop full toolbar */}
      {isCompactToolbar ? (
        <div
          role="toolbar"
          aria-label="Acciones del cuaderno"
          className="shrink-0 flex items-center gap-1"
        >
          {device.isTablet ? (
            <>
              {!isTemplateMode && (
                <>
                  <button
                    ref={globalTabTriggerRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={globalTabMenuOpen}
                    data-global-tab-selector="tablet-dropdown"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setClassMenuOpen(false);
                      if (!globalTabMenuOpen) updateGlobalTabMenuPosition();
                      setGlobalTabMenuOpen((v) => !v);
                    }}
                    title={`Pestaña global activa: ${activeGlobalTabDef.title}`}
                    aria-label={`Pestaña activa general: ${activeGlobalTabDef.title}`}
                    className={`h-10 px-2.5 shrink-0 rounded-xl border flex items-center gap-1.5 text-xs font-bold transition-colors ${
                      globalTabMenuOpen
                        ? 'bg-blue-50 border-blue-300 text-blue-800'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
                    <span className="whitespace-nowrap">{activeGlobalTabDef.shortLabel}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${
                        globalTabMenuOpen ? 'rotate-180 text-blue-600' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {globalTabMenuOpen &&
                    createPortal(
                      <div
                        ref={globalTabMenuRef}
                        role="menu"
                        aria-label="Selector global de pestaña"
                        style={{ top: globalTabMenuPos.top, right: globalTabMenuPos.right }}
                        className="fixed z-[80] w-56 rounded-2xl border border-slate-200 bg-white shadow-2xl p-1.5 text-sm font-medium text-slate-800 select-none"
                      >
                        <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                          <Layers className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />
                          <span>Pestaña al cambiar de clase</span>
                        </div>
                        {FIXED_TABS.map((ft) => {
                          const selected = globalTabKey === ft.key;
                          return (
                            <button
                              key={ft.key}
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected}
                              data-global-tab-option={ft.key}
                              onClick={() => {
                                selectGlobalTab(ft.key);
                                setGlobalTabMenuOpen(false);
                              }}
                              className={`w-full min-h-[44px] px-2.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors ${
                                selected
                                  ? 'bg-blue-50 text-blue-900 font-bold'
                                  : 'hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-black/10 shrink-0"
                                  style={{ backgroundColor: ft.defaultColor }}
                                />
                                <span className="truncate">{ft.title}</span>
                              </span>
                              {selected && (
                                <Check className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                              )}
                            </button>
                          );
                        })}
                      </div>,
                      document.body
                    )}
                </>
              )}

              {renderGlobalSearchButton(compactBtnSize)}
              {renderCoverButton(compactBtnSize)}
              {renderReportsButton(compactBtnSize)}
              {renderPendingButton('h-10 px-2.5', false)}
              {renderRandomStudentButton(compactBtnSize)}
            </>
          ) : (
            <>
              {renderSearchButtons()}
              {renderPendingButton(`${compactBtnSize}`, false)}
              <button
                type="button"
                onClick={undo}
                disabled={!canUndo}
                title="Deshacer último cambio de datos"
                aria-label="Deshacer último cambio de datos"
                data-data-undo-btn="topbar"
                className={`${compactBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white disabled:opacity-35 text-slate-700 flex items-center justify-center`}
              >
                <Undo2 className="w-4 h-4" aria-hidden="true" />
              </button>
            </>
          )}

          <button
            ref={overflowBtnRef}
            type="button"
            onClick={() => {
              setGlobalTabMenuOpen(false);
              setClassMenuOpen(false);
              setMobileMoreOpen((v) => !v);
            }}
            aria-label={device.isTablet ? 'Menú general del cuaderno' : 'Más opciones del cuaderno'}
            title={device.isTablet ? 'Menú general' : 'Más opciones'}
            aria-expanded={mobileMoreOpen}
            aria-haspopup="menu"
            data-mobile-overflow-btn={!device.isTablet ? 'true' : undefined}
            data-tablet-overflow-btn={device.isTablet ? 'true' : undefined}
            className={`relative ${compactBtnSize} shrink-0 rounded-xl border flex items-center justify-center transition-colors ${
              mobileMoreOpen
                ? 'bg-slate-100 border-slate-300 text-slate-900'
                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
            {overflowHasAlert && (
              <span
                aria-hidden="true"
                className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                  syncConflicts.length > 0
                    ? 'bg-rose-500'
                    : pwaUpdate.updateAvailable
                      ? 'bg-indigo-600'
                      : 'bg-amber-500'
                }`}
              />
            )}
          </button>

          {mobileMoreOpen &&
            createPortal(
              <div
                ref={mobileMoreRef}
                role="menu"
                aria-label={device.isTablet ? 'Menú general del cuaderno' : 'Más acciones del cuaderno'}
                style={{ top: 'calc(3.6rem + var(--safe-top))', right: 'max(0.75rem, var(--safe-right))' }}
                className="fixed z-[80] w-68 max-h-[min(78vh,620px)] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl py-1.5 text-sm font-medium text-slate-800"
              >
                {device.isTablet ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!activeBook}
                      data-local-search-btn="menu"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        setLocalSearchOpen(true);
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center justify-between gap-2 hover:bg-slate-50 disabled:opacity-40 text-left"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Search className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                        <span className="truncate">Buscar alumno en esta clase</span>
                      </span>
                      {hasLocalSearch && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 shrink-0">
                          Activo
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!canUndo}
                      data-data-undo-btn="menu"
                      onClick={() => {
                        undo();
                        setMobileMoreOpen(false);
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 disabled:opacity-40 text-left"
                    >
                      <Undo2 className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
                      <span>Deshacer cambio de datos</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!canUndoAspect}
                      data-aspect-undo-btn="topbar"
                      onClick={() => {
                        undoAspect();
                        setMobileMoreOpen(false);
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 disabled:opacity-40 text-left"
                    >
                      <History className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                      <span>Deshacer aspecto</span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!activeBook}
                      data-random-group-btn="menu"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        pickRandomGroup();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 disabled:opacity-40 text-left"
                    >
                      <Users className="w-4 h-4 text-teal-600 shrink-0" aria-hidden="true" />
                      <span>Grupo al azar</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        onToggleCoverView();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 text-left"
                    >
                      <LayoutDashboard className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                      <span>Portada del cuaderno</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        onToggleReportsView();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 text-left"
                    >
                      <FileBarChart2 className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                      <span>Centro de Informes (PDF)</span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!canUndoAspect}
                      data-aspect-undo-btn="topbar"
                      onClick={() => {
                        undoAspect();
                        setMobileMoreOpen(false);
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 disabled:opacity-40 text-left"
                    >
                      <History className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                      <span>Deshacer aspecto</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!activeBook}
                      data-random-student-btn="topbar-mobile"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        pickRandomStudent();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 disabled:opacity-40 text-left"
                    >
                      <Dices className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                      <span>Alumno al azar</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!activeBook}
                      data-random-group-btn="topbar-mobile"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        pickRandomGroup();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 disabled:opacity-40 text-left"
                    >
                      <Users className="w-4 h-4 text-teal-600 shrink-0" aria-hidden="true" />
                      <span>Grupo al azar</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    onOpenLomloeManager();
                  }}
                  className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 text-left"
                >
                  <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                  <span>Currículo LOMLOE</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    onOpenViewSettings();
                  }}
                  className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 text-left"
                >
                  <Sparkles className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                  <span>Aspecto y vista</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    onOpenBackup();
                  }}
                  className="w-full min-h-[44px] px-3.5 flex items-center justify-between gap-2 hover:bg-slate-50 text-left"
                >
                  <span className="flex items-center gap-3">
                    <HardDrive className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                    <span>Copia de seguridad</span>
                  </span>
                  {(autoBackup.status === 'ACTIVE' || autoBackup.status === 'SAVING') && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                  )}
                  {backupNeedsAttention && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 shrink-0">
                      Reactivar
                    </span>
                  )}
                </button>

                <div className="my-1 border-t border-slate-100" />

                {user && vaultStatus === 'UNLOCKED' && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      void lockVault();
                    }}
                    className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 text-left"
                  >
                    <Lock className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                    <span>Bloquear cuaderno cifrado</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    onOpenAuth();
                  }}
                  className="w-full min-h-[44px] px-3.5 flex items-center justify-between gap-2 hover:bg-slate-50 text-left"
                >
                  <span className="flex items-center gap-3">
                    {!isOnline ? (
                      <WifiOff className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                    ) : user && isFirebaseConfigured ? (
                      <Cloud className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    ) : (
                      <UserCheck className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                    )}
                    <span>Cuenta y sincronización</span>
                  </span>
                  {syncHasAlert ? (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                      {syncConflicts.length > 0
                        ? `${syncConflicts.length} confl.`
                        : !isOnline
                          ? 'Offline'
                          : 'Pendiente'}
                    </span>
                  ) : user && isFirebaseConfigured ? (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                  ) : null}
                </button>

                {pwa.canPromptInstall && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      void pwa.triggerInstall();
                    }}
                    className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-blue-50 text-blue-700 font-semibold text-left"
                  >
                    <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Instalar app</span>
                  </button>
                )}
                {pwaUpdate.updateAvailable && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={pwaUpdate.updating}
                    onClick={() => {
                      setMobileMoreOpen(false);
                      void pwaUpdate.applyUpdateNow();
                    }}
                    className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-indigo-50 text-indigo-700 font-semibold text-left"
                  >
                    <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{pwaUpdate.updating ? 'Actualizando...' : 'Actualizar app'}</span>
                  </button>
                )}

                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    if (window.confirm('¿Restaurar las clases y alumnos de demostración iniciales?')) {
                      loadDemoData();
                    }
                  }}
                  className="w-full min-h-[44px] px-3.5 flex items-center gap-3 hover:bg-slate-50 text-slate-600 text-left"
                >
                  <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Restaurar datos demo</span>
                </button>
              </div>,
              document.body
            )}
        </div>
      ) : (
        <div
          role="toolbar"
          aria-label="Acciones del cuaderno"
          className="shrink-0 flex items-center gap-1"
        >
          {!isTemplateMode && (
            <div
              data-global-tab-selector="topbar"
              role="radiogroup"
              aria-label="Selector global de pestaña al cambiar de clase"
              title="Pestaña global: al cambiar de clase te llevará directamente a la pestaña elegida"
              className="hidden lg:inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-slate-100 border border-slate-200 shrink-0 mr-0.5"
            >
              <Layers className="w-3.5 h-3.5 text-blue-600 ml-1.5 mr-0.5 shrink-0" aria-hidden="true" />
              {FIXED_TABS.map((ft) => {
                const selected = globalTabKey === ft.key;
                return (
                  <button
                    key={ft.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-global-tab-option={ft.key}
                    onClick={() => selectGlobalTab(ft.key)}
                    title={`${ft.title} — al cambiar de clase abrir directamente «${ft.title}»`}
                    className="h-7 px-2 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap text-slate-600 hover:text-slate-900 hover:bg-white/80"
                    style={
                      selected
                        ? { backgroundColor: '#2563EB', color: '#FFFFFF' }
                        : undefined
                    }
                  >
                    {ft.shortLabel}
                  </button>
                );
              })}
            </div>
          )}

          {renderSearchButtons()}

          <span
            role="separator"
            aria-orientation="vertical"
            className="w-px h-5 bg-slate-200 mx-0.5 shrink-0"
          />

          {renderCoverButton(iconBtnSize)}
          {renderReportsButton(iconBtnSize)}
          {renderPendingButton('h-8 px-2.5', true)}

          <button
            type="button"
            onClick={undo}
            disabled={!canUndo}
            title="Deshacer último cambio de datos y notas (Ctrl/Cmd + Z)"
            aria-label="Deshacer último cambio de datos"
            data-data-undo-btn="topbar"
            className={`${iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-35 text-slate-700 flex items-center justify-center transition-colors`}
          >
            <Undo2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={undoAspect}
            disabled={!canUndoAspect}
            title="Deshacer último cambio de aspecto (tamaños, zoom, filas, columnas)"
            aria-label="Deshacer último cambio de aspecto"
            data-aspect-undo-btn="topbar"
            className={`${iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-300 disabled:opacity-35 text-indigo-600 flex items-center justify-center transition-colors`}
          >
            <History className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          {renderRandomStudentButton(iconBtnSize)}

          <button
            type="button"
            onClick={() => pickRandomGroup()}
            disabled={!activeBook}
            title="Elegir grupo al azar (sin repetir hasta completar la vuelta)"
            aria-label="Grupo al azar"
            data-random-group-btn="topbar"
            className={`${iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-300 disabled:opacity-35 text-teal-600 flex items-center justify-center transition-colors`}
          >
            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenLomloeManager}
            title="Currículo LOMLOE: competencias clave, específicas, criterios y resumen de la clase"
            aria-label="Currículo LOMLOE"
            className={`${iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-300 text-indigo-600 flex items-center justify-center transition-colors`}
          >
            <GraduationCap className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenViewSettings}
            title="Aspecto y vista del cuaderno: filas, columnas, textos e iconos"
            aria-label="Aspecto y vista del cuaderno"
            className={`${iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-blue-600 flex items-center justify-center transition-colors`}
          >
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenBackup}
            title={
              autoBackup.status === 'ACTIVE' || autoBackup.status === 'SAVING'
                ? `Copia automática activa en «${autoBackup.folderName}» (Mi Cuaderno.json)`
                : autoBackup.status === 'NEEDS_PERMISSION'
                  ? `Copia automática en «${autoBackup.folderName}» pendiente de reactivar (1 clic)`
                  : 'Copia de seguridad y restauración (Mi Cuaderno.json)'
            }
            aria-label="Copia de seguridad y restauración"
            className={`relative ${iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors`}
          >
            <HardDrive className="w-4 h-4 shrink-0" aria-hidden="true" />
            {(autoBackup.status === 'ACTIVE' || autoBackup.status === 'SAVING') && (
              <span
                className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
                aria-hidden="true"
              />
            )}
            {autoBackup.status === 'NEEDS_PERMISSION' && (
              <span
                className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white"
                aria-hidden="true"
              />
            )}
          </button>

          {pwa.canPromptInstall && (
            <button
              type="button"
              onClick={() => void pwa.triggerInstall()}
              aria-disabled={pwa.installing}
              title="Instalar Mi Cuaderno como aplicación en este dispositivo"
              aria-label="Instalar aplicación Mi Cuaderno"
              data-pwa-install-btn="topbar"
              className={`${iconBtnSize} shrink-0 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 flex items-center justify-center transition-colors`}
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (window.confirm('¿Restaurar las clases y alumnos de demostración iniciales?')) {
                loadDemoData();
              }
            }}
            title="Restaurar datos de demostración iniciales"
            aria-label="Restaurar datos demo"
            className={`${iconBtnSize} shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 flex items-center justify-center transition-colors`}
          >
            <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          {pwaUpdate.updateAvailable && (
            <button
              type="button"
              onClick={() => void pwaUpdate.applyUpdateNow()}
              disabled={pwaUpdate.updating}
              title="Hay una nueva versión disponible en GitHub Pages — pulsa para actualizar ahora"
              className="h-8 px-2.5 shrink-0 rounded-xl border border-indigo-300 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 shadow-xs animate-pulse"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{pwaUpdate.updating ? 'Actualizando...' : 'Actualizar'}</span>
            </button>
          )}

          {renderSyncButton(iconBtnSize)}
        </div>
      )}
    </header>

    <Modal
      open={localSearchOpen}
      onClose={() => setLocalSearchOpen(false)}
      closedBy="any"
      title={activeBook ? `Buscar en ${activeBook.name}` : 'Buscar en esta clase'}
      subtitle={
        activeBook
          ? hasLocalSearch
            ? `${localSearchMatches.length} de ${localSearchTotalCount} ${
                localSearchTotalCount === 1 ? 'alumno' : 'alumnos'
              }`
            : `${localSearchTotalCount} ${localSearchTotalCount === 1 ? 'alumno' : 'alumnos'} en este cuaderno`
          : undefined
      }
      maxWidthClass="w-[min(560px,95vw)]"
    >
      <div
        className="flex flex-col max-h-[72vh]"
        onKeyDown={(e) => {
          if (localSearchMatches.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setLocalSearchHighlightIdx((prev) => (prev + 1) % localSearchMatches.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setLocalSearchHighlightIdx(
              (prev) => (prev - 1 + localSearchMatches.length) % localSearchMatches.length
            );
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const picked = localSearchMatches[localSearchHighlightIdx] ?? localSearchMatches[0];
            if (picked) handleJumpToLocalStudent(picked.id);
          }
        }}
      >
        <div className="p-3.5 sm:p-4 border-b border-slate-200 bg-slate-50/70 shrink-0">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={localSearchInputRef}
              type="search"
              autoFocus={!device.isTouch}
              value={searchQuery}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder="Nombre, apellidos, grupo o etiqueta..."
              aria-label="Buscar alumno en esta clase"
              data-local-search-input="true"
              className="h-11 w-full pl-10 pr-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  onChangeSearch('');
                  localSearchInputRef.current?.focus();
                }}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div
          ref={localSearchListRef}
          role="listbox"
          aria-label="Alumnos encontrados en esta clase"
          className="flex-1 overflow-y-auto divide-y divide-slate-100 min-h-[180px]"
        >
          {!activeBook ? (
            <div className="py-10 px-4 text-center text-sm text-slate-500">
              No hay ningún cuaderno seleccionado.
            </div>
          ) : localSearchMatches.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-1.5">
              <p className="text-sm font-semibold text-slate-700">
                No hay alumnos que coincidan con «{searchQuery.trim()}»
              </p>
              <p className="text-xs text-slate-500">
                Puedes buscar por nombre, apellidos, grupo o etiqueta.
              </p>
            </div>
          ) : (
            localSearchMatches.map((st, idx) => {
              const label =
                workspace.settings.nameFormat === 'FIRST_LAST'
                  ? `${st.firstName} ${st.lastName}`
                  : `${st.lastName}, ${st.firstName}`;
              const grp = getStudentActiveGroup(st, activeBook);
              const isHighlighted = idx === localSearchHighlightIdx;
              return (
                <button
                  key={st.id}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  data-local-search-idx={idx}
                  onMouseEnter={() => setLocalSearchHighlightIdx(idx)}
                  onClick={() => handleJumpToLocalStudent(st.id)}
                  className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                    isHighlighted ? 'bg-blue-50/85' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-xl border border-slate-200 bg-white flex items-center justify-center shrink-0">
                      <User className="w-4 h-4 text-blue-600" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-slate-900 truncate">{label}</div>
                      {(grp || st.tags.length > 0) && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                          {grp && (
                            <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                              {grp}
                            </span>
                          )}
                          {st.tags.length > 0 && (
                            <span className="truncate">{st.tags.join(' · ')}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-xs font-semibold text-blue-600 shrink-0">
                    <span className="hidden sm:inline">Ir</span>
                    <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          {hasLocalSearch ? (
            <button
              type="button"
              onClick={() => {
                onChangeSearch('');
                setLocalSearchOpen(false);
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
            >
              Limpiar filtro
            </button>
          ) : (
            <span className="text-[11px] text-slate-500">
              Pulsa en un alumno para ir directo a su fila
            </span>
          )}
          <button
            type="button"
            onClick={() => setLocalSearchOpen(false)}
            className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
          >
            {hasLocalSearch ? 'Mantener filtro' : 'Cerrar'}
          </button>
        </div>
      </div>
    </Modal>

    <Modal
      open={Boolean(randomModal)}
      onClose={() => setRandomModal(null)}
      title={randomModal?.kind === 'GROUP' ? 'Grupo al azar' : 'Alumno al azar'}
      subtitle={
        randomModal
          ? `Vuelta actual: ${randomModal.roundIndex} de ${randomModal.totalCount}`
          : undefined
      }
      maxWidthClass="max-w-md"
    >
      {randomModal && (
        <div className="p-5 space-y-4">
          <div
            data-random-picked-card="true"
            className="rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-5 text-center shadow-sm"
          >
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-slate-100 text-slate-600 mb-2">
              {randomModal.kind === 'GROUP' ? (
                <>
                  <Users className="w-3.5 h-3.5 text-teal-600" />
                  <span>Grupo seleccionado</span>
                </>
              ) : (
                <>
                  <Dices className="w-3.5 h-3.5 text-amber-600" />
                  <span>Alumno seleccionado</span>
                </>
              )}
            </div>

            <div className="flex items-center justify-center gap-2.5">
              {randomModal.kind === 'GROUP' && (
                <span
                  className="w-4 h-4 rounded-full border border-black/15 shrink-0"
                  style={{ backgroundColor: randomModal.color }}
                />
              )}
              <div
                data-random-picked-name="true"
                className="text-xl sm:text-2xl font-extrabold text-slate-900 break-words"
              >
                {randomModal.pickedLabel}
              </div>
            </div>

            {randomModal.kind === 'STUDENT' && randomModal.groupName && (
              <div className="mt-2 text-xs font-semibold text-slate-500">
                Grupo: <span className="text-slate-700">{randomModal.groupName}</span>
              </div>
            )}

            {randomModal.kind === 'GROUP' && randomModal.members.length > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-100 text-left">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                  Integrantes ({randomModal.members.length})
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                  {randomModal.members.map((memberName, idx) => (
                    <span
                      key={`${memberName}-${idx}`}
                      className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
                    >
                      {memberName}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600 px-1">
            <span>
              Turno <strong data-random-round-progress="true">{randomModal.roundIndex} / {randomModal.totalCount}</strong>
            </span>
            {randomModal.cycleCompleted ? (
              <span className="font-semibold text-emerald-700">
                ¡Vuelta completa! El próximo sorteo inicia nueva vuelta.
              </span>
            ) : (
              <span>
                Quedan <strong>{randomModal.remainingAfterDraw}</strong> por salir sin repetir
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              data-random-reset-btn="true"
              onClick={() =>
                randomModal.kind === 'GROUP' ? pickRandomGroup(true) : pickRandomStudent(true)
              }
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reiniciar vuelta
            </button>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => setRandomModal(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cerrar
              </button>
              <button
                type="button"
                data-random-next-btn="true"
                onClick={() =>
                  randomModal.kind === 'GROUP' ? pickRandomGroup(false) : pickRandomStudent(false)
                }
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm flex items-center gap-1.5"
              >
                {randomModal.kind === 'GROUP' ? (
                  <Users className="w-3.5 h-3.5" />
                ) : (
                  <Dices className="w-3.5 h-3.5" />
                )}
                Sacar otro
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
    </>
  );
};
