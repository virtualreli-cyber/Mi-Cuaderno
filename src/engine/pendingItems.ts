import { getColumnEducamosSummary, type EducamosDirtyStudent } from './educamos';
import { computeFolderFormulaValue, computeRubricScore } from './gradeMath';
import { resolveBookCurriculum } from './lomloe';
import {
  cellKey,
  type ClassBook,
  type ColumnEntity,
  type FolderEntity,
  type GradebookWorkspace,
  type PendingTaskItem,
  type RubricEntity,
  type StudentEntity,
} from '../types/gradebook';

export interface PendingColumnContext {
  bookId: string;
  bookName: string;
  bookColor: string;
  school: string;
  tabId: string;
  tabTitle: string;
  folderId: string | null;
  folderTitle: string | null;
  column: ColumnEntity;
}

export interface PendingEducamosOutdatedColumn extends PendingColumnContext {
  kind: 'EDUCAMOS_OUTDATED';
  dirtyStudents: EducamosDirtyStudent[];
}

export interface PendingEducamosUnsyncedColumn extends PendingColumnContext {
  kind: 'EDUCAMOS_PENDING';
  gradedCount: number;
  totalStudents: number;
  isComplete: boolean;
}

export interface PendingMissingStudentEntry {
  student: StudentEntity;
  comment: string;
  pendingAdjustment?: number;
}

export interface PendingMissingGradesColumn extends PendingColumnContext {
  kind: 'MISSING_GRADES';
  gradedCount: number;
  totalStudents: number;
  missingStudents: PendingMissingStudentEntry[];
}

export interface PendingIncompleteRubricStudent {
  student: StudentEntity;
  evaluatedCount: number;
  totalCriteria: number;
  currentGrade: number | null;
  comment: string;
}

export interface PendingIncompleteRubricColumn extends PendingColumnContext {
  kind: 'INCOMPLETE_RUBRIC';
  rubricTitle: string;
  incompleteStudents: PendingIncompleteRubricStudent[];
}

export type PendingAlertItem =
  | {
      kind: 'PENDING_ADJUSTMENT';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folderId: string | null;
      folderTitle: string | null;
      column: ColumnEntity;
      student: StudentEntity;
      pendingAdjustment: number;
      comment: string;
    }
  | {
      kind: 'AUTO_RECALC';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folder: FolderEntity;
      student: StudentEntity;
      currentGrade: number | null;
    }
  | {
      kind: 'MANUAL_OVERRIDE';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folderId: string | null;
      folderTitle: string | null;
      targetKind: 'FOLDER' | 'RUBRIC';
      folder?: FolderEntity;
      column?: ColumnEntity;
      student: StudentEntity;
      manualGrade: number | null;
      computedGrade: number | null;
      decimals: number;
      comment: string;
    }
  | {
      kind: 'COMMENT_WITHOUT_GRADE';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folderId: string | null;
      folderTitle: string | null;
      column: ColumnEntity;
      student: StudentEntity;
      comment: string;
    };

export interface PendingOverdueEmptyColumn extends PendingColumnContext {
  kind: 'OVERDUE_EMPTY';
  date: string;
  daysOverdue: number;
  totalStudents: number;
}

export interface PendingMissingLomloeColumn extends PendingColumnContext {
  kind: 'MISSING_LOMLOE';
  curriculumId: string;
  curriculumName: string;
  gradedCount: number;
  totalStudents: number;
}

export interface PendingMutedColumn extends PendingColumnContext {
  kind: 'MUTED_MISSING';
}

export interface PendingMutedMissingCell extends PendingColumnContext {
  kind: 'MUTED_MISSING_CELL';
  student: StudentEntity;
  comment: string;
}

export interface PendingMutedEducamosColumn extends PendingColumnContext {
  kind: 'MUTED_EDUCAMOS';
}

export interface PendingMutedIncompleteRubricColumn extends PendingColumnContext {
  kind: 'MUTED_INCOMPLETE_RUBRIC_COL';
  rubricTitle: string;
  incompleteCount: number;
}

export interface PendingMutedIncompleteRubricCell extends PendingColumnContext {
  kind: 'MUTED_INCOMPLETE_RUBRIC_CELL';
  rubricTitle: string;
  student: StudentEntity;
  evaluatedCount: number;
  totalCriteria: number;
  currentGrade: number | null;
}

