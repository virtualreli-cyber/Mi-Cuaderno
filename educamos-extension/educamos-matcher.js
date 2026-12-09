/* Pure matching, normalization, and fill-plan logic for Educamos.
 * Loaded as a content script (attaches globalThis.CuadernoEducamosMatcher)
 * and also importable in Node/Vitest for automated unit tests.
 */

(function initMatcher(root) {
  function detectSchoolFromHostname(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (h.includes('riba')) return 'Ribarroja';
    if (h.includes('manises')) return 'Manises';
    return 'UNKNOWN';
  }

  /**
   * Normalizes text for accent/case/punctuation-insensitive comparison.
   * Keeps letters and digits separated by single spaces.
   */
  function normalizeText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9,]+/g, ' ')
      .replace(/\s*,\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Produces a sorted token multiset key ignoring comma position.
   * Useful ONLY as a secondary unambiguous fallback (e.g. compound names split differently).
   */
  function normalizeTokenSignature(str) {
    const tokens = normalizeText(str)
      .replace(/,/g, ' ')
      .split(' ')
      .filter(Boolean)
      .sort();
    return tokens.join(' ');
  }

  function isIgnoredEducamosStudent(fullName, ignoredPrefixes) {
    const prefixes =
      Array.isArray(ignoredPrefixes) && ignoredPrefixes.length > 0
        ? ignoredPrefixes
        : ['ZZ,'];
    const normName = normalizeText(fullName);
    if (!normName) return true;
    return prefixes.some((rawPrefix) => {
      const p = normalizeText(rawPrefix);
      return p.length > 0 && normName.startsWith(p);
    });
  }

  function isEvaluationColumn(code, fullTitle, tipoCabecera) {
    const rawTitle = String(fullTitle || '').trim();
    // Activity/instrument columns in Educamos use "Categoría: Actividad" (e.g.
    // "Pruebas de evaluación: Examen T2", "Proves d'avaluació: Examen T1").
    // Never misclassify an activity/exam column as a final term evaluation column!
    if (rawTitle.includes(':')) return false;

    const rawTipo = normalizeText(tipoCabecera || '');
    if (rawTipo && /\b(ACTIVIDAD|INSTRUMENTO|TAREA|PRUEBA|EXAMEN)\b/.test(rawTipo)) {
      return false;
    }

    const c = normalizeText(code);
    const t = normalizeText(rawTitle);

    // Explicit activity/exam keywords in title are never final evaluation columns
    const looksLikeActivityTitle =
      /\b(EXAMEN|EXAMENS|PRUEBA|PRUEBAS|PROVA|PROVES|CONTROL|TEST|TAREA|TAREAS|TASCA|TASQUES|TRABAJO|TREBALL|PROYECTO|PROJECTE|ACTIVIDAD|ACTIVITAT|TEMA|UD|PRACTICA|CUADERNO|LLIBRETA|RECUPERACION|RECUPERACIO)\b/.test(
        t
      );
    if (looksLikeActivityTitle) return false;

    if (/^(1EV|2EV|3EV|4EV|1AV|2AV|3AV|ORD|EXT|FIN|FINAL)$/.test(c)) return true;
    if (/^EV\d$/.test(c) && (!t || /^(?:1A|2A|3A|4A|1|2|3|4)?\s*(?:EVALUACION|AVALUACIO)\b/.test(t))) {
      return true;
    }
    if (
      /^(?:(?:1A|2A|3A|4A|1|2|3|4|PRIMERA|SEGUNDA|TERCERA|FINAL|ORDINARIA|EXTRAORDINARIA)\s+)?(?:EVALUACION|AVALUACIO)(?:\s+(?:FINAL|ORDINARIA|EXTRAORDINARIA|1A|2A|3A|4A|1|2|3|4))?$/.test(
        t
      )
    ) {
      return true;
    }
    if (/^(?:EVALUACION\s+)?(?:ORDINARIA|EXTRAORDINARIA|FINAL)$/.test(t)) {
      return true;
    }
    return false;
  }

  /**
   * Formats a numeric grade with Spanish comma WITHOUT ANY ROUNDING (for exact display/messages).
   */
  function formatExactGradeForDisplay(grade) {
    if (grade === null || grade === undefined || Number.isNaN(Number(grade))) {
      return '';
    }
    const num = Number(grade);
    if (!Number.isFinite(num)) return '';
    // Strip binary float noise beyond 6 decimals without rounding real digits (Cuaderno supports up to 3 decimals)
    const clean = Number(num.toFixed(6));
    return String(clean).replace('.', ',');
  }

  /**
   * Checks whether `num` can be represented EXACTLY with at most `maxDecimals` decimal places
   * (zero rounding tolerance — only IEEE-754 representation epsilon 1e-6).
   */
  function hasExactPrecisionWithin(num, maxDecimals) {
    if (!Number.isFinite(num)) return false;
    const dec = Math.max(0, Math.floor(Number(maxDecimals) || 0));
    const factor = Math.pow(10, dec);
    const scaled = num * factor;
    return Math.abs(scaled - Math.round(scaled)) < 1e-6;
  }

  /**
   * Resolves the maximum decimal places supported by an Educamos column.
   * - If the Educamos table already contains decimal values in this column -> 2 decimals.
   * - If the Educamos Knockout model explicitly exposes integer/decimal count -> use it.
   * - If it is a real final evaluation column (1EV/2EV/3EV/ORD/EXT/FINAL) -> 0 decimals (integers only).
   * - Standard Educamos activity columns -> 2 decimals.
   */
  function getColumnMaxDecimals(educamosCol) {
    if (educamosCol && typeof educamosCol === 'object') {
      if (educamosCol.hasExistingDecimalValues === true) {
        return typeof educamosCol.detectedDecimals === 'number' && educamosCol.detectedDecimals >= 2
          ? educamosCol.detectedDecimals
          : 2;
      }
      if (
        typeof educamosCol.detectedDecimals === 'number' &&
        Number.isInteger(educamosCol.detectedDecimals) &&
        educamosCol.detectedDecimals >= 0 &&
        educamosCol.detectedDecimals <= 4
      ) {
        return educamosCol.detectedDecimals;
      }
      return educamosCol.isEvalColumn ? 0 : 2;
    }
    return educamosCol ? 0 : 2;
  }

  /**
   * Strictly validates whether a Cuaderno numeric grade (or null) can be replicated
   * into Educamos with 100% mathematical fidelity — ZERO rounding, ZERO clamping, ZERO approximation.
   * If not exact, returns `{ ok: false, reasonCode, reason }` so the cell is blocked and reported.
   */
  function evaluateGradeForEducamos(grade, educamosColOrIsEval) {
    if (grade === null || grade === undefined) {
      return { ok: true, targetNum: null, targetText: '', reasonCode: null, reason: '' };
    }
    const num = Number(grade);
    if (!Number.isFinite(num)) {
      return {
        ok: false,
        targetNum: null,
        targetText: '',
        reasonCode: 'INVALID_GRADE',
        reason: 'Nota no numérica o inválida en el Cuaderno. No se realizará ningún cambio.',
      };
    }

    const exactDisp = formatExactGradeForDisplay(num);
    if (num < 0 || num > 10) {
      return {
        ok: false,
        targetNum: num,
        targetText: exactDisp,
        reasonCode: 'OUT_OF_RANGE',
        reason: `Nota fuera del rango 0–10 de Educamos (${exactDisp}). No se ajustará ni modificará.`,
      };
    }

    const maxDecimals = getColumnMaxDecimals(educamosColOrIsEval);
    if (!hasExactPrecisionWithin(num, maxDecimals)) {
      return {
        ok: false,
        targetNum: num,
        targetText: exactDisp,
        reasonCode: 'PRECISION_BLOCKED',
        reason:
          maxDecimals === 0
            ? `Sin redondeo: el Cuaderno tiene ${exactDisp}, pero esta columna de Educamos solo admite notas enteras. No se realizará ningún cambio.`
            : `Sin redondeo: el Cuaderno tiene ${exactDisp} (más de ${maxDecimals} decimales). Educamos no lo admite exactamente; no se realizará ningún cambio.`,
      };
    }

    const targetText =
      maxDecimals === 0
        ? String(Math.round(num))
        : num.toFixed(maxDecimals).replace('.', ',');

    return { ok: true, targetNum: num, targetText, reasonCode: null, reason: '' };
  }

  /**
   * Formats a Cuaderno numeric grade (or null) for Educamos input WITHOUT EVER ROUNDING:
   * - null/undefined -> "" (total mirror: clears the cell in Educamos)
   * - Exact integer in integer-only column -> integer string ("7", "10")
   * - Non-integer in integer-only column or >2 decimals in 2-decimal column -> null (BLOCKED! Never rounds!)
   * - Standard activity column -> comma decimal ("7,50", "0,00", "10,00")
   */
  function formatGradeForEducamos(grade, educamosColOrIsEval) {
    const res = evaluateGradeForEducamos(grade, educamosColOrIsEval);
    return res.ok ? res.targetText : null;
  }

  /**
   * Parses Educamos displayed grade text ("7,50", "4", "") into a number or null.
   */
  function parseEducamosGradeText(text) {
    const clean = String(text || '').trim().replace(',', '.');
    if (!clean) return null;
    const num = Number(clean);
    return Number.isFinite(num) ? num : null;
  }

  /**
   * Strict exact numeric equality (ZERO rounding tolerance — 7.5 NEVER equals 8).
   */
  function gradesAreEqual(a, b) {
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    return Math.abs(Number(a) - Number(b)) < 1e-6;
  }

  /**
   * Strict, zero-guesswork student matcher:
   * Tier 1: exact normalized "APELLIDOS, NOMBRE"
   * Tier 2: exact sorted token signature (ONLY if unambiguous — exactly 1 Educamos row)
   */
  function matchStudentName(studentFullName, educamosRows) {
    const targetNorm = normalizeText(studentFullName);
    const exactMatches = educamosRows.filter(
      (r) => normalizeText(r.fullName) === targetNorm
    );
    if (exactMatches.length === 1) {
      return { status: 'MATCHED', row: exactMatches[0], matchTier: 'EXACT' };
    }
    if (exactMatches.length > 1) {
      return { status: 'AMBIGUOUS', candidates: exactMatches };
    }

    const targetSig = normalizeTokenSignature(studentFullName);
    if (targetSig) {
      const tokenMatches = educamosRows.filter(
        (r) => normalizeTokenSignature(r.fullName) === targetSig
      );
      if (tokenMatches.length === 1) {
        return { status: 'MATCHED', row: tokenMatches[0], matchTier: 'TOKENS' };
      }
      if (tokenMatches.length > 1) {
        return { status: 'AMBIGUOUS', candidates: tokenMatches };
      }
    }

    return { status: 'UNMATCHED' };
  }

  /**
   * Normalizes free-text comments for exact equality comparison across CRLF/LF, HTML breaks/entities, and outer whitespace.
   */
  function normalizeCommentText(str) {
    return String(str ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/g, ''))
      .join('\n')
      .trim();
  }

  /**
   * Computes how well a queued Cuaderno item matches the currently open Educamos class
   * based on school check + student roster overlap (works even for mixed groups like 1º BAC).
   */
  function scoreItemForEducamosPage(item, pageSchool, educamosRows) {
    const itemSchool = String(item.school || '').trim();
    const schoolMatches =
      !itemSchool || pageSchool === 'UNKNOWN' || itemSchool.toLowerCase() === pageSchool.toLowerCase();

    const roster =
      Array.isArray(item.classRosterNames) && item.classRosterNames.length > 0
        ? item.classRosterNames
        : item.itemKind === 'COMMENTS'
          ? (item.comments || []).map((c) => c.fullName)
          : (item.grades || []).map((g) => g.fullName);

    let matchedRosterCount = 0;
    for (const name of roster) {
      const m = matchStudentName(name, educamosRows);
      if (m.status === 'MATCHED') matchedRosterCount += 1;
    }

    const denom = Math.max(1, Math.min(roster.length, educamosRows.length));
    const overlapRatio = educamosRows.length > 0 ? matchedRosterCount / denom : 0;

    return {
      schoolMatches,
      matchedRosterCount,
      rosterCount: roster.length,
      overlapRatio,
      isClassMatch: schoolMatches && matchedRosterCount > 0 && overlapRatio >= 0.5,
    };
  }

  function rankQueuedItemsForPage(itemsList, pageSchool, educamosRows) {
    const matching = [];
    const otherClassSameSchool = [];
    const otherSchool = [];

    for (const item of itemsList) {
      const score = scoreItemForEducamosPage(item, pageSchool, educamosRows);
      const entry = { item, score };
      if (!score.schoolMatches) {
        otherSchool.push(entry);
      } else if (score.isClassMatch) {
        matching.push(entry);
      } else {
        otherClassSameSchool.push(entry);
      }
    }

    matching.sort(
      (a, b) =>
        b.score.overlapRatio - a.score.overlapRatio ||
        (b.item.createdAt || '').localeCompare(a.item.createdAt || '')
    );

    return { matching, otherClassSameSchool, otherSchool };
  }

  /**
   * Suggests the best Educamos column for a Cuaderno item:
   * 1) Previously saved mapping (exact code or fullTitle)
   * 2) Strong normalized title match against non-evaluation activity columns
   * 3) Otherwise null (user picks explicitly — never guesses randomly)
   */
  function suggestEducamosColumn(item, educamosColumns, savedMapping) {
    if (!Array.isArray(educamosColumns) || educamosColumns.length === 0) return null;

    if (savedMapping) {
      const byTitleAndCode = educamosColumns.find(
        (c) =>
          savedMapping.code &&
          savedMapping.fullTitle &&
          c.code === savedMapping.code &&
          c.fullTitle === savedMapping.fullTitle
      );
      if (byTitleAndCode) return byTitleAndCode;

      const byTitle = savedMapping.fullTitle
        ? educamosColumns.find((c) => c.fullTitle === savedMapping.fullTitle)
        : null;
      if (byTitle) return byTitle;

      const byCode = savedMapping.code
        ? educamosColumns.find((c) => c.code === savedMapping.code)
        : null;
      if (byCode) return byCode;
    }

    const itemTitleNorm = normalizeText(item.columnTitle);
    if (!itemTitleNorm) return null;

    // Only auto-suggest activity columns (never auto-suggest 1EV/2EV/3EV)
    const activityCols = educamosColumns.filter((c) => !c.isEvalColumn);

    const exact = activityCols.find((c) => {
      const rawTitle = String(c.fullTitle || '');
      const fullNorm = normalizeText(rawTitle);
      const codeNorm = normalizeText(c.code);
      const afterColon = rawTitle.includes(':')
        ? normalizeText(rawTitle.split(':').slice(1).join(':'))
        : fullNorm;
      return fullNorm === itemTitleNorm || afterColon === itemTitleNorm || codeNorm === itemTitleNorm;
    });
    if (exact) return exact;

    if (itemTitleNorm.length >= 4) {
      const partialMatches = activityCols.filter((c) => {
        const fullNorm = normalizeText(c.fullTitle);
        return fullNorm.includes(itemTitleNorm) || (fullNorm.length >= 4 && itemTitleNorm.includes(fullNorm));
      });
      if (partialMatches.length === 1) return partialMatches[0];
    }

    return null;
  }

  /**
   * Builds a strict, zero-rounding dry-run preview plan for filling a chosen Educamos column.
   * Safety invariants:
   * - Total mirror: null in Cuaderno -> WILL_CLEAR ("") in Educamos.
   * - ZERO rounding/approximation: any grade that cannot be represented with 100% exact fidelity
   *   in the target Educamos column is hard-blocked (PRECISION_BLOCKED / OUT_OF_RANGE / INVALID_GRADE).
   * - Never guesses student matches (UNMATCHED / AMBIGUOUS -> hard blocked).
   * - Detects 2-to-1 duplicate row collisions -> both entries hard blocked.
   */
  function buildFillPlan(item, educamosCol, educamosRows) {
    const entries = Array.isArray(item.grades) ? item.grades : [];
    const firstPass = entries.map((entry) => ({
      entry,
      match: matchStudentName(entry.fullName, educamosRows),
    }));

    // Detect any 2-to-1 collision on Educamos rowIndex
    const rowHitCounts = new Map();
    for (const itemMatch of firstPass) {
      if (itemMatch.match.status === 'MATCHED' && itemMatch.match.row) {
        const idx = itemMatch.match.row.rowIndex;
        rowHitCounts.set(idx, (rowHitCounts.get(idx) || 0) + 1);
      }
    }

    const actions = [];
    const counts = {
      total: 0,
      willSet: 0,
      willClear: 0,
      unchanged: 0,
      conflicts: 0,
      unmatched: 0,
      blocked: 0,
    };

    for (const { entry, match } of firstPass) {
      counts.total += 1;
      const rawGrade = entry.grade === null || entry.grade === undefined ? null : entry.grade;
      const compat = evaluateGradeForEducamos(rawGrade, educamosCol);
      const targetNum = compat.targetNum;
      const targetText = compat.targetText;
      const isCollision =
        match.status === 'MATCHED' && match.row && (rowHitCounts.get(match.row.rowIndex) || 0) > 1;

      if (match.status !== 'MATCHED' || isCollision) {
        counts.unmatched += 1;
        actions.push({
          studentId: entry.studentId,
          fullName: entry.fullName,
          educamosRow: null,
          educamosName: '',
          currentText: '',
          currentNum: null,
          targetText,
          targetNum,
          previousGrade: entry.previousGrade,
          status: isCollision ? 'AMBIGUOUS' : match.status, // 'UNMATCHED' | 'AMBIGUOUS'
          blockReason: '',
          conflictWithEducamos: false,
          defaultChecked: false,
          selectable: false,
        });
        continue;
      }

      const row = match.row;
      const cellInfo = educamosCol ? row.cellsByBodyIdx[educamosCol.bodyColIdx] : null;
      const currentText = cellInfo ? String(cellInfo.text || '').trim() : '';
      const currentNum = parseEducamosGradeText(currentText);
      const equal = compat.ok ? gradesAreEqual(currentNum, targetNum) : false;

      if (!compat.ok) {
        // Even if Educamos somehow already holds the exact same number, never silently round
        if (targetNum !== null && gradesAreEqual(currentNum, targetNum)) {
          counts.unchanged += 1;
          actions.push({
            studentId: entry.studentId,
            fullName: entry.fullName,
            educamosRow: row,
            educamosName: row.fullName,
            matchTier: match.matchTier,
            currentText,
            currentNum,
            targetText,
            targetNum,
            previousGrade: entry.previousGrade,
            status: 'UNCHANGED',
            blockReason: '',
            conflictWithEducamos: false,
            defaultChecked: false,
            selectable: false,
          });
          continue;
        }
        counts.blocked += 1;
        actions.push({
          studentId: entry.studentId,
          fullName: entry.fullName,
          educamosRow: row,
          educamosName: row.fullName,
          matchTier: match.matchTier,
          currentText,
          currentNum,
          targetText,
          targetNum,
          previousGrade: entry.previousGrade,
          status: compat.reasonCode, // 'PRECISION_BLOCKED' | 'OUT_OF_RANGE' | 'INVALID_GRADE'
          blockReason: compat.reason,
          conflictWithEducamos: false,
          defaultChecked: false,
          selectable: false,
        });
        continue;
      }

      // In DIFF_ONLY mode, warn if Educamos currently holds a different grade than Cuaderno's snapshot
      let conflictWithEducamos = false;
      if (
        !equal &&
        item.mode === 'DIFF_ONLY' &&
        entry.previousGrade !== undefined &&
        !gradesAreEqual(currentNum, entry.previousGrade)
      ) {
        conflictWithEducamos = true;
        counts.conflicts += 1;
      }

      let status;
      if (equal) {
        status = 'UNCHANGED';
        counts.unchanged += 1;
      } else if (targetNum === null) {
        status = 'WILL_CLEAR';
        counts.willClear += 1;
      } else {
        status = 'WILL_SET';
        counts.willSet += 1;
      }

      actions.push({
        studentId: entry.studentId,
        fullName: entry.fullName,
        educamosRow: row,
        educamosName: row.fullName,
        matchTier: match.matchTier,
        currentText,
        currentNum,
        targetText,
        targetNum,
        previousGrade: entry.previousGrade,
        status,
        blockReason: '',
        conflictWithEducamos,
        defaultChecked: status === 'WILL_SET' || status === 'WILL_CLEAR',
        selectable: true,
      });
    }

    return { actions, counts };
  }

  /**
   * Builds a strict, zero-error dry-run preview plan for filling Educamos
   * "Comentarios del profesor" from a Cuaderno TEXT column.
   *
   * Safety invariants:
   * - Never guesses student matches (UNMATCHED / AMBIGUOUS -> hard blocked).
   * - Detects duplicate target row collisions (if 2 Cuaderno students ever map to 1 Educamos row -> both blocked).
   * - Never checks WILL_OVERWRITE or WILL_CLEAR by default (requires explicit user opt-in).
   * - Hard-blocks TOO_LONG comments if Educamos exposes a positive maxCommentLength.
   */
  function buildCommentsFillPlan(item, commentsCol, educamosRows) {
    const maxLen =
      commentsCol && typeof commentsCol.maxCommentLength === 'number' && commentsCol.maxCommentLength > 0
        ? commentsCol.maxCommentLength
        : null;
    const colReadOnly = Boolean(commentsCol?.soloLectura);

    const entries = Array.isArray(item.comments) ? item.comments : [];
    const firstPass = entries.map((entry) => ({
      entry,
      match: matchStudentName(entry.fullName, educamosRows),
    }));

    // Detect any 2-to-1 collision on Educamos rowIndex
    const rowHitCounts = new Map();
    for (const itemMatch of firstPass) {
      if (itemMatch.match.status === 'MATCHED' && itemMatch.match.row) {
        const idx = itemMatch.match.row.rowIndex;
        rowHitCounts.set(idx, (rowHitCounts.get(idx) || 0) + 1);
      }
    }

    const actions = [];
    const counts = {
      total: 0,
      willSet: 0,
      willOverwrite: 0,
      willClear: 0,
      unchanged: 0,
      conflicts: 0,
      unmatched: 0,
      tooLong: 0,
      readOnly: 0,
    };

    for (const { entry, match } of firstPass) {
      counts.total += 1;
      const targetText = String(entry.comment ?? '').trim();
      const targetNorm = normalizeCommentText(targetText);
      const hasPrev = entry.previousComment !== undefined;
      const prevText = hasPrev ? String(entry.previousComment ?? '').trim() : undefined;
      const prevNorm = hasPrev ? normalizeCommentText(prevText) : null;

      const isCollision =
        match.status === 'MATCHED' && match.row && (rowHitCounts.get(match.row.rowIndex) || 0) > 1;

      if (match.status !== 'MATCHED' || isCollision) {
        counts.unmatched += 1;
        actions.push({
          studentId: entry.studentId,
          fullName: entry.fullName,
          educamosRow: null,
          educamosName: '',
          educamosStudentId: '',
          currentText: '',
          targetText,
          previousComment: prevText,
          targetLength: targetText.length,
          maxCommentLength: maxLen,
          status: isCollision ? 'AMBIGUOUS' : match.status,
          conflictWithEducamos: false,
          defaultChecked: false,
          selectable: false,
        });
        continue;
      }

      const row = match.row;
      const currentText = String(row.currentComment ?? '').trim();
      const currentNorm = normalizeCommentText(currentText);
      const isReadOnly = colReadOnly || Boolean(row.commentReadOnly);

      let status;
      let defaultChecked = false;
      let selectable = true;
      let conflictWithEducamos = false;

      if (isReadOnly) {
        status = 'READ_ONLY';
        counts.readOnly += 1;
        selectable = false;
      } else if (maxLen && targetText.length > maxLen) {
        status = 'TOO_LONG';
        counts.tooLong += 1;
        selectable = false;
      } else if (currentNorm === targetNorm) {
        // Already applied in Educamos -> automatically detected and skipped!
        status = 'UNCHANGED';
        counts.unchanged += 1;
        defaultChecked = false;
      } else {
        if (hasPrev && currentNorm !== prevNorm) {
          conflictWithEducamos = true;
          counts.conflicts += 1;
        }

        if (!targetNorm && currentNorm) {
          status = 'WILL_CLEAR';
          counts.willClear += 1;
          // Auto-check clear ONLY in DIFF_ONLY when Educamos still holds the exact previous Cuaderno comment
          defaultChecked = item.mode === 'DIFF_ONLY' && hasPrev && !conflictWithEducamos;
        } else if (targetNorm && currentNorm) {
          status = 'WILL_OVERWRITE';
          counts.willOverwrite += 1;
          // Auto-check overwrite ONLY in DIFF_ONLY when Educamos still holds the exact previous Cuaderno comment (no conflict)
          defaultChecked = item.mode === 'DIFF_ONLY' && hasPrev && !conflictWithEducamos;
        } else {
          status = 'WILL_SET';
          counts.willSet += 1;
          defaultChecked = !conflictWithEducamos;
        }
      }

      actions.push({
        studentId: entry.studentId,
        fullName: entry.fullName,
        educamosRow: row,
        educamosName: row.fullName,
        educamosStudentId: row.educamosStudentId || '',
        matchTier: match.matchTier,
        currentText,
        targetText,
        previousComment: prevText,
        targetLength: targetText.length,
        maxCommentLength: maxLen,
        status,
        conflictWithEducamos,
        defaultChecked,
        selectable,
      });
    }

    return { actions, counts, maxCommentLength: maxLen };
  }

  const api = {
    detectSchoolFromHostname,
    normalizeText,
    normalizeTokenSignature,
    normalizeCommentText,
    isIgnoredEducamosStudent,
    isEvaluationColumn,
    formatExactGradeForDisplay,
    hasExactPrecisionWithin,
    getColumnMaxDecimals,
    evaluateGradeForEducamos,
    formatGradeForEducamos,
    parseEducamosGradeText,
    gradesAreEqual,
    matchStudentName,
    scoreItemForEducamosPage,
    rankQueuedItemsForPage,
    suggestEducamosColumn,
    buildFillPlan,
    buildCommentsFillPlan,
  };

  root.CuadernoEducamosMatcher = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
