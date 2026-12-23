import {
  DEFAULT_LOMLOE_KEY_COMPETENCES,
  DEFAULT_LOMLOE_RELIGION_CURRICULA,
} from '../data/lomloeReligion';
import {
  cellKey,
  type ClassBook,
  type ColumnEntity,
  type FolderEntity,
  type GradebookWorkspace,
  type LomloeCriterion,
  type LomloeCurriculum,
  type LomloeKeyCompetenceDef,
  type LomloeSpecificCompetence,
  type RubricEntity,
  type StudentEntity,
  type TabEntity,
} from '../types/gradebook';
import {
  computeFolderSummary,
  getEffectiveBookGroups,
  getStudentActiveGroup,
  roundTo,
} from './gradeMath';
import {
  compareLomloeCodes,
  computeStudentLomloeStats,
  normalizeGradeTo10,
  resolveBookCurriculum,
  resolveColumnLomloeSummary,
} from './lomloe';
import { compareCoursesAscending } from './pendingItems';
import { hasCatalogTag } from '../constants/studentTags';

export interface TermOption {
  key: string; // 'ALL' | 'TERM_1' | 'TERM_2' | 'TERM_3' | 'TERM_FINAL' | 'CUSTOM::...'
  label: string;
  shortLabel: string;
  order: number;
}

export interface GradeDistribution {
  insuficiente: number; // < passThreshold
  suficiente: number; // [passThreshold, passThreshold + 1)
  bien: number; // [6, 7)
  notable: number; // [7, 9)
  sobresaliente: number; // >= 9
  total: number;
}

export interface NumericSummaryStats {
  count: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  stdDev: number | null;
  passCount: number;
  failCount: number;
  passRate: number | null; // 0..100
  distribution: GradeDistribution;
}

export interface KeyCompetenceStat {
  competence: LomloeKeyCompetenceDef;
  avg: number | null;
  evaluatedStudents: number;
  totalStudents: number;
  columnCount: number;
}

export interface SpecificCompetenceStat {
  competence: LomloeSpecificCompetence;
  avg: number | null;
  evaluatedStudents: number;
}

export interface CriterionStat {
  criterion: LomloeCriterion;
  avg: number | null;
  evaluatedStudents: number;
}

export interface ClassLomloeAnalytics {
  curriculum: LomloeCurriculum | null;
  keyCompetences: KeyCompetenceStat[];
  specificCompetences: SpecificCompetenceStat[];
  criteria: CriterionStat[];
  hasData: boolean;
}

export interface InstrumentStat {
  id: string;
  kind: 'FOLDER' | 'COLUMN';
  tabId: string;
  tabTitle: string;
  tabTermKey: string;
  title: string;
  color: string;
  columnType?: ColumnEntity['type'];
  date?: string;
  isPrimaryEval: boolean;
  stats: NumericSummaryStats;
  lomloeCriteriaCodes: string[];
  children?: InstrumentStat[];
}

export interface ClassTermSummary {
  termKey: string;
  label: string;
  shortLabel: string;
  tabId: string;
  tabTitle: string;
  primaryColumnId: string | null;
  primaryColumnTitle: string | null;
  stats: NumericSummaryStats;
}

export interface ClassGroupStat {
  name: string;
  color: string;
  studentCount: number;
  stats: NumericSummaryStats;
}

export interface ParticipationAnalytics {
  /** % of evaluable tasks submitted (numeric grade present & not NP) */
  submissionRate: number | null;
  completedEntries: number;
  expectedEntries: number;
  npCount: number;
  /** Optional dedicated participation/attitude column stats */
  dedicatedColumnTitle: string | null;
  dedicatedColumnMean: number | null;
  dedicatedColumnScaleMax: number | null;
}

export interface AttendanceAnalytics {
  hasTracking: boolean;
  columnTitle: string | null;
  totalRecorded: number;
  avgPerStudent: number | null;
  studentsWithAttendanceTag: number;
}

export interface ClassStudentRowSummary {
  student: StudentEntity;
  groupName: string | null;
  grade: number | null;
  overallGrade: number | null;
  termGrades: Record<string, number | null>;
  submissionRate: number | null;
  npCount: number;
  participationScore: number | null;
  absenceCount: number | null;
  lomloeAvg: number | null;
  keyCompetenceAvgs: Record<string, number | null>;
  commentsCount: number;
}

export interface ClassCourseMeta {
  stage: 'INF' | 'PRI' | 'ESO' | 'BAC' | 'FP' | 'OTHER';
  levelKey: string;
  levelLabel: string;
  levelShortLabel: string;
  levelOrder: number;
  /** Normalized section/line key: 'A', 'B', 'C'..., or 'NONE' if no group letter */
  sectionKey: string;
  sectionLabel: string;
  sectionShortLabel: string;
  groupLetter: string | null;
}

export interface ClassCollectionSummary {
  key: string;
  label: string;
  shortLabel: string;
  order: number;
  classes: ClassAnalytics[];
  totalClasses: number;
  totalStudents: number;
  totalGroups: number;
  stats: NumericSummaryStats;
  overallStats: NumericSummaryStats;
  termEvolution: Array<{
    termKey: string;
    label: string;
    shortLabel: string;
    mean: number | null;
    passRate: number | null;
    count: number;
  }>;
  keyCompetences: KeyCompetenceStat[];
  participationRate: number | null;
}

export interface CoverCrossFilters {
  /** Empty = all schools */
  schools: string[];
  /** Empty = all levels (e.g. '1_ESO', '2_ESO', '1_BAC') */
  levels: string[];
  /** Empty = all sections/lines (e.g. 'A', 'B', 'NONE') */
  sections: string[];
  /** Optional quick text filter on class name / subject / tutor / school */
  search?: string;
}

export interface FilteredAnalyticsSlice {
  isFiltered: boolean;
  filteredClasses: ClassAnalytics[];
  summary: ClassCollectionSummary;
  schools: SchoolAnalytics[];
  levels: ClassCollectionSummary[];
  sections: ClassCollectionSummary[];
}

export interface ClassAnalytics {
  book: ClassBook;
  school: string;
  courseMeta: ClassCourseMeta;
  activeStudentsCount: number;
  hiddenStudentsCount: number;
  groupsCount: number;
  selectedTermKey: string;
  selectedTabs: TabEntity[];
  stats: NumericSummaryStats;
  /** Course-wide overall stats across all evaluations (independent of selectedTermKey) */
  overallStats: NumericSummaryStats;
  termSummaries: ClassTermSummary[];
  lomloe: ClassLomloeAnalytics;
  instruments: InstrumentStat[];
  groupStats: ClassGroupStat[];
  participation: ParticipationAnalytics;
  attendance: AttendanceAnalytics;
  studentRows: ClassStudentRowSummary[];
  taggedStudentsCount: number;
}

export interface SchoolAnalytics {
  school: string;
  classes: ClassAnalytics[];
  levels: ClassCollectionSummary[];
  totalClasses: number;
  totalStudents: number;
  totalGroups: number;
  stats: NumericSummaryStats;
  overallStats: NumericSummaryStats;
  termEvolution: Array<{
    termKey: string;
    label: string;
    shortLabel: string;
    mean: number | null;
    passRate: number | null;
    count: number;
  }>;
  keyCompetences: KeyCompetenceStat[];
  participationRate: number | null;
}

export interface GlobalAnalytics {
  selectedTermKey: string;
  schoolFilter: string; // 'ALL' or school name
  availableSchools: string[];
  availableLevels: Array<{ key: string; label: string; shortLabel: string; order: number }>;
  availableSections: Array<{ key: string; label: string; shortLabel: string }>;
  availableTerms: TermOption[];
  schools: SchoolAnalytics[];
  levels: ClassCollectionSummary[];
  sections: ClassCollectionSummary[];
  classes: ClassAnalytics[];
  totalSchools: number;
  totalClasses: number;
  totalStudents: number;
  totalGroups: number;
  stats: NumericSummaryStats;
  overallStats: NumericSummaryStats;
  termEvolution: Array<{
    termKey: string;
    label: string;
    shortLabel: string;
    mean: number | null;
    passRate: number | null;
    count: number;
  }>;
  keyCompetences: KeyCompetenceStat[];
  participationRate: number | null;
}

export interface StudentRubricDetail {
  rubricTitle: string;
  criteria: Array<{
    criterionTitle: string;
    weight: number;
    selectedLevelTitle: string | null;
    selectedPercentage: number | null;
    selectedColor: string | null;
    note?: string;
  }>;
}

