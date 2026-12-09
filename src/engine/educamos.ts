import { roundTo } from './gradeMath';
import {
  cellKey,
  type CellEntity,
  type ColumnEntity,
  type EducamosColumnTracking,
  type StudentEntity,
} from '../types/gradebook';

export type EducamosColumnState = 'PENDING' | 'SYNCED' | 'OUTDATED' | 'EXCLUDED';

export interface EducamosDirtyStudent {
  student: StudentEntity;
  previousGrade: number | null;
  currentGrade: number | null;
  /** Present for TEXT columns */
  previousComment?: string;
  currentComment?: string;
}

export interface EducamosColumnSummary {
  state: EducamosColumnState;
  dirtyStudents: EducamosDirtyStudent[];
  dirtyCount: number;
}

export function normalizeEducamosGrade(
  grade: number | null | undefined,
  decimals: number
): number | null {
  if (grade === null || grade === undefined || Number.isNaN(grade)) {
    return null;
  }
  const safeDecimals =
    typeof decimals === 'number' && Number.isFinite(decimals)
      ? Math.max(0, Math.min(3, Math.floor(decimals)))
      : 2;
  return roundTo(grade, safeDecimals);
}

export function normalizeEducamosComment(text: string | null | undefined): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

export function getEducamosSnappedGrade(
  col: ColumnEntity,
  studentId: string
): number | null {
  if (col.educamos?.status !== 'DONE') return null;
  const raw = col.educamos.snapshot?.[studentId];
  return typeof raw === 'number' && Number.isFinite(raw)
    ? normalizeEducamosGrade(raw, col.decimals)
    : null;
}

export function getEducamosSnappedComment(
  col: ColumnEntity,
  studentId: string
): string {
  if (col.educamos?.status !== 'DONE') return '';
  const raw = col.educamos.commentSnapshot?.[studentId];
  return typeof raw === 'string' ? normalizeEducamosComment(raw) : '';
}

export function isCellOutdatedForEducamos(
  col: ColumnEntity,
  studentId: string,
  cell: CellEntity | undefined
): boolean {
  if (col.excludeFromEducamos) return false;
  if (col.educamos?.status !== 'DONE') return false;
  if (col.type === 'TEXT') {
    const snapped = getEducamosSnappedComment(col, studentId);
    const current = normalizeEducamosComment(cell?.comment);
    return snapped !== current;
  }
  const snapped = getEducamosSnappedGrade(col, studentId);
  const current = normalizeEducamosGrade(cell?.grade ?? null, col.decimals);
  return snapped !== current;
}

export function getColumnEducamosSummary(
  col: ColumnEntity,
  students: StudentEntity[],
  cells: Record<string, CellEntity>
): EducamosColumnSummary {
  if (col.excludeFromEducamos) {
    return { state: 'EXCLUDED', dirtyStudents: [], dirtyCount: 0 };
  }
  if (col.educamos?.status !== 'DONE') {
    return { state: 'PENDING', dirtyStudents: [], dirtyCount: 0 };
  }

  const dirtyStudents: EducamosDirtyStudent[] = [];
  if (col.type === 'TEXT') {
    for (const student of students) {
      if (student.isHidden) continue;
      const cell = cells[cellKey(student.id, col.id)];
      const previousComment = getEducamosSnappedComment(col, student.id);
      const currentComment = normalizeEducamosComment(cell?.comment);
      if (previousComment !== currentComment) {
        dirtyStudents.push({
          student,
          previousGrade: null,
          currentGrade: null,
          previousComment,
          currentComment,
        });
      }
    }
  } else {
    for (const student of students) {
      if (student.isHidden) continue;
      const cell = cells[cellKey(student.id, col.id)];
      const previousGrade = getEducamosSnappedGrade(col, student.id);
      const currentGrade = normalizeEducamosGrade(cell?.grade ?? null, col.decimals);
      if (previousGrade !== currentGrade) {
        dirtyStudents.push({ student, previousGrade, currentGrade });
      }
    }
  }

  return {
    state: dirtyStudents.length > 0 ? 'OUTDATED' : 'SYNCED',
    dirtyStudents,
    dirtyCount: dirtyStudents.length,
  };
}

export function buildEducamosSnapshot(
  col: ColumnEntity,
  students: StudentEntity[],
  cells: Record<string, CellEntity>
): Record<string, number> {
  const snapshot: Record<string, number> = {};
  for (const student of students) {
    if (student.isHidden) continue;
    const cell = cells[cellKey(student.id, col.id)];
    const normalized = normalizeEducamosGrade(cell?.grade ?? null, col.decimals);
    if (normalized !== null) {
      snapshot[student.id] = normalized;
    }
  }
  return snapshot;
}

export function buildEducamosCommentSnapshot(
  col: ColumnEntity,
  students: StudentEntity[],
  cells: Record<string, CellEntity>
): Record<string, string> {
  const commentSnapshot: Record<string, string> = {};
  for (const student of students) {
    if (student.isHidden) continue;
    const cell = cells[cellKey(student.id, col.id)];
    const normalized = normalizeEducamosComment(cell?.comment);
    if (normalized.length > 0) {
      commentSnapshot[student.id] = normalized;
    }
  }
  return commentSnapshot;
}

export function createEducamosDoneTracking(
  col: ColumnEntity,
  students: StudentEntity[],
  cells: Record<string, CellEntity>
): EducamosColumnTracking {
  if (col.type === 'TEXT') {
    return {
      status: 'DONE',
      snapshot: {},
      commentSnapshot: buildEducamosCommentSnapshot(col, students, cells),
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    status: 'DONE',
    snapshot: buildEducamosSnapshot(col, students, cells),
    updatedAt: new Date().toISOString(),
  };
}

export function createEducamosPendingTracking(): EducamosColumnTracking {
  return {
    status: 'PENDING',
    snapshot: {},
    updatedAt: new Date().toISOString(),
  };
}

export function markEducamosCellSynced(
  col: ColumnEntity,
  studentId: string,
  cell: CellEntity | undefined
): EducamosColumnTracking {
  if (col.type === 'TEXT') {
    const nextComments: Record<string, string> = { ...(col.educamos?.commentSnapshot ?? {}) };
    const normalized = normalizeEducamosComment(cell?.comment);
    if (normalized.length > 0) {
      nextComments[studentId] = normalized;
    } else {
      delete nextComments[studentId];
    }
    return {
      status: 'DONE',
      snapshot: {},
      commentSnapshot: nextComments,
      updatedAt: new Date().toISOString(),
    };
  }
  const nextSnap: Record<string, number> = { ...(col.educamos?.snapshot ?? {}) };
  const normalized = normalizeEducamosGrade(cell?.grade ?? null, col.decimals);
  if (normalized !== null) {
    nextSnap[studentId] = normalized;
  } else {
    delete nextSnap[studentId];
  }
  return {
    status: 'DONE',
    snapshot: nextSnap,
    updatedAt: new Date().toISOString(),
  };
}
