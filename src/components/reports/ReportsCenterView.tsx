import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Building2,
  ChevronLeft,
  ChevronRight,
  FileBarChart2,
  FileText,
  Globe2,
  LayoutDashboard,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { useGradebook } from '../../context/GradebookContext';
import {
  computeClassAnalytics,
  computeGlobalAnalytics,
  computeStudentReportData,
} from '../../engine/analytics';
import { organizeStudentsForGrid } from '../../engine/gradeMath';
import type { ReportLaunchIntent } from '../dashboard/CoverDashboardView';
import {
  DEFAULT_REPORT_CONFIG,
  loadReportConfig,
  REPORT_PRESETS,
  saveReportConfig,
  type ReportConfig,
  type ReportPresetId,
  type ReportScope,
  type ReportSectionFlags,
} from './reportConfig';
import { ReportDocument } from './ReportDocument';

interface ReportsCenterViewProps {
  initialIntent?: ReportLaunchIntent | null;
  onBackToBook: () => void;
  onOpenCover: () => void;
}

const SCOPE_TABS: Array<{
  id: ReportScope;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'GLOBAL', label: 'General (Todo)', shortLabel: 'General', icon: Globe2 },
  { id: 'SCHOOL', label: 'Colegio', shortLabel: 'Colegio', icon: Building2 },
  { id: 'CLASS', label: 'Clase', shortLabel: 'Clase', icon: Users },
  { id: 'STUDENT', label: 'Alumno', shortLabel: 'Alumno', icon: User },
  { id: 'STUDENT_BATCH', label: 'Lote alumnos', shortLabel: 'Lote clase', icon: FileText },
];

const REPORTS_STATE_STORAGE_KEY = 'cuaderno_reports_view_state_v1';

interface PersistedReportsViewState {
  scope: ReportScope;
  termKey: string;
  school: string;
  bookId: string;
  studentId: string;
  configOpen: boolean;
  previewScrollTop: number;
  sidebarScrollTop: number;
}