export interface StudentInstrumentEntry {
  id: string;
  kind: 'FOLDER' | 'COLUMN';
  tabId: string;
  tabTitle: string;
  title: string;
  color: string;
  columnType?: ColumnEntity['type'];
  date?: string;
  grade: number | null;
  normalizedGrade: number | null;
  classMean: number | null;
  decimals: number;
  maxValue: number;
  comment: string;
  isNP: boolean;
  isPrimaryEval: boolean;
  lomloeCriteriaCodes: string[];
  rubricDetail?: StudentRubricDetail;
  children?: StudentInstrumentEntry[];
}

export interface StudentReportData {
  book: ClassBook;
  school: string;
  student: StudentEntity;
  groupName: string | null;
  selectedTermKey: string;
  overallGrade: number | null;
  classMean: number | null;
  deltaVsClass: number | null;
  termEvolution: Array<{
    termKey: string;
    label: string;
    shortLabel: string;
    studentGrade: number | null;
    classMean: number | null;
  }>;
  keyCompetences: Array<{
    competence: LomloeKeyCompetenceDef;
    studentAvg: number | null;
    classAvg: number | null;
    evidenceCount: number;
  }>;
  specificCompetences: Array<{
    competence: LomloeSpecificCompetence;
    studentAvg: number | null;
    classAvg: number | null;
    evidenceCount: number;
  }>;
  criteria: Array<{
    criterion: LomloeCriterion;
    studentAvg: number | null;
    classAvg: number | null;
    evidenceCount: number;
  }>;
  instruments: StudentInstrumentEntry[];
  participation: {
    submissionRate: number | null;
    completedCount: number;
    expectedCount: number;
    npCount: number;
    dedicatedColumnTitle: string | null;
    dedicatedScore: number | null;
    dedicatedScaleMax: number | null;
  };
  attendance: {
    hasTracking: boolean;
    columnTitle: string | null;
    count: number | null;
    hasAttendanceTag: boolean;
  };
  textObservations: Array<{
    tabTitle: string;
    columnTitle: string;
    comment: string;
  }>;
}

const PREFERRED_SCHOOL_ORDER = ['Ribarroja', 'Manises'];

export function normalizeTextForMatch(raw?: string | null): string {
  return (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Extracts academic level (e.g. 1.º ESO, 2.º ESO, 1.º Bachillerato) and class group/line letter
 * (A, B, C...) from a class book title, avoiding false matches with school suffixes like "- M - Ed" or "- R - Ed".
 */
export function parseClassCourseMeta(bookName?: string | null): ClassCourseMeta {
  const raw = (bookName ?? '').trim();
  const norm = normalizeTextForMatch(raw);

  const extractGroupLetter = (tail: string): string | null => {
    const cleanTail = tail.trim();
    if (!cleanTail) return null;
    // Match optional separator (-, –, ·, /, space) followed by a single group letter A-H
    // Not followed by another letter (so "Ed" or "Manises" won't match)
    const m = /^(?:[-–·/,:\s]+)?(?:grupo\s+)?([a-h])(?:\b|[\s\-–·/,.)]|$)/i.exec(cleanTail);
    return m ? m[1].toUpperCase() : null;
  };

  const makeSection = (letter: string | null) =>
    letter
      ? {
          sectionKey: letter,
          sectionLabel: `Grupo ${letter}`,
          sectionShortLabel: letter,
          groupLetter: letter,
        }
      : {
          sectionKey: 'NONE',
          sectionLabel: 'Sin letra',
          sectionShortLabel: 'Único',
          groupLetter: null,
        };

  // 1. ESO (1º - 4º ESO)
  const esoMatch = /\b([1-4])(?:\.?[ºoaª°])?\s*(?:de\s*)?eso\b(.*)$/i.exec(norm);
  if (esoMatch) {
    const gradeNum = Number(esoMatch[1]);
    const letter = extractGroupLetter(esoMatch[2] ?? '');
    return {
      stage: 'ESO',
      levelKey: `${gradeNum}_ESO`,
      levelLabel: `${gradeNum}.º ESO`,
      levelShortLabel: `${gradeNum}º ESO`,
      levelOrder: 300 + gradeNum * 10,
      ...makeSection(letter),
    };
  }

  // 2. Bachillerato (1º - 2º BAC / BACH / BTO / BACHILLERATO)
  const bacMatch = /\b([1-2])(?:\.?[ºoaª°])?\s*(?:de\s*)?(?:bachillerato|bach|bac|bto)\b(.*)$/i.exec(
    norm
  );
  if (bacMatch) {
    const gradeNum = Number(bacMatch[1]);
    const letter = extractGroupLetter(bacMatch[2] ?? '');
    return {
      stage: 'BAC',
      levelKey: `${gradeNum}_BAC`,
      levelLabel: `${gradeNum}.º Bachillerato`,
      levelShortLabel: `${gradeNum}º BAC`,
      levelOrder: 400 + gradeNum * 10,
      ...makeSection(letter),
    };
  }

  // 3. Primaria (1º - 6º Primaria / EP)
  const priMatch = /\b([1-6])(?:\.?[ºoaª°])?\s*(?:de\s*)?(?:primaria|ep)\b(.*)$/i.exec(norm);
  if (priMatch) {
    const gradeNum = Number(priMatch[1]);
    const letter = extractGroupLetter(priMatch[2] ?? '');
    return {
      stage: 'PRI',
      levelKey: `${gradeNum}_PRI`,
      levelLabel: `${gradeNum}.º Primaria`,
      levelShortLabel: `${gradeNum}º PRI`,
      levelOrder: 200 + gradeNum * 10,
      ...makeSection(letter),
    };
  }

  // 4. Infantil (3-5 años / 1º-3º Infantil / EI)
  const infMatch = /\b([1-5])(?:\.?[ºoaª°])?\s*(?:anos\s*)?(?:de\s*)?(?:infantil|ei)\b(.*)$/i.exec(
    norm
  );
  if (infMatch) {
    const gradeNum = Number(infMatch[1]);
    const letter = extractGroupLetter(infMatch[2] ?? '');
    return {
      stage: 'INF',
      levelKey: `${gradeNum}_INF`,
      levelLabel: `${gradeNum}.º Infantil`,
      levelShortLabel: `${gradeNum}º INF`,
      levelOrder: 100 + gradeNum * 10,
      ...makeSection(letter),
    };
  }

  // 5. FP / Ciclos
  const fpMatch = /\b([1-2])(?:\.?[ºoaª°])?\s*(?:fp|cfgm|cfgs|fpb|ciclo)\b(.*)$/i.exec(norm);
  if (fpMatch) {
    const gradeNum = Number(fpMatch[1]);
    const letter = extractGroupLetter(fpMatch[2] ?? '');
    return {
      stage: 'FP',
      levelKey: `${gradeNum}_FP`,
      levelLabel: `${gradeNum}.º FP`,
      levelShortLabel: `${gradeNum}º FP`,
      levelOrder: 500 + gradeNum * 10,
      ...makeSection(letter),
    };
  }

  // Fallback: detect standalone trailing letter A-H if present
  const fallbackLetterMatch = /(?:\s|[-–·/])([a-h])$/i.exec(norm);
  const fallbackLetter = fallbackLetterMatch ? fallbackLetterMatch[1].toUpperCase() : null;
  return {
    stage: 'OTHER',
    levelKey: 'OTHER',
    levelLabel: 'Otros niveles',
    levelShortLabel: 'Otros',
    levelOrder: 900,
    ...makeSection(fallbackLetter),
  };
}

export function normalizeTermMeta(tabTitle: string): TermOption {
  const norm = normalizeTextForMatch(tabTitle);
  if (/^1[aªº°.]*\s*(eval|trim)/i.test(norm) || /^primer[ao]?\s*(eval|trim)/i.test(norm)) {
    return { key: 'TERM_1', label: '1.ª Evaluación', shortLabel: '1ª Ev.', order: 1 };
  }
  if (/^2[aªº°.]*\s*(eval|trim)/i.test(norm) || /^segund[ao]?\s*(eval|trim)/i.test(norm)) {
    return { key: 'TERM_2', label: '2.ª Evaluación', shortLabel: '2ª Ev.', order: 2 };
  }
  if (/^3[aªº°.]*\s*(eval|trim)/i.test(norm) || /^tercer[ao]?\s*(eval|trim)/i.test(norm)) {
    return { key: 'TERM_3', label: '3.ª Evaluación', shortLabel: '3ª Ev.', order: 3 };
  }
  if (/(eval.*final|final|ordinaria|resumen\s*anual)/i.test(norm)) {
    return { key: 'TERM_FINAL', label: 'Evaluación Final', shortLabel: 'Final', order: 4 };
  }
  const clean = tabTitle.trim() || 'Pestaña';
  return {
    key: `CUSTOM::${norm || 'tab'}`,
    label: clean,
    shortLabel: clean.length > 10 ? `${clean.slice(0, 9)}…` : clean,
    order: 20,
  };
}

export function discoverTermOptions(classes: ClassBook[]): TermOption[] {
  const map = new Map<string, TermOption>();
  for (const cls of classes) {
    if (cls.isTemplate) continue;
    for (const tab of cls.tabs ?? []) {
      const meta = normalizeTermMeta(tab.title);
      if (!map.has(meta.key)) {
        map.set(meta.key, meta);
      }
    }
  }
  const sorted = [...map.values()].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.label.localeCompare(b.label, 'es');
  });
  return [
    { key: 'ALL', label: 'Todo el curso', shortLabel: 'Curso', order: 0 },
    ...sorted,
  ];
}

