import { describe, expect, it } from 'vitest';
import {
  applyEsoEval23RestructureV8,
  ESO_CONVIVENCIA_BASE_SCORE,
  ESO_CONVIVENCIA_LOMLOE_CRITERIA,
  ESO_EVAL_WEIGHTS,
  ESO_LIBRETA_INTERNAL_WEIGHTS,
  ESO_LIBRETA_LOMLOE_CRITERIA,
  isAusenciasColumnTitle,
} from '../../data/esoEval23Restructure';
import { DEFAULT_LOMLOE_KEY_COMPETENCES, DEFAULT_LOMLOE_RELIGION_CURRICULA } from '../../data/lomloeReligion';
import { hydrateWorkspace } from '../../services/storage';
import {
  cellKey,
  type ClassBook,
  type GradebookWorkspace,
  type RubricEntity,
} from '../../types/gradebook';
import { findFixedTabInBook } from '../fixedTabs';
import { computeFolderSummary, recalculateBook } from '../gradeMath';
import { computeStudentLomloeStats, resolveBookCurriculum } from '../lomloe';
import { collectPendingItems } from '../pendingItems';
import {
  buildQuickRecurringColumnPayload,
  computeNextRecurringNumber,
  detectFolderQuickRecurringKind,
  getQuickRecurringSuggestionsForTab,
} from '../quickRecurringTasks';
import { mergeWorkspaces3Way } from '../syncEngine';

const EXISTING_LIBRETA_RUBRIC: RubricEntity = {
  id: 'rub-libreta-oficial',
  title: 'Rúbrica de Libreta',
  description: 'Rúbrica existente en el cuaderno',
  minScore: 0,
  maxScore: 10,
  decimals: 2,
  levels: [
    { id: 'l-100', title: 'Excelente', percentage: 100, color: '#DCFCE7' },
    { id: 'l-50', title: 'Suficiente', percentage: 50, color: '#FEF9C3' },
    { id: 'l-0', title: 'Insuficiente', percentage: 0, color: '#FFE4E6' },
  ],
  criteria: [{ id: 'c-1', title: 'Orden y tareas', weight: 100 }],
  descriptors: {},
};

function makeBook(overrides: Partial<ClassBook>): ClassBook {
  return {
    id: 'cls-base',
    name: '2º ESO A · Manises',
    subject: 'Religión Católica',
    year: '2026-2027',
    color: '#93C5FD',
    passThreshold: 5,
    sortMode: 'LAST_ASC',
    students: [
      { id: 'st-1', firstName: 'Ana', lastName: 'García', tags: [], orderIndex: 0 },
      { id: 'st-2', firstName: 'Luis', lastName: 'Pérez', tags: [], orderIndex: 1 },
    ],
    tabs: [],
    cells: {},
    ...overrides,
  };
}

