import { isCellOutdatedForEducamos } from './educamos';
import {
  computeFolderSummary,
  formatGrade,
  type StudentGroupBucket,
} from './gradeMath';
import {
  cellKey,
  type ClassBook,
  type ColumnEntity,
  type FolderEntity,
  type StudentEntity,
  type TabEntity,
} from '../types/gradebook';

export type ColumnFilterCriterion =
  | 'EMPTY'
  | 'FAILED'
  | 'PASSED'
  | 'WITH_COMMENT'
  | 'GRADED'
  | 'EDUCAMOS_OUTDATED'
  | 'PENDING_ADJ';

export type FolderFilterCriterion = 'EMPTY' | 'FAILED' | 'PASSED' | 'GRADED';

export type ColumnFilterRule =
  | {
      id: string;
      targetKind: 'COL';
      columnId: string;
      criterion: ColumnFilterCriterion;
    }
  | {
      id: string;
      targetKind: 'FOLDER';
      folderId: string;
      criterion: FolderFilterCriterion;
    };

export interface StudentFilterState {
  /** Explicit students chosen from their rows or student picker */
  studentIds: string[];
  /** Column / folder criteria rules (combined with AND) */
  rules: ColumnFilterRule[];
}

export const EMPTY_STUDENT_FILTER: StudentFilterState = {
  studentIds: [],
  rules: [],
};

const GRADE_BUCKET_CRITERIA = new Set<ColumnFilterCriterion>([
  'EMPTY',
  'GRADED',
  'FAILED',
  'PASSED',
]);

export const COLUMN_FILTER_BASE_CRITERIA: ColumnFilterCriterion[] = [
  'EMPTY',
  'FAILED',
  'PASSED',
  'WITH_COMMENT',
  'GRADED',
];

export const COLUMN_FILTER_EXTRA_CRITERIA: ColumnFilterCriterion[] = [
  'EDUCAMOS_OUTDATED',
  'PENDING_ADJ',
];

export const FOLDER_FILTER_CRITERIA: FolderFilterCriterion[] = [
  'EMPTY',
  'FAILED',
  'PASSED',
  'GRADED',
];

export function makeRuleId(
  targetKind: 'COL' | 'FOLDER',
  targetId: string,
  criterion: ColumnFilterCriterion
): string {
  return `${targetKind}:${targetId}:${criterion}`;
}

export function hasActiveStudentFilter(filter: StudentFilterState): boolean {
  return filter.studentIds.length > 0 || filter.rules.length > 0;
}

export function getCriterionLabel(
  criterion: ColumnFilterCriterion,
  passThreshold?: number
): string {
  const th = passThreshold !== undefined ? formatGrade(passThreshold, 2) : '5';
  switch (criterion) {
    case 'EMPTY':
      return 'Sin nota';
    case 'FAILED':
      return `Suspendidos (< ${th})`;
    case 'PASSED':
      return `Aprobados (≥ ${th})`;
    case 'WITH_COMMENT':
      return 'Con comentario';
    case 'GRADED':
      return 'Con nota (evaluados)';
    case 'EDUCAMOS_OUTDATED':
      return 'Modificados desde Educamos';
    case 'PENDING_ADJ':
      return 'Con ajuste ± / modificadas';
  }
}

export function getCriterionShortLabel(criterion: ColumnFilterCriterion): string {
  switch (criterion) {
    case 'EMPTY':
      return 'Sin nota';
    case 'FAILED':
      return 'Suspendidos';
    case 'PASSED':
      return 'Aprobados';
    case 'WITH_COMMENT':
      return 'Con comentario';
    case 'GRADED':
      return 'Evaluados';
    case 'EDUCAMOS_OUTDATED':
      return 'Modif. Educamos';
    case 'PENDING_ADJ':
      return 'Ajuste ±';
  }
}

