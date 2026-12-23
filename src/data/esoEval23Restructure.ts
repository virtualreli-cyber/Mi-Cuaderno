import { parseClassCourseMeta } from '../engine/analytics';
import { findFixedTabInBook, getTabFixedKey } from '../engine/fixedTabs';
import { pruneOrphanAverageSources, recalculateBook } from '../engine/gradeMath';
import { inferReligionCourseKey } from '../engine/lomloe';
import { syncTabOrderIndices } from '../engine/tabLayout';
import type {
  CellEntity,
  ClassBook,
  ColumnEntity,
  FixedTabKey,
  FolderEntity,
  RubricEntity,
  TabEntity,
} from '../types/gradebook';

export const ESO_LIBRETA_LOMLOE_CRITERIA = ['1.1', '3.1', '5.1'] as const;
export const ESO_CONVIVENCIA_LOMLOE_CRITERIA = ['2.1', '2.2'] as const;
export const ESO_CONVIVENCIA_BASE_SCORE = 8;

export const ESO_EVAL_WEIGHTS = {
  libreta: 25,
  trabajos: 20,
  convivencia: 15,
  examen: 40,
} as const;

/** Pesos internos dentro de la carpeta Libreta (25% global = 20% rúbrica + 5% Plickers) */
export const ESO_LIBRETA_INTERNAL_WEIGHTS = {
  rubric: 80,
  plickers: 20,
} as const;

const TARGET_ESO_LEVELS = new Set(['1_ESO', '2_ESO', '3_ESO', '4_ESO']);
const DEMO_SEED_BOOK_IDS = new Set(['cls-lengua-3a', 'cls-tecno-4c', 'cls-historia-1b']);