export function getBookSchoolLabel(book: Pick<ClassBook, 'school'>): string {
  return book.school?.trim() || 'Sin centro';
}

export function sortSchoolNames(schools: string[]): string[] {
  return [...schools].sort((a, b) => {
    const ia = PREFERRED_SCHOOL_ORDER.indexOf(a);
    const ib = PREFERRED_SCHOOL_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    if (a === 'Sin centro') return 1;
    if (b === 'Sin centro') return -1;
    return a.localeCompare(b, 'es');
  });
}

export function emptyDistribution(): GradeDistribution {
  return {
    insuficiente: 0,
    suficiente: 0,
    bien: 0,
    notable: 0,
    sobresaliente: 0,
    total: 0,
  };
}

export function computeNumericSummaryStats(
  values: number[],
  passThreshold = 5
): NumericSummaryStats {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const distribution = emptyDistribution();
  if (valid.length === 0) {
    return {
      count: 0,
      mean: null,
      median: null,
      min: null,
      max: null,
      stdDev: null,
      passCount: 0,
      failCount: 0,
      passRate: null,
      distribution,
    };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = sum / sorted.length;
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const variance =
    sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / sorted.length;
  const stdDev = Math.sqrt(variance);

  let passCount = 0;
  let failCount = 0;

  for (const v of sorted) {
    if (v >= passThreshold) passCount += 1;
    else failCount += 1;

    if (v < passThreshold) {
      distribution.insuficiente += 1;
    } else if (v < Math.max(passThreshold + 1, 6)) {
      distribution.suficiente += 1;
    } else if (v < 7) {
      distribution.bien += 1;
    } else if (v < 9) {
      distribution.notable += 1;
    } else {
      distribution.sobresaliente += 1;
    }
  }
  distribution.total = sorted.length;

  return {
    count: sorted.length,
    mean: roundTo(mean, 2),
    median: roundTo(median, 2),
    min: roundTo(min, 2),
    max: roundTo(max, 2),
    stdDev: roundTo(stdDev, 2),
    passCount,
    failCount,
    passRate: roundTo((passCount / sorted.length) * 100, 1),
    distribution,
  };
}

function isNPCell(comment?: string, grade?: number | null): boolean {
  const clean = (comment ?? '').trim();
  return /^np\b/i.test(clean) && (grade === 0 || grade === null || grade === undefined);
}

function isParticipationColumn(col: ColumnEntity): boolean {
  if (col.type === 'TEXT') return false;
  const norm = normalizeTextForMatch(col.title);
  if (/(participa|actitud|convivencia|intervenci|interes|esfuerzo|positivos)/i.test(norm)) {
    return true;
  }
  return col.editorMode === 'COUNTER_POS' || col.editorMode === 'QUICK_COUNTER';
}

function isAttendanceColumn(col: ColumnEntity): boolean {
  if (col.type === 'TEXT') return false;
  const norm = normalizeTextForMatch(col.title);
  return /(falta|ausenc|asistenc|retraso)/i.test(norm);
}

/**
 * Picks the most representative final/evaluation grade column in a tab.
 * Prefers top-level AVERAGE columns with evaluation-like titles ("Nota Ev.", "Final", "Media"),
 * then any top-level AVERAGE column (rightmost), then any AVERAGE column.
 */
export function resolveTabPrimaryGradeColumn(
  tab: TabEntity,
  book: ClassBook
): ColumnEntity | null {
  const activeStudents = book.students.filter((s) => !s.isHidden);
  const avgCols = (tab.columns ?? []).filter((c) => c.type === 'AVERAGE');
  if (avgCols.length === 0) return null;

  const hasAnyGrade = (col: ColumnEntity) =>
    activeStudents.some((st) => {
      const g = book.cells[cellKey(st.id, col.id)]?.grade;
      return g !== null && g !== undefined && Number.isFinite(g);
    });

  const scoreCandidate = (col: ColumnEntity): number => {
    const norm = normalizeTextForMatch(col.title);
    let score = 0;
    if (!col.folderId) score += 100;
    if (/(nota\s*(ev|eval|final|trim)?|evaluaci|calificaci|final|media\s*ev)/i.test(norm)) {
      score += 50;
    } else if (/media/i.test(norm)) {
      score += 25;
    }
    if (hasAnyGrade(col)) score += 40;
    score += Math.min(20, col.orderIndex * 0.25);
    return score;
  };

  const sorted = [...avgCols].sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
  return sorted[0] ?? null;
}

/**
 * Computes a student's representative grade (0..10 scale) for a specific tab.
 * Uses the tab's primary AVERAGE column when graded, or falls back to averaging
 * top-level folders and standalone gradable columns.
 */
export function getStudentTabGrade(
  studentId: string,
  tab: TabEntity,
  book: ClassBook,
  primaryCol?: ColumnEntity | null
): number | null {
  const col = primaryCol !== undefined ? primaryCol : resolveTabPrimaryGradeColumn(tab, book);
  if (col) {
    const cell = book.cells[cellKey(studentId, col.id)];
    const norm = normalizeGradeTo10(cell?.grade, col);
    if (norm !== null) return roundTo(norm, 2);
  }

  // Fallback: average top-level folders + standalone non-text, non-attendance columns
  const vals: number[] = [];
  const topFolders = (tab.folders ?? []).filter((f) => !f.parentFolderId);
  for (const folder of topFolders) {
    const childCols = (tab.columns ?? []).filter((c) => c.folderId === folder.id);
    const val = computeFolderSummary(folder, childCols, studentId, book);
    if (val !== null && Number.isFinite(val)) {
      const firstGradable = childCols.find((c) => c.type !== 'TEXT');
      const norm = firstGradable ? normalizeGradeTo10(val, firstGradable) : val;
      if (norm !== null) vals.push(norm);
    }
  }
  const standaloneCols = (tab.columns ?? []).filter(
    (c) => !c.folderId && c.type !== 'TEXT' && c.id !== col?.id && !isAttendanceColumn(c)
  );
  for (const c of standaloneCols) {
    const cell = book.cells[cellKey(studentId, c.id)];
    const norm = normalizeGradeTo10(cell?.grade, c);
    if (norm !== null) vals.push(norm);
  }

  if (vals.length === 0) return null;
  return roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2);
}

function getKeyCompetencesCatalog(workspace: GradebookWorkspace): LomloeKeyCompetenceDef[] {
  return workspace.lomloeKeyCompetences && workspace.lomloeKeyCompetences.length > 0
    ? [...workspace.lomloeKeyCompetences].sort((a, b) => a.number - b.number)
    : DEFAULT_LOMLOE_KEY_COMPETENCES;
}

function getCurriculaCatalog(workspace: GradebookWorkspace): LomloeCurriculum[] {
  return workspace.lomloeCurricula && workspace.lomloeCurricula.length > 0
    ? workspace.lomloeCurricula
    : DEFAULT_LOMLOE_RELIGION_CURRICULA;
}

