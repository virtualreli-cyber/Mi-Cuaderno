import { roundTo } from './gradeMath';
import type { ClassBook, StudentEntity } from '../types/gradebook';

export type PlickersScoreMode = 'TOTAL_QUESTIONS' | 'PLICKERS_PCT';

export interface PlickersQuestionMeta {
  colIndex: number;
  questionText: string;
  quizTitle: string;
  reportUrl?: string;
  correctAnswer?: string;
}

export interface PlickersQuizOption {
  id: string;
  title: string;
  questionIndices: number[];
  totalQuestions: number;
  isOverallScoreColumn: boolean;
}

export interface PlickersStudentRow {
  rowIndex: number;
  cardNumber: string;
  firstName: string;
  lastName: string;
  isGuest: boolean;
  /** Raw Score column percentage from Plickers (0-100) or null if '-' / Absent */
  rawScorePct: number | null;
  /** Raw Correct count from Plickers */
  rawCorrect: number;
  /** Raw Answered count from Plickers */
  rawAnswered: number;
  /** Per-question raw answers keyed by colIndex */
  answersByCol: Record<number, string>;
}

export interface ParsedPlickersCsv {
  classNameHint: string;
  dateRangeHint: string;
  quizzes: PlickersQuizOption[];
  questions: PlickersQuestionMeta[];
  rows: PlickersStudentRow[];
  warnings: string[];
}

export interface ComputedPlickersRowScore {
  row: PlickersStudentRow;
  correct: number;
  answered: number;
  totalQuestions: number;
  /** Percentage reported by Plickers (or computed over answered) */
  plickersPct: number | null;
  /** Percentage over total questions in the quiz */
  totalPct: number | null;
  /** Final 0-10 grade according to selected PlickersScoreMode */
  grade: number | null;
  isAbsent: boolean;
  isPartialAnswered: boolean;
}

export type PlickersMatchConfidence = 'EXACT' | 'HIGH' | 'MANUAL' | 'UNMATCHED';

export interface PlickersMatchedStudentEntry {
  student: StudentEntity;
  matchConfidence: PlickersMatchConfidence;
  matchedRow: PlickersStudentRow | null;
  score: ComputedPlickersRowScore | null;
  warnings: string[];
}

export interface PlickersUnmatchedCsvRow {
  row: PlickersStudentRow;
  score: ComputedPlickersRowScore;
  reason: 'GUEST' | 'NO_MATCH' | 'AMBIGUOUS';
}

export interface PlickersClassMatchResult {
  /** Active students in the Cuaderno class, strictly sorted Apellidos A-Z */
  studentEntries: PlickersMatchedStudentEntry[];
  /** CSV rows that could not be safely auto-matched (including Guest cards) */
  unmatchedRows: PlickersUnmatchedCsvRow[];
  /** Suggested ClassBook if CSV header mentions a class */
  suggestedBookId: string | null;
  stats: {
    totalClassStudents: number;
    matchedCount: number;
    gradedCount: number;
    absentCount: number;
    missingFromCsvCount: number;
    partialAnsweredCount: number;
    unmatchedCsvCount: number;
  };
}

/**
 * Splits a single CSV line tolerating Plickers's unescaped internal double quotes
 * such as: "¿Qué significa que algo es "espiritual"?"
 */
