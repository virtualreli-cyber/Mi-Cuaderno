import { describe, expect, it } from 'vitest';
import {
  applyStudentFilterToGrid,
  clearRulesForTarget,
  countColumnFilterMatches,
  countFolderFilterMatches,
  EMPTY_STUDENT_FILTER,
  getActiveCriteriaForTarget,
  hasActiveStudentFilter,
  pruneStudentFilterForTab,
  removeFilterRuleById,
  studentMatchesFilter,
  toggleStudentInFilter,
  toggleTargetFilterRule,
} from '../studentFilters';
import { organizeStudentsForGrid } from '../gradeMath';
import {
  cellKey,
  type ClassBook,
  type ColumnEntity,
  type FolderEntity,
  type StudentEntity,
  type TabEntity,
} from '../../types/gradebook';

function makeStudent(
  id: string,
  firstName: string,
  lastName: string,
  group?: string,
  orderIndex = 0
): StudentEntity {
  return {
    id,
    firstName,
    lastName,
    tags: [],
    group,
    orderIndex,
  };
}

function makeColumn(overrides: Partial<ColumnEntity> & { id: string; title: string }): ColumnEntity {
  return {
    type: 'NUMERIC',
    folderId: null,
    orderIndex: 0,
    width: 80,
    color: '#FFFFFF',
    minValue: 0,
    maxValue: 10,
    passThreshold: 5,
    decimals: 2,
    colorMode: 'TEXT_ONLY',
    ...overrides,
  };
}

function makeSampleBook(): { book: ClassBook; tab1: TabEntity; tab2: TabEntity; folder: FolderEntity } {
  const folder: FolderEntity = {
    id: 'fld-1',
    title: 'Exámenes',
    color: '#DBEAFE',
    isCollapsed: false,
    orderIndex: 0,
    summaryMode: 'ARITHMETIC_MEAN',
    columnWeights: {},
  };

  const col1 = makeColumn({
    id: 'col-1',
    title: 'Examen T1',
    folderId: 'fld-1',
    orderIndex: 0,
    passThreshold: 5,
    educamos: {
      status: 'DONE',
      snapshot: {
        s1: 8,
        s2: 4,
        s4: 4.5,
      },
      updatedAt: '2026-10-01T10:00:00.000Z',
    },
  });
  const col2 = makeColumn({
    id: 'col-2',
    title: 'Cuaderno',
    folderId: null,
    orderIndex: 1,
    passThreshold: 5,
  });

  const tab1: TabEntity = {
    id: 'tab-1',
    title: '1ª Eval',
    color: '#E0F2FE',
    orderIndex: 0,
    folders: [folder],
    columns: [col1, col2],
  };

  const tab2: TabEntity = {
    id: 'tab-2',
    title: '2ª Eval',
    color: '#FEF3C7',
    orderIndex: 1,
    folders: [],
    columns: [makeColumn({ id: 'col-3', title: 'Examen T2', orderIndex: 0 })],
  };

  const students: StudentEntity[] = [
    makeStudent('s1', 'Ana', 'Alonso', 'Grupo A', 0),
    makeStudent('s2', 'Bruno', 'Benítez', 'Grupo A', 1),
    makeStudent('s3', 'Carla', 'Castro', 'Grupo B', 2),
    makeStudent('s4', 'David', 'Díaz', 'Grupo B', 3),
  ];

  const book: ClassBook = {
    id: 'book-1',
    name: '1º ESO A',
    subject: 'Religión',
    year: '2026-2027',
    color: '#DBEAFE',
    passThreshold: 5,
    sortMode: 'LAST_ASC',
    tabs: [tab1, tab2],
    students,
    cells: {
      // s1: passed col-1 with comment, graded col-2
      [cellKey('s1', 'col-1')]: {
        grade: 8,
        comment: 'Muy bien redactado',
      },
      [cellKey('s1', 'col-2')]: {
        grade: 9,
        comment: '',
      },
      // s2: failed col-1 (with comment + outdated in Educamos + pending adjustment), empty col-2
      [cellKey('s2', 'col-1')]: {
        grade: 3.5,
        comment: 'Falta repasar el tema 1',
        pendingAdjustment: 0.5,
      },
      // s3: empty col-1, failed col-2
      [cellKey('s3', 'col-2')]: {
        grade: 4,
        comment: '',
      },
      // s4: failed col-1 (no comment), passed col-2
      [cellKey('s4', 'col-1')]: {
        grade: 4.5,
        comment: '',
      },
      [cellKey('s4', 'col-2')]: {
        grade: 6,
        comment: '',
      },
    },
  };

  return { book, tab1, tab2, folder };
}