export interface PendingMutedManualOverrideCell {
  kind: 'MUTED_MANUAL_OVERRIDE_CELL';
  id: string;
  bookId: string;
  bookName: string;
  bookColor: string;
  school: string;
  tabId: string;
  tabTitle: string;
  folderId: string | null;
  folderTitle: string | null;
  targetKind: 'FOLDER' | 'RUBRIC';
  folder?: FolderEntity;
  column?: ColumnEntity;
  student: StudentEntity;
  manualGrade: number | null;
  decimals: number;
}

export interface PendingSnapshot {
  educamosOutdated: PendingEducamosOutdatedColumn[];
  educamosPending: PendingEducamosUnsyncedColumn[];
  missingGrades: PendingMissingGradesColumn[];
  incompleteRubrics: PendingIncompleteRubricColumn[];
  alerts: PendingAlertItem[];
  overdueEmpty: PendingOverdueEmptyColumn[];
  missingLomloe: PendingMissingLomloeColumn[];
  mutedColumns: PendingMutedColumn[];
  mutedMissingCells: PendingMutedMissingCell[];
  mutedEducamosColumns: PendingMutedEducamosColumn[];
  mutedIncompleteRubricColumns: PendingMutedIncompleteRubricColumn[];
  mutedIncompleteRubricCells: PendingMutedIncompleteRubricCell[];
  mutedManualOverrideCells: PendingMutedManualOverrideCell[];
  activeManualTasks: PendingTaskItem[];
  completedManualTasks: PendingTaskItem[];
  counts: {
    educamos: number;
    educamosOutdated: number;
    educamosPending: number;
    evaluation: number;
    missingGrades: number;
    incompleteRubrics: number;
    alerts: number;
    planning: number;
    overdueEmpty: number;
    missingLomloe: number;
    manualActive: number;
    manualCompleted: number;
    /** Immediate actionable count shown in the TopBar badge (excludes planning/LOMLOE) */
    immediateTotal: number;
  };
  immediateCountByBookId: Record<string, number>;
  /** Count per book including ONLY Educamos (outdated/pending) and missing/incomplete grades */
  educamosAndMissingCountByBookId: Record<string, number>;
}

export interface CollectPendingOptions {
  includeLockedTabs?: boolean;
  /** Override today's date (YYYY-MM-DD) for deterministic testing */
  todayISO?: string;
  /** Sync conflicts count from context so immediate badge reflects them */
  syncConflictsCount?: number;
}

export function isCounterColumn(col: ColumnEntity): boolean {
  return (
    col.editorMode === 'COUNTER_POS' ||
    col.editorMode === 'COUNTER_NEG' ||
    col.editorMode === 'QUICK_COUNTER'
  );
}

/**
 * Automatically identifies internal columns that should NOT appear as "pending to pass to Educamos".
 * - Counter columns (positives/negatives/quick counters) are classroom tracking, not Educamos items.
 * - Calculated AVERAGE columns are excluded from auto-PENDING (they update from the very first grade);
 *   however, if the teacher explicitly marks an AVERAGE column as passed to Educamos, any later
 *   change WILL still appear in `educamosOutdated`.
 * - Purely negative/non-positive penalty scales (`maxValue <= 0`) are internal trackers.
 */
export function isAutoEducamosCandidate(col: ColumnEntity): boolean {
  if (col.excludeFromEducamos) return false;
  if (col.educamos?.status === 'PENDING') return true;
  if (col.type === 'AVERAGE') return false;
  if (isCounterColumn(col)) return false;
  if (col.maxValue <= 0) return false;
  return true;
}

function getCourseSortTuple(name: string): [number, number, string] {
  const clean = name.trim();
  const upper = clean.toUpperCase();
  let stageRank = 5;
  if (/\bINF\b|INFANTIL/.test(upper)) stageRank = 0;
  else if (/\bPRI\b|PRIMARIA/.test(upper)) stageRank = 1;
  else if (/\bESO\b/.test(upper)) stageRank = 2;
  else if (/\bBAC\b|\bBACH\b|BACHILLER/.test(upper)) stageRank = 3;
  else if (/\bFP\b|\bCF\b|CICLO/.test(upper)) stageRank = 4;

  const numMatch = /(\d+)/.exec(clean);
  const gradeNum = numMatch ? Number.parseInt(numMatch[1], 10) : 99;
  return [stageRank, gradeNum, clean];
}