function getSelectedTabsForBook(book: ClassBook, termKey: string): TabEntity[] {
  const tabs = [...(book.tabs ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
  if (termKey === 'ALL') return tabs;
  return tabs.filter((t) => normalizeTermMeta(t.title).key === termKey);
}

function buildFolderInstrumentTree(
  folder: FolderEntity,
  tab: TabEntity,
  book: ClassBook,
  activeStudents: StudentEntity[],
  curriculum: LomloeCurriculum | null,
  kcCatalog: LomloeKeyCompetenceDef[],
  primaryColId: string | null,
  visited = new Set<string>()
): InstrumentStat {
  const nextVisited = new Set(visited);
  nextVisited.add(folder.id);
  const directCols = (tab.columns ?? [])
    .filter((c) => c.folderId === folder.id)
    .sort((a, b) => a.orderIndex - b.orderIndex);
  const directSubFolders = (tab.folders ?? [])
    .filter((f) => f.parentFolderId === folder.id && !nextVisited.has(f.id))
    .sort((a, b) => a.orderIndex - b.orderIndex);

  const folderGrades: number[] = [];
  for (const st of activeStudents) {
    const val = computeFolderSummary(folder, directCols, st.id, book);
    if (val !== null && Number.isFinite(val)) {
      const firstGradable =
        folder.summaryMode === 'BASE_MODULATOR'
          ? null
          : directCols.find((c) => c.type !== 'TEXT') ?? null;
      const norm = firstGradable ? normalizeGradeTo10(val, firstGradable) : val;
      if (norm !== null) folderGrades.push(norm);
    }
  }

  const children: InstrumentStat[] = [];
  for (const sf of directSubFolders) {
    children.push(
      buildFolderInstrumentTree(
        sf,
        tab,
        book,
        activeStudents,
        curriculum,
        kcCatalog,
        primaryColId,
        nextVisited
      )
    );
  }
  for (const col of directCols) {
    if (col.type === 'TEXT') continue;
    const colGrades: number[] = [];
    for (const st of activeStudents) {
      const cell = book.cells[cellKey(st.id, col.id)];
      const norm = normalizeGradeTo10(cell?.grade, col);
      if (norm !== null) colGrades.push(norm);
    }
    const lomloeSummary = resolveColumnLomloeSummary(col, curriculum, kcCatalog);
    children.push({
      id: col.id,
      kind: 'COLUMN',
      tabId: tab.id,
      tabTitle: tab.title,
      tabTermKey: normalizeTermMeta(tab.title).key,
      title: col.title,
      color: col.color,
      columnType: col.type,
      date: col.date,
      isPrimaryEval: col.id === primaryColId,
      stats: computeNumericSummaryStats(colGrades, book.passThreshold ?? 5),
      lomloeCriteriaCodes: lomloeSummary.criteriaCodes,
    });
  }

  const criteriaSet = new Set<string>();
  const folderLomloeSummary = resolveColumnLomloeSummary(folder, curriculum, kcCatalog);
  for (const code of folderLomloeSummary.criteriaCodes) criteriaSet.add(code);
  for (const ch of children) {
    for (const code of ch.lomloeCriteriaCodes) criteriaSet.add(code);
  }

  return {
    id: folder.id,
    kind: 'FOLDER',
    tabId: tab.id,
    tabTitle: tab.title,
    tabTermKey: normalizeTermMeta(tab.title).key,
    title: folder.title,
    color: folder.color,
    isPrimaryEval: false,
    stats: computeNumericSummaryStats(folderGrades, book.passThreshold ?? 5),
    lomloeCriteriaCodes: [...criteriaSet].sort(compareLomloeCodes),
    children,
  };
}

export function computeClassAnalytics(
  book: ClassBook,
  workspace: GradebookWorkspace,
  termKey = 'ALL'
): ClassAnalytics {
  const kcCatalog = getKeyCompetencesCatalog(workspace);
  const curricula = getCurriculaCatalog(workspace);
  const curriculum = resolveBookCurriculum(book, curricula);
  const activeStudents = book.students.filter((s) => !s.isHidden);
  const hiddenStudentsCount = book.students.length - activeStudents.length;
  const passThreshold = book.passThreshold ?? 5;

  const allTabs = [...(book.tabs ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
  const selectedTabs = getSelectedTabsForBook(book, termKey);

  // Per-term summaries (always across all tabs so trend / comparison is available)
  const termSummaries: ClassTermSummary[] = [];
  const primaryColByTabId = new Map<string, ColumnEntity | null>();
  const studentGradesByTabId = new Map<string, Map<string, number | null>>();

  for (const tab of allTabs) {
    const primaryCol = resolveTabPrimaryGradeColumn(tab, book);
    primaryColByTabId.set(tab.id, primaryCol);
    const meta = normalizeTermMeta(tab.title);
    const stMap = new Map<string, number | null>();
    const vals: number[] = [];
    for (const st of activeStudents) {
      const g = getStudentTabGrade(st.id, tab, book, primaryCol);
      stMap.set(st.id, g);
      if (g !== null) vals.push(g);
    }
    studentGradesByTabId.set(tab.id, stMap);
    termSummaries.push({
      termKey: meta.key,
      label: meta.label,
      shortLabel: meta.shortLabel,
      tabId: tab.id,
      tabTitle: tab.title,
      primaryColumnId: primaryCol?.id ?? null,
      primaryColumnTitle: primaryCol?.title ?? null,
      stats: computeNumericSummaryStats(vals, passThreshold),
    });
  }

  // Resolve each student's course-wide overall grade (always computed)
  const studentCourseOverallGrade = new Map<string, number | null>();
  const finalSummary = termSummaries.find(
    (t) => t.termKey === 'TERM_FINAL' && t.stats.count > 0
  );
  const nonFinalTabs = allTabs.filter((t) => normalizeTermMeta(t.title).key !== 'TERM_FINAL');
  const overallSourceTabs = nonFinalTabs.length > 0 ? nonFinalTabs : allTabs;

  for (const st of activeStudents) {
    if (finalSummary) {
      const fg = studentGradesByTabId.get(finalSummary.tabId)?.get(st.id) ?? null;
      if (fg !== null) {
        studentCourseOverallGrade.set(st.id, fg);
        continue;
      }
    }
    const vals: number[] = [];
    for (const tab of overallSourceTabs) {
      const g = studentGradesByTabId.get(tab.id)?.get(st.id) ?? null;
      if (g !== null) vals.push(g);
    }
    studentCourseOverallGrade.set(
      st.id,
      vals.length > 0 ? roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2) : null
    );
  }

  // Resolve each student's grade for the selected termKey
  const studentOverallGrade = new Map<string, number | null>();
  if (termKey === 'ALL') {
    for (const st of activeStudents) {
      studentOverallGrade.set(st.id, studentCourseOverallGrade.get(st.id) ?? null);
    }
  } else {
    for (const st of activeStudents) {
      const vals: number[] = [];
      for (const tab of selectedTabs) {
        const g = studentGradesByTabId.get(tab.id)?.get(st.id) ?? null;
        if (g !== null) vals.push(g);
      }
      studentOverallGrade.set(
        st.id,
        vals.length > 0 ? roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2) : null
      );
    }
  }

  const mainGrades = activeStudents
    .map((s) => studentOverallGrade.get(s.id) ?? null)
    .filter((v): v is number => v !== null);
  const stats = computeNumericSummaryStats(mainGrades, passThreshold);

  const courseOverallGrades = activeStudents
    .map((s) => studentCourseOverallGrade.get(s.id) ?? null)
    .filter((v): v is number => v !== null);
  const overallStats = computeNumericSummaryStats(courseOverallGrades, passThreshold);

  // LOMLOE analytics across selectedTabs
  const kcAcc = new Map<string, number[]>();
  const ceAcc = new Map<string, number[]>();
  const crAcc = new Map<string, number[]>();
  const kcColumnCounts = new Map<string, number>();

  for (const tab of selectedTabs) {
    for (const col of tab.columns ?? []) {
      if (!col.lomloeCriteriaIds?.length) continue;
      const summary = resolveColumnLomloeSummary(col, curriculum, kcCatalog);
      for (const kc of summary.keyCompetences) {
        kcColumnCounts.set(kc.id, (kcColumnCounts.get(kc.id) ?? 0) + 1);
      }
    }
    for (const folder of tab.folders ?? []) {
      if (!folder.lomloeCriteriaIds?.length) continue;
      const summary = resolveColumnLomloeSummary(folder, curriculum, kcCatalog);
      for (const kc of summary.keyCompetences) {
        kcColumnCounts.set(kc.id, (kcColumnCounts.get(kc.id) ?? 0) + 1);
      }
    }
  }

  const studentLomloeMap = new Map<
    string,
    { overallAvg: number | null; byKc: Record<string, number | null> }
  >();

  for (const st of activeStudents) {
    const stLomloe = computeStudentLomloeStats(
      st.id,
      selectedTabs,
      book.cells,
      curriculum,
      kcCatalog
    );
    const kcAvgs: Record<string, number | null> = {};
    const studentKcVals: number[] = [];

    for (const kc of kcCatalog) {
      const entry = stLomloe.byKeyCompetence[kc.id];
      const val = entry?.avg ?? null;
      kcAvgs[kc.id] = val !== null ? roundTo(val, 2) : null;
      if (val !== null) {
        studentKcVals.push(val);
        const arr = kcAcc.get(kc.id) ?? [];
        arr.push(val);
        kcAcc.set(kc.id, arr);
      }
    }

    for (const [ceId, entry] of Object.entries(stLomloe.bySpecificCompetence)) {
      if (entry.avg !== null) {
        const arr = ceAcc.get(ceId) ?? [];
        arr.push(entry.avg);
        ceAcc.set(ceId, arr);
      }
    }

    for (const [crId, entry] of Object.entries(stLomloe.byCriterion)) {
      if (entry.avg !== null) {
        const arr = crAcc.get(crId) ?? [];
        arr.push(entry.avg);
        crAcc.set(crId, arr);
      }
    }

    studentLomloeMap.set(st.id, {
      overallAvg:
        studentKcVals.length > 0
          ? roundTo(studentKcVals.reduce((a, b) => a + b, 0) / studentKcVals.length, 2)
          : null,
      byKc: kcAvgs,
    });
  }

  const keyCompetences: KeyCompetenceStat[] = kcCatalog.map((kc) => {
    const vals = kcAcc.get(kc.id) ?? [];
    return {
      competence: kc,
      avg: vals.length > 0 ? roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2) : null,
      evaluatedStudents: vals.length,
      totalStudents: activeStudents.length,
      columnCount: kcColumnCounts.get(kc.id) ?? 0,
    };
  });

  const specificCompetences: SpecificCompetenceStat[] = (
    curriculum?.specificCompetences ?? []
  )
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((ce) => {
      const vals = ceAcc.get(ce.id) ?? [];
      return {
        competence: ce,
        avg: vals.length > 0 ? roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2) : null,
        evaluatedStudents: vals.length,
      };
    });

  const criteria: CriterionStat[] = (curriculum?.criteria ?? [])
    .slice()
    .sort((a, b) => compareLomloeCodes(a.code, b.code))
    .map((cr) => {
      const vals = crAcc.get(cr.id) ?? [];
      return {
        criterion: cr,
        avg: vals.length > 0 ? roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2) : null,
        evaluatedStudents: vals.length,
      };
    });

  const lomloe: ClassLomloeAnalytics = {
    curriculum,
    keyCompetences,
    specificCompetences,
    criteria,
    hasData: keyCompetences.some((k) => k.avg !== null),
  };

  // Instruments (top-level folders & standalone gradable columns in selectedTabs)
  const instruments: InstrumentStat[] = [];
  for (const tab of selectedTabs) {
    const primaryId = primaryColByTabId.get(tab.id)?.id ?? null;
    const topFolders = (tab.folders ?? [])
      .filter((f) => !f.parentFolderId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const standaloneCols = (tab.columns ?? [])
      .filter((c) => !c.folderId && c.type !== 'TEXT')
      .sort((a, b) => a.orderIndex - b.orderIndex);

    for (const folder of topFolders) {
      instruments.push(
        buildFolderInstrumentTree(
          folder,
          tab,
          book,
          activeStudents,
          curriculum,
          kcCatalog,
          primaryId
        )
      );
    }

    for (const col of standaloneCols) {
      const colGrades: number[] = [];
      for (const st of activeStudents) {
        const cell = book.cells[cellKey(st.id, col.id)];
        const norm = normalizeGradeTo10(cell?.grade, col);
        if (norm !== null) colGrades.push(norm);
      }
      const lomloeSummary = resolveColumnLomloeSummary(col, curriculum, kcCatalog);
      instruments.push({
        id: col.id,
        kind: 'COLUMN',
        tabId: tab.id,
        tabTitle: tab.title,
        tabTermKey: normalizeTermMeta(tab.title).key,
        title: col.title,
        color: col.color,
        columnType: col.type,
        date: col.date,
        isPrimaryEval: col.id === primaryId,
        stats: computeNumericSummaryStats(colGrades, passThreshold),
        lomloeCriteriaCodes: lomloeSummary.criteriaCodes,
      });
    }
  }

  // Participation & Attendance across selectedTabs
  const activeLeafCols: ColumnEntity[] = [];
  let dedicatedParticipationCol: ColumnEntity | null = null;
  let dedicatedAttendanceCol: ColumnEntity | null = null;

  for (const tab of selectedTabs) {
    for (const col of tab.columns ?? []) {
      if (col.type === 'TEXT') continue;
      if (!dedicatedAttendanceCol && isAttendanceColumn(col)) {
        dedicatedAttendanceCol = col;
        continue;
      }
      if (!dedicatedParticipationCol && isParticipationColumn(col)) {
        dedicatedParticipationCol = col;
      }
      if (col.type !== 'AVERAGE' && !isAttendanceColumn(col)) {
        const hasAnyStudentData = activeStudents.some((st) => {
          const cell = book.cells[cellKey(st.id, col.id)];
          return (
            (cell?.grade !== null && cell?.grade !== undefined && Number.isFinite(cell.grade)) ||
            Boolean(cell?.comment?.trim())
          );
        });
        if (hasAnyStudentData) activeLeafCols.push(col);
      }
    }
  }

  let completedEntries = 0;
  let expectedEntries = 0;
  let npCount = 0;
  const dedicatedPartVals: number[] = [];
  const attendanceVals: number[] = [];
  let studentsWithAttendanceTag = 0;

  const studentRows: ClassStudentRowSummary[] = activeStudents.map((st) => {
    const groupName = getStudentActiveGroup(st, book) ?? null;
    if (hasCatalogTag(st.tags, 'ASISTENCIA')) {
      studentsWithAttendanceTag += 1;
    }

    let stCompleted = 0;
    let stExpected = 0;
    let stNP = 0;
    for (const col of activeLeafCols) {
      stExpected += 1;
      const cell = book.cells[cellKey(st.id, col.id)];
      if (isNPCell(cell?.comment, cell?.grade)) {
        stNP += 1;
      } else if (
        cell?.grade !== null &&
        cell?.grade !== undefined &&
        Number.isFinite(cell.grade)
      ) {
        stCompleted += 1;
      }
    }
    completedEntries += stCompleted;
    expectedEntries += stExpected;
    npCount += stNP;

    let participationScore: number | null = null;
    if (dedicatedParticipationCol) {
      const pCell = book.cells[cellKey(st.id, dedicatedParticipationCol.id)];
      if (pCell?.grade !== null && pCell?.grade !== undefined && Number.isFinite(pCell.grade)) {
        participationScore = pCell.grade;
        dedicatedPartVals.push(pCell.grade);
      }
    }

    let absenceCount: number | null = null;
    if (dedicatedAttendanceCol) {
      const aCell = book.cells[cellKey(st.id, dedicatedAttendanceCol.id)];
      if (aCell?.grade !== null && aCell?.grade !== undefined && Number.isFinite(aCell.grade)) {
        absenceCount = aCell.grade;
        attendanceVals.push(aCell.grade);
      }
    }

    let commentsCount = 0;
    for (const tab of selectedTabs) {
      for (const col of tab.columns ?? []) {
        if (book.cells[cellKey(st.id, col.id)]?.comment?.trim()) {
          commentsCount += 1;
        }
      }
    }

    const termGrades: Record<string, number | null> = {};
    for (const ts of termSummaries) {
      termGrades[ts.termKey] = studentGradesByTabId.get(ts.tabId)?.get(st.id) ?? null;
    }

    const stLomloe = studentLomloeMap.get(st.id);

    return {
      student: st,
      groupName,
      grade: studentOverallGrade.get(st.id) ?? null,
      overallGrade: studentCourseOverallGrade.get(st.id) ?? null,
      termGrades,
      submissionRate: stExpected > 0 ? roundTo((stCompleted / stExpected) * 100, 1) : null,
      npCount: stNP,
      participationScore,
      absenceCount,
      lomloeAvg: stLomloe?.overallAvg ?? null,
      keyCompetenceAvgs: stLomloe?.byKc ?? {},
      commentsCount,
    };
  });

  const participation: ParticipationAnalytics = {
    submissionRate:
      expectedEntries > 0 ? roundTo((completedEntries / expectedEntries) * 100, 1) : null,
    completedEntries,
    expectedEntries,
    npCount,
    dedicatedColumnTitle: dedicatedParticipationCol?.title ?? null,
    dedicatedColumnMean:
      dedicatedPartVals.length > 0
        ? roundTo(
            dedicatedPartVals.reduce((a, b) => a + b, 0) / dedicatedPartVals.length,
            2
          )
        : null,
    dedicatedColumnScaleMax: dedicatedParticipationCol?.maxValue ?? null,
  };

  const attendance: AttendanceAnalytics = {
    hasTracking: Boolean(dedicatedAttendanceCol),
    columnTitle: dedicatedAttendanceCol?.title ?? null,
    totalRecorded: attendanceVals.reduce((a, b) => a + b, 0),
    avgPerStudent:
      attendanceVals.length > 0
        ? roundTo(attendanceVals.reduce((a, b) => a + b, 0) / attendanceVals.length, 2)
        : null,
    studentsWithAttendanceTag,
  };

  // Subgroup stats
  const effectiveGroups = getEffectiveBookGroups(book);
  const groupStats: ClassGroupStat[] = [];
  for (const grp of effectiveGroups) {
    const members = studentRows.filter((r) => r.groupName === grp.name);
    if (members.length === 0) continue;
    const grpGrades = members
      .map((m) => m.grade)
      .filter((v): v is number => v !== null);
    groupStats.push({
      name: grp.name,
      color: grp.color,
      studentCount: members.length,
      stats: computeNumericSummaryStats(grpGrades, passThreshold),
    });
  }

  const taggedStudentsCount = activeStudents.filter((s) => (s.tags?.length ?? 0) > 0).length;

  return {
    book,
    school: getBookSchoolLabel(book),
    courseMeta: parseClassCourseMeta(book.name),
    activeStudentsCount: activeStudents.length,
    hiddenStudentsCount,
    groupsCount: groupStats.length,
    selectedTermKey: termKey,
    selectedTabs,
    stats,
    overallStats,
    termSummaries,
    lomloe,
    instruments,
    groupStats,
    participation,
    attendance,
    studentRows,
    taggedStudentsCount,
  };
}

