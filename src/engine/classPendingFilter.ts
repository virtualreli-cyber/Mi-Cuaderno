import {
  getColumnEducamosSummary,
  isCellOutdatedForEducamos,
  normalizeEducamosComment,
} from './educamos';
import { findFixedTabInBook, isFixedTabKey } from './fixedTabs';
import { isAutoEducamosCandidate, isGradableTaskColumn } from './pendingItems';
import {
  cellKey,
  type ClassBook,
  type FixedTabKey,
  type RubricEntity,
  type TabEntity,
} from '../types/gradebook';

export type ClassPendingFilterMode =
  | 'NONE'
  | 'ALL'
  | 'EDUCAMOS_OUTDATED'
  | 'EDUCAMOS_PENDING'
  | 'MISSING_OR_INCOMPLETE';

export interface ClassPendingTabSummary {
  /** Keys `${studentId}::${columnId}` matching the active filter mode */
  matchedCellKeys: Set<string>;
  /** Keys `${studentId}::folder:${folderId}` when a collapsed folder contains matched child cells */
  matchedCollapsedFolderKeys: Set<string>;
  /** Student IDs that have at least one matched cell under the active filter mode */
  matchedStudentIds: Set<string>;
  counts: {
    allCells: number;
    allStudents: number;
    outdatedCells: number;
    outdatedStudents: number;
    educamosPendingCells: number;
    educamosPendingStudents: number;
    missingCells: number;
    missingStudents: number;
  };
}

function hasNumericGrade(grade: number | null | undefined): boolean {
  return grade !== null && grade !== undefined && !Number.isNaN(grade);
}

function countEvaluatedRubricCriteria(
  rubric: RubricEntity,
  selections: Record<string, { levelId: string; note?: string }> | undefined
): number {
  if (!selections) return 0;
  const validLevels = new Set(rubric.levels.map((l) => l.id));
  let count = 0;
  for (const crit of rubric.criteria) {
    const lvlId = selections[crit.id]?.levelId;
    if (lvlId && validLevels.has(lvlId)) {
      count += 1;
    }
  }
  return count;
}

