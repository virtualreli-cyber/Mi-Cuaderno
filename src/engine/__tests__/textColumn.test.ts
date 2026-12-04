import { describe, expect, it } from 'vitest';
import {
  buildAlphabeticalColumnCopyText,
  buildGradeAdjustmentBatch,
  computeFolderSummary,
  computeTextColumnSummaryMetric,
  fillColumnsEmptyWithNP,
  getStudentMeanGrade,
  pruneOrphanAverageSources,
  recalculateBook,
} from '../gradeMath';
import { collectPendingItems } from '../pendingItems';
import { collectClassTabPendingSummary } from '../classPendingFilter';
import {
  createEducamosDoneTracking,
  getColumnEducamosSummary,
  isCellOutdatedForEducamos,
  markEducamosCellSynced,
} from '../educamos';
import { countColumnFilterMatches, studentMatchesColumnCriterion } from '../studentFilters';
import {
  cellKey,
  DEFAULT_TEXT_COLUMN_WIDTH,
  type ClassBook,
  type ColumnEntity,
  type GradebookWorkspace,
} from '../../types/gradebook';

function makeBookWithTextColumn(): ClassBook {
  const numCol: ColumnEntity = {
    id: 'col-exam',
    folderId: 'fld-1',
    title: 'Examen',
    color: '#FFFFFF',
    width: 80,
    orderIndex: 0,
    type: 'NUMERIC',
    minValue: 0,
    maxValue: 10,
    decimals: 2,
    passThreshold: 5,
    colorMode: 'CELL_BG',
  };
  const textCol: ColumnEntity = {
    id: 'col-comments',
    folderId: 'fld-1',
    title: 'Comentarios 1ª Ev.',
    color: '#F0FDFA',
    width: DEFAULT_TEXT_COLUMN_WIDTH,
    orderIndex: 1,
    type: 'TEXT',
    minValue: 0,
    maxValue: 10,
    decimals: 0,
    passThreshold: 5,
    colorMode: 'NONE',
    excludeFromEducamos: true,
  };
  const avgCol: ColumnEntity = {
    id: 'col-avg',
    folderId: null,
    title: 'Nota Ev.',
    color: '#FEF3C7',
    width: 80,
    orderIndex: 2,
    type: 'AVERAGE',
    minValue: 0,
    maxValue: 10,
    decimals: 2,
    passThreshold: 5,
    colorMode: 'CELL_BG',
    averageConfig: {
      sourceColumnIds: ['col-exam', 'col-comments'],
      weights: { 'col-exam': 50, 'col-comments': 50 },
      ignoreEmpty: false,
    },
  };

  return {
    id: 'book-1',
    name: '1º ESO A · Ribarroja',
    subject: 'Religión',
    school: 'Ribarroja',
    year: '2026-27',
    color: '#DBEAFE',
    passThreshold: 5,
    sortMode: 'LAST_ASC',
    students: [
      { id: 'st-b', firstName: 'Bruno', lastName: 'Zapata', tags: [], orderIndex: 0 },
      { id: 'st-a', firstName: 'Ana', lastName: 'Alonso', tags: [], orderIndex: 1 },
    ],
    tabs: [
      {
        id: 'tab-1',
        title: '1ª Evaluación',
        color: '#E0F2FE',
        orderIndex: 0,
        folders: [
          {
            id: 'fld-1',
            title: 'Evaluación',
            color: '#E0E7FF',
            orderIndex: 0,
            isCollapsed: false,
            summaryMode: 'ARITHMETIC_MEAN',
            ignoreEmpty: false,
          },
        ],
        columns: [numCol, textCol, avgCol],
        itemOrder: ['fld-1', 'col-avg'],
      },
    ],
    cells: {
      [cellKey('st-a', 'col-exam')]: { grade: 8, comment: '' },
      [cellKey('st-a', 'col-comments')]: { grade: null, comment: 'Gran progresión.\nMuy participativa.' },
      [cellKey('st-b', 'col-exam')]: { grade: 6, comment: '' },
      [cellKey('st-b', 'col-comments')]: { grade: null, comment: '' },
    },
  };
}

