import { parseClassCourseMeta } from '../engine/analytics';
import { findFixedTabInBook } from '../engine/fixedTabs';
import { normalizeRubricLevels, recalculateBook } from '../engine/gradeMath';
import { inferReligionCourseKey } from '../engine/lomloe';
import { getCanonicalItemOrder, syncTabOrderIndices } from '../engine/tabLayout';
import type {
  ClassBook,
  ColumnEntity,
  FolderEntity,
  RubricEntity,
  TabEntity,
} from '../types/gradebook';

export const RUBRIC_3ESO_RELIGIONES_ID = 'rub-3eso-grandes-religiones';
export const RELIGIONES_3ESO_TASK_TITLE = 'Trabajo: Las religiones';
export const RELIGIONES_3ESO_LOMLOE_CRITERIA = ['5.2', '4.1', '2.2'];

const RELIGIONES_3ESO_TASK_DESCRIPTION =
  'Evaluación individual del trabajo de investigación sobre las grandes religiones del mundo: dominio del contenido asignado y comunicación oral.';

function normalizeMatch(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Crea la rúbrica oficial de 3º ESO para el trabajo de investigación
 * sobre las grandes religiones del mundo (2 criterios · 50 % / 50 % · 5 niveles 10 -> 0).
 */
export function createReligiones3EsoRubric(): RubricEntity {
  return {
    id: RUBRIC_3ESO_RELIGIONES_ID,
    title: 'Rúbrica: Trabajo sobre las religiones (3º ESO)',
    description: RELIGIONES_3ESO_TASK_DESCRIPTION,
    minScore: 0,
    maxScore: 10,
    decimals: 2,
    levels: normalizeRubricLevels([
      { id: 'lvl-rel3-100', title: 'Sobresaliente', percentage: 100, color: '' },
      { id: 'lvl-rel3-75', title: 'Notable', percentage: 75, color: '' },
      { id: 'lvl-rel3-50', title: 'Suficiente', percentage: 50, color: '' },
      { id: 'lvl-rel3-25', title: 'Muy insuficiente', percentage: 25, color: '' },
      { id: 'lvl-rel3-0', title: 'Sin evidencia', percentage: 0, color: '' },
    ]),
    criteria: [
      {
        id: 'crit-rel3-1',
        title: '1. Contenido',
        weight: 50,
      },
      {
        id: 'crit-rel3-2',
        title: '2. Comunicación oral',
        weight: 50,
      },
    ],
    descriptors: {
      'crit-rel3-1::lvl-rel3-100':
        'Explica la parte asignada con rigor y claridad, demuestra comprensión profunda y amplía con datos o ejemplos propios de fuentes fiables.',
      'crit-rel3-1::lvl-rel3-75':
        'Explica la parte asignada con precisión y claridad, aportando la información clave e incorporando algún dato o ejemplo propio.',
      'crit-rel3-1::lvl-rel3-50':
        'Expone los contenidos básicos de su parte de forma correcta, aunque sin profundizar ni aportar ejemplos o ampliación propia.',
      'crit-rel3-1::lvl-rel3-25':
        'Información incompleta, con errores conceptuales o copia superficial sin demostrar comprensión de lo que explica.',
      'crit-rel3-1::lvl-rel3-0':
        'No aborda el contenido asignado, copia sin sentido o presenta información incorrecta e incomprensible.',

      'crit-rel3-2::lvl-rel3-100':
        'Expone con total soltura sin leer; modula la voz con claridad y buen ritmo, y mantiene contacto visual constante con el público.',
      'crit-rel3-2::lvl-rel3-75':
        'Expone con fluidez y buena entonación, mirando al público con frecuencia y consultando el apoyo solo de forma puntual para guiarse.',
      'crit-rel3-2::lvl-rel3-50':
        'Se expresa de forma comprensible, aunque lee con frecuencia, duda en algunos momentos o mantiene poco contacto visual.',
      'crit-rel3-2::lvl-rel3-25':
        'Lee casi todo el tiempo con inseguridad, voz baja o monótona, y apenas mira al público.',
      'crit-rel3-2::lvl-rel3-0':
        'Se limita a leer mecánicamente sin expresividad, no se le entiende, no interviene o no realiza la exposición.',
    },
  };
}

/**
 * ID determinista y seguro para Firebase RTDB de la columna de "Trabajo: Las religiones"
 * para que varios dispositivos sin conexión generen exactamente el mismo ID sin duplicados.
 */
export function makeReligiones3EsoColumnId(bookId: string): string {
  const safeBookId = (bookId || 'cls').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `col_rel3_religiones_${safeBookId}`;
}

function isTarget3EsoClass(book: ClassBook): boolean {
  if (book.isTemplate) return false;
  if (book.id === 'cls-lengua-3a') return false;
  if (book.lomloeCurriculumId === 'NONE') return false;
  if (parseClassCourseMeta(book.name).levelKey === '3_ESO') return true;
  return inferReligionCourseKey(book.name, book.subject) === '3_ESO';
}

function findProyectosFolder(tab: TabEntity): FolderEntity | null {
  const matching = (tab.folders ?? []).filter((f) => {
    const norm = normalizeMatch(f.title);
    return /\bproyectos?\b/.test(norm) && !/^media\b/.test(norm);
  });
  if (matching.length === 0) return null;
  const rootMatch = matching.find((f) => !f.parentFolderId);
  return rootMatch ?? matching[0];
}

function hasReligionesTaskColumn(tab: TabEntity, deterministicColId: string, rubricId: string): boolean {
  return (tab.columns ?? []).some((col) => {
    if (col.id === deterministicColId) return true;
    if (col.type === 'RUBRIC' && col.rubricId === rubricId) return true;
    const normTitle = normalizeMatch(col.title);
    return (
      normTitle === 'trabajo: las religiones' ||
      normTitle === 'las religiones' ||
      normTitle === 'las grandes religiones' ||
      normTitle.includes('feria de las religiones')
    );
  });
}

function insertColumnBeforeTopAverage(tab: TabEntity, colId: string): string[] {
  const currentOrder = getCanonicalItemOrder(tab);
  const colMap = new Map(tab.columns.map((c) => [c.id, c]));
  const firstAvgIdx = currentOrder.findIndex((id) => colMap.get(id)?.type === 'AVERAGE');
  if (firstAvgIdx >= 0) {
    const nextOrder = [...currentOrder];
    nextOrder.splice(firstAvgIdx, 0, colId);
    return nextOrder;
  }
  return [...currentOrder, colId];
}

/**
 * Migración v6: añade la rúbrica de "Trabajo sobre las religiones (3º ESO)" al cuaderno
 * si aún no existe y crea la columna evaluable vinculada en la pestaña de 2.ª Evaluación
 * de todas las clases de 3.º ESO (de forma determinista e idempotente).
 */
export function applyReligiones3EsoMigration(
  existingRubrics: RubricEntity[],
  classes: ClassBook[],
  defaultColumnWidth = 108
): { rubrics: RubricEntity[]; classes: ClassBook[] } {
  const presetRubric = createReligiones3EsoRubric();
  const matchedRubric =
    existingRubrics.find((r) => r.id === presetRubric.id) ??
    existingRubrics.find((r) => {
      const norm = normalizeMatch(r.title);
      return norm.includes('religiones') && norm.includes('3');
    });

  const targetRubricId = matchedRubric ? matchedRubric.id : presetRubric.id;
  const rubrics = matchedRubric ? existingRubrics : [...existingRubrics, presetRubric];

  const colWidth = Math.max(108, Math.min(360, defaultColumnWidth));

  const nextClasses = classes.map((book) => {
    if (!isTarget3EsoClass(book)) return book;

    const eval2Tab = findFixedTabInBook(book, 'EVAL_2');
    if (!eval2Tab) return book;

    const colId = makeReligiones3EsoColumnId(book.id);
    if (hasReligionesTaskColumn(eval2Tab, colId, targetRubricId)) {
      return book;
    }

    const proyectosFolder = findProyectosFolder(eval2Tab);
    const maxExistingOrder = Math.max(
      ...eval2Tab.folders.map((f) => f.orderIndex),
      ...eval2Tab.columns.map((c) => c.orderIndex),
      -1
    );

    const newCol: ColumnEntity = {
      id: colId,
      folderId: proyectosFolder ? proyectosFolder.id : null,
      title: RELIGIONES_3ESO_TASK_TITLE,
      description: RELIGIONES_3ESO_TASK_DESCRIPTION,
      color: '#DBEAFE',
      width: colWidth,
      orderIndex: maxExistingOrder + 1,
      type: 'RUBRIC',
      headerOrientation: 'HORIZONTAL',
      minValue: 0,
      maxValue: 10,
      decimals: 2,
      passThreshold: book.passThreshold ?? 5,
      colorMode: 'CELL_BG',
      rubricId: targetRubricId,
      rubricShowPercentage: false,
      lomloeCriteriaIds: [...RELIGIONES_3ESO_LOMLOE_CRITERIA],
    };

    const nextTabs = book.tabs.map((tab) => {
      if (tab.id !== eval2Tab.id) return tab;
      const withCol: TabEntity = {
        ...tab,
        columns: [...tab.columns, newCol],
      };
      const desiredOrder =
        newCol.folderId === null
          ? insertColumnBeforeTopAverage(tab, newCol.id)
          : getCanonicalItemOrder(tab);
      return syncTabOrderIndices(withCol, desiredOrder);
    });

    return recalculateBook({ ...book, tabs: nextTabs }, rubrics);
  });

  return { rubrics, classes: nextClasses };
}

/**
 * Migración v7: actualiza la rúbrica de 3º ESO a 2 criterios (50% Contenido + 50% Comunicación oral),
 * eliminando el criterio 3 y manteniendo intactos los IDs `crit-rel3-1`, `crit-rel3-2` y `lvl-rel3-*`
 * para conservar todas las evaluaciones ya marcadas por el docente y recalcular las notas al 50/50.
 */
export function applyReligiones3EsoV7RubricUpdate(
  existingRubrics: RubricEntity[],
  classes: ClassBook[]
): { rubrics: RubricEntity[]; classes: ClassBook[] } {
  const preset = createReligiones3EsoRubric();
  let targetRubricId = preset.id;
  let found = false;

  const rubrics = existingRubrics.map((r) => {
    const norm = normalizeMatch(r.title);
    const isTarget =
      r.id === preset.id || (norm.includes('religiones') && norm.includes('3'));
    if (!isTarget) return r;
    found = true;
    targetRubricId = r.id;
    return {
      ...r,
      title: preset.title,
      description: preset.description,
      criteria: preset.criteria.map((c) => ({ ...c })),
      descriptors: { ...preset.descriptors },
    };
  });

  if (!found) {
    rubrics.push(preset);
  }

  const nextClasses = classes.map((book) => {
    const usesRubric = (book.tabs ?? []).some((t) =>
      (t.columns ?? []).some((c) => c.type === 'RUBRIC' && c.rubricId === targetRubricId)
    );
    if (!usesRubric) return book;
    return recalculateBook(book, rubrics);
  });

  return { rubrics, classes: nextClasses };
}
