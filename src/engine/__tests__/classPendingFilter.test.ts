import { describe, expect, it } from 'vitest';
import { createSeedWorkspace, DEFAULT_RUBRICS } from '../../data/seedData';
import { createEducamosDoneTracking } from '../educamos';
import { recalculateBook } from '../gradeMath';
import {
  collectClassTabPendingSummary,
  getActiveTabPendingCountForBook,
} from '../classPendingFilter';
import { cellKey } from '../../types/gradebook';

describe('classPendingFilter engine', () => {
  it('filters and identifies exact cells for EDUCAMOS_OUTDATED, EDUCAMOS_PENDING, MISSING_OR_INCOMPLETE, and ALL', () => {
    const ws = createSeedWorkspace();
    const book = structuredClone(ws.classes[0]);
    book.cells = {};
    const tab = book.tabs[0];
    const [st0, st1, st2] = book.students;

    const numCols = tab.columns.filter((c) => c.type === 'NUMERIC');
    const outdatedCol = numCols[0];
    const pendingUploadCol = numCols[1];
    const rubCol = tab.columns.find((c) => c.type === 'RUBRIC')!;
    const rubric = DEFAULT_RUBRICS.find((r) => r.id === rubCol.rubricId) ?? DEFAULT_RUBRICS[0];

    // Setup outdatedCol: mark DONE with st0=7, st1=8, then change st0 to 9 -> only st0 is outdated
    book.cells[cellKey(st0.id, outdatedCol.id)] = { grade: 7, comment: '' };
    book.cells[cellKey(st1.id, outdatedCol.id)] = { grade: 8, comment: '' };
    book.cells[cellKey(st2.id, outdatedCol.id)] = { grade: 6, comment: '' };
    for (const s of book.students.slice(3)) {
      book.cells[cellKey(s.id, outdatedCol.id)] = { grade: 5, comment: '' };
    }
    outdatedCol.educamos = createEducamosDoneTracking(outdatedCol, book.students, book.cells);
    book.cells[cellKey(st0.id, outdatedCol.id)] = { grade: 9, comment: '' };

    // Setup pendingUploadCol: grade st1 (8) & st2 (5), leave rest empty ->
    // st1 & st2 are EDUCAMOS_PENDING, remaining students are MISSING_OR_INCOMPLETE
    book.cells[cellKey(st1.id, pendingUploadCol.id)] = { grade: 8, comment: '' };
    book.cells[cellKey(st2.id, pendingUploadCol.id)] = { grade: 5, comment: '' };

    // Setup rubCol: st1 partial (1/3 criteria), others not started yet (gradedCount = 1 so others missing!)
    book.cells[cellKey(st1.id, rubCol.id)] = {
      grade: null,
      comment: '',
      rubricEval: {
        rubricId: rubric.id,
        selections: { [rubric.criteria[0].id]: { levelId: rubric.levels[2].id } },
      },
    };

    const recalcBook = recalculateBook(book, ws.rubrics);
    const liveTab = recalcBook.tabs[0];

    // 1. EDUCAMOS_OUTDATED -> only st0 in outdatedCol
    const outdatedRes = collectClassTabPendingSummary(
      recalcBook,
      liveTab,
      ws.rubrics,
      'EDUCAMOS_OUTDATED'
    );
    expect(Array.from(outdatedRes.matchedStudentIds)).toEqual([st0.id]);
    expect(Array.from(outdatedRes.matchedCellKeys)).toEqual([cellKey(st0.id, outdatedCol.id)]);

    // 2. EDUCAMOS_PENDING -> st1 & st2 in pendingUploadCol, plus st1 in rubCol (has grade from partial rubric!)
    const uploadRes = collectClassTabPendingSummary(
      recalcBook,
      liveTab,
      ws.rubrics,
      'EDUCAMOS_PENDING'
    );
    expect(uploadRes.matchedStudentIds.has(st1.id)).toBe(true);
    expect(uploadRes.matchedStudentIds.has(st2.id)).toBe(true);
    expect(uploadRes.matchedStudentIds.has(st0.id)).toBe(false);
    expect(uploadRes.matchedCellKeys.has(cellKey(st1.id, pendingUploadCol.id))).toBe(true);
    expect(uploadRes.matchedCellKeys.has(cellKey(st2.id, pendingUploadCol.id))).toBe(true);

    // 3. MISSING_OR_INCOMPLETE -> before Educamos DONE, empty cells are NOT pending; only partial rubric in rubCol matches
    const missingResBeforeDone = collectClassTabPendingSummary(
      recalcBook,
      liveTab,
      ws.rubrics,
      'MISSING_OR_INCOMPLETE'
    );
    expect(missingResBeforeDone.matchedCellKeys.has(cellKey(st0.id, pendingUploadCol.id))).toBe(false);
    expect(missingResBeforeDone.matchedCellKeys.has(cellKey(st1.id, rubCol.id))).toBe(true);
    expect(missingResBeforeDone.matchedCellKeys.has(cellKey(st1.id, pendingUploadCol.id))).toBe(false);

    // Once pendingUploadCol is marked DONE in Educamos, its empty cells (e.g. st0) become MISSING_OR_INCOMPLETE
    const livePendingCol = liveTab.columns.find((c) => c.id === pendingUploadCol.id)!;
    livePendingCol.educamos = createEducamosDoneTracking(
      livePendingCol,
      recalcBook.students,
      recalcBook.cells
    );
    const missingResAfterDone = collectClassTabPendingSummary(
      recalcBook,
      liveTab,
      ws.rubrics,
      'MISSING_OR_INCOMPLETE'
    );
    expect(missingResAfterDone.matchedCellKeys.has(cellKey(st0.id, pendingUploadCol.id))).toBe(true);
    expect(missingResAfterDone.matchedCellKeys.has(cellKey(st1.id, pendingUploadCol.id))).toBe(false);
    livePendingCol.educamos = undefined;

    // 4. ALL -> includes all of the above
    const allRes = collectClassTabPendingSummary(recalcBook, liveTab, ws.rubrics, 'ALL');
    expect(allRes.counts.outdatedCells).toBe(1);
    expect(allRes.counts.educamosPendingCells).toBe(3); // st1, st2 in pendingUploadCol + st1 in rubCol
    expect(allRes.matchedCellKeys.has(cellKey(st0.id, outdatedCol.id))).toBe(true);
    expect(allRes.matchedCellKeys.has(cellKey(st1.id, pendingUploadCol.id))).toBe(true);
  });

  it('tracks collapsed folder summary cells when a child column has pending items', () => {
    const ws = createSeedWorkspace();
    const book = structuredClone(ws.classes[0]);
    book.cells = {};
    const tab = book.tabs[0];
    const folder = tab.folders[0];
    folder.isCollapsed = true;
    const childCol = tab.columns.find((c) => c.folderId === folder.id)!;
    const [st0, st1] = book.students;

    book.cells[cellKey(st0.id, childCol.id)] = { grade: 8, comment: '' };
    childCol.educamos = createEducamosDoneTracking(childCol, book.students, book.cells);
    const res = collectClassTabPendingSummary(book, tab, ws.rubrics, 'MISSING_OR_INCOMPLETE');
    expect(res.matchedCollapsedFolderKeys.has(`${st1.id}::folder:${folder.id}`)).toBe(true);
    expect(res.matchedCollapsedFolderKeys.has(`${st0.id}::folder:${folder.id}`)).toBe(false);

    // Ignoring st1's missing cell excludes it from MISSING_OR_INCOMPLETE
    book.cells[cellKey(st1.id, childCol.id)] = {
      grade: null,
      comment: '',
      ignorePendingMissing: true,
    };
    const resAfterIgnore = collectClassTabPendingSummary(
      book,
      tab,
      ws.rubrics,
      'MISSING_OR_INCOMPLETE'
    );
    expect(resAfterIgnore.matchedCollapsedFolderKeys.has(`${st1.id}::folder:${folder.id}`)).toBe(
      false
    );
  });

  it('matches active tab allCells count in getActiveTabPendingCountForBook and ignores locked tabs or ungraded-column comments/adjustments', () => {
    const ws = createSeedWorkspace();
    const book = structuredClone(ws.classes[0]);
    book.cells = {};
    const tab0 = book.tabs[0];
    const [st0, st1] = book.students;
    const numColTab0 = tab0.columns.find((c) => c.type === 'NUMERIC')!;

    // Create a second unlocked tab with 0 graded cells (only a comment + pending adjustment)
    const tab1 = structuredClone(tab0);
    tab1.id = 'tab-second';
    tab1.title = '2ª Eval';
    tab1.isLocked = false;
    tab1.columns = [
      {
        ...numColTab0,
        id: 'col-tab1-num',
        folderId: null,
      },
    ];
    tab1.folders = [];
    book.tabs.push(tab1);

    // Put a pending item in tab0 (1 graded -> EDUCAMOS_PENDING for st0)
    book.cells[cellKey(st0.id, numColTab0.id)] = { grade: 7, comment: '' };
    // Put only a comment & adjustment (no grades in column) in tab1
    book.cells[cellKey(st1.id, 'col-tab1-num')] = {
      grade: null,
      comment: 'Nota aclaratoria',
      pendingAdjustment: 0.5,
    };

    const tab0Summary = collectClassTabPendingSummary(book, tab0, ws.rubrics, 'NONE');
    const tab1Summary = collectClassTabPendingSummary(book, tab1, ws.rubrics, 'NONE');

    expect(tab1Summary.counts.allCells).toBe(0);
    expect(getActiveTabPendingCountForBook(book, { [book.id]: tab1.id }, ws.rubrics)).toBe(
      tab1Summary.counts.allCells
    );
    expect(getActiveTabPendingCountForBook(book, { [book.id]: tab0.id }, ws.rubrics)).toBe(
      tab0Summary.counts.allCells
    );
    expect(getActiveTabPendingCountForBook(book, { [book.id]: tab0.id }, ws.rubrics)).toBeGreaterThan(
      0
    );

    // Locking tab0 makes its count 0 in both functions
    tab0.isLocked = true;
    expect(collectClassTabPendingSummary(book, tab0, ws.rubrics, 'NONE').counts.allCells).toBe(0);
    expect(getActiveTabPendingCountForBook(book, { [book.id]: tab0.id }, ws.rubrics)).toBe(0);
  });
});