export function splitPlickersCsvLine(line: string, delimiter = ','): string[] {
  const fields: string[] = [];
  const len = line.length;
  let i = 0;

  while (i <= len) {
    if (i === len) {
      if (fields.length === 0) break;
      break;
    }

    if (line[i] === '"') {
      // Quoted field
      i += 1;
      let val = '';
      while (i < len) {
        const ch = line[i];
        if (ch === '"') {
          const next = i + 1 < len ? line[i + 1] : '';
          // Standard RFC-4180 escaped quote ""
          if (next === '"') {
            val += '"';
            i += 2;
            continue;
          }
          // Closing quote ONLY if followed by delimiter or end-of-line (ignoring trailing \r)
          if (next === delimiter || next === '' || next === '\r') {
            i += 1;
            break;
          }
          // Otherwise, treat as an unescaped internal quote (Plickers quirk)
          val += '"';
          i += 1;
          continue;
        }
        val += ch;
        i += 1;
      }
      fields.push(val);
      if (i < len && line[i] === delimiter) {
        i += 1;
        if (i === len) fields.push('');
      } else {
        while (i < len && line[i] !== delimiter) i += 1;
        if (i < len && line[i] === delimiter) {
          i += 1;
          if (i === len) fields.push('');
        }
      }
    } else {
      // Unquoted field
      let val = '';
      while (i < len && line[i] !== delimiter) {
        val += line[i];
        i += 1;
      }
      fields.push(val);
      if (i < len && line[i] === delimiter) {
        i += 1;
        if (i === len) fields.push('');
      }
    }
  }

  return fields;
}

