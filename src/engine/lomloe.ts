import {
  DEFAULT_LOMLOE_KEY_COMPETENCES,
  DEFAULT_LOMLOE_RELIGION_CURRICULA,
} from '../data/lomloeReligion';
import {
  LOMLOE_ACTIVITY_CATALOG,
  type ReligionCourseKey,
} from '../data/lomloeActivityCatalog';
import { computeFolderSummary } from './gradeMath';
import {
  cellKey,
  type CellEntity,
  type ClassBook,
  type ColumnEntity,
  type FolderEntity,
  type LomloeCriterion,
  type LomloeCurriculum,
  type LomloeKeyCompetenceDef,
  type LomloeSpecificCompetence,
  type TabEntity,
  type ViewSettings,
} from '../types/gradebook';

/**
 * Infiere automáticamente el currículo oficial LOMLOE de Religión Católica
 * según el curso detectado en el nombre de la clase (1º/2º ESO, 3º/4º ESO, 1º BAC).
 */
export function inferReligionCurriculumId(
  bookName?: string | null,
  subject?: string | null
): string | null {
  const source = `${bookName ?? ''} ${subject ?? ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (!source.trim()) return null;

  if (/\b(?:[12](?:\.?[ºoa°])?|primero|segundo)\s*(?:de\s*)?eso\b/i.test(source)) {
    return 'lomloe-rel-eso-1-2';
  }
  if (/\b(?:[34](?:\.?[ºoa°])?|tercero|cuarto)\s*(?:de\s*)?eso\b/i.test(source)) {
    return 'lomloe-rel-eso-3-4';
  }
  if (/\b(?:[12](?:\.?[ºoa°])?\s*(?:de\s*)?)?(?:bac|bach|bto|bachillerato)\b/i.test(source)) {
    return 'lomloe-rel-bac-1';
  }
  return null;
}

/**
 * Mapeo canónico verificado en las capturas de iDoceo para tareas de 1ª Evaluación
 * (1º ESO desde Plantilla_1_ESO y 3º ESO desde 3 ESO A - M - Ed - 26/27).
 */
export const VERIFIED_IDOCEO_CRITERIA_MAP: Record<'1_ESO' | '3_ESO', Record<string, string[]>> = {
  '1_ESO': {
    'talentos propios': ['1.1'],
    'contextos dignos': ['1.2'],
    'citas biblicas': ['1.2', '3.1', '6.1'],
    'mediambiente': ['3.1', '6.1'],
    'medioambiente': ['3.1', '6.1'],
    'derechos humanos': ['1.1', '1.2', '3.2'],
    'noticias de esperanza': ['1.2', '2.1', '4.2'],
    'examen': ['1.1', '1.2', '2.1', '2.2', '6.1', '6.2'],
  },
  '3_ESO': {
    'preguntas fundamentales': ['1.1', '5.1'],
    'creencias y certezas': ['1.1', '6.2'],
    'tabla de sentidos': ['1.2', '5.1'],
    'mi religion': ['4.2', '5.1'],
    'gabinete existencial': ['1.2', '2.2', '5.1', '6.2'],
    'ex - busqueda de sentido': ['1.2', '5.1', '5.2', '6.2'],
  },
};

function normalizeLomloeMatchText(value?: string | null): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function getVerifiedLomloeCriteriaForColumn(
  bookName: string | null | undefined,
  tabTitle: string | null | undefined,
  columnTitle: string | null | undefined
): string[] | undefined {
  const normBook = normalizeLomloeMatchText(bookName);
  const normTab = normalizeLomloeMatchText(tabTitle);
  const normCol = normalizeLomloeMatchText(columnTitle);
  if (!normBook || !normCol) return undefined;
  if (!/^1\.?[aªº°]?\s*evaluacion$/.test(normTab)) return undefined;

  let courseKey: '1_ESO' | '3_ESO' | null = null;
  if (/\b(?:1(?:\.?[ºoaª°])?|primero)\s*(?:de\s*)?eso\b/.test(normBook)) {
    courseKey = '1_ESO';
  } else if (/\b(?:3(?:\.?[ºoaª°])?|tercero)\s*(?:de\s*)?eso\b/.test(normBook)) {
    courseKey = '3_ESO';
  }
  if (!courseKey) return undefined;

  const found = VERIFIED_IDOCEO_CRITERIA_MAP[courseKey][normCol];
  return found ? [...found] : undefined;
}

export function inferReligionCourseKey(
  bookName?: string | null,
  subject?: string | null
): ReligionCourseKey | null {
  const source = normalizeLomloeMatchText(`${bookName ?? ''} ${subject ?? ''}`);
  if (!source) return null;

  if (/\b(?:1(?:\.?[ºoa°])?|primero)\s*(?:de\s*)?eso\b/i.test(source)) return '1_ESO';
  if (/\b(?:2(?:\.?[ºoa°])?|segundo)\s*(?:de\s*)?eso\b/i.test(source)) return '2_ESO';
  if (/\b(?:3(?:\.?[ºoa°])?|tercero)\s*(?:de\s*)?eso\b/i.test(source)) return '3_ESO';
  if (/\b(?:4(?:\.?[ºoa°])?|cuarto)\s*(?:de\s*)?eso\b/i.test(source)) return '4_ESO';
  if (/\b(?:1(?:\.?[ºoa°])?\s*(?:de\s*)?)?(?:bac|bach|bto|bachillerato)\b/i.test(source)) {
    return '1_BAC';
  }
  return null;
}

function normalizeCatalogTitle(value?: string | null): string {
  return normalizeLomloeMatchText(value)
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-');
}

function stripTaskCodePrefix(norm: string): string {
  return norm.replace(/^(?:tarea\s+)?(?:\d+|b)\.\d+[a-z]?\s*[:\-–.]\s*/i, '').trim();
}

function stripCategoryPrefix(norm: string): string {
  return norm
    .replace(
      /^(?:por|ex|proyecto(?:\s*\/\s*mural|\s*\/\s*debate\s+reglado|\s+personal|\s+final)?|ficha(?:\s+\d+|\s+de\s+trabajo|\s+de\s+analisis(?:\s+testimonial)?)?|taller|dinamica(?:\s+de\s+(?:aula|grupo))?|rutina(?:\s+de\s+pensamiento|\s+'antes y despues')?|sesion\s+\d+|cuestionario(?:\s+biblico)?|esquema|mural|cineforum\s+etico|analisis\s+testimonial|test\s+de\s+aula|actividad|ppt(?:\s+\d+(?:\s+y\s+(?:plickers|rutina))?)?|prueba\s+de\s+sintesis\s+t\d+)\s*[:\-–]\s*/i,
      ''
    )
    .trim();
}

function stripParentheticals(norm: string): string {
  return norm.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
}

function stripPunctuation(norm: string): string {
  return norm
    .replace(/['".,:;!?¿¡\-/≠()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface CourseCatalogIndex {
  exact: Map<string, string[] | null>;
  punctFree: Map<string, string[] | null>;
  core: Map<string, string[] | null>;
}

function registerIndexKey(
  map: Map<string, string[] | null>,
  key: string,
  criteriaIds: string[]
): void {
  if (!key) return;
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, criteriaIds);
  } else if (existing !== null) {
    const same =
      existing.length === criteriaIds.length &&
      existing.every((v, i) => v === criteriaIds[i]);
    if (!same) {
      map.set(key, null);
    }
  }
}

const CATALOG_INDEX_BY_COURSE: Record<ReligionCourseKey, CourseCatalogIndex> = (() => {
  const createEmpty = (): CourseCatalogIndex => ({
    exact: new Map(),
    punctFree: new Map(),
    core: new Map(),
  });
  const byCourse: Record<ReligionCourseKey, CourseCatalogIndex> = {
    '1_ESO': createEmpty(),
    '2_ESO': createEmpty(),
    '3_ESO': createEmpty(),
    '4_ESO': createEmpty(),
    '1_BAC': createEmpty(),
  };

  for (const item of LOMLOE_ACTIVITY_CATALOG) {
    const idx = byCourse[item.course];
    const norm = normalizeCatalogTitle(item.title);
    registerIndexKey(idx.exact, norm, item.criteriaIds);
    registerIndexKey(idx.punctFree, stripPunctuation(norm), item.criteriaIds);

    const noCat = stripCategoryPrefix(norm);
    if (noCat && noCat !== norm) {
      registerIndexKey(idx.core, stripPunctuation(noCat), item.criteriaIds);
    }
    const noParen = stripParentheticals(noCat);
    if (noParen && noParen !== noCat && noParen.length >= 10) {
      registerIndexKey(idx.core, stripPunctuation(noParen), item.criteriaIds);
    }
    const normNoParen = stripParentheticals(norm);
    if (normNoParen && normNoParen !== norm && normNoParen.length >= 10) {
      registerIndexKey(idx.core, stripPunctuation(normNoParen), item.criteriaIds);
    }
  }

  return byCourse;
})();

/**
 * Busca los criterios de evaluación LOMLOE de una tarea en el catálogo maestro
 * (`DE - C - Criterios Evaluacion Por Actividades.pdf`) según el curso de la clase
 * y el título de la columna en el cuaderno. Devuelve `undefined` si la tarea no
 * figura en el catálogo.
 */
export function getCatalogLomloeCriteriaForColumn(
  bookName: string | null | undefined,
  subject: string | null | undefined,
  columnTitle: string | null | undefined
): string[] | undefined {
  const courseKey = inferReligionCourseKey(bookName, subject);
  if (!courseKey) return undefined;

  const normCol = stripTaskCodePrefix(normalizeCatalogTitle(columnTitle));
  if (!normCol) return undefined;

  const idx = CATALOG_INDEX_BY_COURSE[courseKey];
  const exactHit = idx.exact.get(normCol);
  if (exactHit) return [...exactHit];

  const punctCol = stripPunctuation(normCol);
  const punctHit = idx.punctFree.get(punctCol);
  if (punctHit) return [...punctHit];

  const coreHit = idx.core.get(punctCol);
  if (coreHit) return [...coreHit];

  const strippedCol = stripPunctuation(stripParentheticals(stripCategoryPrefix(normCol)));
  if (strippedCol && strippedCol.length >= 10) {
    const strippedExactHit = idx.core.get(strippedCol) ?? idx.punctFree.get(strippedCol);
    if (strippedExactHit) return [...strippedExactHit];
  }

  return undefined;
}

export function resolveBookCurriculum(
  book: Pick<ClassBook, 'name' | 'subject' | 'lomloeCurriculumId'> | null | undefined,
  curricula: LomloeCurriculum[] | undefined
): LomloeCurriculum | null {
  if (!book) return null;
  const catalog =
    curricula && curricula.length > 0 ? curricula : DEFAULT_LOMLOE_RELIGION_CURRICULA;

  if (book.lomloeCurriculumId === 'NONE') return null;

  if (book.lomloeCurriculumId) {
    const explicit = catalog.find((c) => c.id === book.lomloeCurriculumId);
    if (explicit) return explicit;
  }

  const inferredId = inferReligionCurriculumId(book.name, book.subject);
  if (!inferredId) return null;
  return catalog.find((c) => c.id === inferredId) ?? null;
}

export function isLomloeRowVisible(
  book: Pick<ClassBook, 'showLomloeRow'> | null | undefined,
  settings: Pick<ViewSettings, 'showLomloeRow'> | null | undefined
): boolean {
  if (book?.showLomloeRow !== undefined) return book.showLomloeRow;
  if (settings?.showLomloeRow !== undefined) return settings.showLomloeRow;
  return true;
}

export function compareLomloeCodes(a: string, b: string): number {
  const partsA = a.split('.').map((p) => Number(p));
  const partsB = b.split('.').map((p) => Number(p));
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i += 1) {
    const na = Number.isFinite(partsA[i]) ? partsA[i] : Number.MAX_SAFE_INTEGER;
    const nb = Number.isFinite(partsB[i]) ? partsB[i] : Number.MAX_SAFE_INTEGER;
    if (na !== nb) return na - nb;
  }
  return a.localeCompare(b, 'es');
}

export interface ColumnLomloeSummary {
  criteria: LomloeCriterion[];
  criteriaCodes: string[];
  specificCompetences: LomloeSpecificCompetence[];
  specificNumbers: number[];
  keyCompetences: LomloeKeyCompetenceDef[];
}

export function resolveColumnLomloeSummary(
  column: Pick<ColumnEntity, 'lomloeCriteriaIds'> | Pick<FolderEntity, 'lomloeCriteriaIds'> | null | undefined,
  curriculum: LomloeCurriculum | null | undefined,
  keyCompetencesCatalog?: LomloeKeyCompetenceDef[]
): ColumnLomloeSummary {
  const empty: ColumnLomloeSummary = {
    criteria: [],
    criteriaCodes: [],
    specificCompetences: [],
    specificNumbers: [],
    keyCompetences: [],
  };
  if (!column?.lomloeCriteriaIds?.length || !curriculum) return empty;

  const kcCatalog =
    keyCompetencesCatalog && keyCompetencesCatalog.length > 0
      ? keyCompetencesCatalog
      : DEFAULT_LOMLOE_KEY_COMPETENCES;
  const kcById = new Map(kcCatalog.map((kc) => [kc.id, kc]));
  const ceById = new Map(curriculum.specificCompetences.map((ce) => [ce.id, ce]));
  const criterionById = new Map(curriculum.criteria.map((cr) => [cr.id, cr]));

  const seenCriteria = new Set<string>();
  const criteria: LomloeCriterion[] = [];
  for (const id of column.lomloeCriteriaIds) {
    if (seenCriteria.has(id)) continue;
    const found =
      criterionById.get(id) ?? curriculum.criteria.find((cr) => cr.code === id);
    if (found) {
      seenCriteria.add(found.id);
      criteria.push(found);
    }
  }
  criteria.sort((a, b) => compareLomloeCodes(a.code, b.code));

  const seenCe = new Set<string>();
  const specificCompetences: LomloeSpecificCompetence[] = [];
  const seenKc = new Set<string>();
  const keyCompetences: LomloeKeyCompetenceDef[] = [];

  for (const cr of criteria) {
    const ce = ceById.get(cr.specificCompetenceId);
    if (ce && !seenCe.has(ce.id)) {
      seenCe.add(ce.id);
      specificCompetences.push(ce);
    }
    const kcIds =
      cr.keyCompetenceIds && cr.keyCompetenceIds.length > 0
        ? cr.keyCompetenceIds
        : ce?.keyCompetenceIds ?? [];
    for (const kcId of kcIds) {
      if (seenKc.has(kcId)) continue;
      const kc = kcById.get(kcId);
      if (kc) {
        seenKc.add(kcId);
        keyCompetences.push(kc);
      }
    }
  }

  specificCompetences.sort((a, b) => a.number - b.number);
  keyCompetences.sort((a, b) => a.number - b.number);

  return {
    criteria,
    criteriaCodes: criteria.map((c) => c.code),
    specificCompetences,
    specificNumbers: specificCompetences.map((ce) => ce.number),
    keyCompetences,
  };
}

export function normalizeGradeTo10(
  grade: number | null | undefined,
  col: Pick<ColumnEntity, 'minValue' | 'maxValue'>
): number | null {
  if (grade === null || grade === undefined || Number.isNaN(grade)) return null;
  const span = col.maxValue - col.minValue;
  if (span <= 0) return grade;
  return ((grade - col.minValue) / span) * 10;
}

export interface StudentLomloeStats {
  byCriterion: Record<string, { avg: number | null; count: number }>;
  bySpecificCompetence: Record<string, { avg: number | null; count: number }>;
  byKeyCompetence: Record<string, { avg: number | null; count: number }>;
}

/**
 * Calcula las medias (escala 0–10) por Criterio, Competencia Específica y Competencia Clave
 * para un alumno dado, usando todas las columnas y carpetas con criterios LOMLOE en las pestañas indicadas.
 */
export function computeStudentLomloeStats(
  studentId: string,
  tabs: TabEntity[],
  cells: Record<string, CellEntity>,
  curriculum: LomloeCurriculum | null,
  keyCompetencesCatalog?: LomloeKeyCompetenceDef[]
): StudentLomloeStats {
  const byCriterionAcc: Record<string, number[]> = {};
  const byCeAcc: Record<string, number[]> = {};
  const byKcAcc: Record<string, number[]> = {};

  if (!curriculum) {
    return { byCriterion: {}, bySpecificCompetence: {}, byKeyCompetence: {} };
  }

  const folderBookView = {
    tabs,
    cells,
  } as ClassBook;

  const recordSummary = (summary: ColumnLomloeSummary, normalized: number) => {
    for (const cr of summary.criteria) {
      (byCriterionAcc[cr.id] ??= []).push(normalized);
    }
    for (const ce of summary.specificCompetences) {
      (byCeAcc[ce.id] ??= []).push(normalized);
    }
    for (const kc of summary.keyCompetences) {
      (byKcAcc[kc.id] ??= []).push(normalized);
    }
  };

  for (const tab of tabs) {
    for (const col of tab.columns ?? []) {
      if (!col.lomloeCriteriaIds?.length) continue;
      const rawCell = cells[cellKey(studentId, col.id)];
      const normalized = normalizeGradeTo10(rawCell?.grade, col);
      if (normalized === null) continue;

      const summary = resolveColumnLomloeSummary(
        col,
        curriculum,
        keyCompetencesCatalog
      );
      recordSummary(summary, normalized);
    }

    for (const folder of tab.folders ?? []) {
      if (!folder.lomloeCriteriaIds?.length) continue;
      const childCols = (tab.columns ?? [])
        .filter((c) => c.folderId === folder.id)
        .sort((a, b) => a.orderIndex - b.orderIndex);
      const rawVal = computeFolderSummary(folder, childCols, studentId, folderBookView);
      if (rawVal === null || Number.isNaN(rawVal)) continue;
      const firstGradable =
        folder.summaryMode === 'BASE_MODULATOR'
          ? null
          : childCols.find((c) => c.type !== 'TEXT') ?? null;
      const normalized = firstGradable ? normalizeGradeTo10(rawVal, firstGradable) : rawVal;
      if (normalized === null) continue;

      const summary = resolveColumnLomloeSummary(
        folder,
        curriculum,
        keyCompetencesCatalog
      );
      recordSummary(summary, normalized);
    }
  }

  const reduceAcc = (acc: Record<string, number[]>) => {
    const out: Record<string, { avg: number | null; count: number }> = {};
    for (const [key, vals] of Object.entries(acc)) {
      const avg =
        vals.length > 0
          ? vals.reduce((s, v) => s + v, 0) / vals.length
          : null;
      out[key] = { avg, count: vals.length };
    }
    return out;
  };

  return {
    byCriterion: reduceAcc(byCriterionAcc),
    bySpecificCompetence: reduceAcc(byCeAcc),
    byKeyCompetence: reduceAcc(byKcAcc),
  };
}