function aggregateKeyCompetences(
  classes: ClassAnalytics[],
  kcCatalog: LomloeKeyCompetenceDef[]
): KeyCompetenceStat[] {
  return kcCatalog.map((kc) => {
    let weightedSum = 0;
    let evalStudents = 0;
    let totalStudents = 0;
    let columnCount = 0;

    for (const cls of classes) {
      totalStudents += cls.activeStudentsCount;
      const entry = cls.lomloe.keyCompetences.find((k) => k.competence.id === kc.id);
      if (entry) {
        columnCount += entry.columnCount;
        if (entry.avg !== null && entry.evaluatedStudents > 0) {
          weightedSum += entry.avg * entry.evaluatedStudents;
          evalStudents += entry.evaluatedStudents;
        }
      }
    }

    return {
      competence: kc,
      avg: evalStudents > 0 ? roundTo(weightedSum / evalStudents, 2) : null,
      evaluatedStudents: evalStudents,
      totalStudents,
      columnCount,
    };
  });
}

function aggregateTermEvolution(
  classes: ClassAnalytics[],
  availableTerms: TermOption[]
): Array<{
  termKey: string;
  label: string;
  shortLabel: string;
  mean: number | null;
  passRate: number | null;
  count: number;
}> {
  const concreteTerms = availableTerms.filter((t) => t.key !== 'ALL');
  return concreteTerms.map((term) => {
    const allGrades: number[] = [];
    let passed = 0;
    for (const cls of classes) {
      const ts = cls.termSummaries.find((s) => s.termKey === term.key);
      if (!ts) continue;
      for (const row of cls.studentRows) {
        const g = row.termGrades[term.key];
        if (g !== null && g !== undefined && Number.isFinite(g)) {
          allGrades.push(g);
          if (g >= (cls.book.passThreshold ?? 5)) passed += 1;
        }
      }
    }
    return {
      termKey: term.key,
      label: term.label,
      shortLabel: term.shortLabel,
      mean:
        allGrades.length > 0
          ? roundTo(allGrades.reduce((a, b) => a + b, 0) / allGrades.length, 2)
          : null,
      passRate:
        allGrades.length > 0 ? roundTo((passed / allGrades.length) * 100, 1) : null,
      count: allGrades.length,
    };
  });
}