describe('studentFilters engine', () => {
  it('isolates a single student in 1 click and clears when clicked again', () => {
    const f1 = toggleStudentInFilter(EMPTY_STUDENT_FILTER, 's1', false);
    expect(f1).toEqual({ studentIds: ['s1'], rules: [] });
    expect(hasActiveStudentFilter(f1)).toBe(true);

    // Clicking the same student again clears the filter
    const f2 = toggleStudentInFilter(f1, 's1', false);
    expect(f2).toEqual(EMPTY_STUDENT_FILTER);
    expect(hasActiveStudentFilter(f2)).toBe(false);

    // Clicking another student switches directly to that student
    const f3 = toggleStudentInFilter(f1, 's2', false);
    expect(f3).toEqual({ studentIds: ['s2'], rules: [] });
  });

  it('supports additive multi-student selection', () => {
    let f = toggleStudentInFilter(EMPTY_STUDENT_FILTER, 's1', true);
    f = toggleStudentInFilter(f, 's3', true);
    expect(f.studentIds).toEqual(['s1', 's3']);

    f = toggleStudentInFilter(f, 's1', true);
    expect(f.studentIds).toEqual(['s3']);
  });

  it('computes accurate live match counts for column and folder criteria', () => {
    const { book, tab1, folder } = makeSampleBook();
    const col1 = tab1.columns[0];
    const counts = countColumnFilterMatches(book, col1, book.students);

    expect(counts.EMPTY).toBe(1); // s3
    expect(counts.GRADED).toBe(3); // s1, s2, s4
    expect(counts.PASSED).toBe(1); // s1
    expect(counts.FAILED).toBe(2); // s2, s4
    expect(counts.WITH_COMMENT).toBe(2); // s1, s2
    expect(counts.EDUCAMOS_OUTDATED).toBe(1); // s2
    expect(counts.PENDING_ADJ).toBe(1); // s2

    const folderCounts = countFolderFilterMatches(book, folder, [col1], book.students);
    expect(folderCounts).toEqual({
      EMPTY: 1,
      GRADED: 3,
      PASSED: 1,
      FAILED: 2,
    });
  });

  it('replaces mutually exclusive grade-bucket rules on the same column while preserving orthogonal criteria', () => {
    const { book, tab1 } = makeSampleBook();
    // Filter FAILED on col-1
    let f = toggleTargetFilterRule(EMPTY_STUDENT_FILTER, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'FAILED',
    });
    // Combine with WITH_COMMENT on same col-1 (orthogonal -> both stay!)
    f = toggleTargetFilterRule(f, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'WITH_COMMENT',
    });
    expect(f.rules).toHaveLength(2);
    expect(studentMatchesFilter(book, tab1, 's2', f)).toBe(true); // failed + comment
    expect(studentMatchesFilter(book, tab1, 's4', f)).toBe(false); // failed, no comment
    expect(studentMatchesFilter(book, tab1, 's1', f)).toBe(false); // passed + comment

    // Switching grade-bucket to PASSED replaces FAILED while keeping WITH_COMMENT
    f = toggleTargetFilterRule(f, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'PASSED',
    });
    const activeSet = getActiveCriteriaForTarget(f, 'COL', 'col-1');
    expect(activeSet.has('PASSED')).toBe(true);
    expect(activeSet.has('WITH_COMMENT')).toBe(true);
    expect(activeSet.has('FAILED')).toBe(false);
    expect(studentMatchesFilter(book, tab1, 's1', f)).toBe(true);
    expect(studentMatchesFilter(book, tab1, 's2', f)).toBe(false);

    // Toggling the same rule removes it
    f = toggleTargetFilterRule(f, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'PASSED',
    });
    expect(f.rules).toHaveLength(1);
    expect(f.rules[0].criterion).toBe('WITH_COMMENT');
  });

  it('combines rules across different columns with AND', () => {
    const { book, tab1 } = makeSampleBook();
    let f = toggleTargetFilterRule(EMPTY_STUDENT_FILTER, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'FAILED',
    });
    f = toggleTargetFilterRule(f, {
      targetKind: 'COL',
      columnId: 'col-2',
      criterion: 'EMPTY',
    });

    const organized = organizeStudentsForGrid(book, tab1, '');
    const filtered = applyStudentFilterToGrid(organized, book, tab1, f);
    expect(filtered.visibleStudents.map((s) => s.id)).toEqual(['s2']);
  });

  it('clears pinned studentIds when applying the first column rule so the teacher immediately sees matching students', () => {
    const f1 = toggleStudentInFilter(EMPTY_STUDENT_FILTER, 's1', false);
    const f2 = toggleTargetFilterRule(f1, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'EMPTY',
    });
    expect(f2.studentIds).toEqual([]);
    expect(f2.rules).toHaveLength(1);
  });

  it('preserves pinned studentIds across tab switches while pruning stale column rules', () => {
    const { book, tab2 } = makeSampleBook();
    const filter = {
      studentIds: ['s1', 's3'],
      rules: [
        {
          id: 'COL:col-1:EMPTY',
          targetKind: 'COL' as const,
          columnId: 'col-1',
          criterion: 'EMPTY' as const,
        },
      ],
    };

    const pruned = pruneStudentFilterForTab(filter, book, tab2);
    expect(pruned.studentIds).toEqual(['s1', 's3']);
    expect(pruned.rules).toEqual([]);
  });

  it('hides empty group buckets when groupByGroups is active and filter narrows students', () => {
    const { book, tab1 } = makeSampleBook();
    const groupedBook: ClassBook = { ...book, groupByGroups: true };
    const organized = organizeStudentsForGrid(groupedBook, tab1, '');
    const f = toggleStudentInFilter(EMPTY_STUDENT_FILTER, 's3', false);
    const filtered = applyStudentFilterToGrid(organized, groupedBook, tab1, f);

    expect(filtered.visibleStudents.map((s) => s.id)).toEqual(['s3']);
    expect(filtered.groups).toHaveLength(1);
    expect(filtered.groups[0].name).toBe('Grupo B');
  });

  it('removes rules by id or by target cleanly', () => {
    let f = toggleTargetFilterRule(EMPTY_STUDENT_FILTER, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'FAILED',
    });
    f = toggleTargetFilterRule(f, {
      targetKind: 'COL',
      columnId: 'col-1',
      criterion: 'WITH_COMMENT',
    });
    f = toggleTargetFilterRule(f, {
      targetKind: 'FOLDER',
      folderId: 'fld-1',
      criterion: 'EMPTY',
    });

    f = removeFilterRuleById(f, 'COL:col-1:FAILED');
    expect(f.rules).toHaveLength(2);

    f = clearRulesForTarget(f, 'COL', 'col-1');
    expect(f.rules).toHaveLength(1);
    expect(f.rules[0].targetKind).toBe('FOLDER');
  });

  it('expands collapsed groups and matches accent-insensitively when searching in organizeStudentsForGrid', () => {
    const { book, tab1 } = makeSampleBook();
    const groupedBook: ClassBook = {
      ...book,
      groupByGroups: true,
      collapsedGroups: ['Grupo B'],
    };

    // Without search, Grupo B is collapsed so s3/s4 are not in visibleStudents
    const collapsed = organizeStudentsForGrid(groupedBook, tab1, '');
    expect(collapsed.visibleStudents.map((s) => s.id)).toEqual(['s1', 's2']);

    // Searching without accent for "Díaz" expands Grupo B and surfaces s4 at index 0
    const searched = organizeStudentsForGrid(groupedBook, tab1, 'diaz');
    expect(searched.visibleStudents.map((s) => s.id)).toEqual(['s4']);
    expect(searched.groups).toHaveLength(1);
    expect(searched.groups[0].isCollapsed).toBe(false);
  });
});