export function pruneStudentFilterForTab(
  filter: StudentFilterState,
  book: ClassBook | null,
  tab: TabEntity | null
): StudentFilterState {
  if (!book) return EMPTY_STUDENT_FILTER;
  if (!hasActiveStudentFilter(filter)) return filter;

  const activeStudentIds = new Set(
    book.students.filter((s) => !s.isHidden).map((s) => s.id)
  );
  const nextStudentIds = filter.studentIds.filter((id) => activeStudentIds.has(id));

  const validColIds = new Set((tab?.columns ?? []).map((c) => c.id));
  const validFolderIds = new Set((tab?.folders ?? []).map((f) => f.id));
  const nextRules = filter.rules.filter((rule) =>
    rule.targetKind === 'COL'
      ? validColIds.has(rule.columnId)
      : validFolderIds.has(rule.folderId)
  );

  if (
    nextStudentIds.length === filter.studentIds.length &&
    nextRules.length === filter.rules.length
  ) {
    return filter;
  }
  return {
    studentIds: nextStudentIds,
    rules: nextRules,
  };
}

/**
 * Toggles filtering by a student from their row.
 * - Normal click (additive=false): isolates ONLY that student (or clears filter if already isolating only that student).
 * - Additive click (additive=true, e.g. Shift+click or multi-select checklist): adds/removes the student in the pinned list.
 */
export function toggleStudentInFilter(
  filter: StudentFilterState,
  studentId: string,
  additive = false
): StudentFilterState {
  if (!additive) {
    const isAlreadyIsolatedOnlyThis =
      filter.rules.length === 0 &&
      filter.studentIds.length === 1 &&
      filter.studentIds[0] === studentId;
    if (isAlreadyIsolatedOnlyThis) {
      return EMPTY_STUDENT_FILTER;
    }
    return {
      studentIds: [studentId],
      rules: [],
    };
  }

  const exists = filter.studentIds.includes(studentId);
  const nextIds = exists
    ? filter.studentIds.filter((id) => id !== studentId)
    : [...filter.studentIds, studentId];
  return {
    ...filter,
    studentIds: nextIds,
  };
}

/**
 * Toggles a column or folder criterion rule.
 * - Clicking an already active rule removes it.
 * - Switching between mutually exclusive grade-bucket criteria (EMPTY / GRADED / FAILED / PASSED)
 *   on the same column/folder replaces the previous grade-bucket criterion on that target,
 *   while preserving orthogonal criteria (e.g. WITH_COMMENT, EDUCAMOS_OUTDATED, PENDING_ADJ).
 * - If only pinned students were active (no rules yet), clears pinned studentIds so the column
 *   filter immediately displays all matching students in the class.
 */
export function toggleTargetFilterRule(
  filter: StudentFilterState,
  target:
    | { targetKind: 'COL'; columnId: string; criterion: ColumnFilterCriterion }
    | { targetKind: 'FOLDER'; folderId: string; criterion: FolderFilterCriterion }
): StudentFilterState {
  const targetId = target.targetKind === 'COL' ? target.columnId : target.folderId;
  const id = makeRuleId(target.targetKind, targetId, target.criterion);

  if (filter.rules.some((r) => r.id === id)) {
    return {
      ...filter,
      rules: filter.rules.filter((r) => r.id !== id),
    };
  }

  const isGradeBucket = GRADE_BUCKET_CRITERIA.has(target.criterion);
  const cleanedRules = filter.rules.filter((r) => {
    const sameTarget =
      r.targetKind === target.targetKind &&
      (r.targetKind === 'COL'
        ? r.columnId === targetId
        : r.folderId === targetId);
    if (!sameTarget) return true;
    if (isGradeBucket && GRADE_BUCKET_CRITERIA.has(r.criterion)) {
      return false;
    }
    return true;
  });

  const newRule: ColumnFilterRule =
    target.targetKind === 'COL'
      ? {
          id,
          targetKind: 'COL',
          columnId: target.columnId,
          criterion: target.criterion,
        }
      : {
          id,
          targetKind: 'FOLDER',
          folderId: target.folderId,
          criterion: target.criterion,
        };

  const clearPinnedStudents = filter.rules.length === 0 && filter.studentIds.length > 0;
  return {
    studentIds: clearPinnedStudents ? [] : filter.studentIds,
    rules: [...cleanedRules, newRule],
  };
}