function aggregateClassesGrades(
  classes: ClassAnalytics[],
  useOverall = false
): NumericSummaryStats {
  const allGrades: number[] = [];
  for (const cls of classes) {
    for (const row of cls.studentRows) {
      const g = useOverall ? row.overallGrade : row.grade;
      if (g !== null) allGrades.push(g);
    }
  }
  const threshold = classes[0]?.book.passThreshold ?? 5;
  return computeNumericSummaryStats(allGrades, threshold);
}

function aggregateParticipationRate(classes: ClassAnalytics[]): number | null {
  let completed = 0;
  let expected = 0;
  for (const cls of classes) {
    completed += cls.participation.completedEntries;
    expected += cls.participation.expectedEntries;
  }
  return expected > 0 ? roundTo((completed / expected) * 100, 1) : null;
}

export function summarizeClassCollection(
  key: string,
  label: string,
  shortLabel: string,
  order: number,
  classes: ClassAnalytics[],
  availableTerms: TermOption[],
  kcCatalog: LomloeKeyCompetenceDef[]
): ClassCollectionSummary {
  return {
    key,
    label,
    shortLabel,
    order,
    classes,
    totalClasses: classes.length,
    totalStudents: classes.reduce((sum, c) => sum + c.activeStudentsCount, 0),
    totalGroups: classes.reduce((sum, c) => sum + c.groupsCount, 0),
    stats: aggregateClassesGrades(classes),
    overallStats: aggregateClassesGrades(classes, true),
    termEvolution: aggregateTermEvolution(classes, availableTerms),
    keyCompetences: aggregateKeyCompetences(classes, kcCatalog),
    participationRate: aggregateParticipationRate(classes),
  };
}

export function groupClassesByLevel(
  classes: ClassAnalytics[],
  availableTerms: TermOption[],
  kcCatalog: LomloeKeyCompetenceDef[]
): ClassCollectionSummary[] {
  const byLevel = new Map<
    string,
    { label: string; shortLabel: string; order: number; list: ClassAnalytics[] }
  >();
  for (const ca of classes) {
    const meta = ca.courseMeta;
    const existing = byLevel.get(meta.levelKey);
    if (existing) {
      existing.list.push(ca);
    } else {
      byLevel.set(meta.levelKey, {
        label: meta.levelLabel,
        shortLabel: meta.levelShortLabel,
        order: meta.levelOrder,
        list: [ca],
      });
    }
  }
  return [...byLevel.entries()]
    .sort((a, b) => a[1].order - b[1].order || a[1].label.localeCompare(b[1].label, 'es'))
    .map(([key, info]) =>
      summarizeClassCollection(
        key,
        info.label,
        info.shortLabel,
        info.order,
        info.list,
        availableTerms,
        kcCatalog
      )
    );
}

export function groupClassesBySection(
  classes: ClassAnalytics[],
  availableTerms: TermOption[],
  kcCatalog: LomloeKeyCompetenceDef[]
): ClassCollectionSummary[] {
  const bySection = new Map<
    string,
    { label: string; shortLabel: string; order: number; list: ClassAnalytics[] }
  >();
  for (const ca of classes) {
    const meta = ca.courseMeta;
    const order =
      meta.sectionKey === 'NONE' ? 999 : meta.sectionKey.charCodeAt(0) - 64;
    const existing = bySection.get(meta.sectionKey);
    if (existing) {
      existing.list.push(ca);
    } else {
      bySection.set(meta.sectionKey, {
        label: meta.sectionLabel,
        shortLabel: meta.sectionShortLabel,
        order,
        list: [ca],
      });
    }
  }
  return [...bySection.entries()]
    .sort((a, b) => a[1].order - b[1].order || a[1].label.localeCompare(b[1].label, 'es'))
    .map(([key, info]) =>
      summarizeClassCollection(
        key,
        info.label,
        info.shortLabel,
        info.order,
        info.list,
        availableTerms,
        kcCatalog
      )
    );
}

