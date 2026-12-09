import { describe, expect, it } from 'vitest';
import { cloneFolderSubtree, cloneTabsWithRemappedIds } from '../cloneHelpers';
import {
  computeFolderSourceSignature,
  computeFolderSummary,
  recalculateBook,
} from '../gradeMath';
import {
  getCanonicalItemOrder,
  getFolderAllDescendantColumns,
  getFolderHierarchyLabel,
  getMaxFolderDepth,
  getOrderedFolderOptions,
  getTabDisplayOrder,
  moveItemInTab,
  stepFolderHorizontally,
  syncTabOrderIndices,
} from '../tabLayout';
import { hydrateWorkspace } from '../../services/storage';
import { cellKey, type ClassBook, type ColumnEntity, type FolderEntity, type TabEntity } from '../../types/gradebook';

function makeCol(overrides: Partial<ColumnEntity> & { id: string; title: string }): ColumnEntity {
  return {
    folderId: null,
    color: '#FFFFFF',
    width: 80,
    orderIndex: 0,
    type: 'NUMERIC',
    minValue: 0,
    maxValue: 10,
    decimals: 2,
    passThreshold: 5,
    colorMode: 'CELL_BG',
    ...overrides,
  };
}

function makeFolder(overrides: Partial<FolderEntity> & { id: string; title: string }): FolderEntity {
  return {
    color: '#FEF9C3',
    width: 80,
    orderIndex: 0,
    isCollapsed: false,
    summaryMode: 'ARITHMETIC_MEAN',
    ignoreEmpty: true,
    colorMode: 'CELL_BG',
    ...overrides,
  };
}

function makeBookWithNestedPlickers(): ClassBook {
  const fLibreta = makeFolder({
    id: 'f-libreta',
    title: 'Libreta',
    orderIndex: 0,
    summaryMode: 'WEIGHTED_MEAN',
    columnWeights: { 'c-libreta': 80, 'f-plickers': 20 },
  });
  const fPlickers = makeFolder({
    id: 'f-plickers',
    parentFolderId: 'f-libreta',
    title: 'Plickers',
    color: '#DBEAFE',
    orderIndex: 1,
    summaryMode: 'ARITHMETIC_MEAN',
  });
  const fProyectos = makeFolder({ id: 'f-proyectos', title: 'Proyectos', orderIndex: 2 });
  const fExamen = makeFolder({ id: 'f-examen', title: 'Prueba Escrita', orderIndex: 3 });

  const cLibreta = makeCol({ id: 'c-libreta', title: 'Libreta', folderId: 'f-libreta', orderIndex: 0 });
  const cP1 = makeCol({ id: 'c-p1', title: 'Plickers 1', folderId: 'f-plickers', orderIndex: 1 });
  const cP2 = makeCol({ id: 'c-p2', title: 'Plickers 2', folderId: 'f-plickers', orderIndex: 2 });
  const cP3 = makeCol({ id: 'c-p3', title: 'Plickers 3', folderId: 'f-plickers', orderIndex: 3 });
  const cProy = makeCol({ id: 'c-proy', title: 'Trabajo', folderId: 'f-proyectos', orderIndex: 4 });
  const cEx = makeCol({ id: 'c-ex', title: 'Examen', folderId: 'f-examen', orderIndex: 5 });
  const cNota = makeCol({
    id: 'c-nota',
    title: 'Nota Ev.',
    type: 'AVERAGE',
    orderIndex: 6,
    averageConfig: {
      sourceColumnIds: ['f-libreta', 'f-proyectos', 'f-examen'],
      weights: { 'f-libreta': 25, 'f-proyectos': 25, 'f-examen': 50 },
      ignoreEmpty: true,
    },
  });

  const tab: TabEntity = syncTabOrderIndices({
    id: 'tab-ev2',
    title: '2ª Evaluación',
    color: '#FEF9C3',
    orderIndex: 0,
    folders: [fLibreta, fPlickers, fProyectos, fExamen],
    columns: [cLibreta, cP1, cP2, cP3, cProy, cEx, cNota],
  });

  return {
    id: 'cls-1',
    name: '1º ESO A',
    subject: 'Religión',
    year: '2026-2027',
    color: '#93C5FD',
    passThreshold: 5,
    sortMode: 'LAST_ASC',
    tabs: [tab],
    students: [{ id: 'st-1', firstName: 'Ana', lastName: 'García', tags: [], orderIndex: 0 }],
    cells: {
      [cellKey('st-1', 'c-libreta')]: { grade: 7.5, comment: '' },
      [cellKey('st-1', 'c-p1')]: { grade: 10, comment: '' },
      [cellKey('st-1', 'c-p2')]: { grade: 6, comment: '' },
      [cellKey('st-1', 'c-p3')]: { grade: 8, comment: '' },
      [cellKey('st-1', 'c-proy')]: { grade: 9, comment: '' },
      [cellKey('st-1', 'c-ex')]: { grade: 6, comment: '' },
    },
  };
}