export function removeFilterRuleById(
  filter: StudentFilterState,
  ruleId: string
): StudentFilterState {
  const nextRules = filter.rules.filter((r) => r.id !== ruleId);
  if (nextRules.length === filter.rules.length) return filter;
  return { ...filter, rules: nextRules };
}

export function clearRulesForTarget(
  filter: StudentFilterState,
  targetKind: 'COL' | 'FOLDER',
  targetId: string
): StudentFilterState {
  const nextRules = filter.rules.filter((r) =>
    r.targetKind !== targetKind
      ? true
      : r.targetKind === 'COL'
        ? r.columnId !== targetId
        : r.folderId !== targetId
  );
  if (nextRules.length === filter.rules.length) return filter;
  return { ...filter, rules: nextRules };
}

export function getActiveCriteriaForTarget(
  filter: StudentFilterState,
  targetKind: 'COL' | 'FOLDER',
  targetId: string
): Set<ColumnFilterCriterion> {
  const set = new Set<ColumnFilterCriterion>();
  for (const r of filter.rules) {
    if (
      r.targetKind === targetKind &&
      (r.targetKind === 'COL' ? r.columnId === targetId : r.folderId === targetId)
    ) {
      set.add(r.criterion);
    }
  }
  return set;
}

export function studentMatchesColumnCriterion(
  book: ClassBook,
  col: ColumnEntity,
  studentId: string,
  criterion: ColumnFilterCriterion
): boolean {
  const cell = book.cells[cellKey(studentId, col.id)];
  if (col.type === 'TEXT') {
    const hasText = Boolean(cell?.comment && cell.comment.trim().length > 0);
    switch (criterion) {
      case 'EMPTY':
        return !hasText;
      case 'WITH_COMMENT':
        return hasText;
      default:
        return false;
    }
  }
  const grade = cell?.grade ?? null;

  switch (criterion) {
    case 'EMPTY':
      return grade === null;
    case 'GRADED':
      return grade !== null;
    case 'FAILED':
      return grade !== null && grade < col.passThreshold;
    case 'PASSED':
      return grade !== null && grade >= col.passThreshold;
    case 'WITH_COMMENT':
      return Boolean(cell?.comment && cell.comment.trim().length > 0);
    case 'EDUCAMOS_OUTDATED':
      return isCellOutdatedForEducamos(col, studentId, cell);
    case 'PENDING_ADJ':
      return Boolean(
        cell &&
          ((cell.pendingAdjustment ?? 0) !== 0 ||
            (cell.appliedAdjustment ?? 0) !== 0 ||
            cell.manualOverride)
      );
  }
}

export function studentMatchesFolderCriterion(
  book: ClassBook,
  folder: FolderEntity,
  childCols: ColumnEntity[],
  studentId: string,
  criterion: FolderFilterCriterion
): boolean {
  const grade = computeFolderSummary(folder, childCols, studentId, book);
  switch (criterion) {
    case 'EMPTY':
      return grade === null;
    case 'GRADED':
      return grade !== null;
    case 'FAILED':
      return grade !== null && grade < book.passThreshold;
    case 'PASSED':
      return grade !== null && grade >= book.passThreshold;
  }
}