function loadPersistedReportsState(): Partial<PersistedReportsViewState> {
  try {
    const raw = localStorage.getItem(REPORTS_STATE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePersistedReportsState(state: PersistedReportsViewState): void {
  try {
    localStorage.setItem(REPORTS_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage write errors
  }
}

export const ReportsCenterView: React.FC<ReportsCenterViewProps> = ({
  initialIntent,
  onBackToBook,
  onOpenCover,
}) => {
  const { workspace, activeBook } = useGradebook();
  const realClasses = useMemo(
    () => workspace.classes.filter((c) => !c.isTemplate),
    [workspace.classes]
  );

  const savedViewState = useMemo(() => loadPersistedReportsState(), []);

  const [scope, setScope] = useState<ReportScope>(
    initialIntent?.scope ?? savedViewState.scope ?? 'CLASS'
  );
  const [selectedTermKey, setSelectedTermKey] = useState<string>(
    initialIntent?.termKey ?? savedViewState.termKey ?? 'ALL'
  );
  const [selectedSchool, setSelectedSchool] = useState<string>(
    initialIntent?.school ?? savedViewState.school ?? activeBook?.school?.trim() ?? ''
  );
  const [selectedBookId, setSelectedBookId] = useState<string>(
    initialIntent?.bookId ??
      savedViewState.bookId ??
      activeBook?.id ??
      realClasses[0]?.id ??
      ''
  );
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    initialIntent?.studentId ?? savedViewState.studentId ?? ''
  );

  const [config, setConfig] = useState<ReportConfig>(() => loadReportConfig());
  const [configOpen, setConfigOpen] = useState<boolean>(
    typeof savedViewState.configOpen === 'boolean' ? savedViewState.configOpen : true
  );

  const previewScrollRef = useRef<HTMLDivElement>(null);
  const sidebarScrollRef = useRef<HTMLElement>(null);
  const scrollStateRef = useRef({
    previewScrollTop: initialIntent ? 0 : (savedViewState.previewScrollTop ?? 0),
    sidebarScrollTop: savedViewState.sidebarScrollTop ?? 0,
  });

  // Restore scroll positions on mount
  useLayoutEffect(() => {
    const pTop = scrollStateRef.current.previewScrollTop;
    const sTop = scrollStateRef.current.sidebarScrollTop;
    if (previewScrollRef.current && pTop > 0) {
      previewScrollRef.current.scrollTop = pTop;
    }
    if (sidebarScrollRef.current && sTop > 0) {
      sidebarScrollRef.current.scrollTop = sTop;
    }
    requestAnimationFrame(() => {
      if (previewScrollRef.current && pTop > 0) {
        previewScrollRef.current.scrollTop = pTop;
      }
      if (sidebarScrollRef.current && sTop > 0) {
        sidebarScrollRef.current.scrollTop = sTop;
      }
    });
  }, []);

  // Sync if launched with a new intent
  useEffect(() => {
    if (!initialIntent) return;
    setScope(initialIntent.scope);
    if (initialIntent.termKey) setSelectedTermKey(initialIntent.termKey);
    if (initialIntent.school) setSelectedSchool(initialIntent.school);
    if (initialIntent.bookId) setSelectedBookId(initialIntent.bookId);
    if (initialIntent.studentId) setSelectedStudentId(initialIntent.studentId);
    scrollStateRef.current.previewScrollTop = 0;
    if (previewScrollRef.current) previewScrollRef.current.scrollTop = 0;
  }, [initialIntent]);

  // Persist config changes
  useEffect(() => {
    saveReportConfig(config);
  }, [config]);

  // Persist view state (scope, selections, configOpen, scroll)
  useEffect(() => {
    savePersistedReportsState({
      scope,
      termKey: selectedTermKey,
      school: selectedSchool,
      bookId: selectedBookId,
      studentId: selectedStudentId,
      configOpen,
      previewScrollTop: scrollStateRef.current.previewScrollTop,
      sidebarScrollTop: scrollStateRef.current.sidebarScrollTop,
    });
  }, [
    scope,
    selectedTermKey,
    selectedSchool,
    selectedBookId,
    selectedStudentId,
    configOpen,
  ]);

  const globalAnalytics = useMemo(
    () => computeGlobalAnalytics(workspace, selectedTermKey, 'ALL'),
    [workspace, selectedTermKey]
  );

  // Resolve valid term
  const effectiveTermKey = useMemo(() => {
    if (globalAnalytics.availableTerms.some((t) => t.key === selectedTermKey)) {
      return selectedTermKey;
    }
    return 'ALL';
  }, [globalAnalytics.availableTerms, selectedTermKey]);

  const effectiveGlobalAnalytics = useMemo(() => {
    if (effectiveTermKey === selectedTermKey) return globalAnalytics;
    return computeGlobalAnalytics(workspace, effectiveTermKey, 'ALL');
  }, [globalAnalytics, effectiveTermKey, selectedTermKey, workspace]);

  const termLabel =
    effectiveGlobalAnalytics.availableTerms.find((t) => t.key === effectiveTermKey)?.label ??
    'Todo el curso';

  // Resolve valid school
  const effectiveSchool = useMemo(() => {
    if (
      selectedSchool &&
      effectiveGlobalAnalytics.availableSchools.includes(selectedSchool)
    ) {
      return selectedSchool;
    }
    return effectiveGlobalAnalytics.availableSchools[0] ?? '';
  }, [selectedSchool, effectiveGlobalAnalytics.availableSchools]);

  const schoolAnalytics = useMemo(
    () =>
      effectiveGlobalAnalytics.schools.find((s) => s.school === effectiveSchool) ?? null,
    [effectiveGlobalAnalytics.schools, effectiveSchool]
  );

  // Resolve valid class book
  const selectedBook = useMemo(() => {
    return (
      realClasses.find((c) => c.id === selectedBookId) ??
      (activeBook && !activeBook.isTemplate ? activeBook : null) ??
      realClasses[0] ??
      null
    );
  }, [realClasses, selectedBookId, activeBook]);

  const classAnalytics = useMemo(() => {
    if (!selectedBook) return null;
    return computeClassAnalytics(selectedBook, workspace, effectiveTermKey);
  }, [selectedBook, workspace, effectiveTermKey]);

  // Ordered visible students for the selected class
  const orderedStudents = useMemo(() => {
    if (!selectedBook) return [];
    const activeTab = selectedBook.tabs[0] ?? null;
    return organizeStudentsForGrid(selectedBook, activeTab, '').visibleStudents;
  }, [selectedBook]);

  const selectedStudent = useMemo(() => {
    if (orderedStudents.length === 0) return null;
    return (
      orderedStudents.find((s) => s.id === selectedStudentId) ?? orderedStudents[0] ?? null
    );
  }, [orderedStudents, selectedStudentId]);

  const studentReport = useMemo(() => {
    if (!selectedBook || !selectedStudent || !classAnalytics) return null;
    return computeStudentReportData(
      selectedBook,
      selectedStudent,
      workspace,
      effectiveTermKey,
      classAnalytics
    );
  }, [selectedBook, selectedStudent, workspace, effectiveTermKey, classAnalytics]);

  const batchStudentReports = useMemo(() => {
    if (scope !== 'STUDENT_BATCH' || !selectedBook || !classAnalytics) return [];
    return orderedStudents.map((st) =>
      computeStudentReportData(selectedBook, st, workspace, effectiveTermKey, classAnalytics)
    );
  }, [scope, selectedBook, classAnalytics, orderedStudents, workspace, effectiveTermKey]);

  const applyPreset = (presetId: Exclude<ReportPresetId, 'CUSTOM'>) => {
    const p = REPORT_PRESETS[presetId];
    setConfig((prev) => ({
      ...prev,
      preset: presetId,
      flags: { ...p.flags },
      compareWithClassMean: p.compareWithClassMean,
    }));
  };

  const toggleFlag = (key: keyof ReportSectionFlags) => {
    setConfig((prev) => ({
      ...prev,
      preset: 'CUSTOM',
      flags: {
        ...prev.flags,
        [key]: !prev.flags[key],
      },
    }));
  };

  const handleStepStudent = (delta: number) => {
    if (orderedStudents.length === 0 || !selectedStudent) return;
    const idx = orderedStudents.findIndex((s) => s.id === selectedStudent.id);
    if (idx < 0) return;
    const nextIdx = (idx + delta + orderedStudents.length) % orderedStudents.length;
    setSelectedStudentId(orderedStudents[nextIdx].id);
  };

  const handleExportPdf = () => {
    const prevTitle = document.title;
    const cleanPart = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '');

    let suggested = 'Informe_Cuaderno';
    if (scope === 'GLOBAL') {
      suggested = `Informe_General_${cleanPart(termLabel)}`;
    } else if (scope === 'SCHOOL' && effectiveSchool) {
      suggested = `Informe_Centro_${cleanPart(effectiveSchool)}_${cleanPart(termLabel)}`;
    } else if (scope === 'CLASS' && selectedBook) {
      suggested = `Informe_Clase_${cleanPart(selectedBook.name)}_${cleanPart(termLabel)}`;
    } else if (scope === 'STUDENT' && selectedStudent && selectedBook) {
      suggested = `Informe_${cleanPart(selectedStudent.lastName)}_${cleanPart(
        selectedStudent.firstName
      )}_${cleanPart(selectedBook.name)}`;
    } else if (scope === 'STUDENT_BATCH' && selectedBook) {
      suggested = `Informes_Alumnos_${cleanPart(selectedBook.name)}_${cleanPart(termLabel)}`;
    }

    document.title = suggested;
    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    // Fallback restore in case afterprint isn't fired
    window.setTimeout(restore, 1500);
  };

  const reportDocElement = (
    <ReportDocument
      scope={scope}
      config={config}
      termLabel={termLabel}
      nameFormat={workspace.settings.nameFormat}
      globalAnalytics={effectiveGlobalAnalytics}
      schoolAnalytics={schoolAnalytics}
      classAnalytics={classAnalytics}
      studentReport={studentReport}
      batchStudentReports={batchStudentReports}
    />
  );

  const toggleItems: Array<{
    group: 'CORE' | 'LOMLOE' | 'TRACKING';
    key: keyof ReportSectionFlags;
    label: string;
    hint: string;
    scopes?: ReportScope[];
  }> = [
    {
      group: 'CORE',
      key: 'showKpis',
      label: 'Resumen KPI y estadísticas',
      hint: 'Media, mediana, % aprobados, máx/mín',
    },
    {
      group: 'CORE',
      key: 'showVisualCharts',
      label: 'Gráficos de distribución y comparativas',
      hint: 'Anillo de aprobados y barras visuales',
      scopes: ['GLOBAL', 'SCHOOL', 'CLASS'],
    },
    {
      group: 'CORE',
      key: 'showTermEvolution',
      label: 'Evolución entre trimestres',
      hint: 'Gráfico lineal de 1ª, 2ª y 3ª evaluación',
    },
    {
      group: 'CORE',
      key: 'showInstruments',
      label:
        scope === 'GLOBAL' || scope === 'SCHOOL'
          ? 'Cuadro resumen por clases'
          : 'Notas por instrumento / carpeta',
      hint:
        scope === 'GLOBAL' || scope === 'SCHOOL'
          ? 'Tabla visual consolidada de cada clase'
          : 'Desglose de carpetas, pruebas y medias',
    },
    {
      group: 'CORE',
      key: 'showRubricsAndComments',
      label: 'Rúbricas y comentarios',
      hint: 'Niveles de rúbrica y notas cualitativas',
      scopes: ['STUDENT', 'STUDENT_BATCH'],
    },
    {
      group: 'LOMLOE',
      key: 'showKeyCompetences',
      label: 'Competencias Clave LOMLOE',
      hint: 'Gráfico radar + las 8 competencias clave',
    },
    {
      group: 'LOMLOE',
      key: 'showSpecificAndCriteria',
      label: 'Comp. Específicas y Criterios',
      hint: 'Desglose curricular detallado',
      scopes: ['CLASS', 'STUDENT', 'STUDENT_BATCH'],
    },
    {
      group: 'TRACKING',
      key: 'showParticipation',
      label: '% de participación y entregas',
      hint: 'Tasa de actividades realizadas y columna participación',
    },
    {
      group: 'TRACKING',
      key: 'showAbsences',
      label: 'Ausencias / asistencia',
      hint: 'Opcional (desactivado por defecto)',
    },
    {
      group: 'TRACKING',
      key: 'showGroups',
      label: 'Comparativa por grupos',
      hint: 'Media por equipo o agrupación de clase',
      scopes: ['CLASS'],
    },
    {
      group: 'TRACKING',
      key: 'showStudentTable',
      label: 'Tabla visual de alumnos',
      hint: 'Listado completo con notas y entregas',
      scopes: ['CLASS'],
    },
    {
      group: 'TRACKING',
      key: 'showPrivateNotesAndTags',
      label: 'Etiquetas y notas privadas',
      hint: 'Desactivar para informes a familias',
      scopes: ['CLASS', 'STUDENT', 'STUDENT_BATCH'],
    },
    {
      group: 'TRACKING',
      key: 'showFooterSignature',
      label: 'Pie formal con fecha y docente',
      hint: 'Línea de emisión al final del informe',
    },
  ];

  const visibleToggles = toggleItems.filter(
    (item) => !item.scopes || item.scopes.includes(scope)
  );

  return (
    <>
      <div className="flex-1 min-h-0 flex flex-col bg-slate-50 overflow-hidden">
        {/* Top Controls Header */}
        <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0">
                <FileBarChart2 className="w-4.5 h-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                  Centro de Informes Visuales
                </h1>
                <p className="text-[11px] text-slate-500 truncate">
                  Configura qué secciones mostrar y exporta en PDF vectorial
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfigOpen((v) => !v)}
                aria-pressed={configOpen}
                className={`h-8 px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors ${
                  configOpen
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Configurar</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({ ...prev, a4PreviewMode: !prev.a4PreviewMode }))
                }
                aria-pressed={config.a4PreviewMode}
                title="Alternar entre vista web fluida y vista hoja A4"
                className={`hidden sm:inline-flex h-8 px-2.5 rounded-xl border text-xs font-semibold items-center gap-1.5 transition-colors ${
                  config.a4PreviewMode
                    ? 'bg-blue-50 border-blue-300 text-blue-800'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{config.a4PreviewMode ? 'Hoja A4' : 'Vista A4'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportPdf}
                className="h-8 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Exportar PDF</span>
              </button>

              <button
                type="button"
                onClick={onOpenCover}
                title="Ir a la Portada del Cuaderno"
                className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <LayoutDashboard className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                <span className="hidden md:inline">Portada</span>
              </button>

              {activeBook && (
                <button
                  type="button"
                  onClick={onBackToBook}
                  className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden lg:inline">Cuaderno</span>
                </button>
              )}
            </div>
          </div>

          {/* Scope Tabs + Target Selectors */}
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Nivel del informe"
              className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 overflow-x-auto no-scrollbar"
            >
              {SCOPE_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = scope === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setScope(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-all ${
                      active
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">{tab.label}</span>
                    <span className="sm:hidden">{tab.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Dynamic Target Pickers */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {scope === 'SCHOOL' && effectiveGlobalAnalytics.availableSchools.length > 0 && (
                <select
                  aria-label="Seleccionar colegio"
                  value={effectiveSchool}
                  onChange={(e) => setSelectedSchool(e.target.value)}
                  className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold text-slate-800 text-xs"
                >
                  {effectiveGlobalAnalytics.availableSchools.map((sch) => (
                    <option key={sch} value={sch}>
                      {sch}
                    </option>
                  ))}
                </select>
              )}

              {(scope === 'CLASS' || scope === 'STUDENT' || scope === 'STUDENT_BATCH') &&
                realClasses.length > 0 && (
                  <select
                    aria-label="Seleccionar clase"
                    value={selectedBook?.id ?? ''}
                    onChange={(e) => {
                      setSelectedBookId(e.target.value);
                      setSelectedStudentId('');
                    }}
                    className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold text-slate-800 text-xs max-w-[220px]"
                  >
                    {realClasses.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name}
                        {cls.school ? ` (${cls.school})` : ''}
                      </option>
                    ))}
                  </select>
                )}

              {scope === 'STUDENT' && orderedStudents.length > 0 && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleStepStudent(-1)}
                    aria-label="Alumno anterior"
                    className="w-8 h-8 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <select
                    aria-label="Seleccionar alumno"
                    value={selectedStudent?.id ?? ''}
                    onChange={(e) => setSelectedStudentId(e.target.value)}
                    className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold text-slate-800 text-xs max-w-[220px]"
                  >
                    {orderedStudents.map((st) => (
                      <option key={st.id} value={st.id}>
                        {workspace.settings.nameFormat === 'FIRST_LAST'
                          ? `${st.firstName} ${st.lastName}`
                          : `${st.lastName}, ${st.firstName}`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleStepStudent(1)}
                    aria-label="Alumno siguiente"
                    className="w-8 h-8 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}

              <select
                aria-label="Seleccionar periodo de evaluación"
                value={effectiveTermKey}
                onChange={(e) => setSelectedTermKey(e.target.value)}
                className="h-8 px-2.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-800 text-xs"
              >
                {effectiveGlobalAnalytics.availableTerms.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Main Workspace: Config Sidebar + Live Preview */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Configuration Sidebar */}
          {configOpen && (
            <aside
              ref={sidebarScrollRef}
              onScroll={(e) => {
                scrollStateRef.current.sidebarScrollTop = e.currentTarget.scrollTop;
                savePersistedReportsState({
                  scope,
                  termKey: selectedTermKey,
                  school: selectedSchool,
                  bookId: selectedBookId,
                  studentId: selectedStudentId,
                  configOpen,
                  previewScrollTop: scrollStateRef.current.previewScrollTop,
                  sidebarScrollTop: scrollStateRef.current.sidebarScrollTop,
                });
              }}
              aria-label="Configuración del informe"
              className="w-full sm:w-[300px] lg:w-[312px] shrink-0 bg-white border-r border-slate-200 overflow-y-auto p-3.5 space-y-4 z-10"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Plantillas rápidas</span>
                </div>
                <button
                  type="button"
                  onClick={() => setConfigOpen(false)}
                  aria-label="Ocultar panel de configuración"
                  className="sm:hidden p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Quick Presets */}
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.values(REPORT_PRESETS) as Array<
                  (typeof REPORT_PRESETS)[keyof typeof REPORT_PRESETS]
                >).map((preset) => {
                  const active = config.preset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={`px-2.5 py-2 rounded-xl border text-left transition-all ${
                        active
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-950 ring-1 ring-indigo-200'
                          : 'bg-slate-50/80 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-[11px] font-extrabold leading-tight">
                        {preset.shortLabel}
                      </div>
                    </button>
                  );
                })}
              </div>

              {config.preset !== 'CUSTOM' && (
                <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/70 rounded-xl px-2.5 py-2 leading-snug">
                  {REPORT_PRESETS[config.preset].description}
                </p>
              )}

              {/* Granular Section Switches */}
              <div className="space-y-2 pt-1 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Qué incluir en el informe
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig({
                        ...DEFAULT_REPORT_CONFIG,
                        flags: { ...DEFAULT_REPORT_CONFIG.flags },
                      })
                    }
                    title="Restablecer configuración por defecto"
                    className="text-[10.5px] font-semibold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restablecer</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  {visibleToggles.map((item) => {
                    const checked = config.flags[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-2.5 p-2 rounded-xl border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-blue-50/45 border-blue-200/80'
                            : 'bg-white border-slate-200/80 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleFlag(item.key)}
                          className="mt-0.5 w-4 h-4 rounded accent-blue-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-800 leading-tight">
                            {item.label}
                          </div>
                          <div className="text-[10.5px] text-slate-500 leading-snug mt-0.5">
                            {item.hint}
                          </div>
                        </div>
                      </label>
                    );
                  })}

                  {(scope === 'STUDENT' || scope === 'STUDENT_BATCH') && (
                    <label className="flex items-start gap-2.5 p-2 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.compareWithClassMean}
                        onChange={() =>
                          setConfig((prev) => ({
                            ...prev,
                            compareWithClassMean: !prev.compareWithClassMean,
                          }))
                        }
                        className="mt-0.5 w-4 h-4 rounded accent-blue-600 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800 leading-tight">
                          Comparar con media de la clase
                        </div>
                        <div className="text-[10.5px] text-slate-500 leading-snug mt-0.5">
                          Superpone la media del grupo en gráficos y tareas
                        </div>
                      </div>
                    </label>
                  )}
                </div>
              </div>

              {/* Optional Text Customizations */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100 text-xs">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Personalización PDF
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Título personalizado (opcional)
                  </label>
                  <input
                    type="text"
                    value={config.customTitle}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, customTitle: e.target.value }))
                    }
                    placeholder="Ej. Boletín de Evaluación · Religión"
                    className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Nombre del docente (pie de página)
                  </label>
                  <input
                    type="text"
                    value={config.teacherName}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, teacherName: e.target.value }))
                    }
                    placeholder="Ej. Nombre del docente"
                    className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Observaciones / Conclusiones (se imprimen)
                  </label>
                  <textarea
                    rows={3}
                    value={config.customNotes}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, customNotes: e.target.value }))
                    }
                    placeholder="Añade una valoración general o recomendaciones antes de exportar a PDF..."
                    className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 resize-y"
                  />
                </div>
              </div>
            </aside>
          )}

          {/* Live Preview Pane */}
          <div
            ref={previewScrollRef}
            onScroll={(e) => {
              scrollStateRef.current.previewScrollTop = e.currentTarget.scrollTop;
              savePersistedReportsState({
                scope,
                termKey: selectedTermKey,
                school: selectedSchool,
                bookId: selectedBookId,
                studentId: selectedStudentId,
                configOpen,
                previewScrollTop: scrollStateRef.current.previewScrollTop,
                sidebarScrollTop: scrollStateRef.current.sidebarScrollTop,
              });
            }}
            className="flex-1 overflow-y-auto p-3 sm:p-5 bg-slate-100/70"
          >
            <div
              className={`mx-auto transition-all ${
                config.a4PreviewMode
                  ? 'max-w-[210mm] bg-white rounded-2xl shadow-lg border border-slate-200 p-6 sm:p-8'
                  : 'max-w-[1040px]'
              }`}
            >
              {reportDocElement}
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Vector Print Portal directly on document.body (zero clipping, exact A4 pagination) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div id="cuaderno-print-portal" className="cuaderno-print-only">
            {reportDocElement}
          </div>,
          document.body
        )}
    </>
  );
};