export function collectClassTabPendingSummary(
  book: ClassBook | null | undefined,
  tab: TabEntity | null | undefined,
  rubrics: RubricEntity[],
  activeMode: ClassPendingFilterMode
): ClassPendingTabSummary {
  const matchedCellKeys = new Set<string>();
  const matchedCollapsedFolderKeys = new Set<string>();
  const matchedStudentIds = new Set<string>();

  const emptyResult: ClassPendingTabSummary = {
    matchedCellKeys,
    matchedCollapsedFolderKeys,
    matchedStudentIds,
    counts: {
      allCells: 0,
      allStudents: 0,
      outdatedCells: 0,
      outdatedStudents: 0,
      educamosPendingCells: 0,
      educamosPendingStudents: 0,
      missingCells: 0,
      missingStudents: 0,
    },
  };

  if (!book || !tab || book.isTemplate || tab.isLocked) return emptyResult;

  const activeStudents = (book.students ?? []).filter((s) => !s.isHidden);
  if (activeStudents.length === 0) return emptyResult;

  const rubricMap = new Map<string, RubricEntity>(rubrics.map((r) => [r.id, r]));
  const folderById = new Map(tab.folders.map((f) => [f.id, f]));

  const outdatedCellKeys = new Set<string>();
  const outdatedStudentSet = new Set<string>();
  const educamosPendingCellKeys = new Set<string>();
  const educamosPendingStudentSet = new Set<string>();
  const missingCellKeys = new Set<string>();
  const missingStudentSet = new Set<string>();
  const allCellKeys = new Set<string>();
  const allStudentSet = new Set<string>();

  for (const col of tab.columns ?? []) {
    const isTextCol = col.type === 'TEXT';
    const educamosSummary = getColumnEducamosSummary(col, book.students, book.cells);
    const isEducamosPendingCol =
      educamosSummary.state === 'PENDING' && isAutoEducamosCandidate(col);

    let gradedCount = 0;
    for (const st of activeStudents) {
      const cell = book.cells[cellKey(st.id, col.id)];
      if (isTextCol ? normalizeEducamosComment(cell?.comment).length > 0 : hasNumericGrade(cell?.grade)) {
        gradedCount += 1;
      }
    }

    const rubric =
      col.type === 'RUBRIC'
        ? (col.rubricId ? rubricMap.get(col.rubricId) : undefined) ?? rubrics[0]
        : undefined;
    const totalCriteria = rubric?.criteria.length ?? 0;

    for (const st of activeStudents) {
      const key = cellKey(st.id, col.id);
      const cell = book.cells[key];
      const graded = isTextCol
        ? normalizeEducamosComment(cell?.comment).length > 0
        : hasNumericGrade(cell?.grade);

      const isOutdated = isCellOutdatedForEducamos(col, st.id, cell);
      const isEducamosPending = isEducamosPendingCol && gradedCount > 0 && graded;

      let isMissingOrIncomplete = false;
      if (!isTextCol && !col.isLocked && isGradableTaskColumn(col)) {
        if (!graded) {
          if (
            col.educamos?.status === 'DONE' &&
            !col.excludeFromEducamos &&
            !col.ignorePendingMissing &&
            !cell?.ignorePendingMissing
          ) {
            isMissingOrIncomplete = true;
          }
        } else if (
          col.type === 'RUBRIC' &&
          !col.ignorePendingIncompleteRubric &&
          rubric &&
          totalCriteria > 1 &&
          cell?.rubricEval &&
          !cell.manualOverride &&
          !cell.ignorePendingIncompleteRubric
        ) {
          const evalCount = countEvaluatedRubricCriteria(rubric, cell.rubricEval.selections);
          if (evalCount > 0 && evalCount < totalCriteria) {
            isMissingOrIncomplete = true;
          }
        }
      }

      if (isOutdated) {
        outdatedCellKeys.add(key);
        outdatedStudentSet.add(st.id);
      }
      if (isEducamosPending) {
        educamosPendingCellKeys.add(key);
        educamosPendingStudentSet.add(st.id);
      }
      if (isMissingOrIncomplete) {
        missingCellKeys.add(key);
        missingStudentSet.add(st.id);
      }
      if (isOutdated || isEducamosPending || isMissingOrIncomplete) {
        allCellKeys.add(key);
        allStudentSet.add(st.id);
      }

      const matchesActive =
        activeMode === 'ALL'
          ? isOutdated || isEducamosPending || isMissingOrIncomplete
          : activeMode === 'EDUCAMOS_OUTDATED'
            ? isOutdated
            : activeMode === 'EDUCAMOS_PENDING'
              ? isEducamosPending
              : activeMode === 'MISSING_OR_INCOMPLETE'
                ? isMissingOrIncomplete
                : false;

      if (matchesActive) {
        matchedCellKeys.add(key);
        matchedStudentIds.add(st.id);
        if (col.folderId && folderById.get(col.folderId)?.isCollapsed) {
          matchedCollapsedFolderKeys.add(`${st.id}::folder:${col.folderId}`);
        }
      }
    }
  }

  return {
    matchedCellKeys,
    matchedCollapsedFolderKeys,
    matchedStudentIds,
    counts: {
      allCells: allCellKeys.size,
      allStudents: allStudentSet.size,
      outdatedCells: outdatedCellKeys.size,
      outdatedStudents: outdatedStudentSet.size,
      educamosPendingCells: educamosPendingCellKeys.size,
      educamosPendingStudents: educamosPendingStudentSet.size,
      missingCells: missingCellKeys.size,
      missingStudents: missingStudentSet.size,
    },
  };
}

/**
 * Resolves the active tab of a class book and returns the exact pending cell count
 * (`Educamos` + `notas por poner/completar`) shown on the class's "Notas pendientes" button.
 */
export function getActiveTabPendingCountForBook(
  book: ClassBook,
  activeTabByBook: Record<string, string>,
  rubrics: RubricEntity[],
  options?: { isCurrentActiveClass?: boolean; globalTabKey?: FixedTabKey }
): number {
  if (book.isTemplate || !book.tabs || book.tabs.length === 0) return 0;
  const sortedTabs = [...book.tabs].sort((a, b) => a.orderIndex - b.orderIndex);
  let targetTab: TabEntity | undefined;
  if (options && !options.isCurrentActiveClass && isFixedTabKey(options.globalTabKey)) {
    targetTab = findFixedTabInBook(book, options.globalTabKey) ?? sortedTabs[0];
  } else {
    const preferredId = activeTabByBook[book.id];
    targetTab = sortedTabs.find((t) => t.id === preferredId) ?? sortedTabs[0];
  }
  return collectClassTabPendingSummary(book, targetTab, rubrics, 'NONE').counts.allCells;
}