function cleanNameToken(raw: string): string {
  return raw
    .replace(/[,;]+$/g, '')
    .replace(/^[,;]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSpanishName(raw: string): string {
  return cleanNameToken(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\uFFFD\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Matches two normalized strings where Unicode replacement chars (\uFFFD)
 * in the Plickers export act as 1-character wildcards for broken accented letters.
 */
function equalsWithBrokenCharWildcard(plickersNorm: string, targetNorm: string): boolean {
  if (!plickersNorm || !targetNorm) return false;
  if (plickersNorm === targetNorm) return true;
  if (!plickersNorm.includes('\uFFFD')) return false;
  const escaped = plickersNorm
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\uFFFD+/g, '.{1,2}');
  return new RegExp(`^${escaped}$`).test(targetNorm);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] || a[i - 1] === '\uFFFD' ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function parsePercentCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned || cleaned === '-' || /^absent$/i.test(cleaned) || /^n\/a$/i.test(cleaned)) {
    return null;
  }
  const m = /^(\d+(?:[.,]\d+)?)\s*%?$/.exec(cleaned);
  if (!m) return null;
  const num = Number(m[1].replace(',', '.'));
  return Number.isFinite(num) ? num : null;
}

function parseIntCell(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * Parses a Plickers exported CSV (Scoresheet / Report) into structured quiz & student data.
 */
export function parsePlickersCsv(rawText: string): ParsedPlickersCsv {
  const warnings: string[] = [];
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const rawLines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (rawLines.length === 0) {
    return {
      classNameHint: '',
      dateRangeHint: '',
      quizzes: [],
      questions: [],
      rows: [],
      warnings: ['El archivo CSV está vacío.'],
    };
  }

  // Detect delimiter from header candidate line
  let headerRowIdx = -1;
  let delimiter = ',';
  for (let i = 0; i < Math.min(rawLines.length, 10); i++) {
    const low = rawLines[i].toLowerCase();
    if (low.includes('first name') && (low.includes('score') || low.includes('last name'))) {
      headerRowIdx = i;
      const commaCount = (rawLines[i].match(/,/g) ?? []).length;
      const semiCount = (rawLines[i].match(/;/g) ?? []).length;
      if (semiCount > commaCount) delimiter = ';';
      break;
    }
  }

  if (headerRowIdx === -1) {
    return {
      classNameHint: '',
      dateRangeHint: '',
      quizzes: [],
      questions: [],
      rows: [],
      warnings: [
        'No se encontró la cabecera de Plickers ("First name", "Last Name", "Score"). Asegúrate de exportar el CSV desde Plickers.',
      ],
    };
  }

  // Extract class name & date range from line 0 (if before header)
  let classNameHint = '';
  let dateRangeHint = '';
  if (headerRowIdx > 0) {
    const firstCols = splitPlickersCsvLine(rawLines[0], delimiter);
    const titleCell = (firstCols[0] ?? '').trim();
    const dateMatch = /(\d{1,2}[/_-]\d{1,2}[/_-]\d{2,4}\s*-\s*\d{1,2}[/_-]\d{1,2}[/_-]\d{2,4})$/.exec(
      titleCell
    );
    if (dateMatch) {
      dateRangeHint = dateMatch[1].trim();
      classNameHint = titleCell.slice(0, dateMatch.index).trim();
    } else {
      classNameHint = titleCell;
    }
  }

  const headers = splitPlickersCsvLine(rawLines[headerRowIdx], delimiter).map((h) => h.trim());
  const normHeaders = headers.map((h) => h.toLowerCase());

  const cardIdx = normHeaders.findIndex((h) => h === 'card number' || h === 'card');
  const firstNameIdx = normHeaders.findIndex((h) => h === 'first name');
  const lastNameIdx = normHeaders.findIndex((h) => h === 'last name');
  const scoreIdx = normHeaders.findIndex((h) => h === 'score' || h === 'total');
  const correctIdx = normHeaders.findIndex((h) => h === 'correct');
  const answeredIdx = normHeaders.findIndex((h) => h === 'answered');

  const metaEndIdx = Math.max(cardIdx, firstNameIdx, lastNameIdx, scoreIdx, correctIdx, answeredIdx);
  const questionColIndices: number[] = [];
  for (let c = metaEndIdx + 1; c < headers.length; c++) {
    if (headers[c]) questionColIndices.push(c);
  }

  // Parse metadata rows immediately below header (where card/first/last/score are all empty)
  let dataStartIdx = headerRowIdx + 1;
  const quizTitlesByCol: Record<number, string> = {};
  const urlsByCol: Record<number, string> = {};
  const correctAnswersByCol: Record<number, string> = {};

  while (dataStartIdx < rawLines.length) {
    const cells = splitPlickersCsvLine(rawLines[dataStartIdx], delimiter).map((c) => c.trim());
    const metaCellsEmpty = [cardIdx, firstNameIdx, lastNameIdx, scoreIdx]
      .filter((idx) => idx >= 0)
      .every((idx) => !cells[idx]);

    if (!metaCellsEmpty) break;

    const qValues = questionColIndices.map((idx) => cells[idx] ?? '').filter(Boolean);
    if (qValues.length > 0) {
      if (qValues.every((v) => /^https?:\/\//i.test(v))) {
        for (const idx of questionColIndices) {
          if (cells[idx]) urlsByCol[idx] = cells[idx];
        }
      } else if (qValues.every((v) => /^[A-D]$/i.test(v) || /^(true|false|t|f)$/i.test(v))) {
        for (const idx of questionColIndices) {
          if (cells[idx]) correctAnswersByCol[idx] = cells[idx].toUpperCase();
        }
      } else {
        for (const idx of questionColIndices) {
          if (cells[idx]) quizTitlesByCol[idx] = cells[idx];
        }
      }
    }
    dataStartIdx += 1;
  }

  const questions: PlickersQuestionMeta[] = questionColIndices.map((colIndex) => ({
    colIndex,
    questionText: headers[colIndex] ?? `Pregunta ${colIndex}`,
    quizTitle: quizTitlesByCol[colIndex] || 'Cuestionario Plickers',
    reportUrl: urlsByCol[colIndex],
    correctAnswer: correctAnswersByCol[colIndex],
  }));

  // Group questions by quizTitle
  const quizGroups = new Map<string, number[]>();
  for (const q of questions) {
    const arr = quizGroups.get(q.quizTitle) ?? [];
    arr.push(q.colIndex);
    quizGroups.set(q.quizTitle, arr);
  }

  const quizzes: PlickersQuizOption[] = [];
  if (quizGroups.size === 1) {
    const [[singleTitle, colIndices]] = Array.from(quizGroups.entries());
    quizzes.push({
      id: 'quiz-0',
      title: singleTitle,
      questionIndices: colIndices,
      totalQuestions: colIndices.length,
      isOverallScoreColumn: true,
    });
  } else if (quizGroups.size > 1) {
    let idx = 0;
    for (const [title, colIndices] of quizGroups.entries()) {
      quizzes.push({
        id: `quiz-${idx++}`,
        title,
        questionIndices: colIndices,
        totalQuestions: colIndices.length,
        isOverallScoreColumn: false,
      });
    }
    quizzes.push({
      id: 'quiz-all',
      title: `Total (${questions.length} preguntas)`,
      questionIndices: questionColIndices,
      totalQuestions: questions.length,
      isOverallScoreColumn: true,
    });
  } else if (scoreIdx >= 0) {
    // Summary-only CSV without individual question columns
    quizzes.push({
      id: 'quiz-total',
      title: headers[scoreIdx] || 'Plickers',
      questionIndices: [],
      totalQuestions: 0,
      isOverallScoreColumn: true,
    });
  }

  // Parse student rows
  const rows: PlickersStudentRow[] = [];
  for (let r = dataStartIdx; r < rawLines.length; r++) {
    const cells = splitPlickersCsvLine(rawLines[r], delimiter);
    const cardNumber = cardIdx >= 0 ? (cells[cardIdx] ?? '').trim() : '';
    const rawFirst = firstNameIdx >= 0 ? cleanNameToken(cells[firstNameIdx] ?? '') : '';
    const rawLast = lastNameIdx >= 0 ? cleanNameToken(cells[lastNameIdx] ?? '') : '';

    // Skip Class Average or completely blank rows
    if (!rawFirst && !rawLast && !cardNumber) continue;
    if (/^class\s+average$/i.test(rawFirst) || /^media/i.test(rawFirst)) continue;

    const isGuest =
      (!rawLast && /^guest(?:\s+\d+)?$/i.test(rawFirst)) ||
      (!rawFirst && !rawLast && Boolean(cardNumber));

    const answersByCol: Record<number, string> = {};
    for (const qIdx of questionColIndices) {
      answersByCol[qIdx] = (cells[qIdx] ?? '').trim();
    }

    rows.push({
      rowIndex: r + 1,
      cardNumber,
      firstName: rawFirst,
      lastName: rawLast,
      isGuest,
      rawScorePct: scoreIdx >= 0 ? parsePercentCell(cells[scoreIdx]) : null,
      rawCorrect: correctIdx >= 0 ? parseIntCell(cells[correctIdx]) : 0,
      rawAnswered: answeredIdx >= 0 ? parseIntCell(cells[answeredIdx]) : 0,
      answersByCol,
    });
  }

  if (rows.length === 0) {
    warnings.push('No se encontraron filas de alumnos en el CSV.');
  }

  return {
    classNameHint,
    dateRangeHint,
    quizzes,
    questions,
    rows,
    warnings,
  };
}

/**
 * Computes the 0-10 grade for a single Plickers student row on a selected quiz.
 */
export function computePlickersRowScore(
  row: PlickersStudentRow,
  quiz: PlickersQuizOption,
  questionsByCol: Map<number, PlickersQuestionMeta>,
  mode: PlickersScoreMode
): ComputedPlickersRowScore {
  let correct = row.rawCorrect;
  let answered = row.rawAnswered;
  let totalQuestions = quiz.totalQuestions;

  // If the CSV has individual question columns + answer key, compute per-quiz accurately
  if (quiz.questionIndices.length > 0 && !quiz.isOverallScoreColumn) {
    correct = 0;
    answered = 0;
    for (const colIdx of quiz.questionIndices) {
      const ans = (row.answersByCol[colIdx] ?? '').trim().toUpperCase();
      if (!ans || ans === '-' || ans === 'ABSENT') continue;
      answered += 1;
      const expected = questionsByCol.get(colIdx)?.correctAnswer?.toUpperCase();
      if (expected && ans === expected) {
        correct += 1;
      }
    }
  } else if (totalQuestions === 0 && answered > 0) {
    totalQuestions = answered;
  }

  const isAbsent = quiz.isOverallScoreColumn
    ? answered === 0 && row.rawScorePct === null
    : answered === 0;
  const isPartialAnswered = !isAbsent && totalQuestions > 0 && answered < totalQuestions;

  const totalPct =
    !isAbsent && totalQuestions > 0 ? roundTo((correct / totalQuestions) * 100, 2) : null;

  const plickersPct = isAbsent
    ? null
    : quiz.isOverallScoreColumn && row.rawScorePct !== null
      ? row.rawScorePct
      : answered > 0
        ? roundTo((correct / answered) * 100, 2)
        : null;

  let grade: number | null = null;
  if (!isAbsent) {
    if (mode === 'TOTAL_QUESTIONS' && totalQuestions > 0) {
      grade = roundTo((correct / totalQuestions) * 10, 2);
    } else if (plickersPct !== null) {
      grade = roundTo(plickersPct / 10, 2);
    }
  }

  return {
    row,
    correct,
    answered,
    totalQuestions,
    plickersPct,
    totalPct,
    grade,
    isAbsent,
    isPartialAnswered,
  };
}

/**
 * Suggests the best matching ClassBook for a Plickers CSV title such as "Manises - 1 A - 26/27".
 */
export function suggestClassBookForPlickersCsv(
  classNameHint: string,
  classes: ClassBook[]
): string | null {
  if (!classNameHint.trim() || classes.length === 0) return null;
  const normHint = normalizeSpanishName(classNameHint);

  const extractCourse = (text: string): { level: string; group: string } | null => {
    const m = /\b([1-4])\s*(?:o|º|ª|eso|bac|bach)?\s*([a-f]|bac)\b/i.exec(text);
    if (!m) return null;
    return { level: m[1], group: m[2].toLowerCase() };
  };

  const hintCourse = extractCourse(normHint);
  let bestId: string | null = null;
  let bestScore = 0;

  for (const cls of classes) {
    if (cls.isTemplate) continue;
    const normCls = normalizeSpanishName(`${cls.name} ${cls.school ?? ''}`);
    let score = 0;

    if (cls.school && normHint.includes(normalizeSpanishName(cls.school))) {
      score += 5;
    }
    const clsCourse = extractCourse(normCls);
    if (hintCourse && clsCourse) {
      if (hintCourse.level === clsCourse.level && hintCourse.group === clsCourse.group) {
        score += 10;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = cls.id;
    }
  }

  return bestScore >= 10 ? bestId : null;
}

function scoreNamePair(
  row: PlickersStudentRow,
  student: StudentEntity
): { score: number; confidence: 'EXACT' | 'HIGH' | 'NONE' } {
  if (row.isGuest) return { score: 0, confidence: 'NONE' };

  const rFirst = normalizeSpanishName(row.firstName);
  const rLast = normalizeSpanishName(row.lastName);
  const sFirst = normalizeSpanishName(student.firstName);
  const sLast = normalizeSpanishName(student.lastName);

  const firstExact = equalsWithBrokenCharWildcard(rFirst, sFirst);
  const lastExact = equalsWithBrokenCharWildcard(rLast, sLast);

  // 1. Exact first + last (allowing \uFFFD wildcard for Plickers broken accents)
  if (firstExact && lastExact) {
    return { score: 100, confidence: 'EXACT' };
  }

  // 2. Exact full string match (e.g. compound first name split slightly differently)
  const rFull = `${rFirst} ${rLast}`.trim();
  const sFull = `${sFirst} ${sLast}`.trim();
  if (equalsWithBrokenCharWildcard(rFull, sFull)) {
    return { score: 98, confidence: 'EXACT' };
  }

  // 3. Last name exact + first name strong match (e.g. "Miguel" vs "Miguel Angel" or 1-char typo)
  if (lastExact && rFirst && sFirst) {
    const rFirstTok = rFirst.split(' ')[0];
    const sFirstTok = sFirst.split(' ')[0];
    if (
      equalsWithBrokenCharWildcard(rFirstTok, sFirstTok) ||
      levenshtein(rFirst, sFirst) <= 1
    ) {
      return { score: 90, confidence: 'HIGH' };
    }
  }

  // 4. First name exact + last name 1-2 char typo / truncated prefix
  if (firstExact && rLast && sLast) {
    if (
      levenshtein(rLast, sLast) <= 2 ||
      (rLast.length >= 6 && sLast.startsWith(rLast)) ||
      (sLast.length >= 6 && rLast.startsWith(sLast))
    ) {
      return { score: 86, confidence: 'HIGH' };
    }
  }

  // 5. Token overlap (handles swapped names or extra middle names)
  const rTokens = rFull.split(' ').filter((t) => t.length >= 2);
  const sTokens = sFull.split(' ').filter((t) => t.length >= 2);
  if (rTokens.length >= 2 && sTokens.length >= 2) {
    let matched = 0;
    for (const rt of rTokens) {
      if (sTokens.some((st) => equalsWithBrokenCharWildcard(rt, st) || levenshtein(rt, st) <= 1)) {
        matched += 1;
      }
    }
    const ratio = matched / Math.max(rTokens.length, sTokens.length);
    if (ratio >= 0.75 && matched >= 2) {
      return { score: Math.round(70 + ratio * 15), confidence: 'HIGH' };
    }
  }

  return { score: 0, confidence: 'NONE' };
}

/**
 * Matches parsed Plickers rows against a Cuaderno ClassBook strictly 1-to-1,
 * sorting the resulting student list in exact alphabetical order by Last Name (Apellidos A-Z).
 *
 * `manualCardOverrides`: map of Plickers `rowIndex` (or `cardNumber` string) -> `studentId`.
 */
export function matchPlickersToClass(
  parsed: ParsedPlickersCsv,
  quiz: PlickersQuizOption,
  book: ClassBook,
  options: {
    scoreMode?: PlickersScoreMode;
    /** Map of `row.rowIndex` OR `card:${row.cardNumber}` -> `student.id` */
    manualAssignments?: Record<string, string>;
    allClasses?: ClassBook[];
  } = {}
): PlickersClassMatchResult {
  const scoreMode = options.scoreMode ?? 'TOTAL_QUESTIONS';
  const manualAssignments = options.manualAssignments ?? {};

  const questionsByCol = new Map<number, PlickersQuestionMeta>(
    parsed.questions.map((q) => [q.colIndex, q])
  );

  const activeStudents = [...book.students]
    .filter((s) => !s.isHidden)
    .sort(
      (a, b) =>
        a.lastName.localeCompare(b.lastName, 'es') ||
        a.firstName.localeCompare(b.firstName, 'es')
    );

  const studentById = new Map<string, StudentEntity>(activeStudents.map((s) => [s.id, s]));
  const assignedRowByStudentId = new Map<
    string,
    { row: PlickersStudentRow; confidence: PlickersMatchConfidence }
  >();
  const usedRowIndices = new Set<number>();

  // Pre-compute scores for every CSV row
  const scoreByRowIdx = new Map<number, ComputedPlickersRowScore>();
  for (const row of parsed.rows) {
    scoreByRowIdx.set(row.rowIndex, computePlickersRowScore(row, quiz, questionsByCol, scoreMode));
  }

  // Pass 1: Apply explicit manual assignments (e.g. Guest 22 -> Noa)
  for (const row of parsed.rows) {
    const targetStudentId =
      manualAssignments[String(row.rowIndex)] ??
      (row.cardNumber ? manualAssignments[`card:${row.cardNumber}`] : undefined);
    if (
      targetStudentId &&
      studentById.has(targetStudentId) &&
      !assignedRowByStudentId.has(targetStudentId)
    ) {
      assignedRowByStudentId.set(targetStudentId, { row, confidence: 'MANUAL' });
      usedRowIndices.add(row.rowIndex);
    }
  }

  // Pass 2: Deterministic 1-to-1 best-score matching for non-guest rows (never guess when ambiguous!)
  const ambiguousRowIndices = new Set<number>();
  const candidates: Array<{
    row: PlickersStudentRow;
    studentId: string;
    score: number;
    confidence: 'EXACT' | 'HIGH';
  }> = [];

  for (const row of parsed.rows) {
    if (usedRowIndices.has(row.rowIndex) || row.isGuest) continue;
    const scored = activeStudents
      .filter((st) => !assignedRowByStudentId.has(st.id))
      .map((st) => ({ st, ...scoreNamePair(row, st) }))
      .filter((x) => x.confidence !== 'NONE')
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) continue;
    // If top 2 candidates have identical high score -> ambiguous, require manual verification!
    if (scored.length >= 2 && scored[0].score === scored[1].score) {
      ambiguousRowIndices.add(row.rowIndex);
      continue;
    }
    candidates.push({
      row,
      studentId: scored[0].st.id,
      score: scored[0].score,
      confidence: scored[0].confidence as 'EXACT' | 'HIGH',
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  for (const cand of candidates) {
    if (usedRowIndices.has(cand.row.rowIndex)) continue;
    if (assignedRowByStudentId.has(cand.studentId)) continue;
    assignedRowByStudentId.set(cand.studentId, {
      row: cand.row,
      confidence: cand.confidence,
    });
    usedRowIndices.add(cand.row.rowIndex);
  }

  // Build final sorted student entries (Apellidos A-Z)
  let matchedCount = 0;
  let gradedCount = 0;
  let absentCount = 0;
  let missingFromCsvCount = 0;
  let partialAnsweredCount = 0;

  const studentEntries: PlickersMatchedStudentEntry[] = activeStudents.map((student) => {
    const match = assignedRowByStudentId.get(student.id);
    if (!match) {
      missingFromCsvCount += 1;
      return {
        student,
        matchConfidence: 'UNMATCHED',
        matchedRow: null,
        score: null,
        warnings: ['No aparece en el CSV de Plickers'],
      };
    }

    matchedCount += 1;
    const score = scoreByRowIdx.get(match.row.rowIndex)!;
    const entryWarnings: string[] = [];

    if (score.isAbsent) {
      absentCount += 1;
      entryWarnings.push('Sin respuestas en Plickers (ausente)');
    } else {
      gradedCount += 1;
    }

    if (score.isPartialAnswered) {
      partialAnsweredCount += 1;
      const pctStr = score.plickersPct !== null ? `${score.plickersPct}%` : '—';
      entryWarnings.push(
        `Solo respondió ${score.answered}/${score.totalQuestions} preguntas (${score.correct} bien · Plickers muestra ${pctStr})`
      );
    }

    return {
      student,
      matchConfidence: match.confidence,
      matchedRow: match.row,
      score,
      warnings: entryWarnings,
    };
  });

  // Collect unmatched CSV rows (e.g. Guests not yet assigned, or unknown students)
  const unmatchedRows: PlickersUnmatchedCsvRow[] = parsed.rows
    .filter((row) => !usedRowIndices.has(row.rowIndex))
    .map((row) => ({
      row,
      score: scoreByRowIdx.get(row.rowIndex)!,
      reason: row.isGuest
        ? 'GUEST'
        : ambiguousRowIndices.has(row.rowIndex)
          ? 'AMBIGUOUS'
          : 'NO_MATCH',
    }));

  const suggestedBookId = options.allClasses
    ? suggestClassBookForPlickersCsv(parsed.classNameHint, options.allClasses)
    : null;

  return {
    studentEntries,
    unmatchedRows,
    suggestedBookId,
    stats: {
      totalClassStudents: activeStudents.length,
      matchedCount,
      gradedCount,
      absentCount,
      missingFromCsvCount,
      partialAnsweredCount,
      unmatchedCsvCount: unmatchedRows.length,
    },
  };
}

/**
 * Builds the newline-separated 0-10 grade list in exact Apellidos A-Z order
 * (matching Cuaderno & Educamos copy/paste format with Spanish decimal comma).
 */
export function buildPlickersCopyText(
  result: PlickersClassMatchResult,
  options: { decimals?: number; absentAsZeroNP?: boolean } = {}
): string {
  const decimals = options.decimals ?? 2;
  const absentAsZeroNP = Boolean(options.absentAsZeroNP);
  return result.studentEntries
    .map((entry) => {
      if (entry.score && entry.score.grade !== null) {
        return entry.score.grade.toFixed(decimals).replace('.', ',');
      }
      if (absentAsZeroNP && entry.score?.isAbsent) {
        return (0).toFixed(decimals).replace('.', ',');
      }
      return '';
    })
    .join('\n');
}