export function compareCoursesAscending(aName: string, bName: string): number {
  const [aStage, aNum, aClean] = getCourseSortTuple(aName);
  const [bStage, bNum, bClean] = getCourseSortTuple(bName);
  if (aStage !== bStage) return aStage - bStage;
  if (aNum !== bNum) return aNum - bNum;
  return aClean.localeCompare(bClean, 'es', { numeric: true, sensitivity: 'base' });
}

export function isGradableTaskColumn(col: ColumnEntity): boolean {
  if (col.type === 'AVERAGE') return false;
  if (isCounterColumn(col)) return false;
  return true;
}

export function parseColumnDateISO(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // ISO: YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Spanish DD/MM/YYYY or DD-MM-YYYY
  const esMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (esMatch) {
    const d = Number(esMatch[1]);
    const m = Number(esMatch[2]);
    const y = Number(esMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

function getLocalTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysISO(earlierISO: string, laterISO: string): number {
  const a = Date.parse(`${earlierISO}T00:00:00Z`);
  const b = Date.parse(`${laterISO}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function sortStudentsAlphabetical(students: StudentEntity[]): StudentEntity[] {
  return [...students].sort(
    (a, b) =>
      a.lastName.localeCompare(b.lastName, 'es') ||
      a.firstName.localeCompare(b.firstName, 'es')
  );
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

export function collectPendingItems(
  workspace: Pick<GradebookWorkspace, 'classes' | 'rubrics' | 'lomloeCurricula' | 'pendingTasks'>,
  options: CollectPendingOptions = {}
): PendingSnapshot {
  const includeLockedTabs = Boolean(options.includeLockedTabs);
  const todayISO = options.todayISO ?? getLocalTodayISO();
  const syncConflictsCount = options.syncConflictsCount ?? 0;

  const rubricMap = new Map<string, RubricEntity>(
    (workspace.rubrics ?? []).map((r) => [r.id, r])
  );

  const educamosOutdated: PendingEducamosOutdatedColumn[] = [];
  const educamosPending: PendingEducamosUnsyncedColumn[] = [];
  const missingGrades: PendingMissingGradesColumn[] = [];
  const incompleteRubrics: PendingIncompleteRubricColumn[] = [];
  const alerts: PendingAlertItem[] = [];
  const overdueEmpty: PendingOverdueEmptyColumn[] = [];
  const missingLomloe: PendingMissingLomloeColumn[] = [];
  const mutedColumns: PendingMutedColumn[] = [];
  const mutedMissingCells: PendingMutedMissingCell[] = [];
  const mutedEducamosColumns: PendingMutedEducamosColumn[] = [];
  const mutedIncompleteRubricColumns: PendingMutedIncompleteRubricColumn[] = [];
  const mutedIncompleteRubricCells: PendingMutedIncompleteRubricCell[] = [];
  const mutedManualOverrideCells: PendingMutedManualOverrideCell[] = [];

  const immediateCountByBookId: Record<string, number> = {};
  const incBook = (bookId: string, delta = 1) => {
    immediateCountByBookId[bookId] = (immediateCountByBookId[bookId] ?? 0) + delta;
  };
  const educamosAndMissingCountByBookId: Record<string, number> = {};
  const incBookCore = (bookId: string, delta = 1) => {
    educamosAndMissingCountByBookId[bookId] =
      (educamosAndMissingCountByBookId[bookId] ?? 0) + delta;
  };

  for (const book of workspace.classes ?? []) {
    if (book.isTemplate) continue;
    const activeStudents = sortStudentsAlphabetical(
      (book.students ?? []).filter((s) => !s.isHidden)
    );
    const totalStudents = activeStudents.length;
    if (totalStudents === 0) continue;

    const school = book.school?.trim() || 'Otras clases';
    const curriculum = resolveBookCurriculum(book, workspace.lomloeCurricula);

    const sortedTabs = [...(book.tabs ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);

    for (const tab of sortedTabs) {
      if (tab.isLocked && !includeLockedTabs) continue;

      const folderMap = new Map<string, FolderEntity>(
        (tab.folders ?? []).map((f) => [f.id, f])
      );

      const sortedCols = [...(tab.columns ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);

      // Folder auto-recalc & manual override notices
      for (const folder of tab.folders ?? []) {
        const childCols = sortedCols.filter((c) => c.folderId === folder.id);
        const folderDecimals = childCols[0]?.decimals ?? 2;
        for (const student of activeStudents) {
          const folderCell = book.cells[cellKey(student.id, folder.id)];
          if (folderCell?.autoRecalcNotice) {
            alerts.push({
              kind: 'AUTO_RECALC',
              id: `recalc::${book.id}::${folder.id}::${student.id}`,
              bookId: book.id,
              bookName: book.name,
              bookColor: book.color,
              school,
              tabId: tab.id,
              tabTitle: tab.title,
              folder,
              student,
              currentGrade: hasNumericGrade(folderCell.grade) ? folderCell.grade : null,
            });
            incBook(book.id);
          } else if (folderCell?.manualOverride && hasNumericGrade(folderCell.grade)) {
            if (folderCell.ignorePendingManualOverride) {
              mutedManualOverrideCells.push({
                kind: 'MUTED_MANUAL_OVERRIDE_CELL',
                id: `manual::${book.id}::${folder.id}::${student.id}`,
                bookId: book.id,
                bookName: book.name,
                bookColor: book.color,
                school,
                tabId: tab.id,
                tabTitle: tab.title,
                folderId: folder.id,
                folderTitle: folder.title,
                targetKind: 'FOLDER',
                folder,
                student,
                manualGrade: folderCell.grade,
                decimals: folderDecimals,
              });
            } else {
              const computedGrade = computeFolderFormulaValue(
                folder,
                childCols,
                student.id,
                book
              );
              alerts.push({
                kind: 'MANUAL_OVERRIDE',
                id: `manual::${book.id}::${folder.id}::${student.id}`,
                bookId: book.id,
                bookName: book.name,
                bookColor: book.color,
                school,
                tabId: tab.id,
                tabTitle: tab.title,
                folderId: folder.id,
                folderTitle: folder.title,
                targetKind: 'FOLDER',
                folder,
                student,
                manualGrade: folderCell.grade,
                computedGrade,
                decimals: folderDecimals,
                comment: (folderCell.comment ?? '').trim(),
              });
              incBook(book.id);
            }
          }
        }
      }

      for (const col of sortedCols) {
        const folder = col.folderId ? (folderMap.get(col.folderId) ?? null) : null;
        const baseCtx: PendingColumnContext = {
          bookId: book.id,
          bookName: book.name,
          bookColor: book.color,
          school,
          tabId: tab.id,
          tabTitle: tab.title,
          folderId: folder?.id ?? null,
          folderTitle: folder?.title ?? null,
          column: col,
        };

        // Track grades, missing students, comments without grade, pending adjustments, incomplete rubrics
        let gradedCount = 0;
        const missingStudents: PendingMissingStudentEntry[] = [];
        const ignoredMissingStudents: Array<{ student: StudentEntity; comment: string }> = [];
        const commentOnlyStudents: Array<{ student: StudentEntity; comment: string }> = [];
        const incompleteRubricStudents: PendingIncompleteRubricStudent[] = [];
        let rawIncompleteRubricCount = 0;

        const rubric =
          col.type === 'RUBRIC'
            ? (col.rubricId ? rubricMap.get(col.rubricId) : undefined) ?? workspace.rubrics?.[0]
            : undefined;
        const totalCriteria = rubric?.criteria.length ?? 0;

        for (const student of activeStudents) {
          const cell = book.cells[cellKey(student.id, col.id)];
          const graded = hasNumericGrade(cell?.grade);
          const cleanComment = (cell?.comment ?? '').trim();
          const pendingAdj =
            typeof cell?.pendingAdjustment === 'number' &&
            Number.isFinite(cell.pendingAdjustment) &&
            cell.pendingAdjustment !== 0
              ? cell.pendingAdjustment
              : undefined;

          if (graded) {
            gradedCount += 1;

            // Check manual override or partial rubric evaluation on RUBRIC columns
            if (col.type === 'RUBRIC' && !col.isLocked) {
              if (cell?.manualOverride) {
                if (cell.ignorePendingManualOverride) {
                  mutedManualOverrideCells.push({
                    kind: 'MUTED_MANUAL_OVERRIDE_CELL',
                    id: `manual::${book.id}::${col.id}::${student.id}`,
                    bookId: book.id,
                    bookName: book.name,
                    bookColor: book.color,
                    school,
                    tabId: tab.id,
                    tabTitle: tab.title,
                    folderId: folder?.id ?? null,
                    folderTitle: folder?.title ?? null,
                    targetKind: 'RUBRIC',
                    column: col,
                    student,
                    manualGrade: cell.grade,
                    decimals: col.decimals,
                  });
                } else {
                  const computedGrade =
                    cell.rubricEval && rubric ? computeRubricScore(rubric, cell.rubricEval) : null;
                  alerts.push({
                    kind: 'MANUAL_OVERRIDE',
                    id: `manual::${book.id}::${col.id}::${student.id}`,
                    bookId: book.id,
                    bookName: book.name,
                    bookColor: book.color,
                    school,
                    tabId: tab.id,
                    tabTitle: tab.title,
                    folderId: folder?.id ?? null,
                    folderTitle: folder?.title ?? null,
                    targetKind: 'RUBRIC',
                    column: col,
                    student,
                    manualGrade: cell.grade,
                    computedGrade,
                    decimals: col.decimals,
                    comment: cleanComment,
                  });
                  incBook(book.id);
                }
              } else if (rubric && totalCriteria > 1 && cell?.rubricEval) {
                const evalCount = countEvaluatedRubricCriteria(rubric, cell.rubricEval.selections);
                if (evalCount > 0 && evalCount < totalCriteria) {
                  rawIncompleteRubricCount += 1;
                  if (!col.ignorePendingIncompleteRubric) {
                    if (cell.ignorePendingIncompleteRubric) {
                      mutedIncompleteRubricCells.push({
                        ...baseCtx,
                        kind: 'MUTED_INCOMPLETE_RUBRIC_CELL',
                        rubricTitle: rubric.title,
                        student,
                        evaluatedCount: evalCount,
                        totalCriteria,
                        currentGrade: cell.grade,
                      });
                    } else {
                      incompleteRubricStudents.push({
                        student,
                        evaluatedCount: evalCount,
                        totalCriteria,
                        currentGrade: cell.grade,
                        comment: cleanComment,
                      });
                    }
                  }
                }
              }
            }
          } else {
            if (cell?.ignorePendingMissing) {
              ignoredMissingStudents.push({ student, comment: cleanComment });
            } else {
              missingStudents.push({
                student,
                comment: cleanComment,
                ...(pendingAdj !== undefined ? { pendingAdjustment: pendingAdj } : {}),
              });
            }
            if (cleanComment) {
              commentOnlyStudents.push({ student, comment: cleanComment });
            }
            if (pendingAdj !== undefined && !col.isLocked && col.type !== 'AVERAGE') {
              alerts.push({
                kind: 'PENDING_ADJUSTMENT',
                id: `adj::${book.id}::${col.id}::${student.id}`,
                bookId: book.id,
                bookName: book.name,
                bookColor: book.color,
                school,
                tabId: tab.id,
                tabTitle: tab.title,
                folderId: folder?.id ?? null,
                folderTitle: folder?.title ?? null,
                column: col,
                student,
                pendingAdjustment: pendingAdj,
                comment: cleanComment,
              });
              incBook(book.id);
            }
          }
        }

        // 1. Educamos tracking
        const educamosSummary = getColumnEducamosSummary(col, book.students, book.cells);
        if (educamosSummary.state === 'EXCLUDED') {
          mutedEducamosColumns.push({ ...baseCtx, kind: 'MUTED_EDUCAMOS' });
        } else if (educamosSummary.state === 'OUTDATED') {
          const sortedDirty = [...educamosSummary.dirtyStudents].sort(
            (a, b) =>
              a.student.lastName.localeCompare(b.student.lastName, 'es') ||
              a.student.firstName.localeCompare(b.student.firstName, 'es')
          );
          educamosOutdated.push({
            ...baseCtx,
            kind: 'EDUCAMOS_OUTDATED',
            dirtyStudents: sortedDirty,
          });
          incBook(book.id);
          incBookCore(book.id);
        } else if (
          educamosSummary.state === 'PENDING' &&
          gradedCount > 0 &&
          isAutoEducamosCandidate(col)
        ) {
          educamosPending.push({
            ...baseCtx,
            kind: 'EDUCAMOS_PENDING',
            gradedCount,
            totalStudents,
            isComplete: gradedCount >= totalStudents,
          });
          incBook(book.id);
          incBookCore(book.id);
        }

        // 2. Missing grades in partially evaluated columns
        const isPartialMissingColumn =
          !col.isLocked &&
          isGradableTaskColumn(col) &&
          gradedCount > 0 &&
          (missingStudents.length > 0 || ignoredMissingStudents.length > 0);

        if (isPartialMissingColumn) {
          if (col.ignorePendingMissing) {
            mutedColumns.push({ ...baseCtx, kind: 'MUTED_MISSING' });
          } else {
            for (const ignoredEntry of ignoredMissingStudents) {
              mutedMissingCells.push({
                ...baseCtx,
                kind: 'MUTED_MISSING_CELL',
                student: ignoredEntry.student,
                comment: ignoredEntry.comment,
              });
            }
            if (missingStudents.length > 0) {
              missingGrades.push({
                ...baseCtx,
                kind: 'MISSING_GRADES',
                gradedCount,
                totalStudents,
                missingStudents,
              });
              incBook(book.id);
              incBookCore(book.id);
            }
          }
        } else if (!col.isLocked && isGradableTaskColumn(col) && commentOnlyStudents.length > 0) {
          // Comments without grade in columns NOT already shown in missingGrades (avoids duplicates)
          for (const entry of commentOnlyStudents) {
            alerts.push({
              kind: 'COMMENT_WITHOUT_GRADE',
              id: `comment::${book.id}::${col.id}::${entry.student.id}`,
              bookId: book.id,
              bookName: book.name,
              bookColor: book.color,
              school,
              tabId: tab.id,
              tabTitle: tab.title,
              folderId: folder?.id ?? null,
              folderTitle: folder?.title ?? null,
              column: col,
              student: entry.student,
              comment: entry.comment,
            });
            incBook(book.id);
          }
        }

        // 3. Incomplete rubrics
        if (rubric && rawIncompleteRubricCount > 0) {
          if (col.ignorePendingIncompleteRubric) {
            mutedIncompleteRubricColumns.push({
              ...baseCtx,
              kind: 'MUTED_INCOMPLETE_RUBRIC_COL',
              rubricTitle: rubric.title,
              incompleteCount: rawIncompleteRubricCount,
            });
          } else if (incompleteRubricStudents.length > 0) {
            incompleteRubrics.push({
              ...baseCtx,
              kind: 'INCOMPLETE_RUBRIC',
              rubricTitle: rubric.title,
              incompleteStudents: incompleteRubricStudents,
            });
            incBook(book.id);
            incBookCore(book.id);
          }
        }

        // 4. Planning: Overdue empty columns (date <= today and 0 graded)
        if (
          !col.isLocked &&
          !col.ignorePendingMissing &&
          isGradableTaskColumn(col) &&
          gradedCount === 0
        ) {
          const parsedISO = parseColumnDateISO(col.date);
          if (parsedISO && parsedISO <= todayISO) {
            overdueEmpty.push({
              ...baseCtx,
              kind: 'OVERDUE_EMPTY',
              date: parsedISO,
              daysOverdue: Math.max(0, diffDaysISO(parsedISO, todayISO)),
              totalStudents,
            });
          }
        }

        // 5. Planning: Missing LOMLOE criteria on graded task columns
        if (
          curriculum &&
          isGradableTaskColumn(col) &&
          gradedCount > 0 &&
          (!col.lomloeCriteriaIds || col.lomloeCriteriaIds.length === 0)
        ) {
          missingLomloe.push({
            ...baseCtx,
            kind: 'MISSING_LOMLOE',
            curriculumId: curriculum.id,
            curriculumName: curriculum.name,
            gradedCount,
            totalStudents,
          });
        }
      }
    }
  }

  // Sort ascending by course (1º ESO A -> 1º ESO B -> 2º ESO ... -> 1º BAC), then tab & column
  const compareByCourseCtx = (
    a: { bookName: string; tabTitle: string; column: { title: string } },
    b: { bookName: string; tabTitle: string; column: { title: string } }
  ) =>
    compareCoursesAscending(a.bookName, b.bookName) ||
    a.tabTitle.localeCompare(b.tabTitle, 'es', { numeric: true, sensitivity: 'base' }) ||
    a.column.title.localeCompare(b.column.title, 'es', { numeric: true, sensitivity: 'base' });

  educamosOutdated.sort(compareByCourseCtx);
  educamosPending.sort(compareByCourseCtx);
  missingGrades.sort(compareByCourseCtx);
  incompleteRubrics.sort(compareByCourseCtx);
  alerts.sort((a, b) => {
    const aCol =
      a.kind === 'AUTO_RECALC'
        ? a.folder.title
        : a.kind === 'MANUAL_OVERRIDE'
          ? (a.folder?.title ?? a.column?.title ?? '')
          : a.column.title;
    const bCol =
      b.kind === 'AUTO_RECALC'
        ? b.folder.title
        : b.kind === 'MANUAL_OVERRIDE'
          ? (b.folder?.title ?? b.column?.title ?? '')
          : b.column.title;
    return (
      compareCoursesAscending(a.bookName, b.bookName) ||
      a.tabTitle.localeCompare(b.tabTitle, 'es', { numeric: true, sensitivity: 'base' }) ||
      aCol.localeCompare(bCol, 'es', { numeric: true, sensitivity: 'base' })
    );
  });
  overdueEmpty.sort(compareByCourseCtx);
  missingLomloe.sort(compareByCourseCtx);

  // Manual tasks
  const validClassIds = new Set((workspace.classes ?? []).map((c) => c.id));
  const rawTasks = [...(workspace.pendingTasks ?? [])];
  const activeManualTasks = rawTasks
    .filter((t) => !t.completed)
    .sort((a, b) => {
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  const completedManualTasks = rawTasks
    .filter((t) => t.completed)
    .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));

  for (const task of activeManualTasks) {
    if (task.bookId && validClassIds.has(task.bookId)) {
      incBook(task.bookId);
    }
  }

  const educamosCount = educamosOutdated.length + educamosPending.length;
  const evaluationCount = missingGrades.length + incompleteRubrics.length;
  const alertsCount = alerts.length;
  const planningCount = overdueEmpty.length + missingLomloe.length;
  const immediateTotal =
    educamosCount +
    evaluationCount +
    alertsCount +
    activeManualTasks.length +
    syncConflictsCount;

  return {
    educamosOutdated,
    educamosPending,
    missingGrades,
    incompleteRubrics,
    alerts,
    overdueEmpty,
    missingLomloe,
    mutedColumns,
    mutedMissingCells,
    mutedEducamosColumns,
    mutedIncompleteRubricColumns,
    mutedIncompleteRubricCells,
    mutedManualOverrideCells,
    activeManualTasks,
    completedManualTasks,
    counts: {
      educamos: educamosCount,
      educamosOutdated: educamosOutdated.length,
      educamosPending: educamosPending.length,
      evaluation: evaluationCount,
      missingGrades: missingGrades.length,
      incompleteRubrics: incompleteRubrics.length,
      alerts: alertsCount,
      planning: planningCount,
      overdueEmpty: overdueEmpty.length,
      missingLomloe: missingLomloe.length,
      manualActive: activeManualTasks.length,
      manualCompleted: completedManualTasks.length,
      immediateTotal,
    },
    immediateCountByBookId,
    educamosAndMissingCountByBookId,
  };
}

/**
 * Groups flat alert items into strictly homogeneous task-level cards:
 * each group shares one action kind and one target column or folder,
 * never mixing different pending action types.
 */
export type PendingAlertGroup =
  | {
      kind: 'MANUAL_OVERRIDE_GROUP';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folderId: string | null;
      folderTitle: string | null;
      targetKind: 'FOLDER' | 'RUBRIC';
      folder?: FolderEntity;
      column?: ColumnEntity;
      decimals: number;
      entries: Array<{
        alertId: string;
        student: StudentEntity;
        manualGrade: number | null;
        computedGrade: number | null;
        comment: string;
      }>;
    }
  | {
      kind: 'AUTO_RECALC_GROUP';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folder: FolderEntity;
      entries: Array<{
        alertId: string;
        student: StudentEntity;
        currentGrade: number | null;
      }>;
    }
  | {
      kind: 'PENDING_ADJUSTMENT_GROUP';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folderId: string | null;
      folderTitle: string | null;
      column: ColumnEntity;
      entries: Array<{
        alertId: string;
        student: StudentEntity;
        pendingAdjustment: number;
        comment: string;
      }>;
    }
  | {
      kind: 'COMMENT_WITHOUT_GRADE_GROUP';
      id: string;
      bookId: string;
      bookName: string;
      bookColor: string;
      school: string;
      tabId: string;
      tabTitle: string;
      folderId: string | null;
      folderTitle: string | null;
      column: ColumnEntity;
      entries: Array<{
        alertId: string;
        student: StudentEntity;
        comment: string;
      }>;
    };

export function groupPendingAlerts(alerts: PendingAlertItem[]): PendingAlertGroup[] {
  const orderedKeys: string[] = [];
  const map = new Map<string, PendingAlertGroup>();

  for (const alert of alerts) {
    if (alert.kind === 'MANUAL_OVERRIDE') {
      const targetId = alert.targetKind === 'FOLDER' ? alert.folder!.id : alert.column!.id;
      const key = `MANUAL_OVERRIDE::${alert.bookId}::${alert.targetKind}::${targetId}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          kind: 'MANUAL_OVERRIDE_GROUP',
          id: key,
          bookId: alert.bookId,
          bookName: alert.bookName,
          bookColor: alert.bookColor,
          school: alert.school,
          tabId: alert.tabId,
          tabTitle: alert.tabTitle,
          folderId: alert.folderId,
          folderTitle: alert.folderTitle,
          targetKind: alert.targetKind,
          folder: alert.folder,
          column: alert.column,
          decimals: alert.decimals,
          entries: [],
        };
        map.set(key, grp);
        orderedKeys.push(key);
      }
      if (grp.kind === 'MANUAL_OVERRIDE_GROUP') {
        grp.entries.push({
          alertId: alert.id,
          student: alert.student,
          manualGrade: alert.manualGrade,
          computedGrade: alert.computedGrade,
          comment: alert.comment,
        });
      }
    } else if (alert.kind === 'AUTO_RECALC') {
      const key = `AUTO_RECALC::${alert.bookId}::${alert.folder.id}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          kind: 'AUTO_RECALC_GROUP',
          id: key,
          bookId: alert.bookId,
          bookName: alert.bookName,
          bookColor: alert.bookColor,
          school: alert.school,
          tabId: alert.tabId,
          tabTitle: alert.tabTitle,
          folder: alert.folder,
          entries: [],
        };
        map.set(key, grp);
        orderedKeys.push(key);
      }
      if (grp.kind === 'AUTO_RECALC_GROUP') {
        grp.entries.push({
          alertId: alert.id,
          student: alert.student,
          currentGrade: alert.currentGrade,
        });
      }
    } else if (alert.kind === 'PENDING_ADJUSTMENT') {
      const key = `PENDING_ADJUSTMENT::${alert.bookId}::${alert.column.id}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          kind: 'PENDING_ADJUSTMENT_GROUP',
          id: key,
          bookId: alert.bookId,
          bookName: alert.bookName,
          bookColor: alert.bookColor,
          school: alert.school,
          tabId: alert.tabId,
          tabTitle: alert.tabTitle,
          folderId: alert.folderId,
          folderTitle: alert.folderTitle,
          column: alert.column,
          entries: [],
        };
        map.set(key, grp);
        orderedKeys.push(key);
      }
      if (grp.kind === 'PENDING_ADJUSTMENT_GROUP') {
        grp.entries.push({
          alertId: alert.id,
          student: alert.student,
          pendingAdjustment: alert.pendingAdjustment,
          comment: alert.comment,
        });
      }
    } else if (alert.kind === 'COMMENT_WITHOUT_GRADE') {
      const key = `COMMENT_WITHOUT_GRADE::${alert.bookId}::${alert.column.id}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          kind: 'COMMENT_WITHOUT_GRADE_GROUP',
          id: key,
          bookId: alert.bookId,
          bookName: alert.bookName,
          bookColor: alert.bookColor,
          school: alert.school,
          tabId: alert.tabId,
          tabTitle: alert.tabTitle,
          folderId: alert.folderId,
          folderTitle: alert.folderTitle,
          column: alert.column,
          entries: [],
        };
        map.set(key, grp);
        orderedKeys.push(key);
      }
      if (grp.kind === 'COMMENT_WITHOUT_GRADE_GROUP') {
        grp.entries.push({
          alertId: alert.id,
          student: alert.student,
          comment: alert.comment,
        });
      }
    }
  }

  return orderedKeys.map((k) => map.get(k)!);
}

/**
 * Formats a column's grades in alphabetical order by last name (A-Z), matching GradebookGrid's copy format.
 */
export function buildColumnAlphabeticalCopyText(book: ClassBook, col: ColumnEntity): string {
  const activeStudents = sortStudentsAlphabetical(
    (book.students ?? []).filter((s) => !s.isHidden)
  );
  return activeStudents
    .map((st) => {
      const cell = book.cells[cellKey(st.id, col.id)];
      if (cell?.grade === null || cell?.grade === undefined || Number.isNaN(cell.grade)) {
        return '';
      }
      return cell.grade.toFixed(col.decimals).replace('.', ',');
    })
    .join('\n');
}
