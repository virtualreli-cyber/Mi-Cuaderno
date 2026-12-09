import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCheck,
  FileBarChart2,
  Filter,
  GraduationCap,
  Layers,
  LayoutDashboard,
  RotateCcw,
  Users,
} from 'lucide-react';
import { blendWithWhite, SCHOOL_DEFAULT_COLORS } from '../../constants/colors';
import { useGradebook } from '../../context/GradebookContext';
import {
  computeFilteredAnalyticsSlice,
  computeGlobalAnalytics,
  type ClassAnalytics,
  type ClassCollectionSummary,
  type KeyCompetenceStat,
  type NumericSummaryStats,
  type SchoolAnalytics,
} from '../../engine/analytics';
import { formatGrade } from '../../engine/gradeMath';
import {
  GradeBadgePill,
  GradeDistributionBar,
} from '../common/AnalyticsCharts';
import { LomloeCompetenceBadge } from '../lomloe/LomloeCompetenceBadge';

export interface ReportLaunchIntent {
  scope: 'GLOBAL' | 'SCHOOL' | 'CLASS' | 'STUDENT';
  school?: string;
  bookId?: string;
  studentId?: string;
  termKey?: string;
}

interface CoverDashboardViewProps {
  pendingImmediateCount: number;
  pendingEducamosCount: number;
  pendingCountByBookId: Record<string, number>;
  onOpenClass: (bookId: string) => void;
  onBackToActiveBook: () => void;
  onOpenPendingView: () => void;
  onOpenReports: (intent?: ReportLaunchIntent) => void;
}

type CoverGroupByMode = 'SCHOOL_LEVEL' | 'LEVEL' | 'SECTION';

interface CoverPrefsV2 {
  termKey: string;
  selectedSchools: string[];
  selectedLevels: string[];
  selectedSections: string[];
  groupBy: CoverGroupByMode;
  filtersExpanded: boolean;
  collapsedNodes: Record<string, boolean>;
}

const COVER_PREFS_KEY = 'cuaderno_cover_prefs_v2';
const COVER_SCROLL_KEY = 'cuaderno_cover_scroll_v1';