describe('Reestructuración ESO 2ª y 3ª Evaluación (v8) + Convivencia BASE_MODULATOR + LOMLOE en carpetas', () => {
  it('computes Convivencia BASE_MODULATOR (base 8) accurately across all stamp and ±0.5 cases', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 7,
      rubrics: [EXISTING_LIBRETA_RUBRIC],
      classes: [makeBook({ id: 'cls-2a', name: '2º ESO A' })],
    };

    const ws = hydrateWorkspace(raw)!;
    const book = ws.classes[0];
    const eval2 = findFixedTabInBook(book, 'EVAL_2')!;
    const eval3 = findFixedTabInBook(book, 'EVAL_3')!;

    const convFolder = eval2.folders.find((f) => f.title === 'Convivencia')!;
    const visado1 = eval2.columns.find((c) => c.folderId === convFolder.id && c.editorMode === 'QUICK_STAMP')!;
    const ajustes = eval2.columns.find((c) => c.folderId === convFolder.id && c.editorMode === 'QUICK_COUNTER')!;
    const notaEv2 = eval2.columns.find((c) => c.type === 'AVERAGE')!;

    expect(convFolder.summaryMode).toBe('BASE_MODULATOR');
    expect(convFolder.baseScore).toBe(ESO_CONVIVENCIA_BASE_SCORE);
    expect(visado1.editorMode).toBe('QUICK_STAMP');
    expect(ajustes.editorMode).toBe('QUICK_COUNTER');
    expect(ajustes.counterStep).toBe(0.5);

    // 1. Completely empty -> null (so 3ª Ev. never shows phantom 8.00 before starting)
    const convChildren = eval2.columns.filter((c) => c.folderId === convFolder.id);
    expect(computeFolderSummary(convFolder, convChildren, 'st-1', book)).toBeNull();
    const conv3 = eval3.folders.find((f) => f.title === 'Convivencia')!;
    const conv3Children = eval3.columns.filter((c) => c.folderId === conv3.id);
    expect(computeFolderSummary(conv3, conv3Children, 'st-1', book)).toBeNull();

    // Add a second Visado column to test multi-session averages
    const visado2 = { ...visado1, id: 'col-visado-2', title: 'Visado 2', orderIndex: 2 };
    eval2.columns.push(visado2);
    const allConvChildren = eval2.columns.filter((c) => c.folderId === convFolder.id);

    // 2. All 10s keep base 8.00
    book.cells[cellKey('st-1', visado1.id)] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', visado2.id)] = { grade: 10, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-1', book)).toBe(8);

    // 3. Lower stamp drops base proportionally: (10 + 5)/2 = 7.5 -> 8 * 0.75 = 6.00
    book.cells[cellKey('st-1', visado2.id)] = { grade: 5, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-1', book)).toBe(6);

    // 4. Zero stamp: (10 + 0)/2 = 5 -> 8 * 0.5 = 4.00
    book.cells[cellKey('st-1', visado2.id)] = { grade: 0, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-1', book)).toBe(4);

    // 5. Plus modulator +0.5 / +1.5 / clamping at 10
    book.cells[cellKey('st-1', visado2.id)] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', ajustes.id)] = { grade: 0.5, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-1', book)).toBe(8.5);
    book.cells[cellKey('st-1', ajustes.id)] = { grade: 3, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-1', book)).toBe(10);

    // 6. Minus modulator and clamping at 0
    book.cells[cellKey('st-1', ajustes.id)] = { grade: -1.5, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-1', book)).toBe(6.5);
    book.cells[cellKey('st-1', ajustes.id)] = { grade: -9, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-1', book)).toBe(0);

    // 7. Modulator alone without any visado yet starts from base 8
    book.cells[cellKey('st-2', ajustes.id)] = { grade: -0.5, comment: '' };
    expect(computeFolderSummary(convFolder, allConvChildren, 'st-2', book)).toBe(7.5);

    // 8. Feeds into Nota 2.ª Ev. on 0–10 scale (25/20/15/40 weights)
    const libretaCol = eval2.columns.find((c) => c.title === 'Libreta')!;
    const trabajoCol = eval2.columns.find((c) => c.title === 'Trabajo 1')!;
    const examenCol = eval2.columns.find((c) => c.title === 'Examen')!;
    book.cells[cellKey('st-1', libretaCol.id)] = { grade: 8, comment: '' };
    book.cells[cellKey('st-1', trabajoCol.id)] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', visado1.id)] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', visado2.id)] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', ajustes.id)] = { grade: 0, comment: '' }; // Convivencia = 8.00
    book.cells[cellKey('st-1', examenCol.id)] = { grade: 6, comment: '' };
    const recalc = recalculateBook(book, ws.rubrics);
    // 8*0.25 (2.0) + 10*0.20 (2.0) + 8*0.15 (1.2) + 6*0.40 (2.4) = 7.60
    expect(recalc.cells[cellKey('st-1', notaEv2.id)]?.grade).toBe(7.6);
  });

  it('restructures ONLY 2ª & 3ª Ev. of ESO, leaves 1ª Ev. and 1º BAC untouched, preserves graded/scheduled tasks and reuses existing Libreta rubric', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 7,
      rubrics: [EXISTING_LIBRETA_RUBRIC],
      classes: [
        makeBook({
          id: 'cls-1eso',
          name: '1º ESO A · Manises',
          tabs: [
            {
              id: 'tab-1-gen',
              fixedKey: 'GENERAL',
              title: 'General',
              color: '#E2E8F0',
              orderIndex: 0,
              folders: [],
              columns: [
                {
                  id: 'col-final-global',
                  folderId: null,
                  title: 'Media Curso',
                  color: '#E2E8F0',
                  width: 108,
                  orderIndex: 0,
                  type: 'AVERAGE',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                  averageConfig: {
                    sourceColumnIds: ['col-nota-ev1', 'col-nota-ev2-existing'],
                    weights: { 'col-nota-ev1': 50, 'col-nota-ev2-existing': 50 },
                    ignoreEmpty: true,
                  },
                },
              ],
            },
            {
              id: 'tab-1-ev1',
              fixedKey: 'EVAL_1',
              title: '1.ª Evaluación',
              color: '#DCFCE7',
              orderIndex: 1,
              folders: [],
              columns: [
                {
                  id: 'col-ev1-libreta',
                  folderId: null,
                  title: 'Libreta',
                  color: '#FFFFFF',
                  width: 108,
                  orderIndex: 0,
                  type: 'RUBRIC',
                  rubricId: EXISTING_LIBRETA_RUBRIC.id,
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                },
                {
                  id: 'col-nota-ev1',
                  folderId: null,
                  title: 'Nota 1.ª Ev.',
                  color: '#DCFCE7',
                  width: 108,
                  orderIndex: 1,
                  type: 'AVERAGE',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                  averageConfig: {
                    sourceColumnIds: ['col-ev1-libreta'],
                    weights: { 'col-ev1-libreta': 100 },
                    ignoreEmpty: true,
                  },
                },
              ],
            },
            {
              id: 'tab-1-ev2',
              fixedKey: 'EVAL_2',
              title: '2.ª Evaluación',
              color: '#FEF9C3',
              orderIndex: 2,
              folders: [
                {
                  id: 'fld-old-empty-prueba',
                  title: 'Actitud',
                  color: '#FEF3C7',
                  orderIndex: 0,
                  isCollapsed: false,
                  summaryMode: 'ARITHMETIC_MEAN',
                  ignoreEmpty: true,
                },
              ],
              columns: [
                // Empty test placeholder -> should be replaced cleanly
                {
                  id: 'col-old-placeholder',
                  folderId: 'fld-old-empty-prueba',
                  title: 'Actividad 1',
                  color: '#FFFFFF',
                  width: 108,
                  orderIndex: 0,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'NONE',
                },
                // Real scheduled task with grade -> must be preserved inside Trabajos
                {
                  id: 'col-real-work',
                  folderId: null,
                  title: 'Mural Parábolas',
                  color: '#DBEAFE',
                  width: 108,
                  orderIndex: 1,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                },
                // Scheduled exam with comment -> must be preserved inside Examen
                {
                  id: 'col-real-exam',
                  folderId: null,
                  title: 'Examen Tema 3',
                  color: '#FFE4E6',
                  width: 108,
                  orderIndex: 2,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                },
                // Existing primary Nota Ev. -> ID must be preserved for General tab link
                {
                  id: 'col-nota-ev2-existing',
                  folderId: null,
                  title: 'Nota 2.ª Ev.',
                  color: '#FEF9C3',
                  width: 108,
                  orderIndex: 3,
                  type: 'AVERAGE',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                  averageConfig: { sourceColumnIds: [], weights: {}, ignoreEmpty: true },
                },
              ],
            },
          ],
          cells: {
            [cellKey('st-1', 'col-real-work')]: { grade: 9, comment: 'Excelente mural' },
            [cellKey('st-1', 'col-real-exam')]: { grade: null, comment: 'Pendiente recuperación' },
          },
        }),
        makeBook({
          id: 'cls-1bac',
          name: '1º BAC A · Manises',
          subject: 'Religión Católica',
          tabs: [
            {
              id: 'tab-bac-ev2',
              fixedKey: 'EVAL_2',
              title: '2.ª Evaluación',
              color: '#FEF9C3',
              orderIndex: 2,
              folders: [],
              columns: [
                {
                  id: 'col-bac-cuad',
                  folderId: null,
                  title: 'Cuaderno Personal',
                  color: '#FFFFFF',
                  width: 108,
                  orderIndex: 0,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'NONE',
                },
              ],
            },
          ],
        }),
      ],
    };

    const hydrated = hydrateWorkspace(raw)!;
    expect(hydrated.version).toBe(10);
    // Did NOT create any new rubric for Libreta
    expect(hydrated.rubrics.filter((r) => r.title.toLowerCase().includes('libreta'))).toHaveLength(1);

    // 1º BAC completely untouched
    const bac = hydrated.classes.find((c) => c.id === 'cls-1bac')!;
    const bacEv2 = findFixedTabInBook(bac, 'EVAL_2')!;
    expect(bacEv2.folders).toHaveLength(0);
    expect(bacEv2.columns.map((c) => c.id)).toEqual(['col-bac-cuad']);

    // 1º ESO: 1ª Evaluación untouched
    const eso1 = hydrated.classes.find((c) => c.id === 'cls-1eso')!;
    const ev1 = findFixedTabInBook(eso1, 'EVAL_1')!;
    expect(ev1.folders).toHaveLength(0);
    expect(ev1.columns.map((c) => c.id)).toEqual(['col-ev1-libreta', 'col-nota-ev1']);

    // 1º ESO: 2ª Evaluación restructured cleanly in order Convivencia, Libreta (+ Plickers subfolder), Trabajos, Exámenes
    const ev2 = findFixedTabInBook(eso1, 'EVAL_2')!;
    const rootFolders2 = ev2.folders.filter((f) => !f.parentFolderId);
    expect(rootFolders2.map((f) => f.title)).toEqual(['Convivencia', 'Libreta', 'Trabajos', 'Exámenes']);

    const fConv = ev2.folders.find((f) => f.title === 'Convivencia')!;
    const fLib = ev2.folders.find((f) => f.title === 'Libreta')!;
    const fPlickers = ev2.folders.find((f) => f.parentFolderId === fLib.id && f.title === 'Plickers')!;
    const fTrab = ev2.folders.find((f) => f.title === 'Trabajos')!;
    const fExam = ev2.folders.find((f) => f.title === 'Exámenes')!;
    expect(fPlickers).toBeDefined();
    expect(fLib.summaryMode).toBe('WEIGHTED_MEAN');
    expect(fLib.columnWeights?.[fPlickers.id]).toBe(ESO_LIBRETA_INTERNAL_WEIGHTS.plickers);

    expect(fLib.lomloeCriteriaIds).toEqual([...ESO_LIBRETA_LOMLOE_CRITERIA]);
    expect(fConv.lomloeCriteriaIds).toEqual([...ESO_CONVIVENCIA_LOMLOE_CRITERIA]);
    expect(fConv.summaryMode).toBe('BASE_MODULATOR');
    expect(fConv.baseScore).toBe(8);

    // Empty placeholder removed; real scheduled/graded tasks moved to Trabajos and Examen
    expect(ev2.columns.some((c) => c.id === 'col-old-placeholder')).toBe(false);
    const workCol = ev2.columns.find((c) => c.id === 'col-real-work')!;
    expect(workCol.folderId).toBe(fTrab.id);
    expect(eso1.cells[cellKey('st-1', 'col-real-work')]).toEqual({ grade: 9, comment: 'Excelente mural' });

    const examCol = ev2.columns.find((c) => c.id === 'col-real-exam')!;
    expect(examCol.folderId).toBe(fExam.id);
    expect(eso1.cells[cellKey('st-1', 'col-real-exam')]).toEqual({ grade: null, comment: 'Pendiente recuperación' });

    // Libreta rubric column linked to existing rubric
    const libCol = ev2.columns.find((c) => c.folderId === fLib.id)!;
    expect(libCol.type).toBe('RUBRIC');
    expect(libCol.rubricId).toBe(EXISTING_LIBRETA_RUBRIC.id);

    // Primary Nota 2ª Ev. reused ID and updated weights 15/25/20/40
    const notaEv2 = ev2.columns.find((c) => c.id === 'col-nota-ev2-existing')!;
    expect(notaEv2).toBeDefined();
    expect(notaEv2.averageConfig?.sourceColumnIds).toEqual([fConv.id, fLib.id, fTrab.id, fExam.id]);
    expect(notaEv2.averageConfig?.weights).toEqual({
      [fConv.id]: ESO_EVAL_WEIGHTS.convivencia,
      [fLib.id]: ESO_EVAL_WEIGHTS.libreta,
      [fTrab.id]: ESO_EVAL_WEIGHTS.trabajos,
      [fExam.id]: ESO_EVAL_WEIGHTS.examen,
    });

    // 3ª Evaluación (previously empty) receives exact default tasks in order Convivencia, Libreta (+ Plickers), Trabajos, Exámenes
    const ev3 = findFixedTabInBook(eso1, 'EVAL_3')!;
    const rootFolders3 = ev3.folders.filter((f) => !f.parentFolderId);
    expect(rootFolders3.map((f) => f.title)).toEqual(['Convivencia', 'Libreta', 'Trabajos', 'Exámenes']);
    const fTrab3 = ev3.folders.find((f) => f.title === 'Trabajos')!;
    const fExam3 = ev3.folders.find((f) => f.title === 'Exámenes')!;
    expect(ev3.columns.filter((c) => c.folderId === fTrab3.id).map((c) => c.title)).toEqual(['Trabajo 1']);
    expect(ev3.columns.filter((c) => c.folderId === fExam3.id).map((c) => c.title)).toEqual(['Examen']);
  });

  it('computes LOMLOE stats from folder criteria without raising false MISSING_LOMLOE pending alerts', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 7,
      rubrics: [EXISTING_LIBRETA_RUBRIC],
      classes: [makeBook({ id: 'cls-4eso', name: '4º ESO B' })],
    };

    const ws = hydrateWorkspace(raw)!;
    const book = ws.classes[0];
    const eval2 = findFixedTabInBook(book, 'EVAL_2')!;
    const fLib = eval2.folders.find((f) => f.title === 'Libreta')!;
    const fConv = eval2.folders.find((f) => f.title === 'Convivencia')!;
    const libCol = eval2.columns.find((c) => c.folderId === fLib.id)!;
    const visado1 = eval2.columns.find((c) => c.folderId === fConv.id && c.editorMode === 'QUICK_STAMP')!;

    book.cells[cellKey('st-1', libCol.id)] = { grade: 9, comment: '' };
    book.cells[cellKey('st-1', visado1.id)] = { grade: 10, comment: '' }; // Convivencia = 8.00

    const curr = resolveBookCurriculum(book, DEFAULT_LOMLOE_RELIGION_CURRICULA)!;
    expect(curr.id).toBe('lomloe-rel-eso-3-4');

    const stats = computeStudentLomloeStats('st-1', [eval2], book.cells, curr, DEFAULT_LOMLOE_KEY_COMPETENCES);
    expect(stats.byCriterion['1.1']?.avg).toBe(9);
    expect(stats.byCriterion['3.1']?.avg).toBe(9);
    expect(stats.byCriterion['5.1']?.avg).toBe(9);
    expect(stats.byCriterion['2.1']?.avg).toBe(8);
    expect(stats.byCriterion['2.2']?.avg).toBe(8);

    // Neither Libreta child nor Visado 1 should trigger MISSING_LOMLOE because their folders hold the criteria
    const pending = collectPendingItems(ws);
    const missingIds = pending.missingLomloe.map((item) => item.column.id);
    expect(missingIds).not.toContain(libCol.id);
    expect(missingIds).not.toContain(visado1.id);
  });

  it('is idempotent and merges deterministically across two offline devices including folder LOMLOE criteria', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 7,
      rubrics: [EXISTING_LIBRETA_RUBRIC],
      classes: [makeBook({ id: 'cls-2b', name: '2º ESO B' })],
    };

    const devA = hydrateWorkspace(structuredClone(raw))!;
    const devB = hydrateWorkspace(structuredClone(raw))!;

    // Re-running v8 directly does not duplicate root folders
    const reRun = applyEsoEval23RestructureV8(devA.rubrics, devA.classes);
    const ev2Before = findFixedTabInBook(devA.classes[0], 'EVAL_2')!;
    const ev2After = findFixedTabInBook(reRun[0], 'EVAL_2')!;
    expect(ev2After.folders.filter((f) => !f.parentFolderId).map((f) => f.id)).toEqual(
      ev2Before.folders.filter((f) => !f.parentFolderId).map((f) => f.id)
    );

    // Remote edits a folder's LOMLOE criteria while local only toggles collapse -> 3-way merge preserves remote criteria
    const devBEdited = structuredClone(devB);
    const remoteConv = findFixedTabInBook(devBEdited.classes[0], 'EVAL_2')!.folders.find(
      (f) => f.title === 'Convivencia'
    )!;
    remoteConv.lomloeCriteriaIds = ['2.1', '2.2', '3.1'];

    const devAEdited = structuredClone(devA);
    const localConv = findFixedTabInBook(devAEdited.classes[0], 'EVAL_2')!.folders.find(
      (f) => f.title === 'Convivencia'
    )!;
    localConv.isCollapsed = true;

    const merged = mergeWorkspaces3Way(devA, devAEdited, devBEdited);
    expect(merged.cellConflicts).toHaveLength(0);
    const mergedConv = findFixedTabInBook(merged.workspace.classes[0], 'EVAL_2')!.folders.find(
      (f) => f.title === 'Convivencia'
    )!;
    expect(mergedConv.lomloeCriteriaIds).toEqual(['2.1', '2.2', '3.1']);
    expect(mergedConv.isCollapsed).toBe(true);
  });

  it('migrates an already-v8 workspace to v9 placing Convivencia before Libreta and renaming Examen -> Exámenes', () => {
    const v8Workspace: Partial<GradebookWorkspace> = {
      version: 8,
      rubrics: [EXISTING_LIBRETA_RUBRIC],
      classes: [
        makeBook({
          id: 'cls-3a',
          name: '3º ESO A',
          tabs: [
            {
              id: 'tab-3a-ev2',
              fixedKey: 'EVAL_2',
              title: '2.ª Evaluación',
              color: '#FEF9C3',
              orderIndex: 2,
              itemOrder: ['f-lib', 'f-trab', 'f-conv', 'f-ex', 'c-nota'],
              folders: [
                { id: 'f-lib', title: 'Libreta', color: '#DCFCE7', orderIndex: 0, isCollapsed: false, summaryMode: 'ARITHMETIC_MEAN', lomloeCriteriaIds: ['1.1', '3.1', '5.1'] },
                { id: 'f-trab', title: 'Trabajos', color: '#DBEAFE', orderIndex: 1, isCollapsed: false, summaryMode: 'ARITHMETIC_MEAN' },
                { id: 'f-conv', title: 'Convivencia', color: '#FEF3C7', orderIndex: 2, isCollapsed: false, summaryMode: 'BASE_MODULATOR', baseScore: 8, lomloeCriteriaIds: ['2.1', '2.2'] },
                { id: 'f-ex', title: 'Examen', color: '#FFE4E6', orderIndex: 3, isCollapsed: false, summaryMode: 'ARITHMETIC_MEAN' },
              ],
              columns: [
                { id: 'c-nota', folderId: null, title: 'Nota 2.ª Ev.', color: '#FEF9C3', width: 108, orderIndex: 4, type: 'AVERAGE', minValue: 0, maxValue: 10, decimals: 2, passThreshold: 5, colorMode: 'CELL_BG', averageConfig: { sourceColumnIds: ['f-lib', 'f-trab', 'f-conv', 'f-ex'], weights: { 'f-lib': 25, 'f-trab': 20, 'f-conv': 15, 'f-ex': 40 }, ignoreEmpty: true } },
              ],
            },
          ],
        }),
      ],
    };

    const migrated = hydrateWorkspace(v8Workspace)!;
    expect(migrated.version).toBe(10);
    const ev2 = findFixedTabInBook(migrated.classes[0], 'EVAL_2')!;
    expect(ev2.itemOrder).toEqual(['f-conv', 'f-lib', 'f-trab', 'f-ex', 'c-nota']);
    expect(ev2.folders.filter((f) => !f.parentFolderId).map((f) => f.title)).toEqual([
      'Convivencia',
      'Libreta',
      'Trabajos',
      'Exámenes',
    ]);
    expect(ev2.columns.find((c) => c.id === 'c-nota')!.averageConfig?.sourceColumnIds).toEqual([
      'f-conv',
      'f-lib',
      'f-trab',
      'f-ex',
    ]);
  });

  it('v10 removes Ausencias columns, creates Plickers subfolder (20% of Libreta = 5% global) and calculates weighted mean accurately', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 9,
      rubrics: [EXISTING_LIBRETA_RUBRIC],
      classes: [
        makeBook({
          id: 'cls-2a-v10',
          name: '2º ESO A',
          tabs: [
            {
              id: 't-ev1',
              fixedKey: 'EVAL_1',
              title: '1.ª Evaluación',
              color: '#DCFCE7',
              orderIndex: 1,
              folders: [],
              columns: [
                {
                  id: 'c-aus-ev1',
                  folderId: null,
                  title: 'Ausencias',
                  color: '#FFFFFF',
                  width: 90,
                  orderIndex: 0,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 50,
                  decimals: 0,
                  passThreshold: 5,
                  colorMode: 'NONE',
                },
                {
                  id: 'c-real-ev1',
                  folderId: null,
                  title: 'La falta de sentido',
                  color: '#FFFFFF',
                  width: 108,
                  orderIndex: 1,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                },
              ],
            },
            {
              id: 't-ev2',
              fixedKey: 'EVAL_2',
              title: '2.ª Evaluación',
              color: '#FEF9C3',
              orderIndex: 2,
              itemOrder: ['f-conv', 'f-lib', 'f-trab', 'f-ex', 'c-aus-ev2', 'c-nota'],
              folders: [
                { id: 'f-conv', title: 'Convivencia', color: '#FEF3C7', orderIndex: 0, isCollapsed: false, summaryMode: 'BASE_MODULATOR', baseScore: 8, lomloeCriteriaIds: ['2.1', '2.2'] },
                { id: 'f-lib', title: 'Libreta', color: '#DCFCE7', orderIndex: 1, isCollapsed: false, summaryMode: 'ARITHMETIC_MEAN', lomloeCriteriaIds: ['1.1', '3.1', '5.1'] },
                { id: 'f-trab', title: 'Trabajos', color: '#DBEAFE', orderIndex: 2, isCollapsed: false, summaryMode: 'ARITHMETIC_MEAN' },
                { id: 'f-ex', title: 'Exámenes', color: '#FFE4E6', orderIndex: 3, isCollapsed: false, summaryMode: 'ARITHMETIC_MEAN' },
              ],
              columns: [
                { id: 'c-vis1', folderId: 'f-conv', title: 'Visado 1', color: '#FFFFFF', width: 96, orderIndex: 0, type: 'NUMERIC', editorMode: 'QUICK_STAMP', minValue: 0, maxValue: 10, decimals: 0, passThreshold: 5, colorMode: 'CELL_BG' },
                { id: 'c-aj', folderId: 'f-conv', title: 'Ajustes ±0,5', color: '#FFFFFF', width: 96, orderIndex: 1, type: 'NUMERIC', editorMode: 'QUICK_COUNTER', counterStep: 0.5, minValue: -10, maxValue: 10, decimals: 1, passThreshold: 0, colorMode: 'NONE' },
                { id: 'c-lib', folderId: 'f-lib', title: 'Libreta', color: '#FFFFFF', width: 108, orderIndex: 0, type: 'RUBRIC', rubricId: EXISTING_LIBRETA_RUBRIC.id, minValue: 0, maxValue: 10, decimals: 2, passThreshold: 5, colorMode: 'CELL_BG' },
                { id: 'c-t1', folderId: 'f-trab', title: 'Trabajo 1', color: '#FFFFFF', width: 108, orderIndex: 0, type: 'NUMERIC', minValue: 0, maxValue: 10, decimals: 2, passThreshold: 5, colorMode: 'CELL_BG' },
                { id: 'c-ex', folderId: 'f-ex', title: 'Examen', color: '#FFFFFF', width: 108, orderIndex: 0, type: 'NUMERIC', minValue: 0, maxValue: 10, decimals: 2, passThreshold: 5, colorMode: 'CELL_BG' },
                { id: 'c-aus-ev2', folderId: null, title: 'Faltas de asistencia', color: '#FFFFFF', width: 90, orderIndex: 9, type: 'NUMERIC', minValue: 0, maxValue: 50, decimals: 0, passThreshold: 5, colorMode: 'NONE' },
                { id: 'c-nota', folderId: null, title: 'Nota 2.ª Ev.', color: '#FEF9C3', width: 108, orderIndex: 10, type: 'AVERAGE', minValue: 0, maxValue: 10, decimals: 2, passThreshold: 5, colorMode: 'CELL_BG', averageConfig: { sourceColumnIds: ['f-conv', 'f-lib', 'f-trab', 'f-ex'], weights: { 'f-conv': 15, 'f-lib': 25, 'f-trab': 20, 'f-ex': 40 }, ignoreEmpty: true } },
              ],
            },
          ],
        }),
      ],
    };

    const ws = hydrateWorkspace(raw)!;
    const book = ws.classes[0];
    const ev1 = findFixedTabInBook(book, 'EVAL_1')!;
    const ev2 = findFixedTabInBook(book, 'EVAL_2')!;

    // Ausencias removed, but unrelated curricular topic "La falta de sentido" preserved!
    expect(isAusenciasColumnTitle('Ausencias')).toBe(true);
    expect(isAusenciasColumnTitle('Faltas de asistencia')).toBe(true);
    expect(isAusenciasColumnTitle('La falta de sentido')).toBe(false);
    expect(ev1.columns.map((c) => c.id)).toEqual(['c-real-ev1']);
    expect(ev2.columns.some((c) => c.id === 'c-aus-ev2')).toBe(false);

    // Plickers subfolder inside Libreta with 80% Libreta rubric + 20% Plickers (20% + 5% global)
    const fLib = ev2.folders.find((f) => f.id === 'f-lib')!;
    const fPlickers = ev2.folders.find((f) => f.parentFolderId === 'f-lib' && f.title === 'Plickers')!;
    expect(fPlickers).toBeDefined();
    expect(fPlickers.summaryMode).toBe('ARITHMETIC_MEAN');
    expect(fLib.summaryMode).toBe('WEIGHTED_MEAN');
    expect(fLib.columnWeights).toEqual({
      'c-lib': 80,
      [fPlickers.id]: 20,
    });

    const p1 = ev2.columns.find((c) => c.folderId === fPlickers.id && c.title === 'Plickers 1')!;
    expect(p1).toBeDefined();
    const p2 = { ...p1, id: 'c-plickers-2', title: 'Plickers 2', orderIndex: 1 };
    ev2.columns.push(p2);

    // Math verification:
    // Libreta rubric = 10 (20% global -> 2.00)
    // Plickers 1 = 4, Plickers 2 = 6 -> Plickers avg = 5 (5% global -> 0.25)
    // => Libreta folder = 10*0.8 + 5*0.2 = 9.00 (25% global -> 2.25)
    // Convivencia = 8 (15% global -> 1.20), Trabajos = 10 (20% -> 2.00), Exámenes = 5 (40% -> 2.00)
    // => Nota 2.ª Ev. = 1.20 + 2.25 + 2.00 + 2.00 = 7.45
    book.cells[cellKey('st-1', 'c-vis1')] = { grade: 10, comment: '' }; // Convivencia = 8
    book.cells[cellKey('st-1', 'c-lib')] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', p1.id)] = { grade: 4, comment: '' };
    book.cells[cellKey('st-1', p2.id)] = { grade: 6, comment: '' };
    book.cells[cellKey('st-1', 'c-t1')] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', 'c-ex')] = { grade: 5, comment: '' };
    const recalc = recalculateBook(book, ws.rubrics);

    const libDirectCols = ev2.columns.filter((c) => c.folderId === 'f-lib');
    expect(computeFolderSummary(fLib, libDirectCols, 'st-1', recalc)).toBe(9);
    expect(recalc.cells[cellKey('st-1', 'c-nota')]?.grade).toBe(7.45);

    // Quick recurring suggestions auto-increment n+1 accurately
    expect(computeNextRecurringNumber(ev2, 'VISADO')).toBe(2);
    expect(computeNextRecurringNumber(ev2, 'PLICKERS')).toBe(3); // Plickers 1 & 2 exist -> Plickers 3
    expect(computeNextRecurringNumber(ev2, 'TRABAJO')).toBe(2);
    expect(computeNextRecurringNumber(ev2, 'EXAMEN')).toBe(2); // "Examen" counts as 1 -> Examen 2

    const suggestions = getQuickRecurringSuggestionsForTab(ev2);
    expect(suggestions.map((s) => s.title)).toEqual(['Visado 2', 'Plickers 3', 'Trabajo 2', 'Examen 2']);
    expect(detectFolderQuickRecurringKind(fPlickers)).toBe('PLICKERS');

    const plickersSpec = buildQuickRecurringColumnPayload(ev2, 'PLICKERS');
    expect(plickersSpec.payload.title).toBe('Plickers 3');
    expect(plickersSpec.payload.folderId).toBe(fPlickers.id);
    expect(plickersSpec.ancestorFolderIdsToExpand).toEqual([fPlickers.id, 'f-lib']);

    const visadoSpec = buildQuickRecurringColumnPayload(ev2, 'VISADO');
    expect(visadoSpec.payload.title).toBe('Visado 2');
    expect(visadoSpec.payload.folderId).toBe('f-conv');
    expect(visadoSpec.payload.editorMode).toBe('QUICK_STAMP');
    expect(visadoSpec.insertBeforeModulator).toBe(true);
  });
});