export function groupClassesBySchool(
  classes: ClassAnalytics[],
  availableTerms: TermOption[],
  kcCatalog: LomloeKeyCompetenceDef[]
): SchoolAnalytics[] {
  const bySchool = new Map<string, ClassAnalytics[]>();
  for (const ca of classes) {
    const arr = bySchool.get(ca.school) ?? [];
    arr.push(ca);
    bySchool.set(ca.school, arr);
  }
  const orderedSchools = sortSchoolNames([...bySchool.keys()]);
  return orderedSchools.map((school) => {
    const list = bySchool.get(school) ?? [];
    return {
      school,
      classes: list,
      levels: groupClassesByLevel(list, availableTerms, kcCatalog),
      totalClasses: list.length,
      totalStudents: list.reduce((sum, c) => sum + c.activeStudentsCount, 0),
      totalGroups: list.reduce((sum, c) => sum + c.groupsCount, 0),
      stats: aggregateClassesGrades(list),
      overallStats: aggregateClassesGrades(list, true),
      termEvolution: aggregateTermEvolution(list, availableTerms),
      keyCompetences: aggregateKeyCompetences(list, kcCatalog),
      participationRate: aggregateParticipationRate(list),
    };
  });
}

/**
 * Pure, read-only cross-filter aggregator over already-computed GlobalAnalytics.
 * Supports arbitrary multi-select combinations of Schools × Levels × Group Lines (A/B/...) × Search.
 */
export function computeFilteredAnalyticsSlice(
  allAnalytics: GlobalAnalytics,
  filters: CoverCrossFilters,
  workspace: GradebookWorkspace
): FilteredAnalyticsSlice {
  const kcCatalog = getKeyCompetencesCatalog(workspace);
  const schoolSet = new Set(filters.schools);
  const levelSet = new Set(filters.levels);
  const sectionSet = new Set(filters.sections);
  const query = normalizeTextForMatch(filters.search);

  const isFiltered =
    schoolSet.size > 0 || levelSet.size > 0 || sectionSet.size > 0 || query.length > 0;

  const filteredClasses = !isFiltered
    ? allAnalytics.classes
    : allAnalytics.classes.filter((ca) => {
        if (schoolSet.size > 0 && !schoolSet.has(ca.school)) return false;
        if (levelSet.size > 0 && !levelSet.has(ca.courseMeta.levelKey)) return false;
        if (sectionSet.size > 0 && !sectionSet.has(ca.courseMeta.sectionKey)) return false;
        if (query) {
          const hay = normalizeTextForMatch(
            `${ca.book.name} ${ca.book.subject} ${ca.book.tutor ?? ''} ${ca.school} ${ca.courseMeta.levelLabel} ${ca.courseMeta.sectionLabel}`
          );
          if (!hay.includes(query)) return false;
        }
        return true;
      });

  const schools = groupClassesBySchool(
    filteredClasses,
    allAnalytics.availableTerms,
    kcCatalog
  );
  const levels = groupClassesByLevel(
    filteredClasses,
    allAnalytics.availableTerms,
    kcCatalog
  );
  const sections = groupClassesBySection(
    filteredClasses,
    allAnalytics.availableTerms,
    kcCatalog
  );
  const summary = summarizeClassCollection(
    'FILTERED',
    isFiltered ? 'Selección filtrada' : 'Todos los centros',
    isFiltered ? 'Filtro' : 'Global',
    0,
    filteredClasses,
    allAnalytics.availableTerms,
    kcCatalog
  );

  return {
    isFiltered,
    filteredClasses,
    summary,
    schools,
    levels,
    sections,
  };
}

export function computeGlobalAnalytics(
  workspace: GradebookWorkspace,
  termKey = 'ALL',
  schoolFilter = 'ALL'
): GlobalAnalytics {
  const realClasses = workspace.classes.filter((c) => !c.isTemplate);
  const kcCatalog = getKeyCompetencesCatalog(workspace);
  const availableTerms = discoverTermOptions(realClasses);

  const allSchoolNames = sortSchoolNames(
    Array.from(new Set(realClasses.map((c) => getBookSchoolLabel(c))))
  );

  const filteredBooks =
    schoolFilter === 'ALL'
      ? realClasses
      : realClasses.filter((c) => getBookSchoolLabel(c) === schoolFilter);

  const sortedBooks = [...filteredBooks].sort((a, b) => {
    const sa = getBookSchoolLabel(a);
    const sb = getBookSchoolLabel(b);
    if (sa !== sb) {
      return sortSchoolNames([sa, sb])[0] === sa ? -1 : 1;
    }
    return compareCoursesAscending(a.name, b.name);
  });

  const classAnalytics = sortedBooks.map((book) =>
    computeClassAnalytics(book, workspace, termKey)
  );

  const schools = groupClassesBySchool(classAnalytics, availableTerms, kcCatalog);
  const levels = groupClassesByLevel(classAnalytics, availableTerms, kcCatalog);
  const sections = groupClassesBySection(classAnalytics, availableTerms, kcCatalog);

  return {
    selectedTermKey: termKey,
    schoolFilter,
    availableSchools: allSchoolNames,
    availableLevels: levels.map((l) => ({
      key: l.key,
      label: l.label,
      shortLabel: l.shortLabel,
      order: l.order,
    })),
    availableSections: sections.map((s) => ({
      key: s.key,
      label: s.label,
      shortLabel: s.shortLabel,
    })),
    availableTerms,
    schools,
    levels,
    sections,
    classes: classAnalytics,
    totalSchools: schools.length,
    totalClasses: classAnalytics.length,
    totalStudents: classAnalytics.reduce((sum, c) => sum + c.activeStudentsCount, 0),
    totalGroups: classAnalytics.reduce((sum, c) => sum + c.groupsCount, 0),
    stats: aggregateClassesGrades(classAnalytics),
    overallStats: aggregateClassesGrades(classAnalytics, true),
    termEvolution: aggregateTermEvolution(classAnalytics, availableTerms),
    keyCompetences: aggregateKeyCompetences(classAnalytics, kcCatalog),
    participationRate: aggregateParticipationRate(classAnalytics),
  };
}

function buildStudentRubricDetail(
  col: ColumnEntity,
  studentId: string,
  book: ClassBook,
  rubrics: RubricEntity[]
): StudentRubricDetail | undefined {
  if (col.type !== 'RUBRIC') return undefined;
  const cell = book.cells[cellKey(studentId, col.id)];
  const rubricId = cell?.rubricEval?.rubricId ?? col.rubricId;
  if (!rubricId) return undefined;
  const rubric = rubrics.find((r) => r.id === rubricId);
  if (!rubric) return undefined;
  const selections = cell?.rubricEval?.selections ?? {};
  if (Object.keys(selections).length === 0) return undefined;

  return {
    rubricTitle: rubric.title,
    criteria: rubric.criteria.map((cr) => {
      const sel = selections[cr.id];
      const lvl = sel ? rubric.levels.find((l) => l.id === sel.levelId) : undefined;
      return {
        criterionTitle: cr.title,
        weight: cr.weight,
        selectedLevelTitle: lvl?.title ?? null,
        selectedPercentage: lvl?.percentage ?? null,
        selectedColor: lvl?.color ?? null,
        note: sel?.note,
      };
    }),
  };
}