function normalizeMatch(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function safeIdSegment(value: string): string {
  return (value || 'cls').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function makeV8FolderId(
  bookId: string,
  evalKey: 'EVAL_2' | 'EVAL_3',
  role: 'libreta' | 'trabajos' | 'convivencia' | 'examen'
): string {
  return `fld_v8_${role}_${evalKey.toLowerCase()}_${safeIdSegment(bookId)}`;
}

export function makeV8ColumnId(
  bookId: string,
  evalKey: 'EVAL_2' | 'EVAL_3',
  role: 'libreta' | 'trabajo1' | 'visado1' | 'ajustes' | 'examen' | 'nota'
): string {
  return `col_v8_${role}_${evalKey.toLowerCase()}_${safeIdSegment(bookId)}`;
}

/**
 * Returns true strictly for real ESO classes (1º–4º ESO), explicitly excluding
 * templates, Bachillerato (1º BAC), demo seed books, and books with LOMLOE disabled.
 */
export function isTargetEsoClass(book: ClassBook): boolean {
  if (book.isTemplate) return false;
  if (DEMO_SEED_BOOK_IDS.has(book.id)) return false;
  if (book.lomloeCurriculumId === 'NONE') return false;

  const metaLevel = parseClassCourseMeta(book.name).levelKey;
  if (metaLevel === '1_BAC' || metaLevel === '2_BAC') return false;
  if (TARGET_ESO_LEVELS.has(metaLevel)) return true;

  const inferred = inferReligionCourseKey(book.name, book.subject);
  return inferred !== null && TARGET_ESO_LEVELS.has(inferred);
}

/**
 * Finds the existing Libreta rubric in the workspace WITHOUT creating a new one.
 * Priority:
 * 1. A RUBRIC column named Libreta/Cuaderno already used in any ESO class (e.g. 1ª Ev.).
 * 2. A rubric in `rubrics` whose title mentions "libreta" (preferred) or "cuaderno" (non-BAC).
 */
export function findExistingLibretaRubricId(
  rubrics: RubricEntity[],
  classes: ClassBook[],
  preferredBook?: ClassBook
): string | undefined {
  const rubricIds = new Set(rubrics.map((r) => r.id));

  const findInBook = (book: ClassBook): string | undefined => {
    for (const tab of book.tabs ?? []) {
      for (const col of tab.columns ?? []) {
        if (col.type !== 'RUBRIC' || !col.rubricId || !rubricIds.has(col.rubricId)) continue;
        const norm = normalizeMatch(col.title);
        if (/\b(libreta|cuaderno)\b/.test(norm) && !norm.includes('personal') && !norm.includes('vital')) {
          return col.rubricId;
        }
      }
    }
    return undefined;
  };

  if (preferredBook) {
    const fromPreferred = findInBook(preferredBook);
    if (fromPreferred) return fromPreferred;
  }

  for (const cls of classes) {
    if (!isTargetEsoClass(cls)) continue;
    const fromCls = findInBook(cls);
    if (fromCls) return fromCls;
  }

  const byLibretaTitle = rubrics.find((r) => /\blibret[ao]\b/.test(normalizeMatch(r.title)));
  if (byLibretaTitle) return byLibretaTitle.id;

  const byCuadernoTitle = rubrics.find((r) => {
    const norm = normalizeMatch(r.title);
    return /\bcuaderno\b/.test(norm) && !norm.includes('personal') && !norm.includes('vital');
  });
  if (byCuadernoTitle) return byCuadernoTitle.id;

  return undefined;
}

function hasCellDataForEntity(entityId: string, cells: Record<string, CellEntity>): boolean {
  const suffix = `::${entityId}`;
  for (const [k, cell] of Object.entries(cells)) {
    if (!k.endsWith(suffix) || !cell) continue;
    if (cell.grade !== null && cell.grade !== undefined && !Number.isNaN(cell.grade)) {
      return true;
    }
    if (typeof cell.comment === 'string' && cell.comment.trim().length > 0) {
      return true;
    }
    if (cell.rubricEval && Object.keys(cell.rubricEval.selections ?? {}).length > 0) {
      return true;
    }
  }
  return false;
}

function isGenericPlaceholderTitle(title: string): boolean {
  const norm = normalizeMatch(title);
  if (!norm) return true;
  return (
    /^(?:actividad|tarea|trabajo|proyecto|prueba|examen|control|test|rubrica|columna|media|nota|comentarios|visado|sello|libreta|cuaderno|actitud|convivencia|participacion|positivos|incidencias|ajustes)(?:\s+\d+|\s*[-±]?\s*0[.,]5)?$/.test(
      norm
    ) ||
    /^(?:nota|media)\s+(?:ev\.?|\d\.?[aªº°]?\s*ev\.?|final|trimestre)/.test(norm) ||
    /^prueba\s+\d/.test(norm)
  );
}

function isExamLikeTitle(title: string): boolean {
  const norm = normalizeMatch(title);
  return (
    /\b(examen|examenes|ex\.?|control|recuperacion|prueba\s+escrita|prueba\s+de\s+sintesis)\b/.test(
      norm
    ) || /^ex\s*[-–:]/.test(norm)
  );
}

function isLibretaLikeTitle(title: string): boolean {
  const norm = normalizeMatch(title);
  return /\b(libreta|cuaderno)\b/.test(norm);
}

function isConvivenciaLikeTitle(title: string): boolean {
  const norm = normalizeMatch(title);
  return /\b(convivencia|actitud|participacion|comportamiento|positivos|incidencias|visado|sello|ajustes)\b/.test(
    norm
  );
}

function isPrimaryEvalAverageCandidate(col: ColumnEntity): boolean {
  if (col.type !== 'AVERAGE' || col.folderId !== null) return false;
  const norm = normalizeMatch(col.title);
  return /(nota\s*(ev|eval|final|trim|\d)|evaluaci|calificaci|final|media\s*(ev|\d))/i.test(norm);
}

function pickPrimaryEvalAverageColumn(tab: TabEntity): ColumnEntity | null {
  const topAvgs = (tab.columns ?? []).filter((c) => c.type === 'AVERAGE' && !c.folderId);
  if (topAvgs.length === 0) return null;
  const named = topAvgs.filter(isPrimaryEvalAverageCandidate);
  if (named.length > 0) {
    return named.sort((a, b) => b.orderIndex - a.orderIndex)[0];
  }
  return topAvgs.sort((a, b) => b.orderIndex - a.orderIndex)[0];
}

function isScheduledRealTask(
  col: ColumnEntity,
  cells: Record<string, CellEntity>,
  libretaRubricId: string | undefined
): boolean {
  if (hasCellDataForEntity(col.id, cells)) return true;
  if (col.type === 'TEXT') return false;
  if (col.type === 'AVERAGE') return false;
  // A rubric task that isn't the Libreta rubric (e.g. "Trabajo: Las religiones") is always a real scheduled task
  if (col.type === 'RUBRIC' && col.rubricId && col.rubricId !== libretaRubricId) {
    return true;
  }
  if (typeof col.date === 'string' && col.date.trim().length > 0) {
    return true;
  }
  if (!isGenericPlaceholderTitle(col.title)) {
    return true;
  }
  if ((col.lomloeCriteriaIds?.length ?? 0) > 0 && !isGenericPlaceholderTitle(col.title)) {
    return true;
  }
  return false;
}

function resolveExistingFolderRole(
  folder: FolderEntity
): 'libreta' | 'trabajos' | 'convivencia' | 'examen' | null {
  const norm = normalizeMatch(folder.title);
  if (isLibretaLikeTitle(norm)) return 'libreta';
  if (isConvivenciaLikeTitle(norm)) return 'convivencia';
  if (isExamLikeTitle(norm)) return 'examen';
  if (/\b(trabajos?|proyectos?|actividades|practicas|tareas)\b/.test(norm)) return 'trabajos';
  return null;
}

function restructureEsoEvalTab(
  book: ClassBook,
  tab: TabEntity,
  evalKey: 'EVAL_2' | 'EVAL_3',
  libretaRubricId: string | undefined,
  defaultColumnWidth: number
): TabEntity {
  const colWidth = Math.max(96, Math.min(220, defaultColumnWidth));
  const oldFolderById = new Map((tab.folders ?? []).map((f) => [f.id, f] as const));

  // Detect any existing folders with manual overrides/comments so we can preserve their IDs if matching role
  const findPreservableFolderId = (
    role: 'libreta' | 'trabajos' | 'convivencia' | 'examen'
  ): string | null => {
    const detId = makeV8FolderId(book.id, evalKey, role);
    if (oldFolderById.has(detId)) return detId;
    for (const f of tab.folders ?? []) {
      if (f.parentFolderId) continue;
      if (resolveExistingFolderRole(f) === role && hasCellDataForEntity(f.id, book.cells)) {
        return f.id;
      }
    }
    return null;
  };

  const libretaFolderId =
    findPreservableFolderId('libreta') ?? makeV8FolderId(book.id, evalKey, 'libreta');
  const trabajosFolderId =
    findPreservableFolderId('trabajos') ?? makeV8FolderId(book.id, evalKey, 'trabajos');
  const convivenciaFolderId =
    findPreservableFolderId('convivencia') ?? makeV8FolderId(book.id, evalKey, 'convivencia');
  const examenFolderId =
    findPreservableFolderId('examen') ?? makeV8FolderId(book.id, evalKey, 'examen');

  const existingLibretaFolder = oldFolderById.get(libretaFolderId);
  const existingTrabajosFolder = oldFolderById.get(trabajosFolderId);
  const existingConvivenciaFolder = oldFolderById.get(convivenciaFolderId);
  const existingExamenFolder = oldFolderById.get(examenFolderId);

  const convivenciaFolder: FolderEntity = {
    ...(existingConvivenciaFolder ?? {}),
    id: convivenciaFolderId,
    title: 'Convivencia',
    color: existingConvivenciaFolder?.color || '#FEF3C7',
    orderIndex: 0,
    isCollapsed: existingConvivenciaFolder?.isCollapsed ?? false,
    summaryMode: 'BASE_MODULATOR',
    baseScore: ESO_CONVIVENCIA_BASE_SCORE,
    ignoreEmpty: true,
    colorMode: existingConvivenciaFolder?.colorMode ?? 'CELL_BG',
    lomloeCriteriaIds: [...ESO_CONVIVENCIA_LOMLOE_CRITERIA],
  };
  delete convivenciaFolder.parentFolderId;

  const libretaFolder: FolderEntity = {
    ...(existingLibretaFolder ?? {}),
    id: libretaFolderId,
    title: 'Libreta',
    color: existingLibretaFolder?.color || '#DCFCE7',
    orderIndex: 1,
    isCollapsed: existingLibretaFolder?.isCollapsed ?? false,
    summaryMode: existingLibretaFolder?.summaryMode ?? 'ARITHMETIC_MEAN',
    ignoreEmpty: existingLibretaFolder?.ignoreEmpty ?? true,
    colorMode: existingLibretaFolder?.colorMode ?? 'CELL_BG',
    lomloeCriteriaIds: [...ESO_LIBRETA_LOMLOE_CRITERIA],
  };
  delete libretaFolder.parentFolderId;

  const trabajosFolder: FolderEntity = {
    ...(existingTrabajosFolder ?? {}),
    id: trabajosFolderId,
    title: 'Trabajos',
    color: existingTrabajosFolder?.color || '#DBEAFE',
    orderIndex: 2,
    isCollapsed: existingTrabajosFolder?.isCollapsed ?? false,
    summaryMode: existingTrabajosFolder?.summaryMode ?? 'ARITHMETIC_MEAN',
    ignoreEmpty: existingTrabajosFolder?.ignoreEmpty ?? true,
    colorMode: existingTrabajosFolder?.colorMode ?? 'CELL_BG',
  };
  delete trabajosFolder.parentFolderId;

  const examenFolder: FolderEntity = {
    ...(existingExamenFolder ?? {}),
    id: examenFolderId,
    title: 'Exámenes',
    color: existingExamenFolder?.color || '#FFE4E6',
    orderIndex: 3,
    isCollapsed: existingExamenFolder?.isCollapsed ?? false,
    summaryMode: existingExamenFolder?.summaryMode ?? 'ARITHMETIC_MEAN',
    ignoreEmpty: existingExamenFolder?.ignoreEmpty ?? true,
    colorMode: existingExamenFolder?.colorMode ?? 'CELL_BG',
  };
  delete examenFolder.parentFolderId;

  // Identify primary evaluation AVERAGE column to reuse its ID (preserving General tab links!)
  const existingPrimaryAvg = pickPrimaryEvalAverageColumn(tab);
  const primaryAvgId = existingPrimaryAvg?.id ?? makeV8ColumnId(book.id, evalKey, 'nota');
  const defaultEvalAvgTitle = evalKey === 'EVAL_2' ? 'Nota 2.ª Ev.' : 'Nota 3.ª Ev.';

  // Preserve any nested subfolders that actually contain data or scheduled tasks (e.g. Plickers inside Libreta)
  const preservedSubfolders: FolderEntity[] = [];
  const preservedSubfolderIds = new Set<string>();
  const oldCols = tab.columns ?? [];

  for (const oldF of tab.folders ?? []) {
    if (!oldF.parentFolderId) continue;
    const subCols = oldCols.filter((c) => c.folderId === oldF.id);
    const subHasRealContent =
      hasCellDataForEntity(oldF.id, book.cells) ||
      subCols.some((c) => isScheduledRealTask(c, book.cells, libretaRubricId));
    if (!subHasRealContent) continue;

    const parentOld = oldFolderById.get(oldF.parentFolderId);
    const parentRole = parentOld ? resolveExistingFolderRole(parentOld) : null;
    const mappedParentId =
      parentRole === 'libreta'
        ? libretaFolderId
        : parentRole === 'examen'
          ? examenFolderId
          : parentRole === 'convivencia'
            ? convivenciaFolderId
            : trabajosFolderId;
    preservedSubfolders.push({
      ...oldF,
      parentFolderId: mappedParentId,
    });
    preservedSubfolderIds.add(oldF.id);
  }

  // Classify and preserve existing columns
  const libretaCols: ColumnEntity[] = [];
  const trabajosCols: ColumnEntity[] = [];
  const convivenciaPreservedCols: ColumnEntity[] = [];
  const examenCols: ColumnEntity[] = [];
  const standalonePreservedCols: ColumnEntity[] = [];
  const subFolderCols: ColumnEntity[] = [];

  const sortedOldCols = [...oldCols].sort((a, b) => a.orderIndex - b.orderIndex);

  for (const col of sortedOldCols) {
    if (col.id === primaryAvgId) continue;

    // Columns inside a preserved subfolder stay there
    if (col.folderId && preservedSubfolderIds.has(col.folderId)) {
      subFolderCols.push(col);
      continue;
    }

    const hasData = hasCellDataForEntity(col.id, book.cells);

    // Preserve TEXT columns with actual comments standalone
    if (col.type === 'TEXT') {
      if (hasData) {
        standalonePreservedCols.push({ ...col, folderId: null });
      }
      continue;
    }

    // Drop redundant empty AVERAGE columns (keep only if it has comments/data and isn't primary)
    if (col.type === 'AVERAGE') {
      continue;
    }

    const oldParent = col.folderId ? oldFolderById.get(col.folderId) : undefined;
    const oldParentRole = oldParent ? resolveExistingFolderRole(oldParent) : null;

    // Check if this is already the Libreta rubric task (with or without data)
    const isExistingLibretaRubricCol =
      (col.type === 'RUBRIC' && libretaRubricId !== undefined && col.rubricId === libretaRubricId) ||
      (isLibretaLikeTitle(col.title) && (hasData || col.type === 'RUBRIC'));

    if (isExistingLibretaRubricCol) {
      libretaCols.push({
        ...col,
        folderId: libretaFolderId,
        type: col.type === 'RUBRIC' || !hasData ? 'RUBRIC' : col.type,
        rubricId: col.type === 'RUBRIC' || !hasData ? (col.rubricId ?? libretaRubricId) : col.rubricId,
      });
      continue;
    }

    // Check if this is a Convivencia column
    if (isConvivenciaLikeTitle(col.title) || oldParentRole === 'convivencia') {
      // Keep only if it already has student grades/comments or is already our v8 Visado/Ajustes column
      const isV8ConvCol =
        col.id === makeV8ColumnId(book.id, evalKey, 'visado1') ||
        col.id === makeV8ColumnId(book.id, evalKey, 'ajustes');
      if (hasData || isV8ConvCol) {
        convivenciaPreservedCols.push({
          ...col,
          folderId: convivenciaFolderId,
        });
      }
      continue;
    }

    // Only keep scheduled/real tasks or columns with grades/comments
    if (!isScheduledRealTask(col, book.cells, libretaRubricId)) {
      continue;
    }

    // Classify real/graded tasks into Examen vs Libreta vs Trabajos
    if (isExamLikeTitle(col.title) || oldParentRole === 'examen') {
      examenCols.push({
        ...col,
        folderId: examenFolderId,
      });
    } else if (isLibretaLikeTitle(col.title) || oldParentRole === 'libreta') {
      libretaCols.push({
        ...col,
        folderId: libretaFolderId,
      });
    } else {
      trabajosCols.push({
        ...col,
        folderId: trabajosFolderId,
      });
    }
  }

  // Ensure Libreta has the rubric task linked to the existing Libreta rubric
  if (libretaCols.length === 0) {
    libretaCols.push({
      id: makeV8ColumnId(book.id, evalKey, 'libreta'),
      folderId: libretaFolderId,
      title: 'Libreta',
      description: 'Evaluación de la libreta con la rúbrica oficial del cuaderno.',
      color: '#FFFFFF',
      width: colWidth,
      orderIndex: 0,
      type: 'RUBRIC',
      headerOrientation: 'HORIZONTAL',
      minValue: 0,
      maxValue: 10,
      decimals: 2,
      passThreshold: book.passThreshold ?? 5,
      colorMode: 'CELL_BG',
      rubricId: libretaRubricId,
      rubricShowPercentage: false,
    });
  }

  // Ensure Trabajos has at least "Trabajo 1" (unless real/graded tasks were already moved into Trabajos)
  if (trabajosCols.length === 0) {
    trabajosCols.push({
      id: makeV8ColumnId(book.id, evalKey, 'trabajo1'),
      folderId: trabajosFolderId,
      title: 'Trabajo 1',
      color: '#FFFFFF',
      width: colWidth,
      orderIndex: 0,
      type: 'NUMERIC',
      headerOrientation: 'HORIZONTAL',
      minValue: 0,
      maxValue: 10,
      decimals: 2,
      passThreshold: book.passThreshold ?? 5,
      colorMode: 'CELL_BG',
    });
  }

  // Ensure Convivencia has "Visado 1" (10 / 5 / 0 quick stamp) and "Ajustes ±0,5" (quick counter)
  const visado1Id = makeV8ColumnId(book.id, evalKey, 'visado1');
  const ajustesId = makeV8ColumnId(book.id, evalKey, 'ajustes');

  const hasVisadoCol = convivenciaPreservedCols.some(
    (c) => c.id === visado1Id || c.editorMode === 'QUICK_STAMP'
  );
  const hasAjustesCol = convivenciaPreservedCols.some(
    (c) =>
      c.id === ajustesId ||
      c.editorMode === 'QUICK_COUNTER' ||
      c.editorMode === 'COUNTER_POS' ||
      c.editorMode === 'COUNTER_NEG'
  );

  const convivenciaCols: ColumnEntity[] = [];
  if (!hasVisadoCol) {
    convivenciaCols.push({
      id: visado1Id,
      folderId: convivenciaFolderId,
      title: 'Visado 1',
      description: 'Sello rápido de 10 segundos (10 = OK mantiene el 8 · 5 = a medias · 0 = sin hacer).',
      color: '#FFFFFF',
      width: Math.min(colWidth, 96),
      orderIndex: 0,
      type: 'NUMERIC',
      headerOrientation: 'HORIZONTAL',
      editorMode: 'QUICK_STAMP',
      minValue: 0,
      maxValue: 10,
      decimals: 0,
      passThreshold: 5,
      colorMode: 'CELL_BG',
      excludeFromEducamos: true,
    });
  }
  if (!hasAjustesCol) {
    convivenciaCols.push({
      id: ajustesId,
      folderId: convivenciaFolderId,
      title: 'Ajustes ±0,5',
      description: 'Positivos (+0,5) e incidencias observables (-0,5) sobre la base de 8.',
      color: '#FFFFFF',
      width: Math.min(colWidth, 104),
      orderIndex: 1,
      type: 'NUMERIC',
      headerOrientation: 'HORIZONTAL',
      editorMode: 'QUICK_COUNTER',
      counterStep: 0.5,
      minValue: -10,
      maxValue: 10,
      decimals: 1,
      passThreshold: 0,
      colorMode: 'NONE',
      excludeFromEducamos: true,
    });
  }
  // Keep any previously graded/preserved Convivencia columns alongside them
  for (const pc of convivenciaPreservedCols) {
    convivenciaCols.push(pc);
  }

  // Ensure Examen has at least "Examen" (unless real/graded exam tasks were already moved into Examen)
  if (examenCols.length === 0) {
    examenCols.push({
      id: makeV8ColumnId(book.id, evalKey, 'examen'),
      folderId: examenFolderId,
      title: 'Examen',
      color: '#FFFFFF',
      width: colWidth,
      orderIndex: 0,
      type: 'NUMERIC',
      headerOrientation: 'HORIZONTAL',
      minValue: 0,
      maxValue: 10,
      decimals: 2,
      passThreshold: book.passThreshold ?? 5,
      colorMode: 'CELL_BG',
    });
  }

  // Build/update the main evaluation AVERAGE column with official ESO weights (15/25/20/40)
  const primaryAvgCol: ColumnEntity = {
    ...(existingPrimaryAvg ?? {}),
    id: primaryAvgId,
    folderId: null,
    title: existingPrimaryAvg?.title?.trim() || defaultEvalAvgTitle,
    description: '15% Convivencia · 25% Libreta · 20% Trabajos · 40% Exámenes',
    color: existingPrimaryAvg?.color || '#FEF9C3',
    width: existingPrimaryAvg?.width ?? Math.max(96, colWidth),
    orderIndex: 99,
    type: 'AVERAGE',
    headerOrientation: 'HORIZONTAL',
    minValue: existingPrimaryAvg?.minValue ?? 0,
    maxValue: existingPrimaryAvg?.maxValue ?? 10,
    decimals: existingPrimaryAvg?.decimals ?? 2,
    passThreshold: existingPrimaryAvg?.passThreshold ?? book.passThreshold ?? 5,
    colorMode: existingPrimaryAvg?.colorMode ?? 'CELL_BG',
    averageConfig: {
      sourceColumnIds: [convivenciaFolderId, libretaFolderId, trabajosFolderId, examenFolderId],
      weights: {
        [convivenciaFolderId]: ESO_EVAL_WEIGHTS.convivencia,
        [libretaFolderId]: ESO_EVAL_WEIGHTS.libreta,
        [trabajosFolderId]: ESO_EVAL_WEIGHTS.trabajos,
        [examenFolderId]: ESO_EVAL_WEIGHTS.examen,
      },
      ignoreEmpty: true,
    },
  };

  // Re-index child columns sequentially inside each folder
  const orderedColumns: ColumnEntity[] = [
    ...convivenciaCols.map((c, idx) => ({ ...c, orderIndex: idx })),
    ...libretaCols.map((c, idx) => ({ ...c, orderIndex: idx })),
    ...trabajosCols.map((c, idx) => ({ ...c, orderIndex: idx })),
    ...examenCols.map((c, idx) => ({ ...c, orderIndex: idx })),
    ...subFolderCols,
    primaryAvgCol,
    ...standalonePreservedCols,
  ];

  const desiredTopOrder: string[] = [
    convivenciaFolderId,
    libretaFolderId,
    trabajosFolderId,
    examenFolderId,
    primaryAvgId,
    ...standalonePreservedCols.map((c) => c.id),
  ];

  const rebuiltTab: TabEntity = {
    ...tab,
    folders: [
      convivenciaFolder,
      libretaFolder,
      trabajosFolder,
      examenFolder,
      ...preservedSubfolders,
    ],
    columns: orderedColumns,
    itemOrder: desiredTopOrder,
  };

  return syncTabOrderIndices(rebuiltTab, desiredTopOrder);
}

/**
 * Migración v8: Reestructura exclusivamente 2.ª y 3.ª Evaluación de todas las clases
 * reales de la ESO (1º–4º ESO) según el nuevo modelo de Religión Católica:
 * - Libreta (25%, criterios 1.1, 3.1, 5.1, rúbrica de libreta existente)
 * - Trabajos (20%, conserva tareas programadas/con notas o crea "Trabajo 1")
 * - Convivencia (15%, criterios 2.1, 2.2, modo BASE_MODULATOR base 8 + Visado 1 [10/5/0] + Ajustes ±0,5)
 * - Examen (40%, conserva exámenes programados/con notas o crea "Examen")
 *
 * NO toca 1.ª Evaluación, General, ni 1.º Bachillerato. Idempotente y determinista.
 */
export function applyEsoEval23RestructureV8(
  rubrics: RubricEntity[],
  classes: ClassBook[],
  defaultColumnWidth = 108
): ClassBook[] {
  const targetKeys: readonly ('EVAL_2' | 'EVAL_3')[] = ['EVAL_2', 'EVAL_3'];

  return classes.map((book) => {
    if (!isTargetEsoClass(book)) return book;

    const libretaRubricId = findExistingLibretaRubricId(rubrics, classes, book);
    let bookChanged = false;

    const targetTabMap = new Map<string, 'EVAL_2' | 'EVAL_3'>();
    for (const key of targetKeys) {
      const tab = findFixedTabInBook(book, key);
      if (tab && (getTabFixedKey(tab) as FixedTabKey | null) === key) {
        targetTabMap.set(tab.id, key);
      }
    }

    if (targetTabMap.size === 0) return book;

    const nextTabs = (book.tabs ?? []).map((tab) => {
      const evalKey = targetTabMap.get(tab.id);
      if (!evalKey) return tab;
      bookChanged = true;
      return restructureEsoEvalTab(book, tab, evalKey, libretaRubricId, defaultColumnWidth);
    });

    if (!bookChanged) return book;
    return recalculateBook({ ...book, tabs: nextTabs }, rubrics);
  });
}

/**
 * Migración v9: Coloca en 2.ª y 3.ª Evaluación de todos los cursos de ESO las carpetas
 * en el orden: Convivencia, Libreta, Trabajos, Exámenes (renombrando "Examen" -> "Exámenes"),
 * preservando intactos todos los IDs, notas, comentarios, rúbricas y criterios.
 */
export function applyEsoFolderOrderV9(classes: ClassBook[]): ClassBook[] {
  const targetKeys = new Set<FixedTabKey>(['EVAL_2', 'EVAL_3']);

  return classes.map((book) => {
    if (!isTargetEsoClass(book)) return book;

    let bookChanged = false;
    const nextTabs = (book.tabs ?? []).map((tab) => {
      const fKey = getTabFixedKey(tab);
      if (!fKey || !targetKeys.has(fKey)) return tab;

      const rootFolders = (tab.folders ?? []).filter((f) => !f.parentFolderId);
      const findByRole = (role: 'convivencia' | 'libreta' | 'trabajos' | 'examen') =>
        rootFolders.find((f) => resolveExistingFolderRole(f) === role);

      const fConv = findByRole('convivencia');
      const fLib = findByRole('libreta');
      const fTrab = findByRole('trabajos');
      const fExam = findByRole('examen');

      const priorityFolderIds = [fConv?.id, fLib?.id, fTrab?.id, fExam?.id].filter(
        (id): id is string => Boolean(id)
      );
      if (priorityFolderIds.length === 0) return tab;

      const prioritySet = new Set(priorityFolderIds);
      const currentOrder =
        tab.itemOrder && tab.itemOrder.length > 0
          ? tab.itemOrder
          : [
              ...rootFolders.map((f) => f.id),
              ...(tab.columns ?? []).filter((c) => !c.folderId).map((c) => c.id),
            ];
      const remainingTopIds = currentOrder.filter((id) => !prioritySet.has(id));
      const desiredOrder = [...priorityFolderIds, ...remainingTopIds];

      const nextFolders = (tab.folders ?? []).map((f) => {
        if (fExam && f.id === fExam.id && normalizeMatch(f.title) === 'examen') {
          return { ...f, title: 'Exámenes' };
        }
        return f;
      });

      const nextColumns = (tab.columns ?? []).map((c) => {
        if (c.type !== 'AVERAGE' || !c.averageConfig) return c;
        const src = c.averageConfig.sourceColumnIds ?? [];
        const hasAll = priorityFolderIds.every((id) => src.includes(id));
        if (!hasAll) return c;
        const restSrc = src.filter((id) => !prioritySet.has(id));
        return {
          ...c,
          ...(c.description?.includes('25% Libreta · 20% Trabajos · 15% Convivencia · 40% Examen')
            ? { description: '15% Convivencia · 25% Libreta · 20% Trabajos · 40% Exámenes' }
            : {}),
          averageConfig: {
            ...c.averageConfig,
            sourceColumnIds: [...priorityFolderIds, ...restSrc],
          },
        };
      });

      bookChanged = true;
      return syncTabOrderIndices(
        {
          ...tab,
          folders: nextFolders,
          columns: nextColumns,
        },
        desiredOrder
      );
    });

    return bookChanged ? { ...book, tabs: nextTabs } : book;
  });
}

export function makeV10PlickersFolderId(
  bookId: string,
  evalKey: 'EVAL_2' | 'EVAL_3'
): string {
  return `fld_v10_plickers_${evalKey.toLowerCase()}_${safeIdSegment(bookId)}`;
}

export function makeV10Plickers1ColumnId(
  bookId: string,
  evalKey: 'EVAL_2' | 'EVAL_3'
): string {
  return `col_v10_plickers1_${evalKey.toLowerCase()}_${safeIdSegment(bookId)}`;
}

export function isAusenciasColumnTitle(title: string | null | undefined): boolean {
  const norm = normalizeMatch(title);
  if (!norm) return false;
  return /^(?:ausencias?|faltas?(?:\s+de\s+asistencia)?|asistencia|control\s+de\s+(?:asistencia|ausencias|faltas))(?:\s+\d+|\s*[-–:.]\s*.*)?$/.test(
    norm
  );
}

/**
 * Migración v10:
 * 1. Elimina las columnas de ausencias/faltas de asistencia que no se utilizan en todas las clases.
 * 2. En todas las clases reales de ESO (2.ª y 3.ª Evaluación), añade dentro de la carpeta `Libreta`
 *    una subcarpeta `Plickers` (media aritmética de todos los Plickers) con `Plickers 1`, y configura
 *    `Libreta` como media ponderada: 80% rúbrica Libreta (20% global) + 20% Plickers (5% global).
 */
export function applyV10RemoveAusenciasAndAddPlickers(
  rubrics: RubricEntity[],
  classes: ClassBook[],
  defaultColumnWidth = 108
): ClassBook[] {
  const colWidth = Math.max(96, Math.min(200, defaultColumnWidth));
  const targetKeys = new Set<FixedTabKey>(['EVAL_2', 'EVAL_3']);

  return classes.map((book) => {
    if (book.isTemplate) return book;

    let bookChanged = false;
    const removedColIds = new Set<string>();
    const isEso = isTargetEsoClass(book);

    const nextTabs = (book.tabs ?? []).map((tab) => {
      let tabChanged = false;
      let nextFolders = [...(tab.folders ?? [])];
      let nextColumns = [...(tab.columns ?? [])];
      let nextItemOrder = tab.itemOrder ? [...tab.itemOrder] : undefined;

      // 1. Remove attendance / ausencias columns across all tabs
      const keptCols: ColumnEntity[] = [];
      for (const col of nextColumns) {
        if (isAusenciasColumnTitle(col.title)) {
          removedColIds.add(col.id);
          tabChanged = true;
        } else {
          keptCols.push(col);
        }
      }
      if (tabChanged) {
        nextColumns = keptCols;
        // Remove empty attendance-only folders if any
        const removedFolderIds = new Set<string>();
        nextFolders = nextFolders.filter((f) => {
          const hasChildren =
            nextColumns.some((c) => c.folderId === f.id) ||
            nextFolders.some((sf) => sf.parentFolderId === f.id);
          if (!hasChildren && isAusenciasColumnTitle(f.title)) {
            removedFolderIds.add(f.id);
            return false;
          }
          return true;
        });
        nextFolders = nextFolders.map((f) => {
          if (!f.columnWeights) return f;
          const cleanedW: Record<string, number> = {};
          let wChanged = false;
          for (const [k, v] of Object.entries(f.columnWeights)) {
            if (removedColIds.has(k) || removedFolderIds.has(k)) {
              wChanged = true;
            } else {
              cleanedW[k] = v;
            }
          }
          return wChanged ? { ...f, columnWeights: cleanedW } : f;
        });
        if (nextItemOrder) {
          nextItemOrder = nextItemOrder.filter(
            (id) => !removedColIds.has(id) && !removedFolderIds.has(id)
          );
        }
      }

      // 2. For ESO 2ª & 3ª Evaluación: ensure Plickers subfolder inside Libreta with 80/20 weighted mean
      const fKey = getTabFixedKey(tab);
      if (isEso && fKey && targetKeys.has(fKey)) {
        const evalKey = fKey as 'EVAL_2' | 'EVAL_3';
        const libretaFolder = nextFolders.find(
          (f) => !f.parentFolderId && resolveExistingFolderRole(f) === 'libreta'
        );

        if (libretaFolder) {
          const detPlickersFolderId = makeV10PlickersFolderId(book.id, evalKey);
          let plickersFolder = nextFolders.find(
            (f) =>
              f.id === detPlickersFolderId ||
              (f.parentFolderId === libretaFolder.id && /\bplickers\b/.test(normalizeMatch(f.title)))
          );

          if (!plickersFolder) {
            plickersFolder = {
              id: detPlickersFolderId,
              parentFolderId: libretaFolder.id,
              title: 'Plickers',
              color: '#CCFBF1',
              orderIndex: 99,
              isCollapsed: false,
              summaryMode: 'ARITHMETIC_MEAN',
              ignoreEmpty: true,
              colorMode: 'CELL_BG',
            };
            nextFolders.push(plickersFolder);
            tabChanged = true;
          } else {
            nextFolders = nextFolders.map((f) =>
              f.id === plickersFolder!.id
                ? {
                    ...f,
                    parentFolderId: libretaFolder.id,
                    summaryMode: f.summaryMode ?? 'ARITHMETIC_MEAN',
                    ignoreEmpty: f.ignoreEmpty ?? true,
                    colorMode: f.colorMode ?? 'CELL_BG',
                  }
                : f
            );
            tabChanged = true;
          }

          // Ensure at least "Plickers 1" exists inside the Plickers subfolder
          const plickersCols = nextColumns.filter((c) => c.folderId === plickersFolder!.id);
          if (plickersCols.length === 0) {
            nextColumns.push({
              id: makeV10Plickers1ColumnId(book.id, evalKey),
              folderId: plickersFolder.id,
              title: 'Plickers 1',
              description: 'Cuestionario Plickers (cuenta dentro del 5% de la nota global).',
              color: '#FFFFFF',
              width: Math.min(colWidth, 104),
              orderIndex: 0,
              type: 'NUMERIC',
              headerOrientation: 'HORIZONTAL',
              minValue: 0,
              maxValue: 10,
              decimals: 2,
              passThreshold: book.passThreshold ?? 5,
              colorMode: 'CELL_BG',
            });
            tabChanged = true;
          }

          // Configure Libreta folder as WEIGHTED_MEAN: 80% Libreta rubric (20% global) + 20% Plickers (5% global)
          const libretaDirectCols = nextColumns
            .filter((c) => c.folderId === libretaFolder.id && c.type !== 'TEXT')
            .sort((a, b) => a.orderIndex - b.orderIndex);
          const rubricLibretaCol =
            libretaDirectCols.find((c) => c.type === 'RUBRIC') ??
            libretaDirectCols.find((c) => isLibretaLikeTitle(c.title)) ??
            libretaDirectCols[0];

          const nextWeights: Record<string, number> = {
            ...(libretaFolder.columnWeights ?? {}),
            [plickersFolder.id]: ESO_LIBRETA_INTERNAL_WEIGHTS.plickers,
          };
          if (rubricLibretaCol) {
            nextWeights[rubricLibretaCol.id] = ESO_LIBRETA_INTERNAL_WEIGHTS.rubric;
          }

          nextFolders = nextFolders.map((f) => {
            if (f.id === libretaFolder.id) {
              return {
                ...f,
                summaryMode: 'WEIGHTED_MEAN',
                ignoreEmpty: true,
                columnWeights: nextWeights,
              };
            }
            if (f.id === plickersFolder!.id) {
              return {
                ...f,
                orderIndex: Math.max(...libretaDirectCols.map((c) => c.orderIndex), 0) + 1,
              };
            }
            return f;
          });
          tabChanged = true;
        }
      }

      if (!tabChanged) return tab;
      bookChanged = true;
      return syncTabOrderIndices(
        {
          ...tab,
          folders: nextFolders,
          columns: nextColumns,
          itemOrder: nextItemOrder,
        },
        nextItemOrder
      );
    });

    if (!bookChanged) return book;

    let nextCells = book.cells;
    if (removedColIds.size > 0) {
      nextCells = {};
      for (const [k, cell] of Object.entries(book.cells ?? {})) {
        const colId = k.split('::')[1];
        if (colId && removedColIds.has(colId)) continue;
        nextCells[k] = cell;
      }
    }

    const updatedBook: ClassBook = {
      ...book,
      tabs: nextTabs,
      cells: nextCells,
    };
    const { book: pruned } = pruneOrphanAverageSources(updatedBook);
    return recalculateBook(pruned, rubrics);
  });
}