export function countColumnFilterMatches(
  book: ClassBook,
  col: ColumnEntity,
  students: StudentEntity[]
): Record<ColumnFilterCriterion, number> {
  const counts: Record<ColumnFilterCriterion, number> = {
    EMPTY: 0,
    FAILED: 0,
    PASSED: 0,
    WITH_COMMENT: 0,
    GRADED: 0,
    EDUCAMOS_OUTDATED: 0,
    PENDING_ADJ: 0,
  };
  for (const st of students) {
    if (st.isHidden) continue;
    const cell = book.cells[cellKey(st.id, col.id)];
    if (col.type === 'TEXT') {
      const hasText = Boolean(cell?.comment && cell.comment.trim().length > 0);
      if (hasText) counts.WITH_COMMENT += 1;
      else counts.EMPTY += 1;
      continue;
    }
    const grade = cell?.grade ?? null;
    if (grade === null) {
      counts.EMPTY += 1;
    } else {
      counts.GRADED += 1;
      if (grade < col.passThreshold) counts.FAILED += 1;
      else counts.PASSED += 1;
    }
    if (cell?.comment && cell.comment.trim().length > 0) {
      counts.WITH_COMMENT += 1;
    }
    if (isCellOutdatedForEducamos(col, st.id, cell)) {
      counts.EDUCAMOS_OUTDATED += 1;
    }
    if (
      cell &&
      ((cell.pendingAdjustment ?? 0) !== 0 ||
        (cell.appliedAdjustment ?? 0) !== 0 ||
        cell.manualOverride)
    ) {
      counts.PENDING_ADJ += 1;
    }
  }
  return counts;
}

export function countFolderFilterMatches(
  book: ClassBook,
  folder: FolderEntity,
  childCols: ColumnEntity[],
  students: StudentEntity[]
): Record<FolderFilterCriterion, number> {
  const counts: Record<FolderFilterCriterion, number> = {
    EMPTY: 0,
    FAILED: 0,
    PASSED: 0,
    GRADED: 0,
  };
  for (const st of students) {
    if (st.isHidden) continue;
    const grade = computeFolderSummary(folder, childCols, st.id, book);
    if (grade === null) {
      counts.EMPTY += 1;
    } else {
      counts.GRADED += 1;
      if (grade < book.passThreshold) counts.FAILED += 1;
      else counts.PASSED += 1;
    }
  }
  return counts;
}

export function studentMatchesFilter(
  book: ClassBook,
  tab: TabEntity | null,
  studentId: string,
  filter: StudentFilterState
): boolean {
  if (!hasActiveStudentFilter(filter)) return true;

  if (filter.studentIds.length > 0 && !filter.studentIds.includes(studentId)) {
    return false;
  }

  if (filter.rules.length === 0) return true;
  if (!tab) return true;

  for (const rule of filter.rules) {
    if (rule.targetKind === 'COL') {
      const col = tab.columns.find((c) => c.id === rule.columnId);
      if (!col) continue;
      if (!studentMatchesColumnCriterion(book, col, studentId, rule.criterion)) {
        return false;
      }
    } else {
      const folder = tab.folders.find((f) => f.id === rule.folderId);
      if (!folder) continue;
      const childCols = tab.columns.filter((c) => c.folderId === folder.id);
      if (!studentMatchesFolderCriterion(book, folder, childCols, studentId, rule.criterion)) {
        return false;
      }
    }
  }

  return true;
}

export function applyStudentFilterToGrid(
  organized: { groups: StudentGroupBucket[]; visibleStudents: StudentEntity[] },
  book: ClassBook,
  tab: TabEntity | null,
  filter: StudentFilterState
): { groups: StudentGroupBucket[]; visibleStudents: StudentEntity[] } {
  if (!hasActiveStudentFilter(filter)) return organized;

  const matchingIds = new Set<string>();
  const nextVisibleStudents: StudentEntity[] = [];
  for (const st of organized.visibleStudents) {
    if (studentMatchesFilter(book, tab, st.id, filter)) {
      matchingIds.add(st.id);
      nextVisibleStudents.push(st);
    }
  }

  const nextGroups: StudentGroupBucket[] = [];
  for (const bucket of organized.groups) {
    const filteredBucketStudents = bucket.students.filter((st) => matchingIds.has(st.id));
    if (book.groupByGroups && filteredBucketStudents.length === 0) {
      continue;
    }
    nextGroups.push({
      ...bucket,
      students: filteredBucketStudents,
    });
  }

  return {
    groups: nextGroups,
    visibleStudents: nextVisibleStudents,
  };
}