function mapInstrumentForStudent(
  inst: InstrumentStat,
  studentId: string,
  book: ClassBook,
  rubrics: RubricEntity[]
): StudentInstrumentEntry {
  const tab = book.tabs.find((t) => t.id === inst.tabId);

  if (inst.kind === 'FOLDER') {
    const folder = tab?.folders.find((f) => f.id === inst.id);
    const directCols = tab?.columns.filter((c) => c.folderId === inst.id) ?? [];
    const rawVal = folder ? computeFolderSummary(folder, directCols, studentId, book) : null;
    const firstGradable = directCols.find((c) => c.type !== 'TEXT');
    const norm =
      rawVal !== null && firstGradable ? normalizeGradeTo10(rawVal, firstGradable) : rawVal;
    const overrideCell = book.cells[cellKey(studentId, inst.id)];
    return {
      id: inst.id,
      kind: 'FOLDER',
      tabId: inst.tabId,
      tabTitle: inst.tabTitle,
      title: inst.title,
      color: inst.color,
      grade: rawVal !== null ? roundTo(rawVal, 2) : null,
      normalizedGrade: norm !== null ? roundTo(norm, 2) : null,
      classMean: inst.stats.mean,
      decimals: firstGradable?.decimals ?? 2,
      maxValue: firstGradable?.maxValue ?? 10,
      comment: overrideCell?.comment?.trim() ?? '',
      isNP: false,
      isPrimaryEval: false,
      lomloeCriteriaCodes: inst.lomloeCriteriaCodes,
      children: inst.children?.map((ch) =>
        mapInstrumentForStudent(ch, studentId, book, rubrics)
      ),
    };
  }

  const col = tab?.columns.find((c) => c.id === inst.id);
  const cell = book.cells[cellKey(studentId, inst.id)];
  const rawGrade =
    cell?.grade !== null && cell?.grade !== undefined && Number.isFinite(cell.grade)
      ? cell.grade
      : null;
  const norm = col ? normalizeGradeTo10(rawGrade, col) : rawGrade;

  return {
    id: inst.id,
    kind: 'COLUMN',
    tabId: inst.tabId,
    tabTitle: inst.tabTitle,
    title: inst.title,
    color: inst.color,
    columnType: inst.columnType,
    date: inst.date,
    grade: rawGrade,
    normalizedGrade: norm !== null ? roundTo(norm, 2) : null,
    classMean: inst.stats.mean,
    decimals: col?.decimals ?? 2,
    maxValue: col?.maxValue ?? 10,
    comment: cell?.comment?.trim() ?? '',
    isNP: isNPCell(cell?.comment, cell?.grade),
    isPrimaryEval: inst.isPrimaryEval,
    lomloeCriteriaCodes: inst.lomloeCriteriaCodes,
    rubricDetail: col ? buildStudentRubricDetail(col, studentId, book, rubrics) : undefined,
  };
}

export function computeStudentReportData(
  book: ClassBook,
  student: StudentEntity,
  workspace: GradebookWorkspace,
  termKey = 'ALL',
  precomputedClassAnalytics?: ClassAnalytics
): StudentReportData {
  const clsAnalytics =
    precomputedClassAnalytics ?? computeClassAnalytics(book, workspace, termKey);
  const row = clsAnalytics.studentRows.find((r) => r.student.id === student.id);
  const kcCatalog = getKeyCompetencesCatalog(workspace);
  const curriculum = clsAnalytics.lomloe.curriculum;

  const stLomloe = computeStudentLomloeStats(
    student.id,
    clsAnalytics.selectedTabs,
    book.cells,
    curriculum,
    kcCatalog
  );

  const overallGrade = row?.grade ?? null;
  const classMean = clsAnalytics.stats.mean;
  const deltaVsClass =
    overallGrade !== null && classMean !== null
      ? roundTo(overallGrade - classMean, 2)
      : null;

  const termEvolution = clsAnalytics.termSummaries.map((ts) => ({
    termKey: ts.termKey,
    label: ts.label,
    shortLabel: ts.shortLabel,
    studentGrade: row?.termGrades[ts.termKey] ?? null,
    classMean: ts.stats.mean,
  }));

  const keyCompetences = clsAnalytics.lomloe.keyCompetences.map((kcs) => {
    const stEntry = stLomloe.byKeyCompetence[kcs.competence.id];
    return {
      competence: kcs.competence,
      studentAvg: stEntry?.avg !== null && stEntry?.avg !== undefined ? roundTo(stEntry.avg, 2) : null,
      classAvg: kcs.avg,
      evidenceCount: stEntry?.count ?? 0,
    };
  });

  const specificCompetences = clsAnalytics.lomloe.specificCompetences.map((ces) => {
    const stEntry = stLomloe.bySpecificCompetence[ces.competence.id];
    return {
      competence: ces.competence,
      studentAvg: stEntry?.avg !== null && stEntry?.avg !== undefined ? roundTo(stEntry.avg, 2) : null,
      classAvg: ces.avg,
      evidenceCount: stEntry?.count ?? 0,
    };
  });

  const criteria = clsAnalytics.lomloe.criteria.map((crs) => {
    const stEntry = stLomloe.byCriterion[crs.criterion.id];
    return {
      criterion: crs.criterion,
      studentAvg: stEntry?.avg !== null && stEntry?.avg !== undefined ? roundTo(stEntry.avg, 2) : null,
      classAvg: crs.avg,
      evidenceCount: stEntry?.count ?? 0,
    };
  });

  const instruments = clsAnalytics.instruments.map((inst) =>
    mapInstrumentForStudent(inst, student.id, book, workspace.rubrics)
  );

  // Collect explicit TEXT column observations
  const textObservations: Array<{ tabTitle: string; columnTitle: string; comment: string }> = [];
  for (const tab of clsAnalytics.selectedTabs) {
    for (const col of tab.columns ?? []) {
      if (col.type !== 'TEXT') continue;
      const comment = book.cells[cellKey(student.id, col.id)]?.comment?.trim();
      if (comment) {
        textObservations.push({
          tabTitle: tab.title,
          columnTitle: col.title,
          comment,
        });
      }
    }
  }

  // Recompute student exact expected/completed counts
  let expectedCount = 0;
  let completedCount = 0;
  let npCount = 0;
  for (const tab of clsAnalytics.selectedTabs) {
    for (const col of tab.columns ?? []) {
      if (col.type === 'TEXT' || col.type === 'AVERAGE' || isAttendanceColumn(col)) continue;
      const anyData = book.students
        .filter((s) => !s.isHidden)
        .some((s) => {
          const c = book.cells[cellKey(s.id, col.id)];
          return (c?.grade !== null && c?.grade !== undefined) || Boolean(c?.comment?.trim());
        });
      if (!anyData) continue;
      expectedCount += 1;
      const cell = book.cells[cellKey(student.id, col.id)];
      if (isNPCell(cell?.comment, cell?.grade)) {
        npCount += 1;
      } else if (
        cell?.grade !== null &&
        cell?.grade !== undefined &&
        Number.isFinite(cell.grade)
      ) {
        completedCount += 1;
      }
    }
  }

  return {
    book,
    school: clsAnalytics.school,
    student,
    groupName: row?.groupName ?? null,
    selectedTermKey: termKey,
    overallGrade,
    classMean,
    deltaVsClass,
    termEvolution,
    keyCompetences,
    specificCompetences,
    criteria,
    instruments,
    participation: {
      submissionRate:
        expectedCount > 0 ? roundTo((completedCount / expectedCount) * 100, 1) : null,
      completedCount,
      expectedCount,
      npCount,
      dedicatedColumnTitle: clsAnalytics.participation.dedicatedColumnTitle,
      dedicatedScore: row?.participationScore ?? null,
      dedicatedScaleMax: clsAnalytics.participation.dedicatedColumnScaleMax,
    },
    attendance: {
      hasTracking: clsAnalytics.attendance.hasTracking,
      columnTitle: clsAnalytics.attendance.columnTitle,
      count: row?.absenceCount ?? null,
      hasAttendanceTag: hasCatalogTag(student.tags, 'ASISTENCIA'),
    },
    textObservations,
  };
}

/** Qualitative Spanish grade descriptor (0-10 scale) */
export function getGradeQualitativeLabel(
  grade: number | null,
  passThreshold = 5
): { label: string; shortLabel: string; tone: 'fail' | 'low' | 'mid' | 'good' | 'high' | 'empty' } {
  if (grade === null || !Number.isFinite(grade)) {
    return { label: 'Sin evaluar', shortLabel: '—', tone: 'empty' };
  }
  if (grade < passThreshold) {
    return { label: 'Insuficiente', shortLabel: 'IN', tone: 'fail' };
  }
  if (grade < Math.max(passThreshold + 1, 6)) {
    return { label: 'Suficiente', shortLabel: 'SU', tone: 'low' };
  }
  if (grade < 7) {
    return { label: 'Bien', shortLabel: 'BI', tone: 'mid' };
  }
  if (grade < 9) {
    return { label: 'Notable', shortLabel: 'NT', tone: 'good' };
  }
  return { label: 'Sobresaliente', shortLabel: 'SB', tone: 'high' };
}
