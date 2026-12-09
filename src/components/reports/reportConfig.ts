export type ReportScope =
  | 'GLOBAL'
  | 'SCHOOL'
  | 'CLASS'
  | 'STUDENT'
  | 'STUDENT_BATCH';

export type ReportPresetId =
  | 'EXECUTIVE'
  | 'LOMLOE'
  | 'FAMILY'
  | 'COMPLETE'
  | 'CUSTOM';

export interface ReportSectionFlags {
  /** Tarjetas KPI principales (media, mediana, % aprobados, máx/mín) */
  showKpis: boolean;
  /** Gráficos visuales de distribución y comparativas (donut, barras) */
  showVisualCharts: boolean;
  /** Evolución gráfica entre trimestres / evaluaciones */
  showTermEvolution: boolean;
  /** Competencias Clave LOMLOE (radar + barras) */
  showKeyCompetences: boolean;
  /** Competencias Específicas y Criterios LOMLOE detallados */
  showSpecificAndCriteria: boolean;
  /** Notas desglosadas por instrumento / carpeta / columna */
  showInstruments: boolean;
  /** Detalle de rúbricas y comentarios de celda dentro de instrumentos */
  showRubricsAndComments: boolean;
  /** % de participación y entregas */
  showParticipation: boolean;
  /** Bloque de ausencias / asistencia (desactivado por defecto) */
  showAbsences: boolean;
  /** Comparativa por subgrupos / equipos (en informes de clase) */
  showGroups: boolean;
  /** Listado / tabla visual de alumnos (en informes de clase) */
  showStudentTable: boolean;
  /** Etiquetas de atención y notas privadas del profesor (apagar para familias) */
  showPrivateNotesAndTags: boolean;
  /** Mostrar nombre del docente y pie formal */
  showFooterSignature: boolean;
}

export interface ReportConfig {
  preset: ReportPresetId;
  flags: ReportSectionFlags;
  teacherName: string;
  customTitle: string;
  customNotes: string;
  a4PreviewMode: boolean;
  /** En informes individuales, comparar visualmente contra la media de la clase */
  compareWithClassMean: boolean;
}

export const REPORT_PRESETS: Record<
  Exclude<ReportPresetId, 'CUSTOM'>,
  {
    id: Exclude<ReportPresetId, 'CUSTOM'>;
    label: string;
    shortLabel: string;
    description: string;
    flags: ReportSectionFlags;
    compareWithClassMean: boolean;
  }
> = {
  EXECUTIVE: {
    id: 'EXECUTIVE',
    label: 'Resumen Ejecutivo Visual',
    shortLabel: 'Ejecutivo Visual',
    description:
      'Genérico, muy visual y fácil de entender: reúne los datos clave, gráficos de rendimiento, evolución y competencias sin sobrecargar.',
    compareWithClassMean: true,
    flags: {
      showKpis: true,
      showVisualCharts: true,
      showTermEvolution: true,
      showKeyCompetences: true,
      showSpecificAndCriteria: false,
      showInstruments: true,
      showRubricsAndComments: false,
      showParticipation: true,
      showAbsences: false,
      showGroups: true,
      showStudentTable: true,
      showPrivateNotesAndTags: false,
      showFooterSignature: true,
    },
  },
  LOMLOE: {
    id: 'LOMLOE',
    label: 'Informe Competencial LOMLOE',
    shortLabel: 'LOMLOE',
    description:
      'Centrado en el perfil competencial: radar de las 8 Competencias Clave, Competencias Específicas y Criterios de Evaluación.',
    compareWithClassMean: true,
    flags: {
      showKpis: true,
      showVisualCharts: true,
      showTermEvolution: false,
      showKeyCompetences: true,
      showSpecificAndCriteria: true,
      showInstruments: true,
      showRubricsAndComments: false,
      showParticipation: false,
      showAbsences: false,
      showGroups: false,
      showStudentTable: false,
      showPrivateNotesAndTags: false,
      showFooterSignature: true,
    },
  },
  FAMILY: {
    id: 'FAMILY',
    label: 'Boletín Tutoría / Familias',
    shortLabel: 'Familias',
    description:
      'Limpio, claro y listo para compartir con familias o tutoría: oculta notas privadas y etiquetas internas del docente.',
    compareWithClassMean: true,
    flags: {
      showKpis: true,
      showVisualCharts: true,
      showTermEvolution: true,
      showKeyCompetences: true,
      showSpecificAndCriteria: false,
      showInstruments: true,
      showRubricsAndComments: true,
      showParticipation: true,
      showAbsences: false,
      showGroups: false,
      showStudentTable: false,
      showPrivateNotesAndTags: false,
      showFooterSignature: true,
    },
  },
  COMPLETE: {
    id: 'COMPLETE',
    label: 'Informe Completo Detallado',
    shortLabel: 'Completo',
    description:
      'Incluye todas las secciones disponibles: estadísticas, gráficos, LOMLOE completo, instrumentos, rúbricas, participación y seguimiento.',
    compareWithClassMean: true,
    flags: {
      showKpis: true,
      showVisualCharts: true,
      showTermEvolution: true,
      showKeyCompetences: true,
      showSpecificAndCriteria: true,
      showInstruments: true,
      showRubricsAndComments: true,
      showParticipation: true,
      showAbsences: false,
      showGroups: true,
      showStudentTable: true,
      showPrivateNotesAndTags: true,
      showFooterSignature: true,
    },
  },
};

export const DEFAULT_REPORT_CONFIG: ReportConfig = {
  preset: 'EXECUTIVE',
  flags: { ...REPORT_PRESETS.EXECUTIVE.flags },
  teacherName: '',
  customTitle: '',
  customNotes: '',
  a4PreviewMode: false,
  compareWithClassMean: true,
};

const STORAGE_KEY = 'cuaderno_reports_config_v1';

export function loadReportConfig(): ReportConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REPORT_CONFIG, flags: { ...DEFAULT_REPORT_CONFIG.flags } };
    const parsed = JSON.parse(raw);
    return {
      preset: parsed.preset ?? 'EXECUTIVE',
      flags: {
        ...DEFAULT_REPORT_CONFIG.flags,
        ...(parsed.flags && typeof parsed.flags === 'object' ? parsed.flags : {}),
      },
      teacherName: typeof parsed.teacherName === 'string' ? parsed.teacherName : '',
      customTitle: typeof parsed.customTitle === 'string' ? parsed.customTitle : '',
      customNotes: typeof parsed.customNotes === 'string' ? parsed.customNotes : '',
      a4PreviewMode: Boolean(parsed.a4PreviewMode),
      compareWithClassMean:
        parsed.compareWithClassMean !== undefined
          ? Boolean(parsed.compareWithClassMean)
          : true,
    };
  } catch {
    return { ...DEFAULT_REPORT_CONFIG, flags: { ...DEFAULT_REPORT_CONFIG.flags } };
  }
}

export function saveReportConfig(cfg: ReportConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage write errors
  }
}
