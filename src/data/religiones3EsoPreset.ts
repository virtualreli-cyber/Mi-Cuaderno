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
  'Trabajo de investigación en grupo sobre las grandes religiones del mundo (Hinduismo, Budismo, Judaísmo, Islam y Cristianismo): origen y fundador, principales creencias, textos sagrados, lugares sagrados y fiestas, prácticas y ritos.';

function normalizeMatch(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Crea la rúbrica oficial de 3º ESO para el trabajo de investigación en grupo
 * sobre las grandes religiones del mundo (3 criterios · 5 niveles 10 -> 0).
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
        title: '1. Investigación y dominio del contenido',
        weight: 50,
      },
      {
        id: 'crit-rel3-2',
        title: '2. Producto visual y exposición',
        weight: 30,
      },
      {
        id: 'crit-rel3-3',
        title: '3. Trabajo en grupo y cooperación',
        weight: 20,
      },
    ],
    descriptors: {
      'crit-rel3-1::lvl-rel3-100':
        'Responde con rigor a los 5 apartados de la religión, amplía con datos o ejemplos propios de fuentes fiables y resuelve dudas con soltura.',
      'crit-rel3-1::lvl-rel3-75':
        'Responde con precisión a los 5 apartados e incluye algún dato o ejemplo propio, demostrando buena comprensión del tema.',
      'crit-rel3-1::lvl-rel3-50':
        'Cubre lo básico de los apartados de forma correcta, pero sin ampliar información ni aportar ejemplos propios.',
      'crit-rel3-1::lvl-rel3-25':
        'Faltan apartados importantes, hay errores conceptuales o se nota copia superficial sin comprender lo investigado.',
      'crit-rel3-1::lvl-rel3-0':
        'No aborda los apartados pedidos, copia sin sentido o la información es incorrecta e incomprensible.',

      'crit-rel3-2::lvl-rel3-100':
        'Soporte muy visual, claro y esquemático (cero párrafos largos) y exposición oral fluida, con voz clara y contacto visual sin leer.',
      'crit-rel3-2::lvl-rel3-75':
        'Soporte bien estructurado con esquemas y apoyo gráfico claro; expone con claridad mirando el soporte solo para guiarse.',
      'crit-rel3-2::lvl-rel3-50':
        'Combina esquemas con bloques algo densos; exposición comprensible, aunque lee con frecuencia o duda bastante.',
      'crit-rel3-2::lvl-rel3-25':
        'Predomina texto continuo poco visual y desordenado; lee casi todo el tiempo con notable inseguridad.',
      'crit-rel3-2::lvl-rel3-0':
        'Párrafos copiados sin diseño ni gráficos; se limita a leer mecánicamente, no participa o no presenta.',

      'crit-rel3-3::lvl-rel3-100':
        'Reparto equilibrado: cumple su parte a tiempo, coordina con el equipo, ayuda a sus compañeros e integra todo con coherencia.',
      'crit-rel3-3::lvl-rel3-75':
        'Cumple bien con su parte, coopera con el grupo y participa de forma activa en la preparación común.',
      'crit-rel3-3::lvl-rel3-50':
        'Cumple lo mínimo de su parte, aunque con poca coordinación o implicación irregular en el conjunto del trabajo.',
      'crit-rel3-3::lvl-rel3-25':
        'Trabajo muy desigual o individualista; apenas se coordina con el equipo o retrasa la tarea común.',
      'crit-rel3-3::lvl-rel3-0':
        'No colabora, no realiza su parte del trabajo o dificulta la labor del grupo.',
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
