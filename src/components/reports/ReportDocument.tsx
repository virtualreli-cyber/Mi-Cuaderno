import React from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Folder,
  GraduationCap,
  Layers,
  MessageSquare,
  StickyNote,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  blendWithWhite,
  getAvatarBg,
  getInitials,
  SCHOOL_DEFAULT_COLORS,
} from '../../constants/colors';
import { resolveStudentTags } from '../../constants/studentTags';
import {
  getGradeQualitativeLabel,
  type ClassAnalytics,
  type GlobalAnalytics,
  type InstrumentStat,
  type KeyCompetenceStat,
  type SchoolAnalytics,
  type StudentInstrumentEntry,
  type StudentReportData,
} from '../../engine/analytics';
import { formatGrade } from '../../engine/gradeMath';
import type { GradebookWorkspace } from '../../types/gradebook';
import {
  GradeBadgePill,
  GradeDistributionBar,
  GradeDistributionDonut,
  HorizontalComparisonBars,
  LomloeRadarChart,
  TermEvolutionChart,
} from '../common/AnalyticsCharts';
import { StudentTagIcon } from '../common/StudentTagIcon';
import { LomloeCompetenceBadge } from '../lomloe/LomloeCompetenceBadge';
import type { ReportConfig, ReportScope } from './reportConfig';

interface ReportDocumentProps {
  scope: ReportScope;
  config: ReportConfig;
  termLabel: string;
  nameFormat: GradebookWorkspace['settings']['nameFormat'];
  globalAnalytics: GlobalAnalytics;
  schoolAnalytics: SchoolAnalytics | null;
  classAnalytics: ClassAnalytics | null;
  studentReport: StudentReportData | null;
  batchStudentReports: StudentReportData[];
}

