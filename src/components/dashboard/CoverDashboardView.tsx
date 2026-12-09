import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Building2,
  ClipboardCheck,
  FileBarChart2,
  GraduationCap,
  Layers,
  LayoutDashboard,
  Users,
} from 'lucide-react';
import { blendWithWhite, SCHOOL_DEFAULT_COLORS } from '../../constants/colors';
import { useGradebook } from '../../context/GradebookContext';
import {
  computeGlobalAnalytics,
  type ClassAnalytics,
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

const COVER_PREFS_KEY = 'cuaderno_cover_prefs_v1';

const STANDARD_EVAL_SLOTS = [
  { termKey: 'TERM_1', shortLabel: '1ª Ev.', label: '1.ª Evaluación' },
  { termKey: 'TERM_2', shortLabel: '2ª Ev.', label: '2.ª Evaluación' },
  { termKey: 'TERM_3', shortLabel: '3ª Ev.', label: '3.ª Evaluación' },
] as const;

function loadCoverPrefs(): { termKey: string; schoolFilter: string } {
  try {
    const raw = localStorage.getItem(COVER_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        termKey: typeof parsed.termKey === 'string' ? parsed.termKey : 'ALL',
        schoolFilter: typeof parsed.schoolFilter === 'string' ? parsed.schoolFilter : 'ALL',
      };
    }
  } catch {
    // ignore storage read errors
  }
  return { termKey: 'ALL', schoolFilter: 'ALL' };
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

/** Shared compact KPI + LOMLOE summary panel reused for both Global (top) and each School card */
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
  onOpenReport: () => void;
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
  const tileBg = compactSurface ? 'bg-slate-50/75 border-slate-200/80' : 'bg-white border-slate-200';

  return (
    <div className="space-y-2.5">
      {/* 4 KPI tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {/* KPI 1: Alcance */}
        <div className={`rounded-2xl border p-3 shadow-2xs flex flex-col justify-between ${tileBg}`}>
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
            {totalGroups > 0 ? ` · ${totalGroups} grupos` : ''}
          </div>
        </div>

        {/* KPI 2: Media y aprobados */}
        <div
          className={`rounded-2xl border p-3 shadow-2xs flex flex-col justify-between gap-1.5 ${tileBg}`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
            <span>Media ({activeTermLabel})</span>
            {stats.passRate !== null && (
              <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-extrabold tabular-nums">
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
        <div className={`rounded-2xl border p-3 shadow-2xs flex flex-col justify-between ${tileBg}`}>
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
          <button
            type="button"
            onClick={onOpenReport}
            className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1 shrink-0"
          >
            <span>Ver informe</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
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
  const initialPrefs = useMemo(() => loadCoverPrefs(), []);
  const [selectedTermKey, setSelectedTermKey] = useState<string>(initialPrefs.termKey);
  const [schoolFilter, setSchoolFilter] = useState<string>(initialPrefs.schoolFilter);

  const persistPrefs = (nextTerm: string, nextSchool: string) => {
    try {
      localStorage.setItem(
        COVER_PREFS_KEY,
        JSON.stringify({ termKey: nextTerm, schoolFilter: nextSchool })
      );
    } catch {
      // ignore storage write errors
    }
  };

  const handleTermChange = (termKey: string) => {
    setSelectedTermKey(termKey);
    persistPrefs(termKey, schoolFilter);
  };

  const handleSchoolChange = (school: string) => {
    setSchoolFilter(school);
    persistPrefs(selectedTermKey, school);
  };

  // Always compute full all-schools analytics for the top global summary bar
  const allSchoolsRaw = useMemo(
    () => computeGlobalAnalytics(workspace, selectedTermKey, 'ALL'),
    [workspace, selectedTermKey]
  );

  // If saved termKey no longer exists in current classes, fall back smoothly to 'ALL'
  const effectiveTermKey = useMemo(() => {
    if (allSchoolsRaw.availableTerms.some((t) => t.key === selectedTermKey)) {
      return selectedTermKey;
    }
    return 'ALL';
  }, [allSchoolsRaw.availableTerms, selectedTermKey]);

  const allSchoolsAnalytics = useMemo(() => {
    if (effectiveTermKey === selectedTermKey) return allSchoolsRaw;
    return computeGlobalAnalytics(workspace, effectiveTermKey, 'ALL');
  }, [allSchoolsRaw, effectiveTermKey, selectedTermKey, workspace]);

  const visibleSchools = useMemo(() => {
    if (schoolFilter === 'ALL') return allSchoolsAnalytics.schools;
    return allSchoolsAnalytics.schools.filter((s) => s.school === schoolFilter);
  }, [allSchoolsAnalytics.schools, schoolFilter]);

  const activeTermLabel =
    allSchoolsAnalytics.availableTerms.find((t) => t.key === effectiveTermKey)?.label ??
    'Todo el curso';

  const globalEvalPills = useMemo(
    () =>
      buildStandardEvalPills(
        allSchoolsAnalytics.overallStats.mean,
        (tk) => allSchoolsAnalytics.termEvolution.find((e) => e.termKey === tk)?.mean ?? null
      ),
    [allSchoolsAnalytics.overallStats.mean, allSchoolsAnalytics.termEvolution]
  );

  const renderClassCard = (ca: ClassAnalytics) => {
    const cls = ca.book;
    const pendingCount = pendingCountByBookId[cls.id] ?? 0;
    const evaluatedKcs = ca.lomloe.keyCompetences.filter((k) => k.avg !== null);
    const classEvalPills = buildStandardEvalPills(
      ca.overallStats.mean,
      (tk) => ca.termSummaries.find((ts) => ts.termKey === tk)?.stats.mean ?? null
    );
    const headerBg = blendWithWhite(cls.color, 0.84);
    const headerBorder = blendWithWhite(cls.color, 0.45);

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
                  <strong className="text-slate-800">{ca.groupsCount}</strong> gr.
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

  const renderSchoolBigCard = (schoolData: SchoolAnalytics) => {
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
        {/* Big School Card Header */}
        <div
          style={{
            backgroundColor: blendWithWhite(accentHex, 0.78),
            borderBottomColor: blendWithWhite(accentHex, 0.35),
          }}
          className="px-4 sm:px-5 py-3 border-b flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-2.5 min-w-0">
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
                {schoolData.totalClasses} {schoolData.totalClasses === 1 ? 'clase' : 'clases'} ·{' '}
                {schoolData.totalStudents} alumnos
                {schoolData.totalGroups > 0 ? ` · ${schoolData.totalGroups} grupos` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-white/90 px-3 py-1 rounded-xl border border-black/5 text-xs tabular-nums">
              <span className="text-slate-500 font-medium">Media centro:</span>
              <GradeBadgePill grade={schoolData.stats.mean} size="sm" />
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
              <span>Informe del centro</span>
            </button>
          </div>
        </div>

        {/* Big School Card Body: School-level full stats + Nested Class Cards */}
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

          {/* Nested Course/Class Cards inside the School Card */}
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Cursos y grupos de {schoolData.school} ({schoolData.classes.length})
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {schoolData.classes.map(renderClassCard)}
            </div>
          </div>
        </div>
      </section>
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-50 overflow-hidden">
      {/* Compact Sticky Subheader */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2.5">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
              <LayoutDashboard className="w-4.5 h-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                  Portada del Cuaderno
                </h1>
                <span className="hidden sm:inline-block px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10.5px] font-bold text-slate-600">
                  {activeTermLabel}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                Resumen global de todos los centros, tarjeta por colegio y detalle por curso
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() =>
                onOpenReports({
                  scope: schoolFilter !== 'ALL' ? 'SCHOOL' : 'GLOBAL',
                  school: schoolFilter !== 'ALL' ? schoolFilter : undefined,
                  termKey: effectiveTermKey,
                })
              }
              className="h-8 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors"
            >
              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Centro de Informes</span>
            </button>

            {activeBook && (
              <button
                type="button"
                onClick={onBackToActiveBook}
                className="h-8 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Volver a {activeBook.name}</span>
                <span className="sm:hidden">Cuaderno</span>
              </button>
            )}
          </div>
        </div>

        {/* Compact Filter Bar: Evaluation Term Pills + School Pills */}
        <div className="max-w-[1440px] mx-auto mt-2.5 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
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
                  onClick={() => handleTermChange(term.key)}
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

          {allSchoolsAnalytics.availableSchools.length > 1 && (
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => handleSchoolChange('ALL')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                  schoolFilter === 'ALL'
                    ? 'bg-blue-50 border-blue-300 text-blue-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Todos los centros
              </button>
              {allSchoolsAnalytics.availableSchools.map((sch) => {
                const active = schoolFilter === sch;
                const dotColor = SCHOOL_DEFAULT_COLORS[sch] ?? '#94A3B8';
                return (
                  <button
                    key={sch}
                    type="button"
                    onClick={() => handleSchoolChange(sch)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                      active
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                      style={{ backgroundColor: dotColor }}
                    />
                    <span>{sch}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4">
        <div className="max-w-[1440px] mx-auto space-y-5 pb-6">
          {/* LEVEL 1: Global Summary Across ALL Schools */}
          <section aria-label="Estadísticas globales de todos los centros" className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Resumen global · Todos los centros ({allSchoolsAnalytics.totalSchools})
              </span>
            </div>
            <LevelSummaryBlock
              levelLabel="Todos los centros"
              activeTermLabel={activeTermLabel}
              effectiveTermKey={effectiveTermKey}
              totalStudents={allSchoolsAnalytics.totalStudents}
              totalClasses={allSchoolsAnalytics.totalClasses}
              totalGroups={allSchoolsAnalytics.totalGroups}
              totalSchools={allSchoolsAnalytics.totalSchools}
              stats={allSchoolsAnalytics.stats}
              evalPills={globalEvalPills}
              participationRate={allSchoolsAnalytics.participationRate}
              keyCompetences={allSchoolsAnalytics.keyCompetences}
              pendingCount={pendingImmediateCount}
              pendingSubtitle={
                pendingEducamosCount > 0
                  ? `${pendingEducamosCount} en Educamos`
                  : 'Educamos sincronizado'
              }
              onOpenPendingView={onOpenPendingView}
              onOpenReport={() =>
                onOpenReports({
                  scope: 'GLOBAL',
                  termKey: effectiveTermKey,
                })
              }
            />
          </section>

          {/* LEVEL 2 & 3: Big Card per School -> Nested Class Cards */}
          {visibleSchools.length === 0 ? (
            <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              No hay clases creadas todavía en este filtro.
            </div>
          ) : (
            <div className="space-y-5">
              {visibleSchools.map(renderSchoolBigCard)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