describe('Nested folders: calculation, weighting, layout, and cloning', () => {
  it('computes Libreta (80%) + Plickers subfolder (20%) inside Libreta (25% of trimester = 20% + 5%)', () => {
    const book = recalculateBook(makeBookWithNestedPlickers(), []);
    const tab = book.tabs[0];
    const fLibreta = tab.folders.find((f) => f.id === 'f-libreta')!;
    const fPlickers = tab.folders.find((f) => f.id === 'f-plickers')!;
    const libretaDirectCols = tab.columns.filter((c) => c.folderId === 'f-libreta');
    const plickersDirectCols = tab.columns.filter((c) => c.folderId === 'f-plickers');

    // Plickers average of (10, 6, 8) = 8.00
    expect(computeFolderSummary(fPlickers, plickersDirectCols, 'st-1', book)).toBe(8);

    // Libreta folder: 7.5 * 80% + 8.0 * 20% = 6.0 + 1.6 = 7.60
    expect(computeFolderSummary(fLibreta, libretaDirectCols, 'st-1', book)).toBe(7.6);

    // Nota Ev.: 7.6 * 25% + 9.0 * 25% + 6.0 * 50% = 1.90 + 2.25 + 3.00 = 7.15
    // Identical to: Libreta task 7.5 * 20% (1.50) + Plickers 8.0 * 5% (0.40) + Proyectos 9.0 * 25% (2.25) + Examen 6.0 * 50% (3.00)
    expect(book.cells[cellKey('st-1', 'c-nota')]?.grade).toBe(7.15);
  });

  it('treats a subfolder as a single task item in parent ARITHMETIC_MEAN (does not flatten grandchild tasks)', () => {
    const book = makeBookWithNestedPlickers();
    const tab = book.tabs[0];
    const fLibreta = tab.folders.find((f) => f.id === 'f-libreta')!;
    fLibreta.summaryMode = 'ARITHMETIC_MEAN';
    delete fLibreta.columnWeights;

    // Task c-libreta = 10; Plickers has 3 quizzes all = 6 (subfolder summary = 6)
    book.cells[cellKey('st-1', 'c-libreta')] = { grade: 10, comment: '' };
    book.cells[cellKey('st-1', 'c-p1')] = { grade: 6, comment: '' };
    book.cells[cellKey('st-1', 'c-p2')] = { grade: 6, comment: '' };
    book.cells[cellKey('st-1', 'c-p3')] = { grade: 6, comment: '' };

    const libretaDirectCols = tab.columns.filter((c) => c.folderId === 'f-libreta');
    // (10 + 6) / 2 = 8.0, NOT (10 + 6 + 6 + 6) / 4 = 7.0
    expect(computeFolderSummary(fLibreta, libretaDirectCols, 'st-1', book)).toBe(8);
  });

  it('handles empty subfolder cleanly when ignoreEmpty is true', () => {
    const book = makeBookWithNestedPlickers();
    delete book.cells[cellKey('st-1', 'c-p1')];
    delete book.cells[cellKey('st-1', 'c-p2')];
    delete book.cells[cellKey('st-1', 'c-p3')];

    const recalc = recalculateBook(book, []);
    const tab = recalc.tabs[0];
    const fLibreta = tab.folders.find((f) => f.id === 'f-libreta')!;
    const libretaDirectCols = tab.columns.filter((c) => c.folderId === 'f-libreta');

    // Only c-libreta (7.5) has data -> Libreta folder = 7.50
    expect(computeFolderSummary(fLibreta, libretaDirectCols, 'st-1', recalc)).toBe(7.5);
    // Nota Ev.: 7.5 * 25% + 9.0 * 25% + 6.0 * 50% = 1.875 + 2.25 + 3.0 = 7.13
    expect(recalc.cells[cellKey('st-1', 'c-nota')]?.grade).toBe(7.13);
  });

  it('propagates subfolder manual overrides into parent folder and invalidates on nested changes', () => {
    const book = makeBookWithNestedPlickers();
    const tab = book.tabs[0];
    const fLibreta = tab.folders.find((f) => f.id === 'f-libreta')!;
    const fPlickers = tab.folders.find((f) => f.id === 'f-plickers')!;
    const libretaDirectCols = tab.columns.filter((c) => c.folderId === 'f-libreta');
    const plickersDirectCols = tab.columns.filter((c) => c.folderId === 'f-plickers');

    // Override Plickers summary to 10 -> Libreta becomes 7.5 * 0.8 + 10 * 0.2 = 8.0
    book.cells[cellKey('st-1', 'f-plickers')] = {
      grade: 10,
      comment: 'Ajuste',
      manualOverride: true,
      manualSourceSignature: computeFolderSourceSignature(fPlickers, plickersDirectCols, 'st-1', book),
    };
    const afterOverride = recalculateBook(book, []);
    expect(computeFolderSummary(fLibreta, libretaDirectCols, 'st-1', afterOverride)).toBe(8);

    // Now edit a quiz inside Plickers -> Plickers override auto-invalidates and notices trigger!
    afterOverride.cells[cellKey('st-1', 'c-p1')] = { grade: 4, comment: '' };
    const afterEdit = recalculateBook(afterOverride, []);
    expect(afterEdit.cells[cellKey('st-1', 'f-plickers')]?.autoRecalcNotice).toBe(true);
    // Plickers recomputes to (4 + 6 + 8) / 3 = 6.0 -> Libreta = 7.5 * 0.8 + 6.0 * 0.2 = 7.20
    expect(computeFolderSummary(fLibreta, libretaDirectCols, 'st-1', afterEdit)).toBe(7.2);
  });

  it('supports drag nesting, unnesting, stepping, hierarchy labels, and cycle protection', () => {
    const baseTab: TabEntity = syncTabOrderIndices({
      id: 't1',
      title: '2ª Ev.',
      color: '#FEF9C3',
      orderIndex: 0,
      folders: [
        makeFolder({ id: 'f1', title: 'Libreta', orderIndex: 0 }),
        makeFolder({ id: 'f2', title: 'Plickers', orderIndex: 1 }),
        makeFolder({ id: 'f3', title: 'Proyectos', orderIndex: 2 }),
      ],
      columns: [
        makeCol({ id: 'c1', title: 'Tarea Libreta', folderId: 'f1', orderIndex: 0 }),
        makeCol({ id: 'c2', title: 'Quiz 1', folderId: 'f2', orderIndex: 1 }),
      ],
    });

    // Nest f2 INSIDE f1
    const nested = moveItemInTab(
      baseTab,
      { kind: 'FOLDER', id: 'f2' },
      { kind: 'FOLDER', id: 'f1', position: 'INSIDE' }
    );
    expect(getCanonicalItemOrder(nested)).toEqual(['f1', 'f3']);
    expect(getMaxFolderDepth(nested)).toBe(2);
    expect(getFolderHierarchyLabel(nested, 'f2')).toBe('Libreta › Plickers');
    expect(getFolderAllDescendantColumns(nested, 'f1').map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(getOrderedFolderOptions(nested, 'f1').map((o) => o.folder.id)).toEqual(['f3']);

    const display = getTabDisplayOrder(nested);
    expect(display).toHaveLength(2);
    expect(display[0].kind).toBe('FOLDER');
    if (display[0].kind === 'FOLDER') {
      expect(display[0].children.map((ch) => (ch.kind === 'COL' ? ch.col.id : ch.folder.id))).toEqual([
        'c1',
        'f2',
      ]);
    }

    // Cycle protection: dragging parent f1 into its own child f2 must be rejected
    const cyclicAttempt = moveItemInTab(
      nested,
      { kind: 'FOLDER', id: 'f1' },
      { kind: 'FOLDER', id: 'f2', position: 'INSIDE' }
    );
    expect(getCanonicalItemOrder(cyclicAttempt)).toEqual(['f1', 'f3']);
    expect(cyclicAttempt.folders.find((f) => f.id === 'f1')?.parentFolderId).toBeUndefined();

    // Stepping f2 LEFT swaps it before c1 inside f1, then LEFT again pulls it out before f1!
    const steppedIn = stepFolderHorizontally(nested, 'f2', 'LEFT');
    const dispStep = getTabDisplayOrder(steppedIn);
    if (dispStep[0].kind === 'FOLDER') {
      expect(dispStep[0].children.map((ch) => (ch.kind === 'COL' ? ch.col.id : ch.folder.id))).toEqual([
        'f2',
        'c1',
      ]);
    }
    const steppedOut = stepFolderHorizontally(steppedIn, 'f2', 'LEFT');
    expect(getCanonicalItemOrder(steppedOut)).toEqual(['f2', 'f1', 'f3']);
    expect(getMaxFolderDepth(steppedOut)).toBe(1);
  });

  it('clones folder subtrees & tabs remapping parentFolderId and columnWeights cleanly', () => {
    const book = makeBookWithNestedPlickers();
    const srcTab = book.tabs[0];

    const subtree = cloneFolderSubtree(srcTab, 'f-libreta', 10, 20);
    expect(subtree.folders).toHaveLength(2);
    expect(subtree.columns).toHaveLength(4);
    const newLib = subtree.rootFolder;
    const newPlickers = subtree.folders.find((f) => f.title === 'Plickers')!;
    const newLibCol = subtree.columns.find((c) => c.title === 'Libreta')!;
    expect(newPlickers.parentFolderId).toBe(newLib.id);
    expect(newLib.columnWeights?.[newLibCol.id]).toBe(80);
    expect(newLib.columnWeights?.[newPlickers.id]).toBe(20);

    const [clonedTab] = cloneTabsWithRemappedIds([srcTab]);
    const cLib = clonedTab.folders.find((f) => f.title === 'Libreta')!;
    const cPlick = clonedTab.folders.find((f) => f.title === 'Plickers')!;
    const cLibTask = clonedTab.columns.find((c) => c.title === 'Libreta')!;
    expect(cPlick.parentFolderId).toBe(cLib.id);
    expect(cLib.columnWeights?.[cLibTask.id]).toBe(80);
    expect(cLib.columnWeights?.[cPlick.id]).toBe(20);
  });

  it('hydrateWorkspace breaks corrupted cyclic parentFolderId links safely', () => {
    const book = makeBookWithNestedPlickers();
    const tab = book.tabs[0];
    // Introduce artificial cycle f-libreta <-> f-plickers
    tab.folders.find((f) => f.id === 'f-libreta')!.parentFolderId = 'f-plickers';

    const hydrated = hydrateWorkspace({
      version: 4,
      classes: [book],
      templates: [],
      activeMode: 'CLASS',
      activeClassId: book.id,
      activeTemplateId: null,
      activeTabByBook: {},
      rubrics: [],
      settings: {
        rowHeight: 48,
        headerHeight: 84,
        studentColWidth: 220,
        nameFormat: 'LAST_FIRST',
        showStatsRow: true,
        sidebarVisible: true,
      },
      updatedAt: new Date().toISOString(),
    });
    expect(hydrated).not.toBeNull();
    const hTab = hydrated!.classes[0].tabs[0];
    expect(hTab.folders.find((f) => f.id === 'f-libreta')?.parentFolderId).toBeUndefined();
    expect(hTab.folders.find((f) => f.id === 'f-plickers')?.parentFolderId).toBeUndefined();
  });
});