function loadCoverScroll(): number {
  try {
    const raw = localStorage.getItem(COVER_SCROLL_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function saveCoverScroll(top: number): void {
  try {
    localStorage.setItem(COVER_SCROLL_KEY, String(Math.max(0, Math.round(top))));
  } catch {
    // ignore storage write errors
  }
}

const STANDARD_EVAL_SLOTS = [
  { termKey: 'TERM_1', shortLabel: '1ª Ev.', label: '1.ª Evaluación' },
  { termKey: 'TERM_2', shortLabel: '2ª Ev.', label: '2.ª Evaluación' },
  { termKey: 'TERM_3', shortLabel: '3ª Ev.', label: '3.ª Evaluación' },
] as const;

const DEFAULT_PREFS: CoverPrefsV2 = {
  termKey: 'ALL',
  selectedSchools: [],
  selectedLevels: [],
  selectedSections: [],
  groupBy: 'SCHOOL_LEVEL',
  filtersExpanded: true,
  collapsedNodes: {},
};

function loadCoverPrefs(): CoverPrefsV2 {
  try {
    const raw = localStorage.getItem(COVER_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        termKey: typeof p.termKey === 'string' ? p.termKey : 'ALL',
        selectedSchools: Array.isArray(p.selectedSchools) ? p.selectedSchools : [],
        selectedLevels: Array.isArray(p.selectedLevels) ? p.selectedLevels : [],
        selectedSections: Array.isArray(p.selectedSections) ? p.selectedSections : [],
        groupBy:
          p.groupBy === 'LEVEL' || p.groupBy === 'SECTION' || p.groupBy === 'SCHOOL_LEVEL'
            ? p.groupBy
            : 'SCHOOL_LEVEL',
        filtersExpanded:
          typeof p.filtersExpanded === 'boolean' ? p.filtersExpanded : true,
        collapsedNodes:
          p.collapsedNodes && typeof p.collapsedNodes === 'object'
            ? p.collapsedNodes
            : {},
      };
    }
  } catch {
    // ignore storage read errors
  }
  return { ...DEFAULT_PREFS };
}

function saveCoverPrefs(prefs: CoverPrefsV2): void {
  try {
    localStorage.setItem(COVER_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage write errors
  }
}

interface EvalPillData {
  key: string;
  shortLabel: string;
  mean: number | null;
  isGeneral?: boolean;
}

function buildStandardEvalPills(
  overallMean: number | null,
  termMeanLookup: (termKey: string) => number | null
): EvalPillData[] {
  return [
    { key: 'ALL', shortLabel: 'General', mean: overallMean, isGeneral: true },
    ...STANDARD_EVAL_SLOTS.map((slot) => ({
      key: slot.termKey,
      shortLabel: slot.shortLabel,
      mean: termMeanLookup(slot.termKey),
    })),
  ];
}

function toggleArrayItem(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

/** Shared compact KPI + LOMLOE summary panel reused for Global/Filter top block, Schools, Levels and Groups */
const LevelSummaryBlock: React.FC<{
  levelLabel: string;
  activeTermLabel: string;
  effectiveTermKey: string;
  totalStudents: number;
  totalClasses: number;
  totalGroups: number;
  totalSchools?: number;
  stats: NumericSummaryStats;
  evalPills: EvalPillData[];
  participationRate: number | null;
  keyCompetences: KeyCompetenceStat[];
  pendingCount: number;
  pendingSubtitle: string;
  onOpenPendingView: () => void;
  onOpenReport?: () => void;
  compactSurface?: boolean;
}> = ({
  levelLabel,
  activeTermLabel,
  effectiveTermKey,
  totalStudents,
  totalClasses,
  totalGroups,
  totalSchools,
  stats,
  evalPills,
  participationRate,
  keyCompetences,
  pendingCount,
  pendingSubtitle,
  onOpenPendingView,
  onOpenReport,
  compactSurface = false,
}) => {
  const hasAnyLomloe = keyCompetences.some((k) => k.avg !== null);
  const tileBg = compactSurface
    ? 'bg-slate-50/75 border-slate-200/80'
    : 'bg-white border-slate-200';

  return (
    <div className="space-y-2.5">
      {/* 4 KPI tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {/* KPI 1: Alcance */}
        <div
          className={`rounded-2xl border p-3 shadow-2xs flex flex-col justify-between ${tileBg}`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
            <span>Alcance</span>
            <BookOpen className="w-3.5 h-3.5 text-blue-500" aria-hidden="true" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-extrabold text-slate-900">{totalStudents}</span>
            <span className="text-xs font-semibold text-slate-500">alumnos</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {totalClasses} {totalClasses === 1 ? 'clase' : 'clases'}
            {totalSchools !== undefined
              ? ` · ${totalSchools} ${totalSchools === 1 ? 'centro' : 'centros'}`
              : ''}
            {totalGroups > 0 ? ` · ${totalGroups} equipos` : ''}
          </div>
        </div>

        {/* KPI 2: Media y aprobados */}
        <div
          className={`rounded-2xl border p-3 shadow-2xs flex flex-col justify-between gap-1.5 ${tileBg}`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
            <span className="truncate">Media ({activeTermLabel})</span>
            {stats.passRate !== null && (
              <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-extrabold tabular-nums shrink-0">
                {Math.round(stats.passRate)}% apr.
              </span>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-2 tabular-nums">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-extrabold text-slate-900">
                {stats.mean !== null ? formatGrade(stats.mean, 2) : '—'}
              </span>
              <span className="text-[11px] text-slate-400">/ 10</span>
            </div>
            {stats.median !== null && (
              <span className="text-[10.5px] text-slate-500">
                Med. {formatGrade(stats.median, 2)}
              </span>
            )}
          </div>
          <GradeDistributionBar distribution={stats.distribution} heightClass="h-1.5" />
        </div>

        {/* KPI 3: Medias General + 1ª / 2ª / 3ª Evaluación */}
        <div
          className={`rounded-2xl border p-3 shadow-2xs flex flex-col justify-between ${tileBg}`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
            <span>Evaluaciones</span>
            {participationRate !== null && (
              <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                {Math.round(participationRate)}% entr.
              </span>
            )}
          </div>
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {evalPills.map((ep) => {
              const isSelected = effectiveTermKey === ep.key;
              return (
                <div
                  key={ep.key}
                  className={`px-1 py-1 rounded-xl border text-center transition-colors ${
                    isSelected
                      ? 'bg-blue-50 border-blue-200'
                      : ep.isGeneral
                        ? 'bg-slate-100/90 border-slate-200'
                        : 'bg-white border-slate-200/70'
                  }`}
                >
                  <div
                    className={`text-[9px] font-bold truncate ${
                      ep.isGeneral ? 'text-slate-700' : 'text-slate-500'
                    }`}
                  >
                    {ep.shortLabel}
                  </div>
                  <div
                    className={`text-[11px] font-extrabold tabular-nums ${
                      ep.mean !== null ? 'text-slate-900' : 'text-slate-400'
                    }`}
                  >
                    {ep.mean !== null ? formatGrade(ep.mean, 2) : '—'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* KPI 4: Pendientes */}
        <button
          type="button"
          onClick={onOpenPendingView}
          className={`rounded-2xl border p-3 shadow-2xs text-left flex flex-col justify-between transition-colors ${
            pendingCount > 0
              ? 'bg-amber-50/70 border-amber-200 hover:bg-amber-50'
              : 'bg-emerald-50/60 border-emerald-200 hover:bg-emerald-50'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
            <span>Pendientes</span>
            <ClipboardCheck
              className={`w-3.5 h-3.5 ${
                pendingCount > 0 ? 'text-amber-600' : 'text-emerald-600'
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-extrabold text-slate-900">{pendingCount}</span>
            <span className="text-xs font-semibold text-slate-600">
              {pendingCount === 0 ? 'Al día' : 'pendientes'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600 flex items-center justify-between gap-1">
            <span className="truncate">{pendingSubtitle}</span>
            <span className="font-bold text-slate-700 inline-flex items-center gap-0.5 shrink-0">
              Ver <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
        </button>
      </div>

      {/* Compact 8 Key Competences LOMLOE Strip */}
      <div className={`rounded-2xl border px-3.5 py-2.5 shadow-2xs ${tileBg}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            <span className="text-xs font-extrabold text-slate-800 truncate">
              Competencias Clave LOMLOE · {levelLabel}
            </span>
            <span className="text-[11px] text-slate-400 shrink-0">({activeTermLabel})</span>
          </div>
          {onOpenReport && (
            <button
              type="button"
              onClick={onOpenReport}
              className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1 shrink-0"
            >
              <span>Ver informe</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          )}
        </div>

        {hasAnyLomloe ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5">
            {keyCompetences.map((kcs) => {
              const pct = kcs.avg !== null ? Math.min(100, (kcs.avg / 10) * 100) : 0;
              return (
                <div
                  key={kcs.competence.id}
                  title={`${kcs.competence.number}. ${kcs.competence.code} — ${kcs.competence.name}${
                    kcs.avg !== null ? ` · Media: ${formatGrade(kcs.avg, 2)}` : ' · Sin evaluar'
                  }`}
                  className={`rounded-xl border px-2 py-1.5 flex flex-col gap-1 ${
                    kcs.avg !== null
                      ? 'bg-white border-slate-200/90'
                      : 'bg-slate-50/40 border-slate-100 opacity-55'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1 min-w-0">
                      <LomloeCompetenceBadge competence={kcs.competence} sizePx={16} />
                      <span className="text-[10.5px] font-extrabold text-slate-800 truncate">
                        {kcs.competence.code}
                      </span>
                    </div>
                    <span className="text-[11px] font-extrabold text-slate-900 tabular-nums">
                      {kcs.avg !== null ? formatGrade(kcs.avg, 1) : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: kcs.competence.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            Sin criterios LOMLOE evaluados todavía en «{activeTermLabel}».
          </p>
        )}
      </div>
    </div>
  );
};

export const CoverDashboardView: React.FC<CoverDashboardViewProps> = ({
  pendingImmediateCount,
  pendingEducamosCount,
  pendingCountByBookId,
  onOpenClass,
  onBackToActiveBook,
  onOpenPendingView,
  onOpenReports,
}) => {
  const { workspace, activeBook } = useGradebook();
  const [prefs, setPrefs] = useState<CoverPrefsV2>(() => loadCoverPrefs());
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef<number>(loadCoverScroll());
  const isRestoringScrollRef = useRef(true);

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    const saved = loadCoverScroll();
    lastScrollTopRef.current = saved;
    isRestoringScrollRef.current = true;

    if (el && saved > 0) {
      el.scrollTop = saved;
    }

    let raf2: number | null = null;
    const raf1 = requestAnimationFrame(() => {
      if (scrollContainerRef.current && saved > 0) {
        scrollContainerRef.current.scrollTop = saved;
      }
      raf2 = requestAnimationFrame(() => {
        if (scrollContainerRef.current && saved > 0) {
          scrollContainerRef.current.scrollTop = saved;
        }
        isRestoringScrollRef.current = false;
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
    };
  }, []);

  const updatePrefs = (updater: (prev: CoverPrefsV2) => CoverPrefsV2) => {
    setPrefs((prev) => {
      const next = updater(prev);
      saveCoverPrefs(next);
      return next;
    });
  };

  // Full all-schools analytics (pure read-only calculation)
  const allSchoolsRaw = useMemo(
    () => computeGlobalAnalytics(workspace, prefs.termKey, 'ALL'),
    [workspace, prefs.termKey]
  );

  // Gracefully fall back if saved termKey no longer exists
  const effectiveTermKey = useMemo(() => {
    if (allSchoolsRaw.availableTerms.some((t) => t.key === prefs.termKey)) {
      return prefs.termKey;
    }
    return 'ALL';
  }, [allSchoolsRaw.availableTerms, prefs.termKey]);

  const allSchoolsAnalytics = useMemo(() => {
    if (effectiveTermKey === prefs.termKey) return allSchoolsRaw;
    return computeGlobalAnalytics(workspace, effectiveTermKey, 'ALL');
  }, [allSchoolsRaw, effectiveTermKey, prefs.termKey, workspace]);

  // Clean out stale filter values that no longer exist in current workspace
  const validSchools = useMemo(
    () => prefs.selectedSchools.filter((s) => allSchoolsAnalytics.availableSchools.includes(s)),
    [prefs.selectedSchools, allSchoolsAnalytics.availableSchools]
  );
  const validLevels = useMemo(
    () =>
      prefs.selectedLevels.filter((l) =>
        allSchoolsAnalytics.availableLevels.some((al) => al.key === l)
      ),
    [prefs.selectedLevels, allSchoolsAnalytics.availableLevels]
  );
  const validSections = useMemo(
    () =>
      prefs.selectedSections.filter((sec) =>
        allSchoolsAnalytics.availableSections.some((as) => as.key === sec)
      ),
    [prefs.selectedSections, allSchoolsAnalytics.availableSections]
  );

  // Instant read-only cross-filter slice
  const filteredSlice = useMemo(
    () =>
      computeFilteredAnalyticsSlice(
        allSchoolsAnalytics,
        {
          schools: validSchools,
          levels: validLevels,
          sections: validSections,
        },
        workspace
      ),
    [allSchoolsAnalytics, validSchools, validLevels, validSections, workspace]
  );

  const activeFilterCount =
    validSchools.length + validLevels.length + validSections.length;

  const activeTermLabel =
    allSchoolsAnalytics.availableTerms.find((t) => t.key === effectiveTermKey)?.label ??
    'Todo el curso';

  const isCollapsed = (nodeKey: string) => Boolean(prefs.collapsedNodes[nodeKey]);
  const toggleCollapse = (nodeKey: string) => {
    updatePrefs((prev) => ({
      ...prev,
      collapsedNodes: {
        ...prev.collapsedNodes,
        [nodeKey]: !prev.collapsedNodes[nodeKey],
      },
    }));
  };

  // Compute all collapsible node keys currently visible for "Plegar todo / Desplegar todo"
  const currentCollapsibleKeys = useMemo(() => {
    const keys: string[] = [];
    if (prefs.groupBy === 'SCHOOL_LEVEL') {
      for (const s of filteredSlice.schools) {
        keys.push(`school::${s.school}`);
        for (const lvl of s.levels) {
          keys.push(`school-level::${s.school}::${lvl.key}`);
        }
      }
    } else if (prefs.groupBy === 'LEVEL') {
      for (const lvl of filteredSlice.levels) {
        keys.push(`level::${lvl.key}`);
      }
    } else {
      for (const sec of filteredSlice.sections) {
        keys.push(`section::${sec.key}`);
      }
    }
    return keys;
  }, [prefs.groupBy, filteredSlice.schools, filteredSlice.levels, filteredSlice.sections]);

  const allCurrentlyCollapsed =
    currentCollapsibleKeys.length > 0 &&
    currentCollapsibleKeys.every((k) => Boolean(prefs.collapsedNodes[k]));

  const handleToggleCollapseAll = () => {
    const targetState = !allCurrentlyCollapsed;
    updatePrefs((prev) => {
      const next = { ...prev.collapsedNodes };
      for (const k of currentCollapsibleKeys) {
        next[k] = targetState;
      }
      return { ...prev, collapsedNodes: next };
    });
  };

  const clearAllFilters = () => {
    updatePrefs((prev) => ({
      ...prev,
      selectedSchools: [],
      selectedLevels: [],
      selectedSections: [],
    }));
  };

  // Top summary eval pills (reflects filtered slice when filters are active, or all schools otherwise)
  const topEvalPills = useMemo(() => {
    const src = filteredSlice.isFiltered ? filteredSlice.summary : allSchoolsAnalytics;
    return buildStandardEvalPills(
      src.overallStats.mean,
      (tk) => src.termEvolution.find((e) => e.termKey === tk)?.mean ?? null
    );
  }, [filteredSlice.isFiltered, filteredSlice.summary, allSchoolsAnalytics]);

  const topPendingCount = useMemo(() => {
    if (!filteredSlice.isFiltered) return pendingImmediateCount;
    return filteredSlice.filteredClasses.reduce(
      (sum, ca) => sum + (pendingCountByBookId[ca.book.id] ?? 0),
      0
    );
  }, [filteredSlice.isFiltered, filteredSlice.filteredClasses, pendingImmediateCount, pendingCountByBookId]);

  const activeFilterDescription = useMemo(() => {
    if (!filteredSlice.isFiltered) return 'Todos los centros';
    const parts: string[] = [];
    if (validSchools.length > 0) parts.push(validSchools.join(' + '));
    if (validLevels.length > 0) {
      const labels = validLevels.map(
        (k) =>
          allSchoolsAnalytics.availableLevels.find((al) => al.key === k)?.shortLabel ?? k
      );
      parts.push(labels.join(', '));
    }
    if (validSections.length > 0) {
      const labels = validSections.map(
        (k) =>
          allSchoolsAnalytics.availableSections.find((as) => as.key === k)?.label ?? k
      );
      parts.push(labels.join(', '));
    }
    return parts.join(' · ');
  }, [
    filteredSlice.isFiltered,
    validSchools,
    validLevels,
    validSections,
    allSchoolsAnalytics.availableLevels,
    allSchoolsAnalytics.availableSections,
  ]);

  const renderClassCard = (ca: ClassAnalytics, showSchoolChip = false) => {
    const cls = ca.book;
    const pendingCount = pendingCountByBookId[cls.id] ?? 0;
    const evaluatedKcs = ca.lomloe.keyCompetences.filter((k) => k.avg !== null);
    const classEvalPills = buildStandardEvalPills(
      ca.overallStats.mean,
      (tk) => ca.termSummaries.find((ts) => ts.termKey === tk)?.stats.mean ?? null
    );
    const headerBg = blendWithWhite(cls.color, 0.84);
    const headerBorder = blendWithWhite(cls.color, 0.45);
    const schoolDot = SCHOOL_DEFAULT_COLORS[ca.school] ?? '#94A3B8';

    return (
      <article
        key={cls.id}
        style={{ borderLeftColor: cls.color }}
        className="group rounded-2xl bg-white border border-slate-200 border-l-4 shadow-2xs hover:shadow-sm hover:border-slate-300 transition-all flex flex-col overflow-hidden"
      >
        {/* Compact Card Header */}
        <div
          style={{
            backgroundColor: headerBg,
            borderBottomColor: headerBorder,
          }}
          className="px-3.5 py-2.5 border-b flex items-start justify-between gap-2"
        >
          <button
            type="button"
            onClick={() => onOpenClass(cls.id)}
            className="min-w-0 flex-1 text-left focus:outline-none"
            title={`Abrir el cuaderno de ${cls.name}`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                style={{ backgroundColor: cls.color }}
              />
              <h3 className="text-sm font-extrabold text-slate-900 truncate group-hover:text-blue-700 transition-colors">
                {cls.name}
              </h3>
              {showSchoolChip && ca.school !== 'Sin centro' && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full bg-white/85 border border-black/10 text-[9.5px] font-bold text-slate-700 shrink-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: schoolDot }}
                  />
                  {ca.school}
                </span>
              )}
              {pendingCount > 0 && (
                <span
                  title={`${pendingCount} nota(s) pendiente(s) en pestaña activa`}
                  className="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[9.5px] font-extrabold tabular-nums shrink-0"
                >
                  {pendingCount}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
              <span className="truncate font-medium">{cls.subject || 'Sin materia'}</span>
              {cls.tutor && (
                <span className="truncate text-slate-500">· Tutor/a: {cls.tutor}</span>
              )}
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <GradeBadgePill
              grade={ca.stats.mean}
              passThreshold={cls.passThreshold ?? 5}
              size="md"
            />
          </div>
        </div>

        {/* Compact Card Body */}
        <div className="p-3.5 flex-1 flex flex-col gap-2.5">
          {/* Row 1: Quick meta + Pass rate */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2 text-slate-600 font-medium tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                <strong className="text-slate-800">{ca.activeStudentsCount}</strong> al.
              </span>
              {ca.groupsCount > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  <strong className="text-slate-800">{ca.groupsCount}</strong> eq.
                </span>
              )}
              {ca.participation.submissionRate !== null && (
                <span
                  title="Tasa de entregas / participación en actividades"
                  className="text-slate-500"
                >
                  · {Math.round(ca.participation.submissionRate)}% entr.
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 tabular-nums">
              {ca.stats.passRate !== null ? (
                <>
                  <span
                    className={`font-bold ${
                      ca.stats.passRate >= 80
                        ? 'text-emerald-700'
                        : ca.stats.passRate >= 60
                          ? 'text-blue-700'
                          : 'text-rose-700'
                    }`}
                  >
                    {Math.round(ca.stats.passRate)}% apr.
                  </span>
                  <span className="text-slate-400 text-[10.5px]">
                    ({ca.stats.passCount}/{ca.stats.count})
                  </span>
                </>
              ) : (
                <span className="text-slate-400 italic">Sin notas aún</span>
              )}
            </div>
          </div>

          {/* Row 2: Compact Grade Distribution Bar */}
          <GradeDistributionBar distribution={ca.stats.distribution} heightClass="h-1.5" />

          {/* Row 3: Always-visible General + 1ª Ev. + 2ª Ev. + 3ª Ev. strip */}
          <div className="grid grid-cols-4 gap-1.5">
            {classEvalPills.map((ep) => {
              const isSelected = effectiveTermKey === ep.key;
              return (
                <div
                  key={ep.key}
                  className={`px-1.5 py-1 rounded-xl border text-center transition-colors ${
                    isSelected
                      ? 'bg-blue-50/90 border-blue-200 ring-1 ring-blue-100'
                      : ep.isGeneral
                        ? 'bg-slate-100/80 border-slate-200'
                        : 'bg-slate-50/80 border-slate-200/70'
                  }`}
                >
                  <div
                    className={`text-[9px] font-bold uppercase tracking-wide truncate ${
                      ep.isGeneral ? 'text-slate-700' : 'text-slate-500'
                    }`}
                  >
                    {ep.shortLabel}
                  </div>
                  <div
                    className={`text-xs font-extrabold tabular-nums mt-0.5 ${
                      ep.mean !== null ? 'text-slate-900' : 'text-slate-400'
                    }`}
                  >
                    {ep.mean !== null ? formatGrade(ep.mean, 2) : '—'}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Row 4: Compact LOMLOE Key Competences strip */}
          <div className="pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <GraduationCap className="w-3 h-3 text-indigo-500" aria-hidden="true" />
                <span>Competencias Clave</span>
              </span>
              {ca.stats.min !== null && ca.stats.max !== null && (
                <span className="text-[10px] text-slate-400 tabular-nums">
                  Mín {formatGrade(ca.stats.min, 1)} · Máx {formatGrade(ca.stats.max, 1)}
                </span>
              )}
            </div>
            {evaluatedKcs.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {ca.lomloe.keyCompetences.map((kcs) => {
                  const hasVal = kcs.avg !== null;
                  return (
                    <span
                      key={kcs.competence.id}
                      title={`${kcs.competence.code} — ${kcs.competence.name}: ${
                        hasVal ? formatGrade(kcs.avg, 2) : 'Sin evaluar'
                      }`}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border text-[10px] tabular-nums ${
                        hasVal
                          ? 'bg-white border-slate-200 text-slate-800 font-bold'
                          : 'bg-slate-50/60 border-slate-100 text-slate-400 font-medium opacity-55'
                      }`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: kcs.competence.color }}
                      />
                      <span>{kcs.competence.code}</span>
                      {hasVal && (
                        <span className="text-slate-600">{formatGrade(kcs.avg, 1)}</span>
                      )}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-[10.5px] text-slate-400 italic">
                Sin criterios LOMLOE evaluados en este periodo
              </p>
            )}
          </div>
        </div>

        {/* Compact Card Footer Actions */}
        <div className="px-3 py-2 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() =>
              onOpenReports({
                scope: 'CLASS',
                bookId: cls.id,
                termKey: effectiveTermKey,
              })
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/60 text-[11px] font-semibold text-slate-700 hover:text-indigo-700 transition-colors"
          >
            <FileBarChart2 className="w-3.5 h-3.5 text-indigo-500" aria-hidden="true" />
            <span>Informe</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenClass(cls.id)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-blue-700 text-white text-[11px] font-bold transition-colors"
          >
            <span>Abrir cuaderno</span>
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </article>
    );
  };

  /** Collapsible Level Card nested inside a School Card */
  const renderNestedLevelCard = (schoolName: string, levelData: ClassCollectionSummary) => {
    const nodeKey = `school-level::${schoolName}::${levelData.key}`;
    const folded = isCollapsed(nodeKey);
    const levelEvalPills = buildStandardEvalPills(
      levelData.overallStats.mean,
      (tk) => levelData.termEvolution.find((e) => e.termKey === tk)?.mean ?? null
    );
    const evaluatedKcs = levelData.keyCompetences.filter((k) => k.avg !== null);

    return (
      <div
        key={nodeKey}
        className="rounded-2xl border border-slate-200 bg-slate-50/60 overflow-hidden"
      >
        {/* Collapsible Level Header */}
        <button
          type="button"
          onClick={() => toggleCollapse(nodeKey)}
          aria-expanded={!folded}
          className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left bg-slate-100/75 hover:bg-slate-100 transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            {folded ? (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
            )}
            <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-xs font-extrabold text-slate-900 shadow-2xs shrink-0">
              {levelData.label}
            </span>
            <span className="text-[11px] text-slate-600 font-medium tabular-nums truncate">
              {levelData.totalClasses} {levelData.totalClasses === 1 ? 'grupo' : 'grupos'} ·{' '}
              {levelData.totalStudents} alumnos
              {levelData.participationRate !== null
                ? ` · ${Math.round(levelData.participationRate)}% entr.`
                : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Compact inline eval strip on level header */}
            <div className="hidden sm:flex items-center gap-1 tabular-nums">
              {levelEvalPills.map((ep) => (
                <span
                  key={ep.key}
                  className={`px-1.5 py-0.5 rounded-md border text-[10px] ${
                    effectiveTermKey === ep.key
                      ? 'bg-blue-50 border-blue-200 text-blue-900 font-extrabold'
                      : 'bg-white/90 border-slate-200 text-slate-600 font-semibold'
                  }`}
                >
                  <span className="text-slate-400 mr-1">{ep.shortLabel}</span>
                  {ep.mean !== null ? formatGrade(ep.mean, 2) : '—'}
                </span>
              ))}
            </div>

            {levelData.stats.passRate !== null && (
              <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10.5px] font-extrabold tabular-nums">
                {Math.round(levelData.stats.passRate)}% apr.
              </span>
            )}
            <GradeBadgePill grade={levelData.stats.mean} size="sm" />
          </div>
        </button>

        {/* Collapsible Level Body */}
        {!folded && (
          <div className="p-3 space-y-3 border-t border-slate-200/80">
            {/* Compact Level Stats Strip (distribution + LOMLOE chips) */}
            <div className="rounded-xl bg-white border border-slate-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[180px] space-y-1">
                <div className="flex items-center justify-between text-[10.5px] text-slate-500 tabular-nums">
                  <span className="font-bold text-slate-700">
                    Distribución {levelData.label} ({activeTermLabel})
                  </span>
                  <span>
                    {levelData.stats.median !== null
                      ? `Mediana ${formatGrade(levelData.stats.median, 2)}`
                      : 'Sin notas'}
                    {levelData.stats.min !== null && levelData.stats.max !== null
                      ? ` · Rango ${formatGrade(levelData.stats.min, 1)}–${formatGrade(
                          levelData.stats.max,
                          1
                        )}`
                      : ''}
                  </span>
                </div>
                <GradeDistributionBar
                  distribution={levelData.stats.distribution}
                  heightClass="h-1.5"
                />
              </div>

              {evaluatedKcs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {levelData.keyCompetences.map((kcs) => {
                    if (kcs.avg === null) return null;
                    return (
                      <span
                        key={kcs.competence.id}
                        title={`${kcs.competence.code} — ${kcs.competence.name}: ${formatGrade(
                          kcs.avg,
                          2
                        )}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-bold text-slate-800 tabular-nums"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: kcs.competence.color }}
                        />
                        <span>{kcs.competence.code}</span>
                        <span className="text-slate-600">{formatGrade(kcs.avg, 1)}</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Individual Course/Group Cards inside this Level */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {levelData.classes.map((ca) => renderClassCard(ca, false))}
            </div>
          </div>
        )}
      </div>
    );
  };

  /** Big Collapsible Card per School (with full school stats + collapsible levels inside) */
  const renderSchoolBigCard = (schoolData: SchoolAnalytics) => {
    const nodeKey = `school::${schoolData.school}`;
    const folded = isCollapsed(nodeKey);
    const accentHex = SCHOOL_DEFAULT_COLORS[schoolData.school] ?? '#CBD5E1';
    const isRibarroja = schoolData.school === 'Ribarroja';
    const isManises = schoolData.school === 'Manises';

    const schoolPendingCount = schoolData.classes.reduce(
      (sum, ca) => sum + (pendingCountByBookId[ca.book.id] ?? 0),
      0
    );
    const schoolEvalPills = buildStandardEvalPills(
      schoolData.overallStats.mean,
      (tk) => schoolData.termEvolution.find((e) => e.termKey === tk)?.mean ?? null
    );

    return (
      <section
        key={schoolData.school}
        style={{ borderColor: blendWithWhite(accentHex, 0.35) }}
        className="rounded-3xl bg-white border shadow-xs overflow-hidden"
      >
        {/* Collapsible School Card Header */}
        <div
          style={{
            backgroundColor: blendWithWhite(accentHex, 0.78),
            borderBottomColor: folded ? 'transparent' : blendWithWhite(accentHex, 0.35),
          }}
          className={`px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 ${
            folded ? '' : 'border-b'
          }`}
        >
          <button
            type="button"
            onClick={() => toggleCollapse(nodeKey)}
            aria-expanded={!folded}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left focus:outline-none group"
          >
            <span className="w-7 h-7 rounded-lg bg-white/80 border border-black/5 flex items-center justify-center shrink-0 text-slate-600 group-hover:bg-white transition-colors">
              {folded ? (
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </span>
            <span className="w-9 h-9 rounded-xl bg-white/90 border border-black/5 flex items-center justify-center shrink-0 shadow-2xs">
              <Building2
                className={`w-4.5 h-4.5 ${
                  isRibarroja
                    ? 'text-rose-700'
                    : isManises
                      ? 'text-blue-700'
                      : 'text-slate-700'
                }`}
                aria-hidden="true"
              />
            </span>
            <div className="min-w-0">
              <h2
                className={`text-sm sm:text-base font-extrabold uppercase tracking-wider truncate ${
                  isRibarroja
                    ? 'text-rose-950'
                    : isManises
                      ? 'text-blue-950'
                      : 'text-slate-900'
                }`}
              >
                {schoolData.school}
              </h2>
              <p className="text-[11.5px] text-slate-600 tabular-nums">
                {schoolData.levels.length}{' '}
                {schoolData.levels.length === 1 ? 'nivel' : 'niveles'} ·{' '}
                {schoolData.totalClasses}{' '}
                {schoolData.totalClasses === 1 ? 'clase' : 'clases'} ·{' '}
                {schoolData.totalStudents} alumnos
              </p>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {folded && (
              <div className="hidden md:flex items-center gap-1 tabular-nums">
                {schoolEvalPills.map((ep) => (
                  <span
                    key={ep.key}
                    className="px-2 py-0.5 rounded-lg bg-white/85 border border-black/5 text-[10.5px] font-semibold text-slate-700"
                  >
                    <span className="text-slate-400 mr-1">{ep.shortLabel}</span>
                    {ep.mean !== null ? formatGrade(ep.mean, 2) : '—'}
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5 bg-white/90 px-3 py-1 rounded-xl border border-black/5 text-xs tabular-nums">
              <span className="text-slate-500 font-medium">Media:</span>
              <GradeBadgePill grade={schoolData.stats.mean} size="sm" />
              {schoolData.stats.passRate !== null && (
                <span className="text-[11px] font-bold text-emerald-700">
                  {Math.round(schoolData.stats.passRate)}%
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                onOpenReports({
                  scope: 'SCHOOL',
                  school: schoolData.school,
                  termKey: effectiveTermKey,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/95 hover:bg-white border border-black/10 text-xs font-bold text-slate-800 shadow-2xs transition-colors"
            >
              <FileBarChart2 className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
              <span className="hidden sm:inline">Informe del centro</span>
              <span className="sm:hidden">Informe</span>
            </button>
          </div>
        </div>

        {/* School Body */}
        {!folded && (
          <div className="p-3.5 sm:p-4 space-y-4">
            {/* Same executive stats as top global strip, scoped to this school */}
            <LevelSummaryBlock
              levelLabel={schoolData.school}
              activeTermLabel={activeTermLabel}
              effectiveTermKey={effectiveTermKey}
              totalStudents={schoolData.totalStudents}
              totalClasses={schoolData.totalClasses}
              totalGroups={schoolData.totalGroups}
              stats={schoolData.stats}
              evalPills={schoolEvalPills}
              participationRate={schoolData.participationRate}
              keyCompetences={schoolData.keyCompetences}
              pendingCount={schoolPendingCount}
              pendingSubtitle={
                schoolPendingCount > 0
                  ? 'Notas pendientes en pestaña activa'
                  : 'Sin notas pendientes activas'
              }
              onOpenPendingView={onOpenPendingView}
              onOpenReport={() =>
                onOpenReports({
                  scope: 'SCHOOL',
                  school: schoolData.school,
                  termKey: effectiveTermKey,
                })
              }
              compactSurface
            />

            {/* Collapsible Level Cards nested inside the School Card */}
            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Niveles en {schoolData.school} ({schoolData.levels.length})
                </span>
              </div>
              <div className="space-y-2.5">
                {schoolData.levels.map((lvl) =>
                  renderNestedLevelCard(schoolData.school, lvl)
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    );
  };

  /** Big Collapsible Card for cross-school Level view or Group-Line (A/B) view */
  const renderCrossCollectionBigCard = (
    prefix: 'level' | 'section',
    col: ClassCollectionSummary
  ) => {
    const nodeKey = `${prefix}::${col.key}`;
    const folded = isCollapsed(nodeKey);
    const pendingCount = col.classes.reduce(
      (sum, ca) => sum + (pendingCountByBookId[ca.book.id] ?? 0),
      0
    );
    const evalPills = buildStandardEvalPills(
      col.overallStats.mean,
      (tk) => col.termEvolution.find((e) => e.termKey === tk)?.mean ?? null
    );
    const uniqueSchools = Array.from(new Set(col.classes.map((c) => c.school)));

    return (
      <section
        key={nodeKey}
        className="rounded-3xl bg-white border border-slate-200 shadow-xs overflow-hidden"
      >
        <div
          className={`px-4 sm:px-5 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5 ${
            folded ? '' : 'border-b border-slate-200'
          }`}
        >
          <button
            type="button"
            onClick={() => toggleCollapse(nodeKey)}
            aria-expanded={!folded}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left focus:outline-none group"
          >
            <span className="w-7 h-7 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 text-slate-600 group-hover:border-slate-300">
              {folded ? (
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </span>
            <span className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0 font-extrabold text-xs">
              {prefix === 'section' ? col.shortLabel : <Layers className="w-4.5 h-4.5" />}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                {col.label}
              </h2>
              <p className="text-[11.5px] text-slate-500 tabular-nums truncate">
                {col.totalClasses} {col.totalClasses === 1 ? 'clase' : 'clases'} ·{' '}
                {col.totalStudents} alumnos
                {uniqueSchools.length > 0 ? ` · ${uniqueSchools.join(', ')}` : ''}
              </p>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {folded && (
              <div className="hidden md:flex items-center gap-1 tabular-nums">
                {evalPills.map((ep) => (
                  <span
                    key={ep.key}
                    className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[10.5px] font-semibold text-slate-700"
                  >
                    <span className="text-slate-400 mr-1">{ep.shortLabel}</span>
                    {ep.mean !== null ? formatGrade(ep.mean, 2) : '—'}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-1.5 bg-white px-3 py-1 rounded-xl border border-slate-200 text-xs tabular-nums">
              <span className="text-slate-500 font-medium">Media:</span>
              <GradeBadgePill grade={col.stats.mean} size="sm" />
              {col.stats.passRate !== null && (
                <span className="text-[11px] font-bold text-emerald-700">
                  {Math.round(col.stats.passRate)}%
                </span>
              )}
            </div>
          </div>
        </div>

        {!folded && (
          <div className="p-3.5 sm:p-4 space-y-4">
            <LevelSummaryBlock
              levelLabel={col.label}
              activeTermLabel={activeTermLabel}
              effectiveTermKey={effectiveTermKey}
              totalStudents={col.totalStudents}
              totalClasses={col.totalClasses}
              totalGroups={col.totalGroups}
              totalSchools={uniqueSchools.length}
              stats={col.stats}
              evalPills={evalPills}
              participationRate={col.participationRate}
              keyCompetences={col.keyCompetences}
              pendingCount={pendingCount}
              pendingSubtitle={
                pendingCount > 0 ? 'Notas pendientes activas' : 'Sin pendientes activos'
              }
              onOpenPendingView={onOpenPendingView}
              compactSurface
            />

            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {col.classes.map((ca) => renderClassCard(ca, true))}
            </div>
          </div>
        )}
      </section>
    );
  };

  const globalTopCollapsed = isCollapsed('global::top');
  const topSource = filteredSlice.isFiltered ? filteredSlice.summary : allSchoolsAnalytics;
  const deltaVsGlobalMean =
    filteredSlice.isFiltered &&
    filteredSlice.summary.stats.mean !== null &&
    allSchoolsAnalytics.stats.mean !== null
      ? filteredSlice.summary.stats.mean - allSchoolsAnalytics.stats.mean
      : null;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-50 overflow-hidden">
      {/* Compact Sticky Subheader + Powerful Cross-Filter Controls */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2.5">
        <div className="max-w-[1440px] mx-auto space-y-2">
          {/* Row 1: Title + Top Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
                <LayoutDashboard className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                    Portada del Cuaderno
                  </h1>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10.5px] font-bold text-slate-600">
                    {activeTermLabel}
                  </span>
                  {filteredSlice.isFiltered && (
                    <span className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[10.5px] font-bold text-blue-800 truncate max-w-[260px]">
                      Filtro: {activeFilterDescription}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 truncate">
                  Estadísticas cruzadas de solo lectura por centros, niveles, grupos y evaluaciones
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  updatePrefs((prev) => ({
                    ...prev,
                    filtersExpanded: !prev.filtersExpanded,
                  }))
                }
                aria-pressed={prefs.filtersExpanded}
                className={`h-8 px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors ${
                  activeFilterCount > 0
                    ? 'bg-blue-600 border-blue-600 text-white shadow-2xs'
                    : prefs.filtersExpanded
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Filter className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Filtros</span>
                {activeFilterCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-white/25 text-[10px] font-extrabold tabular-nums">
                    {activeFilterCount}
                  </span>
                )}
              </button>

              {currentCollapsibleKeys.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleCollapseAll}
                  title={
                    allCurrentlyCollapsed
                      ? 'Desplegar todas las tarjetas'
                      : 'Plegar todas las tarjetas'
                  }
                  className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  {allCurrentlyCollapsed ? (
                    <ChevronsUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronsDownUp className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span className="hidden md:inline">
                    {allCurrentlyCollapsed ? 'Desplegar todo' : 'Plegar todo'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  onOpenReports({
                    scope: validSchools.length === 1 ? 'SCHOOL' : 'GLOBAL',
                    school: validSchools.length === 1 ? validSchools[0] : undefined,
                    termKey: effectiveTermKey,
                  })
                }
                className="h-8 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Informes</span>
              </button>

              {activeBook && (
                <button
                  type="button"
                  onClick={onBackToActiveBook}
                  className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden lg:inline">Volver a {activeBook.name}</span>
                  <span className="lg:hidden">Cuaderno</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Evaluation Tabs + Group-By View Switcher */}
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Filtrar portada por evaluación"
              className="flex items-center gap-1 overflow-x-auto no-scrollbar"
            >
              {allSchoolsAnalytics.availableTerms.map((term) => {
                const active = effectiveTermKey === term.key;
                return (
                  <button
                    key={term.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => updatePrefs((prev) => ({ ...prev, termKey: term.key }))}
                    className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
                    }`}
                  >
                    {term.label}
                  </button>
                );
              })}
            </div>

            {/* Grouping Perspective Switcher */}
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 hidden sm:inline">
                Agrupar:
              </span>
              <div
                role="tablist"
                aria-label="Agrupación de tarjetas de la portada"
                className="flex items-center gap-0.5 p-0.5 rounded-xl bg-slate-100 border border-slate-200/70"
              >
                {(
                  [
                    { id: 'SCHOOL_LEVEL', label: 'Centros → Niveles' },
                    { id: 'LEVEL', label: 'Por Niveles' },
                    { id: 'SECTION', label: 'Por Grupos (A/B)' },
                  ] as const
                ).map((mode) => {
                  const active = prefs.groupBy === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => updatePrefs((prev) => ({ ...prev, groupBy: mode.id }))}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all ${
                        active
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 3: Collapsible Multi-Select Cross-Filter Matrix (Schools × Levels × Sections) */}
          {prefs.filtersExpanded && (
            <div className="pt-2 border-t border-slate-100 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
                {/* Schools multi-select */}
                {allSchoolsAnalytics.availableSchools.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-0.5">
                      Centros:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updatePrefs((prev) => ({ ...prev, selectedSchools: [] }))
                      }
                      className={`px-2 py-0.5 rounded-lg border font-bold transition-colors ${
                        validSchools.length === 0
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Todos
                    </button>
                    {allSchoolsAnalytics.availableSchools.map((sch) => {
                      const active = validSchools.includes(sch);
                      const dot = SCHOOL_DEFAULT_COLORS[sch] ?? '#94A3B8';
                      return (
                        <button
                          key={sch}
                          type="button"
                          onClick={() =>
                            updatePrefs((prev) => ({
                              ...prev,
                              selectedSchools: toggleArrayItem(validSchools, sch),
                            }))
                          }
                          aria-pressed={active}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-bold transition-colors ${
                            active
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                            style={{ backgroundColor: dot }}
                          />
                          <span>{sch}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Levels multi-select */}
                {allSchoolsAnalytics.availableLevels.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-0.5">
                      Niveles:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updatePrefs((prev) => ({ ...prev, selectedLevels: [] }))
                      }
                      className={`px-2 py-0.5 rounded-lg border font-bold transition-colors ${
                        validLevels.length === 0
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Todos
                    </button>
                    {allSchoolsAnalytics.availableLevels.map((lvl) => {
                      const active = validLevels.includes(lvl.key);
                      return (
                        <button
                          key={lvl.key}
                          type="button"
                          onClick={() =>
                            updatePrefs((prev) => ({
                              ...prev,
                              selectedLevels: toggleArrayItem(validLevels, lvl.key),
                            }))
                          }
                          aria-pressed={active}
                          className={`px-2 py-0.5 rounded-lg border font-bold transition-colors ${
                            active
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {lvl.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Group Lines (A, B, C...) multi-select */}
                {allSchoolsAnalytics.availableSections.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-0.5">
                      Grupos:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updatePrefs((prev) => ({ ...prev, selectedSections: [] }))
                      }
                      className={`px-2 py-0.5 rounded-lg border font-bold transition-colors ${
                        validSections.length === 0
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Todos
                    </button>
                    {allSchoolsAnalytics.availableSections.map((sec) => {
                      const active = validSections.includes(sec.key);
                      return (
                        <button
                          key={sec.key}
                          type="button"
                          onClick={() =>
                            updatePrefs((prev) => ({
                              ...prev,
                              selectedSections: toggleArrayItem(validSections, sec.key),
                            }))
                          }
                          aria-pressed={active}
                          className={`px-2 py-0.5 rounded-lg border font-bold transition-colors ${
                            active
                              ? 'bg-teal-600 border-teal-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {sec.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Limpiar ({activeFilterCount})</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          if (isRestoringScrollRef.current) return;
          const top = e.currentTarget.scrollTop;
          lastScrollTopRef.current = top;
          saveCoverScroll(top);
        }}
        className="flex-1 overflow-y-auto px-3 sm:px-5 py-4"
      >
        <div className="max-w-[1440px] mx-auto space-y-5 pb-6">
          {/* LEVEL 0: Top Global (or Active Cross-Filter) Collapsible Executive Block */}
          <section
            aria-label={
              filteredSlice.isFiltered
                ? 'Estadísticas del filtro activo'
                : 'Estadísticas globales de todos los centros'
            }
            className={`rounded-3xl border shadow-2xs overflow-hidden ${
              filteredSlice.isFiltered
                ? 'bg-blue-50/40 border-blue-200'
                : 'bg-white/75 border-slate-200'
            }`}
          >
            <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-white/80">
              <button
                type="button"
                onClick={() => toggleCollapse('global::top')}
                aria-expanded={!globalTopCollapsed}
                className="flex items-center gap-2 min-w-0 text-left focus:outline-none"
              >
                {globalTopCollapsed ? (
                  <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                )}
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-700 truncate">
                  {filteredSlice.isFiltered
                    ? `Resumen filtrado · ${activeFilterDescription}`
                    : `Resumen global · Todos los centros (${allSchoolsAnalytics.totalSchools})`}
                </span>
                <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                  ({topSource.totalClasses} clases · {topSource.totalStudents} al.)
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                {deltaVsGlobalMean !== null && (
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10.5px] font-bold ${
                      deltaVsGlobalMean >= 0
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {deltaVsGlobalMean >= 0 ? '+' : ''}
                    {formatGrade(deltaVsGlobalMean, 2)} vs global (
                    {formatGrade(allSchoolsAnalytics.stats.mean, 2)})
                  </span>
                )}
                {globalTopCollapsed && (
                  <GradeBadgePill grade={topSource.stats.mean} size="sm" />
                )}
              </div>
            </div>

            {!globalTopCollapsed && (
              <div className="p-3.5 sm:p-4 space-y-3">
                <LevelSummaryBlock
                  levelLabel={activeFilterDescription}
                  activeTermLabel={activeTermLabel}
                  effectiveTermKey={effectiveTermKey}
                  totalStudents={topSource.totalStudents}
                  totalClasses={topSource.totalClasses}
                  totalGroups={topSource.totalGroups}
                  totalSchools={
                    filteredSlice.isFiltered
                      ? filteredSlice.schools.length
                      : allSchoolsAnalytics.totalSchools
                  }
                  stats={topSource.stats}
                  evalPills={topEvalPills}
                  participationRate={topSource.participationRate}
                  keyCompetences={topSource.keyCompetences}
                  pendingCount={topPendingCount}
                  pendingSubtitle={
                    filteredSlice.isFiltered
                      ? 'Pendientes en las clases filtradas'
                      : pendingEducamosCount > 0
                        ? `${pendingEducamosCount} en Educamos`
                        : 'Educamos sincronizado'
                  }
                  onOpenPendingView={onOpenPendingView}
                  onOpenReport={() =>
                    onOpenReports({
                      scope: validSchools.length === 1 ? 'SCHOOL' : 'GLOBAL',
                      school: validSchools.length === 1 ? validSchools[0] : undefined,
                      termKey: effectiveTermKey,
                    })
                  }
                />

                {/* Instant Cross-Comparison Strip (Levels & Group Lines A/B) */}
                {(filteredSlice.levels.length > 1 || filteredSlice.sections.length > 1) && (
                  <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
                    {filteredSlice.levels.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                          Por nivel:
                        </span>
                        {filteredSlice.levels.map((lvl) => (
                          <button
                            key={lvl.key}
                            type="button"
                            onClick={() =>
                              updatePrefs((prev) => ({
                                ...prev,
                                selectedLevels: toggleArrayItem(validLevels, lvl.key),
                              }))
                            }
                            title={`Clic para filtrar por ${lvl.label}`}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 text-[11px] font-bold text-slate-700 transition-colors tabular-nums"
                          >
                            <span>{lvl.shortLabel}</span>
                            <GradeBadgePill grade={lvl.stats.mean} size="xs" />
                          </button>
                        ))}
                      </div>
                    )}

                    {filteredSlice.sections.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                          Por grupo:
                        </span>
                        {filteredSlice.sections.map((sec) => (
                          <button
                            key={sec.key}
                            type="button"
                            onClick={() =>
                              updatePrefs((prev) => ({
                                ...prev,
                                selectedSections: toggleArrayItem(validSections, sec.key),
                              }))
                            }
                            title={`Clic para filtrar por ${sec.label}`}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-50 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-[11px] font-bold text-slate-700 transition-colors tabular-nums"
                          >
                            <span>{sec.label}</span>
                            <GradeBadgePill grade={sec.stats.mean} size="xs" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Main Grouped Cards Section */}
          {filteredSlice.filteredClasses.length === 0 ? (
            <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700">
                No hay clases que coincidan con la combinación de filtros actual.
              </p>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Limpiar filtros</span>
                </button>
              )}
            </div>
          ) : prefs.groupBy === 'SCHOOL_LEVEL' ? (
            <div className="space-y-5">
              {filteredSlice.schools.map(renderSchoolBigCard)}
            </div>
          ) : prefs.groupBy === 'LEVEL' ? (
            <div className="space-y-5">
              {filteredSlice.levels.map((lvl) =>
                renderCrossCollectionBigCard('level', lvl)
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {filteredSlice.sections.map((sec) =>
                renderCrossCollectionBigCard('section', sec)
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
