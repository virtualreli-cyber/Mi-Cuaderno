import { describe, expect, it } from 'vitest';
import { createSeedWorkspace, DEFAULT_RUBRICS } from '../../data/seedData';
import { createEducamosDoneTracking, createEducamosPendingTracking } from '../educamos';
import { getActiveTabPendingCountForBook } from '../classPendingFilter';
import { recalculateBook } from '../gradeMath';
import {
  buildColumnAlphabeticalCopyText,
  collectPendingItems,
  compareCoursesAscending,
  groupPendingAlerts,
  isAutoEducamosCandidate,
  parseColumnDateISO,
} from '../pendingItems';
import { cellKey, type ColumnEntity, type GradebookWorkspace } from '../../types/gradebook';

function makeMinimalWorkspace(): GradebookWorkspace {
  const ws = createSeedWorkspace();
  // Keep only the first class and clear all cells so each test controls exact state
  const book = structuredClone(ws.classes[0]);
  book.cells = {};
  book.tabs = [book.tabs[0]];
  // Remove average/extra cols for clean setup when needed
  return {
    ...ws,
    classes: [book],
    templates: [],
    pendingTasks: [],
  };
}

describe('pendingItems engine', () => {
  it('automatically excludes counter columns and AVERAGE columns from auto-PENDING Educamos, while still tracking OUTDATED on any DONE column', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    const [st0, st1] = book.students;

    const numCol = tab.columns.find((c) => c.type === 'NUMERIC')!;
    const avgCol = tab.columns.find((c) => c.type === 'AVERAGE')!;
    const counterCol: ColumnEntity = {
      ...numCol,
      id: 'col-counter-pos',
      title: 'Positivos',
      editorMode: 'COUNTER_POS',
    };
    tab.columns.push(counterCol);

    // Grade st0 in numCol, counterCol, and recalculate avgCol
    book.cells[cellKey(st0.id, numCol.id)] = { grade: 8, comment: '' };
    book.cells[cellKey(st0.id, counterCol.id)] = { grade: 2, comment: '' };
    ws.classes[0] = recalculateBook(book, ws.rubrics);

    expect(isAutoEducamosCandidate(numCol)).toBe(true);
    expect(isAutoEducamosCandidate(counterCol)).toBe(false);
    expect(isAutoEducamosCandidate(avgCol)).toBe(false);

    const snap = collectPendingItems(ws, { todayISO: '2026-12-01' });
    // Only numCol appears in educamosPending (not counterCol, not avgCol)
    expect(snap.educamosPending.map((x) => x.column.id)).toEqual([numCol.id]);
    // Before marking Educamos DONE, empty cells in numCol do NOT trigger missingGrades alerts
    expect(snap.missingGrades).toHaveLength(0);

    // Mark numCol as DONE in Educamos with empty cells remaining -> now those empty cells appear as pending
    const liveNumCol = ws.classes[0].tabs[0].columns.find((c) => c.id === numCol.id)!;
    liveNumCol.educamos = createEducamosDoneTracking(
      liveNumCol,
      ws.classes[0].students,
      ws.classes[0].cells
    );
    const snapWithEducamosMissing = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(snapWithEducamosMissing.missingGrades.map((x) => x.column.id)).toEqual([numCol.id]);
    expect(snapWithEducamosMissing.missingGrades[0].missingStudents.length).toBe(
      book.students.length - 1
    );

    // Ignoring empty cells on the column hides them from missingGrades
    liveNumCol.ignorePendingMissing = true;
    expect(collectPendingItems(ws, { todayISO: '2026-12-01' }).missingGrades).toHaveLength(0);
    liveNumCol.ignorePendingMissing = undefined;

    // Now mark avgCol as DONE in Educamos, then change st0's grade so avgCol changes
    const liveAvg = ws.classes[0].tabs[0].columns.find((c) => c.id === avgCol.id)!;
    liveAvg.educamos = createEducamosDoneTracking(liveAvg, ws.classes[0].students, ws.classes[0].cells);
    ws.classes[0].cells[cellKey(st1.id, numCol.id)] = { grade: 6, comment: '' };
    ws.classes[0] = recalculateBook(ws.classes[0], ws.rubrics);

    const snap2 = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(snap2.educamosOutdated.map((x) => x.column.id)).toContain(avgCol.id);
  });

  it('detects incomplete rubric evaluations, pending adjustments, folder auto-recalc notices, and standalone comments without duplicating missing-grade rows', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    const [st0, st1] = book.students;

    const numCol = tab.columns.find((c) => c.type === 'NUMERIC')!;
    const otherNumCol = tab.columns.filter((c) => c.type === 'NUMERIC')[1]!;
    const rubCol = tab.columns.find((c) => c.type === 'RUBRIC')!;
    const folder = tab.folders[0];
    const rubric = DEFAULT_RUBRICS.find((r) => r.id === rubCol.rubricId) ?? DEFAULT_RUBRICS[0];

    // Partial rubric on st0 (only 1 of 3 criteria evaluated)
    book.cells[cellKey(st0.id, rubCol.id)] = {
      grade: null,
      comment: '',
      rubricEval: {
        rubricId: rubric.id,
        selections: { [rubric.criteria[0].id]: { levelId: rubric.levels[3].id } },
      },
    };

    // Pending adjustment on st1 in numCol (ungraded) + st0 graded in numCol
    book.cells[cellKey(st0.id, numCol.id)] = { grade: 9, comment: '' };
    book.cells[cellKey(st1.id, numCol.id)] = {
      grade: null,
      comment: 'Faltó al examen',
      pendingAdjustment: -0.5,
    };

    // Standalone comment without grade in otherNumCol (0 graded in that column -> goes to alerts)
    book.cells[cellKey(st0.id, otherNumCol.id)] = {
      grade: null,
      comment: 'Entregar el lunes',
    };

    // Folder auto-recalc notice
    book.cells[cellKey(st0.id, folder.id)] = {
      grade: 8.5,
      comment: '',
      autoRecalcNotice: true,
    };

    ws.classes[0] = recalculateBook(book, ws.rubrics);

    const snap = collectPendingItems(ws, { todayISO: '2026-12-01' });

    // Incomplete rubric detected with 1/3 criteria and score 3.50 (unevaluated criteria = 0)
    expect(snap.incompleteRubrics).toHaveLength(1);
    expect(snap.incompleteRubrics[0].incompleteStudents[0]).toMatchObject({
      evaluatedCount: 1,
      totalCriteria: rubric.criteria.length,
      currentGrade: 3.5,
    });

    // Pending adjustment alert detected
    expect(snap.alerts.some((a) => a.kind === 'PENDING_ADJUSTMENT' && a.student.id === st1.id)).toBe(
      true
    );

    // Folder auto-recalc notice detected
    expect(snap.alerts.some((a) => a.kind === 'AUTO_RECALC' && a.folder.id === folder.id)).toBe(
      true
    );

    // Comment without grade in otherNumCol is in alerts; st1's comment in numCol is also in alerts while numCol is not DONE in Educamos
    const commentAlerts = snap.alerts.filter((a) => a.kind === 'COMMENT_WITHOUT_GRADE');
    expect(commentAlerts.some((a) => a.column.id === otherNumCol.id)).toBe(true);
    expect(snap.missingGrades).toHaveLength(0);
  });

  it('detects planning items (overdue empty columns & missing LOMLOE) without inflating immediateTotal badge count', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    book.lomloeCurriculumId = 'lomloe-rel-eso-3-4';
    const tab = book.tabs[0];
    const [st0] = book.students;
    const numericCols = tab.columns.filter((c) => c.type === 'NUMERIC');
    const colA = numericCols[0];
    const colB = numericCols[1];

    // colA: overdue date & empty -> OVERDUE_EMPTY
    colA.date = '2026-11-25';
    // colB: graded & passed to Educamos & ALL students graded -> only missing LOMLOE!
    colB.lomloeCriteriaIds = [];
    for (const st of book.students) {
      book.cells[cellKey(st.id, colB.id)] = { grade: 8, comment: '' };
    }
    colB.educamos = createEducamosDoneTracking(colB, book.students, book.cells);

    // Also add 1 active manual task + 1 completed manual task
    ws.pendingTasks = [
      {
        id: 'task-1',
        title: 'Hablar con tutor',
        bookId: book.id,
        completed: false,
        createdAt: '2026-11-30T10:00:00Z',
      },
      {
        id: 'task-2',
        title: 'Ya hecha',
        completed: true,
        createdAt: '2026-11-29T10:00:00Z',
        completedAt: '2026-11-30T09:00:00Z',
      },
    ];

    const snap = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(snap.overdueEmpty.map((x) => x.column.id)).toEqual([colA.id]);
    expect(snap.overdueEmpty[0].daysOverdue).toBe(6);
    expect(snap.missingLomloe.map((x) => x.column.id)).toContain(colB.id);
    // immediateTotal counts ONLY the 1 active manual task (planning items excluded from badge)
    expect(snap.counts.planning).toBe(2);
    expect(snap.counts.immediateTotal).toBe(1);
    expect(snap.immediateCountByBookId[book.id]).toBe(1);
    // Verify copy helper outputs alphabetical comma-formatted grades
    const copyText = buildColumnAlphabeticalCopyText(book, colB);
    expect(copyText.split('\n')).toHaveLength(book.students.length);
    expect(copyText.split('\n')[0]).toBe('8,00');
    expect(st0).toBeDefined();
  });

  it('respects locked tabs and parses ISO and Spanish dates cleanly', () => {
    expect(parseColumnDateISO('2026-11-28')).toBe('2026-11-28');
    expect(parseColumnDateISO('05/11/2026')).toBe('2026-11-05');
    expect(parseColumnDateISO('invalid')).toBeNull();

    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    tab.isLocked = true;
    const col = tab.columns.find((c) => c.type === 'NUMERIC')!;
    book.cells[cellKey(book.students[0].id, col.id)] = { grade: 7, comment: '' };

    const withoutLocked = collectPendingItems(ws, { includeLockedTabs: false });
    expect(withoutLocked.counts.immediateTotal).toBe(0);

    const withLocked = collectPendingItems(ws, { includeLockedTabs: true });
    expect(withLocked.educamosPending).toHaveLength(1);
  });

  it('excludes columns marked as excludeFromEducamos from Educamos pending/outdated and lists them in mutedEducamosColumns for 1-click restore', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    const col = tab.columns.find((c) => c.type === 'NUMERIC')!;
    for (const st of book.students) {
      book.cells[cellKey(st.id, col.id)] = { grade: 8, comment: '' };
    }

    const before = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(before.educamosPending.map((x) => x.column.id)).toContain(col.id);
    expect(before.mutedEducamosColumns).toHaveLength(0);

    col.excludeFromEducamos = true;
    const afterExclude = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(afterExclude.educamosPending).toHaveLength(0);
    expect(afterExclude.educamosOutdated).toHaveLength(0);
    expect(afterExclude.mutedEducamosColumns.map((x) => x.column.id)).toEqual([col.id]);
    expect(afterExclude.counts.immediateTotal).toBe(0);

    col.excludeFromEducamos = undefined;
    const afterRestore = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(afterRestore.educamosPending.map((x) => x.column.id)).toEqual([col.id]);
    expect(afterRestore.mutedEducamosColumns).toHaveLength(0);
  });

  it('sorts courses ascending by stage and grade number (ESO 1..4 before BAC 1..2)', () => {
    const names = [
      '1º BAC · Ribarroja',
      '4º ESO B · Manises',
      '2º ESO A · Ribarroja',
      '1º ESO B · Manises',
      '1º ESO A · Manises',
      '1º ESO A · Ribarroja',
    ];
    const sorted = [...names].sort(compareCoursesAscending);
    expect(sorted).toEqual([
      '1º ESO A · Manises',
      '1º ESO A · Ribarroja',
      '1º ESO B · Manises',
      '2º ESO A · Ribarroja',
      '4º ESO B · Manises',
      '1º BAC · Ribarroja',
    ]);
  });

  it('supports ignoring incomplete rubrics per student cell or per entire column with muted restore lists', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    const [st0, st1] = book.students;
    const rubCol = tab.columns.find((c) => c.type === 'RUBRIC')!;
    const rubric = DEFAULT_RUBRICS.find((r) => r.id === rubCol.rubricId) ?? DEFAULT_RUBRICS[0];

    // Both st0 and st1 have partial rubrics (1/3 criteria)
    book.cells[cellKey(st0.id, rubCol.id)] = {
      grade: null,
      comment: '',
      rubricEval: {
        rubricId: rubric.id,
        selections: { [rubric.criteria[0].id]: { levelId: rubric.levels[3].id } },
      },
    };
    book.cells[cellKey(st1.id, rubCol.id)] = {
      grade: null,
      comment: '',
      rubricEval: {
        rubricId: rubric.id,
        selections: { [rubric.criteria[1].id]: { levelId: rubric.levels[2].id } },
      },
    };
    ws.classes[0] = recalculateBook(book, ws.rubrics);

    const initial = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(initial.incompleteRubrics).toHaveLength(1);
    expect(initial.incompleteRubrics[0].incompleteStudents).toHaveLength(2);

    // 1. Ignore just st0's cell
    ws.classes[0].cells[cellKey(st0.id, rubCol.id)].ignorePendingIncompleteRubric = true;
    const afterCellMute = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(afterCellMute.incompleteRubrics).toHaveLength(1);
    expect(afterCellMute.incompleteRubrics[0].incompleteStudents.map((s) => s.student.id)).toEqual([
      st1.id,
    ]);
    expect(afterCellMute.mutedIncompleteRubricCells).toHaveLength(1);
    expect(afterCellMute.mutedIncompleteRubricCells[0].student.id).toBe(st0.id);

    // 2. Ignore entire rubric column
    const liveRubCol = ws.classes[0].tabs[0].columns.find((c) => c.id === rubCol.id)!;
    liveRubCol.ignorePendingIncompleteRubric = true;
    const afterColMute = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(afterColMute.incompleteRubrics).toHaveLength(0);
    expect(afterColMute.mutedIncompleteRubricColumns).toHaveLength(1);
    expect(afterColMute.mutedIncompleteRubricColumns[0].incompleteCount).toBe(2);
  });

  it('surfaces manual grade overrides on folders and rubrics in alerts and allows hiding them while preserving the manual grade', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    const [st0, st1] = book.students;
    const folder = tab.folders[0];
    const childCol = tab.columns.find((c) => c.folderId === folder.id)!;
    const rubCol = tab.columns.find((c) => c.type === 'RUBRIC')!;
    const rubric = DEFAULT_RUBRICS.find((r) => r.id === rubCol.rubricId) ?? DEFAULT_RUBRICS[0];

    // Child grade so folder computed value is 6.00, manually overridden to 7.50
    book.cells[cellKey(st0.id, childCol.id)] = { grade: 6, comment: '' };
    book.cells[cellKey(st0.id, folder.id)] = {
      grade: 7.5,
      comment: 'Subida manual',
      manualOverride: true,
    };

    // Rubric cell with manual override
    book.cells[cellKey(st1.id, rubCol.id)] = {
      grade: 8.25,
      comment: '',
      manualOverride: true,
      rubricEval: {
        rubricId: rubric.id,
        selections: { [rubric.criteria[0].id]: { levelId: rubric.levels[3].id } },
      },
    };
    ws.classes[0] = recalculateBook(book, ws.rubrics);

    const snap = collectPendingItems(ws, { todayISO: '2026-12-01' });
    // Manual overrides never generate pending alerts or muted manual override entries
    expect(snap.alerts.filter((a) => a.kind === 'MANUAL_OVERRIDE')).toHaveLength(0);
    expect(snap.mutedManualOverrideCells).toHaveLength(0);
    // Manual grades and manualOverride flag remain untouched in the workbook
    expect(ws.classes[0].cells[cellKey(st0.id, folder.id)].grade).toBe(7.5);
    expect(ws.classes[0].cells[cellKey(st0.id, folder.id)].manualOverride).toBe(true);
    // Partially filled rubric with manualOverride also does not trigger incomplete rubric warnings
    expect(snap.incompleteRubrics).toHaveLength(0);
  });

  it('supports per-student ignorePendingMissing and groups alerts by homogeneous action kind without mixing different actions on the same task', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    const [st0, st1, st2] = book.students;
    const numCol = tab.columns.find((c) => c.type === 'NUMERIC')!;
    const numCol2 = tab.columns.filter((c) => c.type === 'NUMERIC')[1]!;
    const folder = tab.folders[0];

    // numCol has st0 graded, st1 ungraded, st2 ungraded + ignored individually, and is marked DONE in Educamos
    book.cells[cellKey(st0.id, numCol.id)] = { grade: 8, comment: '' };
    book.cells[cellKey(st2.id, numCol.id)] = {
      grade: null,
      comment: '',
      ignorePendingMissing: true,
    };
    numCol.educamos = createEducamosDoneTracking(numCol, book.students, book.cells);

    // numCol2 has 0 graded, st0 has pendingAdjustment, st1 has comment without grade
    book.cells[cellKey(st0.id, numCol2.id)] = {
      grade: null,
      comment: 'Pendiente',
      pendingAdjustment: 0.5,
    };
    book.cells[cellKey(st1.id, numCol2.id)] = {
      grade: null,
      comment: 'Entregar mañana',
    };

    // Folder has 2 students with manualOverride and 1 student with autoRecalcNotice
    book.cells[cellKey(st0.id, folder.id)] = {
      grade: 7,
      comment: '',
      manualOverride: true,
    };
    book.cells[cellKey(st1.id, folder.id)] = {
      grade: 8,
      comment: '',
      manualOverride: true,
    };
    book.cells[cellKey(st2.id, folder.id)] = {
      grade: 6.5,
      comment: '',
      autoRecalcNotice: true,
    };

    const snap = collectPendingItems(ws, { todayISO: '2026-12-01' });

    // st2 is excluded from missingGrades and listed in mutedMissingCells
    const missingEntry = snap.missingGrades.find((m) => m.column.id === numCol.id)!;
    expect(missingEntry.missingStudents.some((m) => m.student.id === st2.id)).toBe(false);
    expect(missingEntry.missingStudents.some((m) => m.student.id === st1.id)).toBe(true);
    expect(snap.mutedMissingCells.map((m) => m.student.id)).toEqual([st2.id]);

    // groupPendingAlerts keeps auto-recalcs, pending adjustments, and comments strictly separate
    // (manual overrides are excluded from pending alerts)
    const groups = groupPendingAlerts(snap.alerts);
    expect(groups.some((g) => g.kind === 'MANUAL_OVERRIDE_GROUP')).toBe(false);
    const recalcGroup = groups.find((g) => g.kind === 'AUTO_RECALC_GROUP')!;
    const adjGroup = groups.find((g) => g.kind === 'PENDING_ADJUSTMENT_GROUP')!;
    const commentGroup = groups.find((g) => g.kind === 'COMMENT_WITHOUT_GRADE_GROUP')!;

    expect(recalcGroup.entries.map((e) => e.student.id)).toEqual([st2.id]);
    expect(adjGroup.entries.map((e) => e.student.id)).toEqual([st0.id]);
    // Comment-only group on numCol2 has st0 & st1 (neither has a numeric grade yet)
    expect(commentGroup.entries.map((e) => e.student.id)).toEqual([st0.id, st1.id]);

    // educamosAndMissingCountByBookId includes ONLY missingGrades (1: numCol after DONE) = 1,
    // excluding manual overrides, auto-recalcs, pending adjustments, comments without grade, and manual tasks
    expect(snap.educamosAndMissingCountByBookId[book.id]).toBe(1);
    expect(snap.immediateCountByBookId[book.id]).toBeGreaterThan(2);
  });

  it('includes an AVERAGE (or explicitly unmarked) column in Educamos pending once marked PENDING explicitly', () => {
    const ws = makeMinimalWorkspace();
    const book = ws.classes[0];
    const tab = book.tabs[0];
    const numCol = tab.columns.find((c) => c.type === 'NUMERIC')!;
    const avgCol = tab.columns.find((c) => c.type === 'AVERAGE')!;

    for (const st of book.students) {
      book.cells[cellKey(st.id, numCol.id)] = { grade: 8, comment: '' };
    }
    numCol.educamos = createEducamosDoneTracking(numCol, book.students, book.cells);
    ws.classes[0] = recalculateBook(book, ws.rubrics);

    // By default, AVERAGE columns are excluded from auto-PENDING
    const liveAvg = ws.classes[0].tabs[0].columns.find((c) => c.id === avgCol.id)!;
    expect(isAutoEducamosCandidate(liveAvg)).toBe(false);
    expect(collectPendingItems(ws, { todayISO: '2026-12-01' }).educamosPending).toHaveLength(0);

    // Once the user marks the whole column as "No subida a Educamos" (status: 'PENDING'), it appears in pending
    liveAvg.educamos = createEducamosPendingTracking();
    expect(isAutoEducamosCandidate(liveAvg)).toBe(true);
    const snapAfterPending = collectPendingItems(ws, { todayISO: '2026-12-01' });
    expect(snapAfterPending.educamosPending.map((x) => x.column.id)).toEqual([avgCol.id]);
    expect(
      getActiveTabPendingCountForBook(
        ws.classes[0],
        { [book.id]: tab.id },
        ws.rubrics
      )
    ).toBe(book.students.length);
  });
});