function formatTodayEs(): string {
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

function formatStudentName(
  firstName: string,
  lastName: string,
  format: GradebookWorkspace['settings']['nameFormat']
): string {
  return format === 'FIRST_LAST'
    ? `${firstName} ${lastName}`
    : `${lastName}, ${firstName}`;
}

const SectionHeading: React.FC<{
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
}> = ({ icon, title, subtitle }) => (
  <div className="flex items-center justify-between gap-2 pb-2 mb-3 border-b border-slate-200/80">
    <div className="flex items-center gap-2 min-w-0">
      <span className="w-7 h-7 rounded-xl bg-slate-100 border border-slate-200/80 flex items-center justify-center shrink-0 text-slate-700">
        {icon}
      </span>
      <div className="min-w-0">
        <h2 className="text-sm font-extrabold text-slate-900 leading-tight">{title}</h2>
        {subtitle && <p className="text-[11px] text-slate-500 leading-tight">{subtitle}</p>}
      </div>
    </div>
  </div>
);

const ReportFormalFooter: React.FC<{
  teacherName: string;
  contextLabel: string;
}> = ({ teacherName, contextLabel }) => (
  <footer className="report-avoid-break mt-6 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500">
    <div className="flex items-center gap-2">
      <span className="font-bold text-slate-700">Cuaderno del Profesor</span>
      <span>·</span>
      <span>{contextLabel}</span>
    </div>
    <div className="flex items-center gap-2">
      {teacherName.trim() && (
        <>
          <span>Docente: <strong className="text-slate-700">{teacherName.trim()}</strong></span>
          <span>·</span>
        </>
      )}
      <span>Emitido el {formatTodayEs()}</span>
    </div>
  </footer>
);

const KeyCompetencesBlock: React.FC<{
  items: KeyCompetenceStat[];
  accentColor?: string;
  subtitle?: string;
}> = ({ items, accentColor = '#2563EB', subtitle }) => {
  const hasData = items.some((i) => i.avg !== null);

  return (
    <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
      <SectionHeading
        icon={<GraduationCap className="w-4 h-4 text-indigo-600" />}
        title="Competencias Clave LOMLOE"
        subtitle={subtitle ?? 'Perfil competencial medio sobre escala 0–10'}
      />

      {!hasData ? (
        <p className="text-xs text-slate-500 italic py-2">
          No hay columnas vinculadas a criterios LOMLOE con calificaciones en el periodo seleccionado.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-4 items-center">
          <LomloeRadarChart
            data={items.map((k) => ({ competence: k.competence, value: k.avg }))}
            size={232}
            primaryLabel="Media obtenida"
            primaryColor={accentColor}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {items.map((k) => {
              const pct = k.avg !== null ? Math.max(0, Math.min(100, (k.avg / 10) * 100)) : 0;
              return (
                <div
                  key={k.competence.id}
                  className={`rounded-xl border px-2.5 py-2 flex flex-col gap-1 ${
                    k.avg !== null
                      ? 'bg-slate-50/70 border-slate-200/80'
                      : 'bg-slate-50/40 border-slate-100 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <LomloeCompetenceBadge competence={k.competence} sizePx={18} />
                      <div className="min-w-0">
                        <div className="text-[11px] font-extrabold text-slate-800 leading-tight">
                          {k.competence.code}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate leading-tight">
                          {k.competence.shortName}
                        </div>
                      </div>
                    </div>
                    <GradeBadgePill grade={k.avg} size="xs" />
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct}%`, backgroundColor: k.competence.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

const CustomNotesBlock: React.FC<{ notes: string }> = ({ notes }) => {
  if (!notes.trim()) return null;
  return (
    <section className="report-avoid-break rounded-2xl border border-blue-200/80 bg-blue-50/40 p-4">
      <div className="flex items-center gap-2 text-xs font-extrabold text-blue-900 mb-1.5">
        <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
        <span>Observaciones y conclusiones del docente</span>
      </div>
      <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">{notes.trim()}</p>
    </section>
  );
};

const SingleStudentDossier: React.FC<{
  data: StudentReportData;
  config: ReportConfig;
  termLabel: string;
  nameFormat: GradebookWorkspace['settings']['nameFormat'];
  isBatchItem?: boolean;
}> = ({ data, config, termLabel, nameFormat, isBatchItem = false }) => {
  const { flags } = config;
  const fullName = formatStudentName(
    data.student.firstName,
    data.student.lastName,
    nameFormat
  );
  const qual = getGradeQualitativeLabel(data.overallGrade, data.book.passThreshold ?? 5);
  const resolvedTags = resolveStudentTags(data.student.tags);
  const accentColor = data.book.color || '#2563EB';
  const hasLomloe = data.keyCompetences.some((k) => k.studentAvg !== null);
  const hasEvolution = data.termEvolution.filter((t) => t.termKey !== 'TERM_FINAL').length > 0;
  const evaluatedSpecifics = data.specificCompetences.filter((c) => c.studentAvg !== null);
  const evaluatedCriteria = data.criteria.filter((c) => c.studentAvg !== null);

  const renderStudentInstrument = (entry: StudentInstrumentEntry, depth = 0) => {
    const pct =
      entry.normalizedGrade !== null
        ? Math.max(0, Math.min(100, (entry.normalizedGrade / 10) * 100))
        : 0;
    const isFolder = entry.kind === 'FOLDER';

    return (
      <div
        key={`${entry.tabId}-${entry.id}`}
        className={`${
          depth > 0
            ? 'ml-4 pl-3 border-l-2 border-slate-200'
            : 'rounded-xl border border-slate-200 bg-white'
        } ${depth === 0 ? 'p-2.5' : 'py-1.5'} space-y-1.5`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {isFolder ? (
              <Folder className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                style={{ backgroundColor: entry.color || '#CBD5E1' }}
              />
            )}
            <span
              className={`text-xs truncate ${
                isFolder || entry.isPrimaryEval
                  ? 'font-extrabold text-slate-900'
                  : 'font-semibold text-slate-700'
              }`}
            >
              {entry.title}
            </span>
            {entry.isPrimaryEval && (
              <span className="px-1.5 py-0.2 rounded-md bg-blue-50 border border-blue-200 text-blue-700 text-[9.5px] font-bold">
                Nota Eval.
              </span>
            )}
            {entry.date && (
              <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                {entry.date}
              </span>
            )}
            {entry.lomloeCriteriaCodes.length > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1">
                {entry.lomloeCriteriaCodes.slice(0, 4).map((code) => (
                  <span
                    key={code}
                    className="px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-100 text-[9.5px] font-bold tabular-nums"
                  >
                    {code}
                  </span>
                ))}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {config.compareWithClassMean && entry.classMean !== null && (
              <span className="text-[10.5px] text-slate-400 tabular-nums">
                Clase: {formatGrade(entry.classMean, 2)}
              </span>
            )}
            {entry.isNP ? (
              <span className="px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[10.5px] font-extrabold">
                NP
              </span>
            ) : (
              <GradeBadgePill
                grade={entry.grade}
                decimals={entry.decimals}
                passThreshold={data.book.passThreshold ?? 5}
                size="xs"
              />
            )}
          </div>
        </div>

        {/* Mini visual progress bar */}
        {entry.normalizedGrade !== null && (
          <div className="relative h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full"
              style={{
                width: `${pct}%`,
                backgroundColor:
                  entry.normalizedGrade < (data.book.passThreshold ?? 5)
                    ? '#F43F5E'
                    : entry.normalizedGrade >= 9
                      ? '#10B981'
                      : entry.normalizedGrade >= 7
                        ? '#3B82F6'
                        : '#F59E0B',
              }}
            />
            {config.compareWithClassMean && entry.classMean !== null && (
              <div
                title={`Media de la clase: ${formatGrade(entry.classMean, 2)}`}
                style={{ left: `${Math.min(100, (entry.classMean / 10) * 100)}%` }}
                className="absolute top-0 bottom-0 w-0.5 bg-slate-700"
              />
            )}
          </div>
        )}

        {/* Optional cell comment */}
        {flags.showRubricsAndComments && entry.comment && !entry.isNP && (
          <p className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1 border border-slate-100">
            <span className="font-semibold text-slate-500">Comentario: </span>
            {entry.comment}
          </p>
        )}

        {/* Optional rubric criterion detail */}
        {flags.showRubricsAndComments && entry.rubricDetail && (
          <div className="rounded-lg bg-purple-50/45 border border-purple-200/70 p-2 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-purple-800">
              {entry.rubricDetail.rubricTitle}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
              {entry.rubricDetail.criteria.map((cr, idx) => (
                <div
                  key={`${cr.criterionTitle}-${idx}`}
                  className="flex items-center justify-between gap-2 bg-white/90 px-2 py-1 rounded-md border border-purple-100 text-[10.5px]"
                >
                  <span className="text-slate-700 truncate">
                    {cr.criterionTitle}{' '}
                    <span className="text-slate-400">({cr.weight}%)</span>
                  </span>
                  <span
                    style={{ backgroundColor: cr.selectedColor ?? '#F1F5F9' }}
                    className="px-1.5 py-0.5 rounded font-bold text-slate-800 shrink-0 text-[10px]"
                  >
                    {cr.selectedLevelTitle ?? '—'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {entry.children && entry.children.length > 0 && (
          <div className="pt-1 space-y-1">
            {entry.children.map((ch) => renderStudentInstrument(ch, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <article className={`${isBatchItem ? 'report-page-break' : ''} space-y-4`}>
      {/* Formal Student Dossier Header */}
      <header
        style={{
          backgroundColor: blendWithWhite(accentColor, 0.86),
          borderColor: blendWithWhite(accentColor, 0.42),
          borderLeftColor: accentColor,
        }}
        className="report-avoid-break rounded-2xl border border-l-4 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            style={{ backgroundColor: getAvatarBg(data.student.id) }}
            className="w-12 h-12 rounded-2xl border border-black/10 flex items-center justify-center text-base font-extrabold text-slate-800 shrink-0"
          >
            {getInitials(data.student.firstName, data.student.lastName)}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-600">
              <span>{config.customTitle.trim() || 'Informe Individual del Alumnado'}</span>
              <span>·</span>
              <span>{termLabel}</span>
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 truncate mt-0.5">
              {fullName}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600 mt-0.5">
              <span className="font-bold text-slate-800">{data.book.name}</span>
              {data.book.subject && <span>· {data.book.subject}</span>}
              {data.school !== 'Sin centro' && <span>· {data.school}</span>}
              {data.book.year && <span>· Curso {data.book.year}</span>}
              {data.book.tutor && <span>· Tutor/a: {data.book.tutor}</span>}
              {data.groupName && (
                <span className="px-1.5 py-0.2 rounded-md bg-white/80 border border-black/10 text-[10.5px] font-semibold text-slate-700">
                  Grupo: {data.groupName}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 bg-white/90 px-4 py-2.5 rounded-2xl border border-black/10 shrink-0">
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Calificación
            </div>
            <div className="text-xs font-extrabold text-slate-800">{qual.label}</div>
          </div>
          <GradeBadgePill
            grade={data.overallGrade}
            passThreshold={data.book.passThreshold ?? 5}
            size="lg"
          />
        </div>
      </header>

      {/* KPI Strip */}
      {flags.showKpis && (
        <div className="report-avoid-break grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-[10.5px] font-bold text-slate-500">Nota del periodo</div>
            <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
              <span className="text-xl font-extrabold text-slate-900">
                {data.overallGrade !== null ? formatGrade(data.overallGrade, 2) : '—'}
              </span>
              <span className="text-[11px] text-slate-400">/ 10</span>
            </div>
            {config.compareWithClassMean && data.deltaVsClass !== null && (
              <div
                className={`mt-0.5 text-[10.5px] font-bold tabular-nums ${
                  data.deltaVsClass >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {data.deltaVsClass >= 0 ? '+' : ''}
                {formatGrade(data.deltaVsClass, 2)} vs media clase (
                {formatGrade(data.classMean, 2)})
              </div>
            )}
          </div>

          {flags.showParticipation ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-[10.5px] font-bold text-slate-500">
                Participación y entregas
              </div>
              <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                <span className="text-xl font-extrabold text-slate-900">
                  {data.participation.submissionRate !== null
                    ? `${Math.round(data.participation.submissionRate)}%`
                    : '—'}
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
                {data.participation.completedCount}/{data.participation.expectedCount} tareas
                {data.participation.npCount > 0
                  ? ` · ${data.participation.npCount} NP`
                  : ''}
                {data.participation.dedicatedScore !== null &&
                data.participation.dedicatedColumnTitle
                  ? ` · ${data.participation.dedicatedColumnTitle}: ${formatGrade(
                      data.participation.dedicatedScore,
                      1
                    )}`
                  : ''}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-[10.5px] font-bold text-slate-500">Valoración</div>
              <div className="mt-1 text-base font-extrabold text-slate-900">{qual.label}</div>
              <div className="mt-0.5 text-[10.5px] text-slate-500">
                Mínimo aprobado: {formatGrade(data.book.passThreshold ?? 5, 1)}
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-[10.5px] font-bold text-slate-500">Media Competencial</div>
            <div className="mt-1 text-xl font-extrabold text-indigo-700 tabular-nums">
              {(() => {
                const vals = data.keyCompetences
                  .map((k) => k.studentAvg)
                  .filter((v): v is number => v !== null);
                if (vals.length === 0) return '—';
                return formatGrade(vals.reduce((a, b) => a + b, 0) / vals.length, 2);
              })()}
            </div>
            <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
              {data.keyCompetences.filter((k) => k.studentAvg !== null).length} de 8 comp. clave
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-[10.5px] font-bold text-slate-500">Instrumentos evaluados</div>
            <div className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums">
              {data.participation.completedCount}
            </div>
            <div className="mt-0.5 text-[10.5px] text-slate-500">
              de {data.participation.expectedCount} actividades del periodo
            </div>
          </div>
        </div>
      )}

      {/* Optional Absences Block */}
      {flags.showAbsences && (
        <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <Calendar className="w-4 h-4 text-amber-600 shrink-0" />
            <div>
              <div className="font-extrabold text-slate-800">Registro de asistencia / ausencias</div>
              <div className="text-[11px] text-slate-500">
                {data.attendance.hasTracking
                  ? `Columna detectada: «${data.attendance.columnTitle}»`
                  : 'Sin control numérico de ausencias activo todavía en esta clase.'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
            {data.attendance.hasTracking ? (
              <span className="px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                {data.attendance.count !== null ? `${data.attendance.count} registro(s)` : '0'}
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-xl bg-slate-100 text-slate-600 text-[11px]">
                No contabilizado
              </span>
            )}
            {flags.showPrivateNotesAndTags && data.attendance.hasAttendanceTag && (
              <span className="px-2 py-0.5 rounded-lg bg-orange-50 border border-orange-200 text-orange-800 text-[10.5px]">
                Seguimiento de asistencia
              </span>
            )}
          </div>
        </section>
      )}

      {/* Visual Grid: Term Evolution + LOMLOE Radar */}
      {(flags.showTermEvolution || flags.showKeyCompetences) && (
        <div
          className={`grid grid-cols-1 ${
            flags.showTermEvolution && flags.showKeyCompetences ? 'lg:grid-cols-2' : ''
          } gap-4`}
        >
          {flags.showTermEvolution && hasEvolution && (
            <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <SectionHeading
                icon={<TrendingUp className="w-4 h-4 text-blue-600" />}
                title="Evolución por evaluaciones"
                subtitle={
                  config.compareWithClassMean
                    ? 'Progreso del alumno frente a la media de la clase'
                    : 'Progreso trimestral del alumno'
                }
              />
              <TermEvolutionChart
                points={data.termEvolution.map((t) => ({
                  label: t.shortLabel,
                  primary: t.studentGrade,
                  secondary: config.compareWithClassMean ? t.classMean : undefined,
                }))}
                primaryLabel={data.student.firstName}
                secondaryLabel={config.compareWithClassMean ? 'Media clase' : undefined}
                primaryColor="#2563EB"
              />
            </section>
          )}

          {flags.showKeyCompetences && (
            <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <SectionHeading
                icon={<GraduationCap className="w-4 h-4 text-indigo-600" />}
                title="Perfil de Competencias Clave LOMLOE"
                subtitle={
                  config.compareWithClassMean
                    ? 'Comparativa frente a la media de la clase'
                    : 'Grado de logro en las 8 competencias clave'
                }
              />
              {hasLomloe ? (
                <div className="flex flex-col items-center gap-3">
                  <LomloeRadarChart
                    data={data.keyCompetences.map((k) => ({
                      competence: k.competence,
                      value: k.studentAvg,
                      secondaryValue: config.compareWithClassMean ? k.classAvg : undefined,
                    }))}
                    size={224}
                    primaryLabel={data.student.firstName}
                    secondaryLabel={config.compareWithClassMean ? 'Media clase' : undefined}
                  />
                  <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {data.keyCompetences.map((k) => (
                      <div
                        key={k.competence.id}
                        className={`rounded-xl border px-2 py-1 flex items-center justify-between gap-1 text-[10.5px] ${
                          k.studentAvg !== null
                            ? 'bg-slate-50 border-slate-200'
                            : 'bg-slate-50/40 border-slate-100 opacity-50'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1 font-bold text-slate-700">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: k.competence.color }}
                          />
                          {k.competence.code}
                        </span>
                        <span className="font-extrabold text-slate-900 tabular-nums">
                          {k.studentAvg !== null ? formatGrade(k.studentAvg, 1) : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 italic py-2">
                  Sin evidencias LOMLOE evaluadas todavía en este periodo.
                </p>
              )}
            </section>
          )}
        </div>
      )}

      {/* Optional Specific Competences & Criteria */}
      {flags.showSpecificAndCriteria &&
        (evaluatedSpecifics.length > 0 || evaluatedCriteria.length > 0) && (
          <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
            <SectionHeading
              icon={<Award className="w-4 h-4 text-indigo-600" />}
              title="Competencias Específicas y Criterios de Evaluación"
              subtitle="Desglose curricular LOMLOE evaluado"
            />
            {evaluatedSpecifics.length > 0 && (
              <HorizontalComparisonBars
                items={evaluatedSpecifics.map((ce) => ({
                  id: ce.competence.id,
                  label: `${ce.competence.code} · ${ce.competence.title}`,
                  value: ce.studentAvg,
                  badgeText:
                    config.compareWithClassMean && ce.classAvg !== null
                      ? `Clase ${formatGrade(ce.classAvg, 1)}`
                      : undefined,
                }))}
                passThreshold={data.book.passThreshold ?? 5}
              />
            )}
            {evaluatedCriteria.length > 0 && (
              <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {evaluatedCriteria.map((cr) => (
                  <div
                    key={cr.criterion.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span className="font-extrabold text-indigo-700 mr-1.5">
                        {cr.criterion.code}
                      </span>
                      <span className="text-slate-700 line-clamp-2">
                        {cr.criterion.description}
                      </span>
                    </div>
                    <GradeBadgePill grade={cr.studentAvg} size="xs" />
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

      {/* Instruments Breakdown */}
      {flags.showInstruments && data.instruments.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2.5">
          <SectionHeading
            icon={<BookOpen className="w-4 h-4 text-blue-600" />}
            title="Desglose de calificaciones por instrumento"
            subtitle="Carpetas, actividades, pruebas y medias del periodo seleccionado"
          />
          <div className="space-y-2">
            {data.instruments.map((inst) => renderStudentInstrument(inst, 0))}
          </div>
        </section>
      )}

      {/* Text column observations */}
      {flags.showRubricsAndComments && data.textObservations.length > 0 && (
        <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-2">
          <SectionHeading
            icon={<MessageSquare className="w-4 h-4 text-teal-600" />}
            title="Anotaciones cualitativas"
          />
          <div className="space-y-1.5">
            {data.textObservations.map((obs, idx) => (
              <div
                key={`${obs.columnTitle}-${idx}`}
                className="rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2 text-xs"
              >
                <div className="text-[10.5px] font-bold text-slate-500">
                  {obs.tabTitle} · {obs.columnTitle}
                </div>
                <p className="text-slate-800 mt-0.5 whitespace-pre-line">{obs.comment}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Private teacher tags & personal notes (explicit opt-in) */}
      {flags.showPrivateNotesAndTags && (resolvedTags.length > 0 || data.student.notes?.trim()) && (
        <section className="report-avoid-break rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-amber-950">
            <StickyNote className="w-4 h-4 text-amber-600" />
            <span>Uso interno docente · Etiquetas y notas privadas</span>
          </div>
          {resolvedTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {resolvedTags.map((t) => (
                <span
                  key={t.rawKey}
                  style={{
                    backgroundColor: t.bgColor,
                    borderColor: t.borderColor,
                    color: t.color,
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold"
                >
                  <StudentTagIcon name={t.iconName} className="w-3 h-3" />
                  <span>{t.label}</span>
                </span>
              ))}
            </div>
          )}
          {data.student.notes?.trim() && (
            <p className="text-xs text-amber-950 whitespace-pre-line bg-white/80 rounded-xl p-2.5 border border-amber-200/70">
              {data.student.notes.trim()}
            </p>
          )}
        </section>
      )}

      <CustomNotesBlock notes={config.customNotes} />

      {flags.showFooterSignature && (
        <ReportFormalFooter
          teacherName={config.teacherName}
          contextLabel={`${data.book.name}${data.school !== 'Sin centro' ? ` · ${data.school}` : ''} · ${termLabel}`}
        />
      )}
    </article>
  );
};

export const ReportDocument: React.FC<ReportDocumentProps> = ({
  scope,
  config,
  termLabel,
  nameFormat,
  globalAnalytics,
  schoolAnalytics,
  classAnalytics,
  studentReport,
  batchStudentReports,
}) => {
  const { flags } = config;

  // =========================================================================
  // 1. STUDENT SINGLE OR BATCH REPORT
  // =========================================================================
  if (scope === 'STUDENT') {
    if (!studentReport) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          Selecciona una clase y un alumno para generar su informe individual.
        </div>
      );
    }
    return (
      <SingleStudentDossier
        data={studentReport}
        config={config}
        termLabel={termLabel}
        nameFormat={nameFormat}
      />
    );
  }

  if (scope === 'STUDENT_BATCH') {
    if (batchStudentReports.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No hay alumnos activos en la clase seleccionada para generar el lote de informes.
        </div>
      );
    }
    return (
      <div className="space-y-8">
        <div className="no-print rounded-2xl bg-indigo-50 border border-indigo-200 px-4 py-2.5 text-xs text-indigo-900 flex items-center justify-between gap-2">
          <span>
            <strong>Lote imprimible:</strong> {batchStudentReports.length} fichas individuales
            listas (al exportar a PDF se inserta salto de página automático entre cada alumno).
          </span>
        </div>
        {batchStudentReports.map((rep, idx) => (
          <div
            key={rep.student.id}
            className={idx > 0 ? 'pt-6 border-t-2 border-dashed border-slate-300 print:pt-0 print:border-0' : ''}
          >
            <SingleStudentDossier
              data={rep}
              config={config}
              termLabel={termLabel}
              nameFormat={nameFormat}
              isBatchItem={idx > 0}
            />
          </div>
        ))}
      </div>
    );
  }

  // =========================================================================
  // 2. CLASS REPORT
  // =========================================================================
  if (scope === 'CLASS') {
    if (!classAnalytics) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          Selecciona una clase para generar su informe.
        </div>
      );
    }
    const cls = classAnalytics.book;
    const accent = cls.color || '#2563EB';
    const flatInstrumentsForChart: InstrumentStat[] = [];
    for (const inst of classAnalytics.instruments) {
      if (inst.kind === 'FOLDER') {
        flatInstrumentsForChart.push(inst);
        for (const ch of inst.children ?? []) {
          if (ch.kind === 'COLUMN') flatInstrumentsForChart.push(ch);
        }
      } else {
        flatInstrumentsForChart.push(inst);
      }
    }

    return (
      <article className="space-y-4">
        <header
          style={{
            backgroundColor: blendWithWhite(accent, 0.85),
            borderColor: blendWithWhite(accent, 0.4),
            borderLeftColor: accent,
          }}
          className="report-avoid-break rounded-2xl border border-l-4 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="min-w-0">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-600">
              {config.customTitle.trim() || 'Informe de Clase'} · {termLabel}
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
              {cls.name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600 mt-1">
              {cls.subject && <span className="font-semibold text-slate-800">{cls.subject}</span>}
              {classAnalytics.school !== 'Sin centro' && <span>· {classAnalytics.school}</span>}
              {cls.year && <span>· Curso {cls.year}</span>}
              {cls.tutor && <span>· Tutor/a: {cls.tutor}</span>}
              <span>· {classAnalytics.activeStudentsCount} alumnos</span>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-white/90 px-4 py-2.5 rounded-2xl border border-black/10 shrink-0">
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Media grupo
              </div>
              <div className="text-xs font-bold text-slate-700 tabular-nums">
                {classAnalytics.stats.passRate !== null
                  ? `${Math.round(classAnalytics.stats.passRate)}% aprobados`
                  : 'Sin notas'}
              </div>
            </div>
            <GradeBadgePill
              grade={classAnalytics.stats.mean}
              passThreshold={cls.passThreshold ?? 5}
              size="lg"
            />
          </div>
        </header>

        {/* KPIs */}
        {flags.showKpis && (
          <div className="report-avoid-break grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-[10.5px] font-bold text-slate-500">Media / Mediana</div>
              <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                <span className="text-xl font-extrabold text-slate-900">
                  {classAnalytics.stats.mean !== null
                    ? formatGrade(classAnalytics.stats.mean, 2)
                    : '—'}
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  Med.{' '}
                  {classAnalytics.stats.median !== null
                    ? formatGrade(classAnalytics.stats.median, 2)
                    : '—'}
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
                Desv. típica:{' '}
                {classAnalytics.stats.stdDev !== null
                  ? formatGrade(classAnalytics.stats.stdDev, 2)
                  : '—'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-[10.5px] font-bold text-slate-500">Aprobados / Suspensos</div>
              <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                <span className="text-xl font-extrabold text-emerald-700">
                  {classAnalytics.stats.passRate !== null
                    ? `${Math.round(classAnalytics.stats.passRate)}%`
                    : '—'}
                </span>
                <span className="text-xs text-slate-500">
                  ({classAnalytics.stats.passCount} apr. · {classAnalytics.stats.failCount} susp.)
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
                Evaluados: {classAnalytics.stats.count} de {classAnalytics.activeStudentsCount}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-[10.5px] font-bold text-slate-500">Rango de notas</div>
              <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                <span className="text-xl font-extrabold text-slate-900">
                  {classAnalytics.stats.max !== null
                    ? formatGrade(classAnalytics.stats.max, 2)
                    : '—'}
                </span>
                <span className="text-xs text-slate-400">máx</span>
                <span className="text-sm font-bold text-slate-600">
                  / {classAnalytics.stats.min !== null ? formatGrade(classAnalytics.stats.min, 2) : '—'}
                </span>
                <span className="text-xs text-slate-400">mín</span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-slate-500">
                Sobresalientes: {classAnalytics.stats.distribution.sobresaliente}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <div className="text-[10.5px] font-bold text-slate-500">
                {flags.showParticipation ? 'Participación y entregas' : 'Organización'}
              </div>
              {flags.showParticipation ? (
                <>
                  <div className="mt-1 text-xl font-extrabold text-blue-700 tabular-nums">
                    {classAnalytics.participation.submissionRate !== null
                      ? `${Math.round(classAnalytics.participation.submissionRate)}%`
                      : '—'}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
                    {classAnalytics.participation.npCount} NP registrados
                    {classAnalytics.participation.dedicatedColumnMean !== null &&
                    classAnalytics.participation.dedicatedColumnTitle
                      ? ` · ${classAnalytics.participation.dedicatedColumnTitle}: ${formatGrade(
                          classAnalytics.participation.dedicatedColumnMean,
                          2
                        )}`
                      : ''}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums">
                    {classAnalytics.activeStudentsCount}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-slate-500">
                    alumnos · {classAnalytics.groupsCount} grupos
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Optional Absences */}
        {flags.showAbsences && (
          <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-amber-600 shrink-0" />
              <div>
                <div className="font-extrabold text-slate-800">Control de ausencias de la clase</div>
                <div className="text-[11px] text-slate-500">
                  {classAnalytics.attendance.hasTracking
                    ? `Columna «${classAnalytics.attendance.columnTitle}»: ${classAnalytics.attendance.totalRecorded} registros (media ${formatGrade(
                        classAnalytics.attendance.avgPerStudent,
                        2
                      )} por alumno).`
                    : 'Sin columnas de asistencia/faltas registradas todavía en esta clase.'}
                </div>
              </div>
            </div>
            {classAnalytics.attendance.studentsWithAttendanceTag > 0 && (
              <span className="px-2.5 py-1 rounded-xl bg-orange-50 border border-orange-200 text-orange-800 font-bold text-[11px]">
                {classAnalytics.attendance.studentsWithAttendanceTag} alumno(s) con etiqueta Asistencia
              </span>
            )}
          </section>
        )}

        {/* Distribution + Term Evolution */}
        {(flags.showVisualCharts || flags.showTermEvolution) && (
          <div
            className={`grid grid-cols-1 ${
              flags.showVisualCharts && flags.showTermEvolution ? 'lg:grid-cols-2' : ''
            } gap-4`}
          >
            {flags.showVisualCharts && (
              <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <SectionHeading
                  icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                  title="Distribución de calificaciones"
                  subtitle="Reparto del alumnado por tramos de nota"
                />
                <GradeDistributionDonut
                  distribution={classAnalytics.stats.distribution}
                  passRate={classAnalytics.stats.passRate}
                />
              </section>
            )}

            {flags.showTermEvolution && (
              <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <SectionHeading
                  icon={<TrendingUp className="w-4 h-4 text-blue-600" />}
                  title="Evolución por evaluaciones"
                  subtitle="Media de la clase a lo largo del curso"
                />
                <TermEvolutionChart
                  points={classAnalytics.termSummaries.map((ts) => ({
                    label: ts.shortLabel,
                    primary: ts.stats.mean,
                  }))}
                  primaryLabel={cls.name}
                  primaryColor="#2563EB"
                />
              </section>
            )}
          </div>
        )}

        {/* LOMLOE Key Competences */}
        {flags.showKeyCompetences && (
          <KeyCompetencesBlock
            items={classAnalytics.lomloe.keyCompetences}
            subtitle={`Media del grupo en las 8 competencias clave (${termLabel})`}
          />
        )}

        {/* Specific Competences & Criteria */}
        {flags.showSpecificAndCriteria && classAnalytics.lomloe.curriculum && (
          <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
            <SectionHeading
              icon={<Award className="w-4 h-4 text-indigo-600" />}
              title="Competencias Específicas y Criterios LOMLOE"
              subtitle={classAnalytics.lomloe.curriculum.name}
            />
            <HorizontalComparisonBars
              items={classAnalytics.lomloe.specificCompetences
                .filter((ce) => ce.avg !== null)
                .map((ce) => ({
                  id: ce.competence.id,
                  label: `${ce.competence.code} · ${ce.competence.title}`,
                  value: ce.avg,
                  badgeText: `${ce.evaluatedStudents} al.`,
                }))}
              emptyText="Aún no hay criterios LOMLOE evaluados en este periodo."
            />
            {classAnalytics.lomloe.criteria.some((c) => c.avg !== null) && (
              <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {classAnalytics.lomloe.criteria
                  .filter((c) => c.avg !== null)
                  .map((cr) => (
                    <div
                      key={cr.criterion.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-extrabold text-indigo-700 mr-1.5">
                          {cr.criterion.code}
                        </span>
                        <span className="text-slate-700 line-clamp-2">
                          {cr.criterion.description}
                        </span>
                      </div>
                      <GradeBadgePill grade={cr.avg} size="xs" />
                    </div>
                  ))}
              </div>
            )}
          </section>
        )}

        {/* Instruments Breakdown */}
        {flags.showInstruments && flatInstrumentsForChart.length > 0 && (
          <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <SectionHeading
              icon={<BookOpen className="w-4 h-4 text-blue-600" />}
              title="Rendimiento por instrumentos y carpetas"
              subtitle="Media de la clase y % de aprobados por cada prueba o categoría"
            />
            <HorizontalComparisonBars
              items={flatInstrumentsForChart.map((inst) => ({
                id: `${inst.tabId}-${inst.id}`,
                label: inst.kind === 'FOLDER' ? `📁 ${inst.title}` : inst.title,
                sublabel:
                  classAnalytics.selectedTabs.length > 1 ? inst.tabTitle : inst.date,
                value: inst.stats.mean,
                passRate: inst.stats.passRate,
                badgeText:
                  inst.lomloeCriteriaCodes.length > 0
                    ? `CE: ${inst.lomloeCriteriaCodes.slice(0, 3).join(', ')}`
                    : undefined,
              }))}
              passThreshold={cls.passThreshold ?? 5}
            />
          </section>
        )}

        {/* Subgroups comparison */}
        {flags.showGroups && classAnalytics.groupStats.length > 0 && (
          <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <SectionHeading
              icon={<Layers className="w-4 h-4 text-teal-600" />}
              title="Comparativa por grupos de clase"
              subtitle="Rendimiento medio por equipo o agrupación activa"
            />
            <HorizontalComparisonBars
              items={classAnalytics.groupStats.map((g) => ({
                id: g.name,
                label: g.name,
                sublabel: `${g.studentCount} alumnos`,
                value: g.stats.mean,
                passRate: g.stats.passRate,
                accentColor: g.color,
              }))}
              passThreshold={cls.passThreshold ?? 5}
            />
          </section>
        )}

        {/* Student summary table */}
        {flags.showStudentTable && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <SectionHeading
              icon={<Users className="w-4 h-4 text-slate-700" />}
              title={`Resumen visual del alumnado (${classAnalytics.studentRows.length})`}
              subtitle="Calificación del periodo, entregas y perfil competencial por estudiante"
            />
            <div
              tabIndex={0}
              role="region"
              aria-label={`Tabla de resultados de ${cls.name}`}
              className="overflow-x-auto"
            >
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500 bg-slate-50">
                    <th className="text-left py-2 px-2.5 font-bold">Alumno/a</th>
                    {classAnalytics.groupsCount > 0 && (
                      <th className="text-left py-2 px-2 font-bold">Grupo</th>
                    )}
                    <th className="text-right py-2 px-2 font-bold">Nota</th>
                    {flags.showParticipation && (
                      <th className="text-right py-2 px-2 font-bold">Entregas</th>
                    )}
                    {flags.showKeyCompetences && (
                      <th className="text-right py-2 px-2 font-bold">LOMLOE</th>
                    )}
                    {flags.showPrivateNotesAndTags && (
                      <th className="text-left py-2 px-2 font-bold">Etiquetas</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {classAnalytics.studentRows.map((row) => {
                    const tags = flags.showPrivateNotesAndTags
                      ? resolveStudentTags(row.student.tags)
                      : [];
                    return (
                      <tr key={row.student.id} className="hover:bg-slate-50/70">
                        <th scope="row" className="text-left py-1.5 px-2.5 font-semibold text-slate-800">
                          {formatStudentName(
                            row.student.firstName,
                            row.student.lastName,
                            nameFormat
                          )}
                        </th>
                        {classAnalytics.groupsCount > 0 && (
                          <td className="py-1.5 px-2 text-slate-600">{row.groupName ?? '—'}</td>
                        )}
                        <td className="py-1.5 px-2 text-right">
                          <GradeBadgePill
                            grade={row.grade}
                            passThreshold={cls.passThreshold ?? 5}
                            size="xs"
                          />
                        </td>
                        {flags.showParticipation && (
                          <td className="py-1.5 px-2 text-right tabular-nums text-slate-700 font-medium">
                            {row.submissionRate !== null
                              ? `${Math.round(row.submissionRate)}%`
                              : '—'}
                            {row.npCount > 0 && (
                              <span className="ml-1 text-[10px] text-rose-600 font-bold">
                                ({row.npCount} NP)
                              </span>
                            )}
                          </td>
                        )}
                        {flags.showKeyCompetences && (
                          <td className="py-1.5 px-2 text-right tabular-nums font-bold text-indigo-700">
                            {row.lomloeAvg !== null ? formatGrade(row.lomloeAvg, 2) : '—'}
                          </td>
                        )}
                        {flags.showPrivateNotesAndTags && (
                          <td className="py-1.5 px-2">
                            <div className="flex flex-wrap gap-1">
                              {tags.map((t) => (
                                <span
                                  key={t.rawKey}
                                  style={{
                                    backgroundColor: t.bgColor,
                                    color: t.color,
                                    borderColor: t.borderColor,
                                  }}
                                  className="px-1.5 py-0.2 rounded-full border text-[9.5px] font-bold"
                                >
                                  {t.shortLabel}
                                </span>
                              ))}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {flags.showPrivateNotesAndTags && cls.notes?.trim() && (
          <section className="report-avoid-break rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-amber-950">
              <StickyNote className="w-4 h-4 text-amber-600" />
              <span>Notas privadas de la clase</span>
            </div>
            <p className="text-xs text-amber-950 whitespace-pre-line">{cls.notes.trim()}</p>
          </section>
        )}

        <CustomNotesBlock notes={config.customNotes} />

        {flags.showFooterSignature && (
          <ReportFormalFooter
            teacherName={config.teacherName}
            contextLabel={`${cls.name}${classAnalytics.school !== 'Sin centro' ? ` · ${classAnalytics.school}` : ''} · ${termLabel}`}
          />
        )}
      </article>
    );
  }

  // =========================================================================
  // 3. SCHOOL OR GLOBAL REPORT
  // =========================================================================
  const isSchool = scope === 'SCHOOL';
  const targetSchool = isSchool ? schoolAnalytics : null;
  if (isSchool && !targetSchool) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        Selecciona un colegio para generar su informe de centro.
      </div>
    );
  }

  const summaryStats = isSchool ? targetSchool!.stats : globalAnalytics.stats;
  const targetClasses = isSchool ? targetSchool!.classes : globalAnalytics.classes;
  const targetKcs = isSchool ? targetSchool!.keyCompetences : globalAnalytics.keyCompetences;
  const targetEvolution = isSchool
    ? targetSchool!.termEvolution
    : globalAnalytics.termEvolution;
  const totalStudents = isSchool ? targetSchool!.totalStudents : globalAnalytics.totalStudents;
  const totalClasses = isSchool ? targetSchool!.totalClasses : globalAnalytics.totalClasses;
  const totalGroups = isSchool ? targetSchool!.totalGroups : globalAnalytics.totalGroups;
  const participationRate = isSchool
    ? targetSchool!.participationRate
    : globalAnalytics.participationRate;

  const bannerAccent = isSchool
    ? SCHOOL_DEFAULT_COLORS[targetSchool!.school] ?? '#3B82F6'
    : '#2563EB';

  return (
    <article className="space-y-4">
      <header
        style={{
          backgroundColor: blendWithWhite(bannerAccent, 0.85),
          borderColor: blendWithWhite(bannerAccent, 0.4),
          borderLeftColor: bannerAccent,
        }}
        className="report-avoid-break rounded-2xl border border-l-4 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="min-w-0">
          <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-600">
            {config.customTitle.trim() ||
              (isSchool ? 'Informe de Centro Educativo' : 'Informe General del Cuaderno')}{' '}
            · {termLabel}
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
            {isSchool ? targetSchool!.school : 'Resumen Global de Todos los Centros y Cursos'}
          </h1>
          <p className="text-xs text-slate-600 mt-1 tabular-nums">
            {!isSchool && `${globalAnalytics.totalSchools} centros · `}
            {totalClasses} {totalClasses === 1 ? 'clase' : 'clases'} · {totalStudents} alumnos
            {totalGroups > 0 ? ` · ${totalGroups} grupos` : ''}
          </p>
        </div>

        <div className="flex items-center gap-3 bg-white/90 px-4 py-2.5 rounded-2xl border border-black/10 shrink-0">
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Media {isSchool ? 'centro' : 'global'}
            </div>
            <div className="text-xs font-bold text-slate-700 tabular-nums">
              {summaryStats.passRate !== null
                ? `${Math.round(summaryStats.passRate)}% aprobados`
                : 'Sin notas'}
            </div>
          </div>
          <GradeBadgePill grade={summaryStats.mean} size="lg" />
        </div>
      </header>

      {/* KPIs */}
      {flags.showKpis && (
        <div className="report-avoid-break grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-[10.5px] font-bold text-slate-500">Alumnado total</div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums">
              {totalStudents}
            </div>
            <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
              {totalClasses} clases · {summaryStats.count} evaluados
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-[10.5px] font-bold text-slate-500">Media / Mediana</div>
            <div className="mt-1 flex items-baseline gap-2 tabular-nums">
              <span className="text-2xl font-extrabold text-slate-900">
                {summaryStats.mean !== null ? formatGrade(summaryStats.mean, 2) : '—'}
              </span>
              <span className="text-xs text-slate-500">
                Med. {summaryStats.median !== null ? formatGrade(summaryStats.median, 2) : '—'}
              </span>
            </div>
            <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
              Mín {summaryStats.min !== null ? formatGrade(summaryStats.min, 1) : '—'} · Máx{' '}
              {summaryStats.max !== null ? formatGrade(summaryStats.max, 1) : '—'}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-[10.5px] font-bold text-slate-500">Tasa de aprobados</div>
            <div className="mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
              {summaryStats.passRate !== null ? `${Math.round(summaryStats.passRate)}%` : '—'}
            </div>
            <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
              {summaryStats.passCount} apr. · {summaryStats.failCount} susp.
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="text-[10.5px] font-bold text-slate-500">
              {flags.showParticipation ? 'Participación y entregas' : 'Sobresalientes'}
            </div>
            {flags.showParticipation ? (
              <>
                <div className="mt-1 text-2xl font-extrabold text-blue-700 tabular-nums">
                  {participationRate !== null ? `${Math.round(participationRate)}%` : '—'}
                </div>
                <div className="mt-0.5 text-[10.5px] text-slate-500">
                  Tasa media de actividades realizadas
                </div>
              </>
            ) : (
              <>
                <div className="mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
                  {summaryStats.distribution.sobresaliente}
                </div>
                <div className="mt-0.5 text-[10.5px] text-slate-500">
                  calificaciones ≥ 9,00
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Optional Absences notice */}
      {flags.showAbsences && (
        <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-3.5 flex items-center gap-2 text-xs text-slate-600">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            <strong>Ausencias:</strong>{' '}
            {targetClasses.some((c) => c.attendance.hasTracking)
              ? `${targetClasses.filter((c) => c.attendance.hasTracking).length} de ${targetClasses.length} clases cuentan con registro de ausencias.`
              : 'Todavía no se registran columnas de ausencias en los cuadernos seleccionados.'}
          </span>
        </section>
      )}

      {/* Visual Distribution + Evolution */}
      {(flags.showVisualCharts || flags.showTermEvolution) && (
        <div
          className={`grid grid-cols-1 ${
            flags.showVisualCharts && flags.showTermEvolution ? 'lg:grid-cols-2' : ''
          } gap-4`}
        >
          {flags.showVisualCharts && (
            <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <SectionHeading
                icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                title="Distribución global de calificaciones"
                subtitle="Proporción de alumnado por tramo de rendimiento"
              />
              <GradeDistributionDonut
                distribution={summaryStats.distribution}
                passRate={summaryStats.passRate}
              />
            </section>
          )}

          {flags.showTermEvolution && (
            <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <SectionHeading
                icon={<TrendingUp className="w-4 h-4 text-blue-600" />}
                title="Evolución por trimestres"
                subtitle="Tendencia de la media a lo largo del curso"
              />
              <TermEvolutionChart
                points={targetEvolution.map((ev) => ({
                  label: ev.shortLabel,
                  primary: ev.mean,
                }))}
                primaryLabel={isSchool ? targetSchool!.school : 'Media global'}
                primaryColor="#2563EB"
              />
            </section>
          )}
        </div>
      )}

      {/* School Comparison (only in Global report when >= 2 schools) */}
      {!isSchool && flags.showVisualCharts && globalAnalytics.schools.length > 1 && (
        <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <SectionHeading
            icon={<Building2 className="w-4 h-4 text-blue-600" />}
            title="Comparativa entre centros educativos"
            subtitle="Nota media y tasa de aprobados por colegio"
          />
          <HorizontalComparisonBars
            items={globalAnalytics.schools.map((s) => ({
              id: s.school,
              label: s.school,
              sublabel: `${s.totalClasses} clases · ${s.totalStudents} alumnos`,
              value: s.stats.mean,
              passRate: s.stats.passRate,
              accentColor: SCHOOL_DEFAULT_COLORS[s.school] ?? '#3B82F6',
            }))}
          />
        </section>
      )}

      {/* Class-by-Class Comparison Chart */}
      {flags.showVisualCharts && targetClasses.length > 0 && (
        <section className="report-avoid-break rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <SectionHeading
            icon={<BookOpen className="w-4 h-4 text-slate-700" />}
            title={
              isSchool
                ? `Comparativa de clases · ${targetSchool!.school}`
                : 'Comparativa de todos los cursos y clases'
            }
            subtitle="Media de calificación, aprobados y distribución por clase"
          />
          <HorizontalComparisonBars
            items={targetClasses.map((ca) => ({
              id: ca.book.id,
              label: ca.book.name,
              sublabel: !isSchool ? `${ca.school} · ${ca.activeStudentsCount} al.` : `${ca.activeStudentsCount} alumnos`,
              value: ca.stats.mean,
              passRate: ca.stats.passRate,
              accentColor: ca.book.color,
            }))}
          />
        </section>
      )}

      {/* LOMLOE Key Competences */}
      {flags.showKeyCompetences && (
        <KeyCompetencesBlock
          items={targetKcs}
          subtitle={`Perfil competencial medio ${isSchool ? `de ${targetSchool!.school}` : 'global'} (${termLabel})`}
        />
      )}

      {/* Compact Summary Table of All Included Classes */}
      {flags.showInstruments && targetClasses.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <SectionHeading
            icon={<Layers className="w-4 h-4 text-indigo-600" />}
            title="Cuadro resumen por clase"
            subtitle="Datos consolidados de cada grupo en el periodo seleccionado"
          />
          <div
            tabIndex={0}
            role="region"
            aria-label="Cuadro resumen de clases"
            className="overflow-x-auto"
          >
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500 bg-slate-50">
                  <th className="text-left py-2 px-2.5 font-bold">Clase</th>
                  {!isSchool && <th className="text-left py-2 px-2 font-bold">Centro</th>}
                  <th className="text-right py-2 px-2 font-bold">Al.</th>
                  <th className="text-right py-2 px-2 font-bold">Media</th>
                  <th className="text-right py-2 px-2 font-bold">% Apr.</th>
                  {flags.showParticipation && (
                    <th className="text-right py-2 px-2 font-bold">Entregas</th>
                  )}
                  <th className="text-left py-2 px-2.5 font-bold w-36">Distribución</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {targetClasses.map((ca) => (
                  <tr key={ca.book.id} className="hover:bg-slate-50/70">
                    <th scope="row" className="text-left py-2 px-2.5 font-bold text-slate-900">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: ca.book.color }}
                        />
                        <span>{ca.book.name}</span>
                      </span>
                    </th>
                    {!isSchool && <td className="py-2 px-2 text-slate-600">{ca.school}</td>}
                    <td className="py-2 px-2 text-right tabular-nums text-slate-700">
                      {ca.activeStudentsCount}
                    </td>
                    <td className="py-2 px-2 text-right">
                      <GradeBadgePill grade={ca.stats.mean} size="xs" />
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums font-semibold text-slate-700">
                      {ca.stats.passRate !== null ? `${Math.round(ca.stats.passRate)}%` : '—'}
                    </td>
                    {flags.showParticipation && (
                      <td className="py-2 px-2 text-right tabular-nums text-slate-600">
                        {ca.participation.submissionRate !== null
                          ? `${Math.round(ca.participation.submissionRate)}%`
                          : '—'}
                      </td>
                    )}
                    <td className="py-2 px-2.5">
                      <GradeDistributionBar
                        distribution={ca.stats.distribution}
                        heightClass="h-2"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <CustomNotesBlock notes={config.customNotes} />

      {flags.showFooterSignature && (
        <ReportFormalFooter
          teacherName={config.teacherName}
          contextLabel={`${isSchool ? targetSchool!.school : 'Resumen General'} · ${termLabel}`}
        />
      )}
    </article>
  );
};
