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

  function isEvaluationColumn(code, fullTitle) {
    const c = normalizeText(code);
    const t = normalizeText(fullTitle);
    if (/^(1EV|2EV|3EV|EV\d|ORD|EXT|FIN|FINAL)$/.test(c)) return true;
    if (/\b(1A|2A|3A|1ª|2ª|3ª)?\s*EVALUACION\b/.test(t)) return true;
    if (/\bAVALUACIO\b/.test(t) && !t.includes(':')) return true;
    return false;
  }

  /**
   * Formats a Cuaderno numeric grade (or null) for Educamos input:
   * - null/undefined -> "" (total mirror: clears the cell in Educamos)
   * - Evaluation column (1EV, 2EV...) -> integer string ("7", "10")
   * - Standard activity column -> comma decimal with 2 decimals ("7,60", "0,00", "10,00")
   */
  function formatGradeForEducamos(grade, isEvalCol) {
    if (grade === null || grade === undefined || Number.isNaN(Number(grade))) {
      return '';
    }
    const num = Number(grade);
    if (isEvalCol) {
      return String(Math.round(num));
    }
    return num.toFixed(2).replace('.', ',');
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

  function gradesAreEqual(a, b, isEvalCol) {
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    if (isEvalCol) return Math.round(a) === Math.round(b);
    return Math.round(a * 100) === Math.round(b * 100);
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
      const fullNorm = normalizeText(c.fullTitle);
      const codeNorm = normalizeText(c.code);
      const afterColon = fullNorm.includes(':')
        ? fullNorm.split(':').slice(1).join(':').trim()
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
   * Builds a complete dry-run preview plan for filling a chosen Educamos column.
   * Respects "total mirror": null in Cuaderno -> WILL_CLEAR ("") in Educamos.
   */
  function buildFillPlan(item, educamosCol, educamosRows) {
    const isEvalCol = Boolean(educamosCol?.isEvalColumn);
    const actions = [];
    const counts = {
      total: 0,
      willSet: 0,
      willClear: 0,
      unchanged: 0,
      conflicts: 0,
      unmatched: 0,
    };

    for (const entry of item.grades || []) {
      counts.total += 1;
      const targetNum = entry.grade === null || entry.grade === undefined ? null : Number(entry.grade);
      const targetText = formatGradeForEducamos(targetNum, isEvalCol);
      const match = matchStudentName(entry.fullName, educamosRows);

      if (match.status !== 'MATCHED') {
        counts.unmatched += 1;
        actions.push({
          studentId: entry.studentId,
          fullName: entry.fullName,
          educamosRow: null,
          currentText: '',
          currentNum: null,
          targetText,
          targetNum,
          previousGrade: entry.previousGrade,
          status: match.status, // 'UNMATCHED' | 'AMBIGUOUS'
          conflictWithEducamos: false,
          defaultChecked: false,
        });
        continue;
      }

      const row = match.row;
      const cellInfo = educamosCol ? row.cellsByBodyIdx[educamosCol.bodyColIdx] : null;
      const currentText = cellInfo ? String(cellInfo.text || '').trim() : '';
      const currentNum = parseEducamosGradeText(currentText);
      const equal = gradesAreEqual(currentNum, targetNum, isEvalCol);

      // In DIFF_ONLY mode, warn if Educamos currently holds a different grade than Cuaderno's snapshot
      let conflictWithEducamos = false;
      if (
        !equal &&
        item.mode === 'DIFF_ONLY' &&
        entry.previousGrade !== undefined &&
        !gradesAreEqual(currentNum, entry.previousGrade, isEvalCol)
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
        currentText,
        currentNum,
        targetText,
        targetNum,
        previousGrade: entry.previousGrade,
        status,
        conflictWithEducamos,
        defaultChecked: status === 'WILL_SET' || status === 'WILL_CLEAR',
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