describe('TEXT column type behavior', () => {
  it('never counts toward folder summaries, AVERAGE formulas, or student mean grades', () => {
    const book = makeBookWithTextColumn();
    const tab = book.tabs[0];
    const folder = tab.folders[0];
    const childCols = tab.columns.filter((c) => c.folderId === folder.id);

    // Even with ignoreEmpty: false, TEXT column does NOT dilute folder mean with a 0
    expect(computeFolderSummary(folder, childCols, 'st-a', book)).toBe(8);
    expect(computeFolderSummary(folder, childCols, 'st-b', book)).toBe(6);

    // Even if referenced in averageConfig with ignoreEmpty: false, TEXT column is ignored
    const recalc = recalculateBook(book, []);
    expect(recalc.cells[cellKey('st-a', 'col-avg')]?.grade).toBe(8);
    expect(recalc.cells[cellKey('st-b', 'col-avg')]?.grade).toBe(6);

    // pruneOrphanAverageSources removes TEXT columns from average sources
    const pruned = pruneOrphanAverageSources(book);
    expect(pruned.prunedCount).toBe(1);
    expect(pruned.book.tabs[0].columns[2].averageConfig?.sourceColumnIds).toEqual(['col-exam']);

    // getStudentMeanGrade ignores TEXT columns
    expect(getStudentMeanGrade('st-a', book, tab)).toBe(8);
  });

  it('supports Educamos tracking (pending/synced/outdated/excluded) while never generating numeric alerts, NP fills, or batch grade adjustments', () => {
    const book = makeBookWithTextColumn();
    const excludedTextCol = book.tabs[0].columns[1]; // has excludeFromEducamos: true

    expect(getColumnEducamosSummary(excludedTextCol, book.students, book.cells).state).toBe('EXCLUDED');
    expect(
      isCellOutdatedForEducamos(excludedTextCol, 'st-a', book.cells[cellKey('st-a', 'col-comments')])
    ).toBe(false);

    const wsExcluded: Pick<GradebookWorkspace, 'classes' | 'rubrics' | 'lomloeCurricula' | 'pendingTasks'> = {
      classes: [book],
      rubrics: [],
      lomloeCurricula: [],
      pendingTasks: [],
    };
    const pendingExcluded = collectPendingItems(wsExcluded, { todayISO: '2026-12-04' });
    expect(pendingExcluded.alerts.some((a) => 'column' in a && a.column?.id === 'col-comments')).toBe(false);
    expect(pendingExcluded.educamosPending.some((c) => c.column.id === 'col-comments')).toBe(false);
    expect(pendingExcluded.mutedEducamosColumns.some((c) => c.column.id === 'col-comments')).toBe(true);
    expect(pendingExcluded.missingGrades.some((c) => c.column.id === 'col-comments')).toBe(false);

    // When active for Educamos (excludeFromEducamos not set), tracks PENDING -> DONE -> OUTDATED -> single-cell sync
    const activeTextCol: ColumnEntity = { ...excludedTextCol, excludeFromEducamos: undefined };
    expect(getColumnEducamosSummary(activeTextCol, book.students, book.cells).state).toBe('PENDING');

    const bookActive: ClassBook = {
      ...book,
      tabs: [{ ...book.tabs[0], columns: [book.tabs[0].columns[0], activeTextCol, book.tabs[0].columns[2]] }],
    };
    const pendingActive = collectPendingItems(
      { classes: [bookActive], rubrics: [], lomloeCurricula: [], pendingTasks: [] },
      { todayISO: '2026-12-04' }
    );
    expect(pendingActive.educamosPending.some((c) => c.column.id === 'col-comments')).toBe(true);
    expect(pendingActive.missingGrades.some((c) => c.column.id === 'col-comments')).toBe(false);

    const syncedTextCol: ColumnEntity = {
      ...activeTextCol,
      educamos: createEducamosDoneTracking(activeTextCol, book.students, book.cells),
    };
    expect(getColumnEducamosSummary(syncedTextCol, book.students, book.cells).state).toBe('SYNCED');

    // Editing a student's comment flags only that student as OUTDATED
    const modifiedCells = {
      ...book.cells,
      [cellKey('st-a', 'col-comments')]: { grade: null, comment: 'Comentario actualizado.' },
    };
    const outdatedSummary = getColumnEducamosSummary(syncedTextCol, book.students, modifiedCells);
    expect(outdatedSummary.state).toBe('OUTDATED');
    expect(outdatedSummary.dirtyCount).toBe(1);
    expect(outdatedSummary.dirtyStudents[0].student.id).toBe('st-a');
    expect(outdatedSummary.dirtyStudents[0].previousComment).toBe('Gran progresión.\nMuy participativa.');
    expect(outdatedSummary.dirtyStudents[0].currentComment).toBe('Comentario actualizado.');
    expect(
      isCellOutdatedForEducamos(syncedTextCol, 'st-a', modifiedCells[cellKey('st-a', 'col-comments')])
    ).toBe(true);

    // Marking that single student updated returns the TEXT column to SYNCED
    const resyncedCol: ColumnEntity = {
      ...syncedTextCol,
      educamos: markEducamosCellSynced(
        syncedTextCol,
        'st-a',
        modifiedCells[cellKey('st-a', 'col-comments')]
      ),
    };
    expect(getColumnEducamosSummary(resyncedCol, book.students, modifiedCells).state).toBe('SYNCED');

    const tabPending = collectClassTabPendingSummary(book, book.tabs[0], [], 'ALL');
    expect(tabPending.matchedCellKeys.has(cellKey('st-a', 'col-comments'))).toBe(false);
    expect(tabPending.matchedCellKeys.has(cellKey('st-b', 'col-comments'))).toBe(false);

    // NP fill ignores TEXT column
    const npRes = fillColumnsEmptyWithNP(book, ['col-comments'], []);
    expect(npRes.filledCount).toBe(0);

    // Batch grade adjustment ignores TEXT column
    const colMap = new Map(book.tabs[0].columns.map((c) => [c.id, c]));
    const batch = buildGradeAdjustmentBatch({
      book,
      targets: [{ studentId: 'st-a', columnId: 'col-comments' }],
      colMap,
      delta: 1,
      comment: 'extra',
    });
    expect(batch.adjustedCount).toBe(0);
  });

  it('supports alphabetical text copy, text summary metrics, and text column filtering', () => {
    const book = makeBookWithTextColumn();
    const textCol = book.tabs[0].columns[1];

    const copied = buildAlphabeticalColumnCopyText(book, { kind: 'COL', col: textCol });
    expect(copied.studentCount).toBe(2);
    expect(copied.nonEmptyCount).toBe(1);
    expect(copied.text).toBe('Gran progresión. Muy participativa.\n');

    const comments = ['Gran progresión.', '', undefined];
    expect(computeTextColumnSummaryMetric('FILLED_COUNT', comments)).toBe('1');
    expect(computeTextColumnSummaryMetric('EMPTY_COUNT', comments)).toBe('2');
    expect(computeTextColumnSummaryMetric('MEAN', comments)).toBe('—');
    expect(computeTextColumnSummaryMetric('PASS_PCT', comments)).toBe('—');
    expect(computeTextColumnSummaryMetric('NONE', comments)).toBe('');

    const filterCounts = countColumnFilterMatches(book, textCol, book.students);
    expect(filterCounts.WITH_COMMENT).toBe(1);
    expect(filterCounts.EMPTY).toBe(1);
    expect(filterCounts.GRADED).toBe(0);
    expect(studentMatchesColumnCriterion(book, textCol, 'st-a', 'WITH_COMMENT')).toBe(true);
    expect(studentMatchesColumnCriterion(book, textCol, 'st-b', 'EMPTY')).toBe(true);
  });
});
