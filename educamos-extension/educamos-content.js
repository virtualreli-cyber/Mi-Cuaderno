/* Floating pill + Shadow DOM slide-over panel injected into Educamos evaluation pages
 * (Ribarroja & Manises).
 */

(() => {
  const M = globalThis.CuadernoEducamosMatcher;
  if (!M) {
    console.error('[EducamosBridge] Matcher module not loaded');
    return;
  }

  const ROOT_ID = 'cuaderno-educamos-ext-root';
  if (document.getElementById(ROOT_ID)) return;

  const pageSchool = M.detectSchoolFromHostname(window.location.hostname);

  const uiState = {
    open: false,
    showSettings: false,
    showPasteBox: false,
    showOtherClasses: false,
    showUnchanged: false,
    queueItems: {},
    columnMappings: {},
    ignoredPrefixes: ['ZZ,'],
    selectedItemKey: null,
    selectedColIdxByItem: {},
    checkedMapByItem: {}, // itemKey -> { [studentId]: boolean }
    isScanning: false,
    isFilling: false,
    fillProgress: '',
    lastFillReport: null, // { itemKey, okCount, failCount, syncedStudentIds, allTargetedOk, isTestOnly, failedNames }
    bannerMsg: null, // { tone: 'ok'|'warn'|'err', text }
    tableSnapshot: null, // { source: 'KO'|'DOM', columns, rows, ignoredRows, classLabel, totalColumnsInEducamos }
    highlightedTh: null,
    highlightedThPrevStyle: '',
  };

  const BRIDGE_REQ_SOURCE = 'CUADERNO_EDUCAMOS_ISOLATED_REQ';
  const BRIDGE_RES_SOURCE = 'CUADERNO_EDUCAMOS_MAIN_RES';

  function callPageBridge(action, payload = {}, timeoutMs = 4000) {
    return new Promise((resolve) => {
      const requestId = `eb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let settled = false;
      const finish = (resp) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onMsg);
        clearTimeout(timer);
        resolve(resp);
      };
      const onMsg = (event) => {
        if (event.source !== window) return;
        const d = event.data;
        if (
          d &&
          typeof d === 'object' &&
          d.source === BRIDGE_RES_SOURCE &&
          d.requestId === requestId
        ) {
          finish(d.response || { ok: false, reason: 'EMPTY_RESPONSE' });
        }
      };
      const timer = setTimeout(() => finish({ ok: false, reason: 'TIMEOUT' }), timeoutMs);
      window.addEventListener('message', onMsg);
      window.postMessage(
        {
          source: BRIDGE_REQ_SOURCE,
          requestId,
          action,
          payload,
        },
        window.location.origin
      );
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isEvaluationPageContext() {
    const p = (window.location.pathname || '').toLowerCase();
    if (p.includes('evaluacionperfilcompetenciasgrupo')) return true;
    return Boolean(document.querySelector('table.table tbody tr td[id*="-alumno-"]'));
  }

  function clearHeaderHighlight() {
    if (uiState.highlightedTh) {
      uiState.highlightedTh.setAttribute('style', uiState.highlightedThPrevStyle || '');
      uiState.highlightedTh = null;
      uiState.highlightedThPrevStyle = '';
    }
  }

  function highlightHeaderColumn(thEl) {
    clearHeaderHighlight();
    if (!thEl || !thEl.isConnected) return;
    uiState.highlightedTh = thEl;
    uiState.highlightedThPrevStyle = thEl.getAttribute('style') || '';
    thEl.style.boxShadow = 'inset 0 -3px 0 #4f46e5';
    thEl.style.backgroundColor = 'rgba(79, 70, 229, 0.14)';
  }

  /**
   * Reads the live Educamos evaluation table (headers, editable columns, student rows).
   */
  function readEducamosTable() {
    const tables = [...document.querySelectorAll('table.table')];
    const headerTable = tables.find(
      (t) =>
        t.querySelector('thead th') &&
        ([...t.querySelectorAll('thead th')].some((th) =>
          M.normalizeText(th.innerText).includes('NOMBRE')
        ) ||
          t.querySelector('thead th.has-tip'))
    );
    const bodyTable = tables.find(
      (t) =>
        t.querySelector('tbody tr td[id*="-alumno-"]') ||
        t.querySelector('tbody tr td.nota')
    );

    if (!headerTable || !bodyTable) {
      return null;
    }

    const bodyRows = [...bodyTable.querySelectorAll('tbody tr')].filter(
      (tr) => tr.children.length >= 3
    );
    if (bodyRows.length === 0) return null;

    // Parse header columns using exact colSpan accumulation
    const headerTrs = [...headerTable.querySelectorAll('thead tr')];
    const headerTr =
      headerTrs.find((tr) => tr.querySelector('th.has-tip')) || headerTrs[headerTrs.length - 1];
    if (!headerTr) return null;

    const firstRow = bodyRows[0];
    const columns = [];
    let bodyColIdx = 0;

    for (const th of [...headerTr.children]) {
      const span = Math.max(1, Number(th.colSpan) || 1);
      const code = (th.innerText || '').trim();
      const fullTitle = (th.getAttribute('title') || code).trim();
      const sampleTd = firstRow.children[bodyColIdx];

      const isNota = Boolean(sampleTd && sampleTd.classList.contains('nota'));
      const isReadOnly = Boolean(
        sampleTd &&
          (sampleTd.classList.contains('media') || sampleTd.classList.contains('noeditable'))
      );

      if (isNota && !isReadOnly) {
        columns.push({
          bodyColIdx,
          code,
          fullTitle,
          tipoCabecera: '',
          detectedDecimals: null,
          hasExistingDecimalValues: false,
          isEvalColumn: M.isEvaluationColumn(code, fullTitle),
          thEl: th,
        });
      }

      bodyColIdx += span;
    }

    const firstRowCommentsTd = [...firstRow.children].find((td) =>
      Boolean(
        td.querySelector(
          'span[id*="-prismaticos-"], span[id*="-editar-"], span.comentario, .glyph_observaciones'
        )
      )
    );
    const commentsColumn = firstRowCommentsTd
      ? {
          obsColIdx: -1,
          code: 'Comentarios del profesor',
          fullTitle: 'Comentarios del profesor',
          soloLectura: false,
          maxCommentLength: null,
        }
      : null;

    // Parse student rows & filter ignored dummy rows (e.g. ZZ, ANS ALUMNO...)
    const rows = [];
    const ignoredRows = [];
    const classCounts = new Map();

    bodyRows.forEach((tr, rowIndex) => {
      const nameTd = tr.querySelector('td[id*="-alumno-"]') || tr.children[1];
      const classTd = tr.children[2];
      const fullName = (nameTd?.getAttribute('title') || nameTd?.innerText || '').trim();
      const className = (classTd?.getAttribute('title') || classTd?.innerText || '').trim();

      if (!fullName) return;

      if (M.isIgnoredEducamosStudent(fullName, uiState.ignoredPrefixes)) {
        ignoredRows.push({ rowIndex, fullName, className });
        return;
      }

      if (className) {
        classCounts.set(className, (classCounts.get(className) || 0) + 1);
      }

      const cellsByBodyIdx = {};
      for (const col of columns) {
        const td = tr.children[col.bodyColIdx];
        if (!td) continue;
        const div = td.querySelector('[id*="-celda-"], .elemento') || td;
        const text = (div.innerText || td.innerText || '').trim();
        if (text && /[.,]\d+/.test(text)) {
          col.hasExistingDecimalValues = true;
        }
        cellsByBodyIdx[col.bodyColIdx] = { td, div, text };
      }

      const commentTd = [...tr.children].find((td) =>
        Boolean(
          td.querySelector(
            'span[id*="-prismaticos-"], span[id*="-editar-"], span.comentario, .glyph_observaciones'
          )
        )
      );
      const commentSpan = commentTd?.querySelector('span[id*="-editar-"], span.comentario') || null;
      const currentComment = (
        commentSpan?.getAttribute('title') ||
        commentSpan?.innerText ||
        ''
      ).trim();

      rows.push({
        rowIndex,
        tr,
        nameTd,
        fullName,
        className,
        cellsByBodyIdx,
        currentComment,
        educamosStudentId: '',
        alumnoModelName: '',
        commentReadOnly: false,
      });
    });

    const sortedClasses = [...classCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([c]) => c);
    const classLabel =
      sortedClasses.length === 0
        ? 'Clase abierta'
        : sortedClasses.length <= 2
          ? sortedClasses.join(' / ')
          : `${sortedClasses[0]} (+${sortedClasses.length - 1})`;

    return {
      source: 'DOM',
      headerTable,
      bodyTable,
      columns,
      commentsColumn,
      rows,
      ignoredRows,
      classLabel,
    };
  }

  function findHeaderThForColumn(code, fullTitle) {
    const tables = [...document.querySelectorAll('table.table')];
    const headerTable = tables.find((t) => t.querySelector('thead th.has-tip'));
    if (!headerTable) return null;
    const ths = [...headerTable.querySelectorAll('thead th.has-tip')];
    return (
      ths.find(
        (th) =>
          (th.innerText || '').trim() === code &&
          (th.getAttribute('title') || '').trim() === fullTitle
      ) ||
      ths.find((th) => (th.innerText || '').trim() === code) ||
      null
    );
  }

  /**
   * Reads ONLY the columns currently visible on screen via the MAIN-world Knockout bridge.
   * NEVER moves Educamos's horizontal kendoSlider automatically — the teacher scrolls manually
   * and presses «↻ Releer pantalla» whenever needed.
   */
  async function readEducamosTableAsync() {
    if (uiState.isScanning) return uiState.tableSnapshot;
    uiState.isScanning = true;
    try {
      const resp = await callPageBridge('READ_CURRENT_TABLE', {}, 5000);
      if (
        resp?.ok &&
        Array.isArray(resp.columns) &&
        (resp.columns.length > 0 || Boolean(resp.commentsColumn)) &&
        Array.isArray(resp.rows) &&
        resp.rows.length > 0
      ) {
        const columns = resp.columns.map((c) => ({
          bodyColIdx: c.globalColIdx, // stable global column key across all 34+ columns
          globalColIdx: c.globalColIdx,
          code: c.code,
          fullTitle: c.fullTitle,
          tipoCabecera: c.tipoCabecera || '',
          detectedDecimals: typeof c.detectedDecimals === 'number' ? c.detectedDecimals : null,
          hasExistingDecimalValues: Boolean(c.hasExistingDecimalValues),
          isEvalColumn: M.isEvaluationColumn(c.code, c.fullTitle, c.tipoCabecera),
          thEl: null,
        }));

        const rows = [];
        const ignoredRows = [];
        const classCounts = new Map();

        for (const r of resp.rows) {
          if (M.isIgnoredEducamosStudent(r.fullName, uiState.ignoredPrefixes)) {
            ignoredRows.push({ rowIndex: r.rowIndex, fullName: r.fullName, className: r.className });
            continue;
          }
          if (r.className) {
            classCounts.set(r.className, (classCounts.get(r.className) || 0) + 1);
          }
          rows.push({
            rowIndex: r.rowIndex,
            fullName: r.fullName,
            className: r.className,
            cellsByBodyIdx: r.cellsByColKey || {},
            currentComment: typeof r.currentComment === 'string' ? r.currentComment : '',
            educamosStudentId: typeof r.educamosStudentId === 'string' ? r.educamosStudentId : '',
            alumnoModelName: typeof r.alumnoModelName === 'string' ? r.alumnoModelName : '',
            commentReadOnly: Boolean(r.commentReadOnly),
          });
        }

        const sortedClasses = [...classCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([c]) => c);
        const classLabel =
          sortedClasses.length === 0
            ? 'Clase abierta'
            : sortedClasses.length <= 2
              ? sortedClasses.join(' / ')
              : `${sortedClasses[0]} (+${sortedClasses.length - 1})`;

        return {
          source: 'KO',
          scannedAll: false,
          totalColumnsInEducamos: resp.totalColumnsInEducamos || columns.length,
          columns,
          commentsColumn: resp.commentsColumn || null,
          rows,
          ignoredRows,
          classLabel,
        };
      }
    } catch (err) {
      console.warn('[EducamosBridge] KO bridge read failed, using DOM fallback:', err);
    } finally {
      uiState.isScanning = false;
    }

    return readEducamosTable();
  }

  async function focusColumnInEducamos(col) {
    if (!col) {
      clearHeaderHighlight();
      return;
    }
    // Only highlight if currently visible in the DOM — NEVER move Educamos's slider
    const th = col.thEl?.isConnected ? col.thEl : findHeaderThForColumn(col.code, col.fullTitle);
    if (th) highlightHeaderColumn(th);
    else clearHeaderHighlight();
  }

  function createKeyEventWithCode(type, key, code, keyCode) {
    const ev = new KeyboardEvent(type, {
      key,
      code,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
    });
    try {
      Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
      Object.defineProperty(ev, 'which', { get: () => keyCode });
    } catch {
      // ignore if non-configurable
    }
    return ev;
  }

  /**
   * Writes a single grade into Educamos via its real #editor input (DOM fallback)
   * with strict exact readback verification (ZERO rounding) and automatic rollback on alteration.
   */
  async function writeEducamosCell(cellInfo, targetText, expectedGrade, expectedFullName, rowTr, bodyColIdx) {
    const getLiveNodes = () => {
      const liveTd =
        (rowTr && rowTr.isConnected && rowTr.children[bodyColIdx]) || cellInfo?.td || null;
      const liveDiv =
        (liveTd && (liveTd.querySelector('[id*="-celda-"], .elemento') || liveTd)) ||
        cellInfo?.div ||
        null;
      return { td: liveTd, div: liveDiv };
    };

    const initial = getLiveNodes();
    if (!initial.div || !initial.div.isConnected) {
      return { ok: false, fatal: true, reason: 'Celda no conectada al DOM' };
    }

    // Student Identity Lock on DOM row
    if (expectedFullName && rowTr) {
      const nameTd = rowTr.querySelector('td[id*="-alumno-"]') || rowTr.children[1];
      const liveName = (nameTd?.getAttribute('title') || nameTd?.innerText || '').trim();
      if (liveName && M.matchStudentName(expectedFullName, [{ fullName: liveName }]).status !== 'MATCHED') {
        return {
          ok: false,
          fatal: true,
          reason: `BLOQUEO DE SEGURIDAD (DOM): fila muestra «${liveName}», se esperaba «${expectedFullName}». No se realizó ningún cambio.`,
        };
      }
    }

    const expectedNum =
      expectedGrade === null || expectedGrade === undefined
        ? M.parseEducamosGradeText(targetText)
        : Number(expectedGrade);
    if (!M.gradesAreEqual(M.parseEducamosGradeText(targetText), expectedNum)) {
      return {
        ok: false,
        fatal: true,
        reason: `BLOQUEO ANTI-REDONDEO: «${targetText}» no coincide exactamente con ${expectedNum}. No se realizó ningún cambio.`,
      };
    }

    const originalText = (initial.div.innerText || initial.td?.innerText || '').trim();
    const originalNum = M.parseEducamosGradeText(originalText);

    const applyRawText = async (textToWrite, checkExpectedNum) => {
      const cur = getLiveNodes();
      if (!cur.div || !cur.div.isConnected) {
        return { ok: false, actualText: '', reason: 'Celda no conectada al DOM' };
      }
      cur.div.scrollIntoView({ block: 'nearest', inline: 'nearest' });

      const findEditorInput = () => {
        const { td, div } = getLiveNodes();
        const inside = div?.querySelector('input#editor, input[type="text"], input');
        if (inside) return inside;
        const tdInside = td?.querySelector('input#editor, input');
        if (tdInside) return tdInside;
        const globalEd = document.querySelector('input#editor');
        if (globalEd && ((div && div.contains(globalEd)) || (td && td.contains(globalEd)))) {
          return globalEd;
        }
        return null;
      };

      const strayEditor = document.querySelector('input#editor');
      if (strayEditor && !cur.td.contains(strayEditor)) {
        strayEditor.blur();
        strayEditor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        for (let i = 0; i < 15; i += 1) {
          if (!document.querySelector('input#editor')) break;
          await sleep(15);
        }
      }

      let input = findEditorInput();
      if (!input) {
        const { div } = getLiveNodes();
        div.focus();
        const mouseOpts = { bubbles: true, cancelable: true, view: window };
        div.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        div.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        div.dispatchEvent(new MouseEvent('click', mouseOpts));
        for (let i = 0; i < 20; i += 1) {
          input = findEditorInput();
          if (input) break;
          await sleep(15);
        }
      }
      if (!input) {
        const { div } = getLiveNodes();
        div.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
        for (let i = 0; i < 20; i += 1) {
          input = findEditorInput();
          if (input) break;
          await sleep(15);
        }
      }
      if (!input) {
        return { ok: false, actualText: originalText, reason: 'No se abrió el editor (#editor)' };
      }

      input.focus();
      await sleep(10);

      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(input, textToWrite);
      } else {
        input.value = textToWrite;
      }

      const waitEditorClosed = async (maxTicks) => {
        for (let i = 0; i < maxTicks; i += 1) {
          if (!input.isConnected && !findEditorInput()) return true;
          await sleep(15);
        }
        return !input.isConnected && !findEditorInput();
      };

      const clickNeutralCell = () => {
        const neutral = rowTr?.querySelector('td.indice') || document.body;
        if (neutral && neutral !== document.body) {
          const hadTabIndex = neutral.hasAttribute('tabindex');
          if (!hadTabIndex) neutral.setAttribute('tabindex', '-1');
          neutral.focus({ preventScroll: true });
          neutral.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
          neutral.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
          neutral.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          if (!hadTabIndex) neutral.removeAttribute('tabindex');
        } else {
          document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        }
      };

      // Commit via blur + neutral click FIRST so Educamos doesn't jump #editor into row+1
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.blur();
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      clickNeutralCell();

      let closed = await waitEditorClosed(14);
      if (!closed && input.isConnected) {
        input.dispatchEvent(createKeyEventWithCode('keydown', 'Enter', 'Enter', 13));
        input.dispatchEvent(createKeyEventWithCode('keypress', 'Enter', 'Enter', 13));
        input.dispatchEvent(createKeyEventWithCode('keyup', 'Enter', 'Enter', 13));
        closed = await waitEditorClosed(14);
      }
      // Close any #editor that Enter may have auto-opened on row+1 using Escape + neutral click (never Enter!)
      const nextStray = document.querySelector('input#editor');
      if (nextStray) {
        nextStray.dispatchEvent(createKeyEventWithCode('keydown', 'Escape', 'Escape', 27));
        nextStray.blur();
        clickNeutralCell();
        for (let i = 0; i < 12; i += 1) {
          if (!document.querySelector('input#editor')) break;
          await sleep(15);
        }
      }

      let actualText = '';
      let verified = false;
      for (let tick = 0; tick < 28; tick += 1) {
        const { td, div } = getLiveNodes();
        const editorStillInside = Boolean(
          div?.querySelector('input#editor, input') || td?.querySelector('input#editor, input')
        );
        if (!editorStillInside) {
          actualText = (div?.innerText || td?.innerText || '').trim();
          const actualNum = M.parseEducamosGradeText(actualText);
          if (M.gradesAreEqual(actualNum, checkExpectedNum)) {
            verified = true;
            break;
          }
        }
        await sleep(25);
      }
      if (!verified) {
        const latest = getLiveNodes();
        actualText = (latest.div?.innerText || latest.td?.innerText || '').trim();
      }
      return { ok: verified, actualText };
    };

    const writeRes = await applyRawText(targetText, expectedNum);
    let finalText = writeRes.actualText;
    let failureReason = '';

    if (!writeRes.ok) {
      const afterFailNum = M.parseEducamosGradeText(finalText);
      const cellWasAltered = !M.gradesAreEqual(afterFailNum, originalNum);
      if (cellWasAltered) {
        const rbRes = await applyRawText(originalText, originalNum);
        finalText = rbRes.actualText;
        failureReason = rbRes.ok
          ? `Educamos alteró o redondeó «${targetText || '(vacío)'}» a «${writeRes.actualText || '(vacío)'}». Se revirtió automáticamente a «${originalText || '(vacío)'}» y se detuvo el volcado.`
          : `¡ATENCIÓN! Educamos alteró «${targetText || '(vacío)'}» a «${writeRes.actualText || '(vacío)'}» y no se pudo revertir automáticamente a «${originalText || '(vacío)'}». Revisa la celda manualmente.`;
      } else {
        failureReason = `Educamos no aceptó el valor exacto «${targetText || '(vacío)'}» (quedó «${finalText || '(vacío)'}»). Volcado detenido sin cambios.`;
      }
    }

    const finalNodes = getLiveNodes();
    await new Promise((resolve) =>
      requestAnimationFrame(() => {
        if (finalNodes.td) {
          if (writeRes.ok) {
            finalNodes.td.style.outline = '2px solid #10b981';
            finalNodes.td.style.outlineOffset = '-2px';
            finalNodes.td.style.backgroundColor = 'rgba(16, 185, 129, 0.14)';
          } else {
            finalNodes.td.style.outline = '2px solid #ef4444';
            finalNodes.td.style.outlineOffset = '-2px';
            finalNodes.td.style.backgroundColor = 'rgba(239, 68, 68, 0.16)';
          }
        }
        resolve();
      })
    );

    cellInfo.text = finalText;

    if (!writeRes.ok) {
      return {
        ok: false,
        fatal: true,
        actualText: finalText,
        reason: failureReason,
      };
    }

    return { ok: true, fatal: false, actualText: finalText };
  }

  // =========================================================================
  // Extension storage communication
  // =========================================================================

  async function safeSendMessage(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      uiState.bannerMsg = {
        tone: 'warn',
        text: 'La extensión se ha actualizado. Recarga esta pestaña de Educamos (Cmd + R).',
      };
      render();
      return null;
    }
  }

  async function refreshExtensionState() {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
      if (resp?.ok && resp.state) {
        uiState.queueItems = resp.state.queueItems || {};
        uiState.columnMappings = resp.state.columnMappings || {};
        uiState.ignoredPrefixes =
          Array.isArray(resp.state.ignoredPrefixes) && resp.state.ignoredPrefixes.length > 0
            ? resp.state.ignoredPrefixes
            : ['ZZ,'];
      }
    } catch {
      // Extension context may have been reloaded; user just needs to refresh the tab
    }
  }

  function getMappingKey(item) {
    return `${pageSchool}::${item.bookId}::${item.columnId}`;
  }

  function getSelectedColumnForItem(item, snapshot) {
    if (!item || !snapshot || snapshot.columns.length === 0) return null;

    const explicitIdx = uiState.selectedColIdxByItem[item.itemKey];
    if (explicitIdx !== undefined) {
      if (explicitIdx === -1) return null;
      const found = snapshot.columns.find((c) => c.bodyColIdx === explicitIdx);
      if (found) return found;
    }

    const saved = uiState.columnMappings[getMappingKey(item)];
    const suggested = M.suggestEducamosColumn(item, snapshot.columns, saved);
    if (suggested) {
      uiState.selectedColIdxByItem[item.itemKey] = suggested.bodyColIdx;
      return suggested;
    }
    return null;
  }

  function getCheckedStateForItem(item, plan) {
    if (!uiState.checkedMapByItem[item.itemKey]) {
      const map = {};
      for (const act of plan.actions) {
        map[act.studentId] = Boolean(act.defaultChecked);
      }
      uiState.checkedMapByItem[item.itemKey] = map;
    } else {
      const map = uiState.checkedMapByItem[item.itemKey];
      for (const act of plan.actions) {
        if (!(act.studentId in map)) {
          map[act.studentId] = Boolean(act.defaultChecked);
        }
      }
    }
    return uiState.checkedMapByItem[item.itemKey];
  }

  // =========================================================================
  // Shadow DOM UI
  // =========================================================================

  const host = document.createElement('div');
  host.id = ROOT_ID;
  host.style.cssText = 'position:fixed;z-index:2147483640;inset:0;pointer-events:none;';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    :host {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      color: #0f172a;
      font-size: 13px;
      line-height: 1.4;
    }
    * { box-sizing: border-box; }

    .pill {
      position: fixed;
      right: 18px;
      bottom: 18px;
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 14px;
      border-radius: 999px;
      border: 1px solid rgba(15, 23, 42, 0.14);
      background: #ffffff;
      color: #0f172a;
      font-weight: 700;
      font-size: 12.5px;
      box-shadow: 0 10px 25px rgba(15, 23, 42, 0.18);
      cursor: pointer;
      transition: transform 0.12s ease, box-shadow 0.12s ease, background 0.12s ease;
    }
    .pill:hover {
      transform: translateY(-1px);
      box-shadow: 0 14px 30px rgba(15, 23, 42, 0.24);
    }
    .pill.has-match {
      background: linear-gradient(135deg, #4f46e5, #059669);
      color: #ffffff;
      border-color: transparent;
    }
    .pill-dot {
      width: 9px;
      height: 9px;
      border-radius: 999px;
      background: #94a3b8;
      flex-shrink: 0;
    }
    .pill.has-match .pill-dot {
      background: #a7f3d0;
      box-shadow: 0 0 0 3px rgba(167, 243, 208, 0.35);
    }
    .pill-badge {
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 800;
      background: rgba(255, 255, 255, 0.22);
      color: inherit;
    }
    .pill:not(.has-match) .pill-badge {
      background: #e2e8f0;
      color: #334155;
    }

    .panel {
      position: fixed;
      top: 12px;
      right: 12px;
      bottom: 12px;
      width: min(430px, calc(100vw - 24px));
      pointer-events: auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 18px;
      box-shadow: 0 22px 50px rgba(15, 23, 42, 0.28);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .header {
      padding: 12px 14px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      flex-shrink: 0;
    }
    .header-title {
      font-size: 14px;
      font-weight: 800;
      color: #0f172a;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .tag {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
    }
    .tag-riba { background: #dbeafe; color: #1d4ed8; }
    .tag-manises { background: #fce7f3; color: #be185d; }
    .tag-slate { background: #e2e8f0; color: #334155; }
    .tag-orange { background: #ffedd5; color: #c2410c; }
    .tag-indigo { background: #e0e7ff; color: #3730a3; }
    .tag-emerald { background: #d1fae5; color: #065f46; }
    .tag-teal { background: #ccfbf1; color: #0f766e; }
    .tag-red { background: #fee2e2; color: #991b1b; }

    .subline {
      font-size: 11.5px;
      color: #475569;
      margin-top: 3px;
    }
    .subline-muted {
      font-size: 11px;
      color: #64748b;
      margin-top: 2px;
    }

    .icon-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .icon-btn {
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #475569;
      border-radius: 9px;
      padding: 5px 8px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .icon-btn:hover { background: #f1f5f9; color: #0f172a; }

    .body {
      flex: 1;
      overflow-y: auto;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .banner {
      padding: 8px 10px;
      border-radius: 11px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid transparent;
    }
    .banner-ok { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
    .banner-warn { background: #fffbeb; border-color: #fde68a; color: #92400e; }
    .banner-err { background: #fef2f2; border-color: #fecaca; color: #991b1b; }

    .tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .tab-pill {
      padding: 5px 10px;
      border-radius: 10px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      color: #334155;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      max-width: 100%;
    }
    .tab-pill.active {
      background: #4f46e5;
      border-color: #4f46e5;
      color: #ffffff;
    }
    .tab-pill-sub {
      font-size: 10px;
      opacity: 0.85;
    }

    .card {
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 10px 12px;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .card-soft {
      background: #f8fafc;
    }

    label.field-label {
      display: block;
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #475569;
      margin-bottom: 4px;
    }
    select, input[type="text"], textarea {
      width: 100%;
      padding: 7px 10px;
      border-radius: 10px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
      font-size: 12.5px;
      font-family: inherit;
    }
    select:focus, input[type="text"]:focus, textarea:focus {
      outline: 2px solid #818cf8;
      border-color: #4f46e5;
    }

    .stats-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 11px;
      font-weight: 700;
    }

    .preview-wrap {
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      overflow: hidden;
    }
    .preview-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 10px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11px;
      font-weight: 700;
      color: #475569;
    }
    .preview-list {
      max-height: 250px;
      overflow-y: auto;
    }
    .preview-row {
      display: grid;
      grid-template-columns: 20px 1fr auto;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      border-bottom: 1px solid #f1f5f9;
      font-size: 12px;
    }
    .preview-row:last-child { border-bottom: none; }
    .preview-row.is-unmatched { background: #fef2f2; }
    .preview-row.is-conflict { background: #fffbeb; }
    .preview-row.is-clear { background: #fff7ed; }
    .preview-row.is-unchanged { opacity: 0.65; }

    .st-name {
      font-weight: 600;
      color: #0f172a;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .st-note {
      font-size: 10.5px;
      color: #b45309;
    }
    .st-err {
      font-size: 10.5px;
      color: #b91c1c;
      font-weight: 700;
    }
    .grade-diff {
      font-variant-numeric: tabular-nums;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
    }
    .g-old { color: #64748b; }
    .g-arrow { color: #94a3b8; margin: 0 3px; }
    .g-new { color: #4338ca; }
    .g-clear { color: #c2410c; }
    .g-same { color: #059669; }

    .btn-row {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .btn {
      border: 1px solid transparent;
      border-radius: 11px;
      padding: 8px 12px;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: background 0.12s ease, opacity 0.12s ease;
    }
    .btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .btn-primary {
      background: #4f46e5;
      color: #ffffff;
      flex: 1;
    }
    .btn-primary:hover:not(:disabled) { background: #4338ca; }
    .btn-teal {
      background: #0d9488;
      color: #ffffff;
      flex: 1;
    }
    .btn-teal:hover:not(:disabled) { background: #0f766e; }
    .comment-snippet {
      font-size: 11px;
      color: #334155;
      margin-top: 2px;
      line-height: 1.35;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .comment-prev {
      font-size: 10.5px;
      color: #92400e;
      background: #fef3c7;
      border-radius: 6px;
      padding: 3px 6px;
      margin-top: 3px;
      line-height: 1.3;
    }
    .comment-details {
      margin-top: 3px;
      font-size: 11px;
      color: #334155;
    }
    .comment-details summary {
      cursor: pointer;
      color: #0f766e;
      font-weight: 700;
      font-size: 10.5px;
      user-select: none;
    }
    .comment-full {
      margin-top: 4px;
      padding: 6px 8px;
      border-radius: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      white-space: pre-wrap;
      line-height: 1.4;
      color: #0f172a;
    }
    .target-box {
      padding: 8px 10px;
      border-radius: 11px;
      border: 1px solid #99f6e4;
      background: #f0fdfa;
      color: #134e4a;
      font-size: 11.5px;
    }
    .btn-emerald {
      background: #059669;
      color: #ffffff;
      width: 100%;
    }
    .btn-emerald:hover:not(:disabled) { background: #047857; }
    .btn-secondary {
      background: #f1f5f9;
      border-color: #cbd5e1;
      color: #1e293b;
    }
    .btn-secondary:hover:not(:disabled) { background: #e2e8f0; }
    .btn-danger-ghost {
      background: #ffffff;
      border-color: #fecaca;
      color: #b91c1c;
      padding: 6px 10px;
      font-size: 11.5px;
    }
    .btn-danger-ghost:hover:not(:disabled) { background: #fef2f2; }

    .footer {
      padding: 8px 14px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: #64748b;
      flex-shrink: 0;
    }
    .link-btn {
      background: none;
      border: none;
      color: #4f46e5;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      padding: 0;
    }
    .link-btn:hover { text-decoration: underline; }
    .empty-state {
      text-align: center;
      padding: 20px 12px;
      color: #475569;
      font-size: 12.5px;
    }
  `;
  shadow.appendChild(styleEl);

  const container = document.createElement('div');
  shadow.appendChild(container);

  function getSelectedItem(ranked) {
    const allEntries = [
      ...ranked.matching,
      ...ranked.otherClassSameSchool,
      ...ranked.otherSchool,
    ];
    if (allEntries.length === 0) {
      uiState.selectedItemKey = null;
      return null;
    }
    if (uiState.selectedItemKey) {
      const existing = allEntries.find((e) => e.item.itemKey === uiState.selectedItemKey);
      if (existing) return existing;
    }
    const preferred = ranked.matching[0] || ranked.otherClassSameSchool[0] || allEntries[0];
    uiState.selectedItemKey = preferred.item.itemKey;
    return preferred;
  }

  async function executeFill(item, educamosCol, plan, testOneOnly) {
    const checkedMap = getCheckedStateForItem(item, plan);
    let targets = plan.actions.filter(
      (a) => a.educamosRow && a.selectable !== false && checkedMap[a.studentId]
    );

    if (targets.length === 0) {
      uiState.bannerMsg = { tone: 'warn', text: 'No hay ninguna celda válida marcada para rellenar.' };
      render();
      return;
    }

    if (testOneOnly) {
      targets = [targets[0]];
    }

    uiState.isFilling = true;
    uiState.bannerMsg = null;
    uiState.lastFillReport = null;
    render();

    let okCount = 0;
    let skippedCount = 0;
    let failCount = 0;
    let aborted = false;
    let abortedReason = '';
    const syncedStudentIds = [];
    const failedNames = [];
    const verifiedTextByRow = new Map();

    try {
      const useKoBridge =
        uiState.tableSnapshot?.source === 'KO' && typeof educamosCol.globalColIdx === 'number';

      if (useKoBridge) {
        uiState.fillProgress = `Rellenando y verificando con exactitud ${targets.length} ${
          targets.length === 1 ? 'celda' : 'celdas'
        } en Educamos...`;
        const progressEl = shadow.getElementById('fill-progress-banner');
        if (progressEl) {
          progressEl.textContent = `⏳ ${uiState.fillProgress}`;
        }

        const bridgeResp = await callPageBridge(
          'FILL_COLUMN_CELLS',
          {
            globalColIdx: educamosCol.globalColIdx,
            targets: targets.map((act) => ({
              rowIndex: act.educamosRow.rowIndex,
              studentId: act.studentId,
              fullName: act.fullName,
              targetText: act.targetText,
              expectedGrade: act.targetNum,
            })),
          },
          90000
        );

        if (!bridgeResp?.ok || !Array.isArray(bridgeResp.results)) {
          throw new Error(bridgeResp?.reason || 'No se pudo escribir en Educamos');
        }

        aborted = Boolean(bridgeResp.aborted);
        abortedReason = String(bridgeResp.abortedReason || '');

        for (const r of bridgeResp.results) {
          if (typeof r.actualText === 'string') {
            verifiedTextByRow.set(r.rowIndex, r.actualText);
          }
          if (r.ok) {
            okCount += 1;
            if (r.skippedAlreadyEqual) skippedCount += 1;
            syncedStudentIds.push(r.studentId);
          } else {
            failCount += 1;
            failedNames.push(`${r.fullName} (${r.reason})`);
          }
        }
      } else {
        for (let i = 0; i < targets.length; i += 1) {
          const act = targets[i];
          uiState.fillProgress = `Rellenando ${i + 1} / ${targets.length}: ${act.fullName}`;
          const progressEl = shadow.getElementById('fill-progress-banner');
          if (progressEl) {
            progressEl.textContent = `⏳ ${uiState.fillProgress}`;
          }

          const cellInfo = act.educamosRow.cellsByBodyIdx[educamosCol.bodyColIdx];
          const res = await writeEducamosCell(
            cellInfo,
            act.targetText,
            act.targetNum,
            act.fullName,
            act.educamosRow.tr,
            educamosCol.bodyColIdx
          );

          if (typeof res.actualText === 'string') {
            verifiedTextByRow.set(act.educamosRow.rowIndex, res.actualText);
          }
          if (res.ok) {
            okCount += 1;
            syncedStudentIds.push(act.studentId);
          } else {
            failCount += 1;
            failedNames.push(`${act.fullName} (${res.reason})`);
            if (res.fatal) {
              aborted = true;
              abortedReason = res.reason || 'Error de verificación exacta';
              break;
            }
          }
          if (i + 1 < targets.length) {
            await sleep(110);
          }
        }
      }

      // Also include already-unchanged matched students when checking full-column completion
      const unchangedMatchedIds = plan.actions
        .filter((a) => a.educamosRow && a.status === 'UNCHANGED')
        .map((a) => a.studentId);

      const allSyncedIds = Array.from(new Set([...syncedStudentIds, ...unchangedMatchedIds]));
      const allStudentsSynced =
        !testOneOnly &&
        failCount === 0 &&
        !aborted &&
        plan.counts.unmatched === 0 &&
        (plan.counts.blocked || 0) === 0 &&
        item.mode === 'FULL' &&
        allSyncedIds.length === plan.actions.length;

      uiState.lastFillReport = {
        itemKey: item.itemKey,
        itemKind: 'GRADES',
        bookId: item.bookId,
        bookName: item.bookName,
        columnId: item.columnId,
        columnTitle: item.columnTitle,
        mode: item.mode,
        okCount,
        skippedCount,
        failCount,
        aborted,
        abortedReason,
        syncedStudentIds: testOneOnly ? syncedStudentIds : allSyncedIds,
        allStudentsSynced,
        isTestOnly: testOneOnly,
        failedNames,
      };

      // Update cached snapshot values strictly with real readback values from Educamos
      if (useKoBridge && uiState.tableSnapshot?.rows) {
        for (const row of uiState.tableSnapshot.rows) {
          if (verifiedTextByRow.has(row.rowIndex)) {
            row.cellsByBodyIdx[educamosCol.bodyColIdx] = {
              text: verifiedTextByRow.get(row.rowIndex),
            };
          }
        }
      } else {
        uiState.tableSnapshot = readEducamosTable();
      }
      // Reset checked map so newly identical cells uncheck automatically
      delete uiState.checkedMapByItem[item.itemKey];
    } catch (err) {
      uiState.bannerMsg = {
        tone: 'err',
        text: `Error al rellenar: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      uiState.isFilling = false;
      uiState.fillProgress = '';
      render();
    }
  }

  async function executeCommentsFill(item, commentsCol, plan, testOneOnly) {
    if (!commentsCol || commentsCol.soloLectura) {
      uiState.bannerMsg = {
        tone: 'err',
        text: 'La columna «Comentarios del profesor» no está disponible o es de solo lectura en esta página.',
      };
      render();
      return;
    }

    const checkedMap = getCheckedStateForItem(item, plan);
    let targets = plan.actions.filter(
      (a) => a.educamosRow && a.selectable && checkedMap[a.studentId]
    );

    if (targets.length === 0) {
      uiState.bannerMsg = { tone: 'warn', text: 'No hay ningún comentario marcado para rellenar.' };
      render();
      return;
    }

    if (testOneOnly) {
      targets = [targets[0]];
    }

    uiState.isFilling = true;
    uiState.bannerMsg = null;
    uiState.lastFillReport = null;
    uiState.fillProgress = testOneOnly
      ? `Probando 1º alumno: ${targets[0].fullName}...`
      : `Escribiendo y verificando ${targets.length} comentarios uno a uno...`;
    render();

    let okCount = 0;
    let skippedCount = 0;
    let failCount = 0;
    const syncedStudentIds = [];
    const failedNames = [];
    let aborted = false;
    let abortedReason = '';

    try {
      // Always ensure fresh KO context before writing comments so UUID + model identity lock is active
      if (uiState.tableSnapshot?.source !== 'KO') {
        uiState.tableSnapshot = await readEducamosTableAsync();
      }

      const bridgeResp = await callPageBridge(
        'FILL_COMMENT_CELLS',
        {
          maxCommentLength: commentsCol.maxCommentLength ?? null,
          targets: targets.map((act) => ({
            rowIndex: act.educamosRow.rowIndex,
            studentId: act.studentId,
            fullName: act.fullName,
            educamosStudentId: act.educamosStudentId || '',
            targetText: act.targetText,
          })),
        },
        180000
      );

      if (!bridgeResp?.ok || !Array.isArray(bridgeResp.results)) {
        throw new Error(bridgeResp?.reason || 'No se pudo escribir comentarios en Educamos');
      }

      aborted = Boolean(bridgeResp.aborted);
      abortedReason = String(bridgeResp.abortedReason || '');

      for (const r of bridgeResp.results) {
        if (r.ok) {
          okCount += 1;
          if (r.skippedAlreadyEqual) skippedCount += 1;
          syncedStudentIds.push(r.studentId);
        } else {
          failCount += 1;
          failedNames.push(`${r.fullName} (${r.reason})`);
        }
      }

      const unchangedMatchedIds = plan.actions
        .filter((a) => a.educamosRow && a.status === 'UNCHANGED')
        .map((a) => a.studentId);

      const allSyncedIds = Array.from(new Set([...syncedStudentIds, ...unchangedMatchedIds]));
      const allStudentsSynced =
        !testOneOnly &&
        failCount === 0 &&
        !aborted &&
        plan.counts.unmatched === 0 &&
        plan.counts.tooLong === 0 &&
        plan.counts.readOnly === 0 &&
        item.mode === 'FULL' &&
        allSyncedIds.length === plan.actions.length;

      uiState.lastFillReport = {
        itemKey: item.itemKey,
        itemKind: 'COMMENTS',
        bookId: item.bookId,
        bookName: item.bookName,
        columnId: item.columnId,
        columnTitle: item.columnTitle,
        mode: item.mode || 'FULL',
        okCount,
        skippedCount,
        failCount,
        aborted,
        abortedReason,
        syncedStudentIds: testOneOnly ? syncedStudentIds : allSyncedIds,
        allStudentsSynced,
        isTestOnly: testOneOnly,
        failedNames,
      };

      // Re-read real Educamos state in current view (ZERO slider movement)
      uiState.tableSnapshot = await readEducamosTableAsync();
      delete uiState.checkedMapByItem[item.itemKey];
    } catch (err) {
      uiState.bannerMsg = {
        tone: 'err',
        text: `Error al rellenar comentarios: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      uiState.isFilling = false;
      uiState.fillProgress = '';
      render();
    }
  }

  async function handleConfirmSync() {
    const rep = uiState.lastFillReport;
    if (!rep) return;

    const resp = await safeSendMessage({
      type: 'CONFIRM_SYNC',
      confirmation: {
        itemKey: rep.itemKey,
        itemKind: rep.itemKind || 'GRADES',
        bookId: rep.bookId,
        bookName: rep.bookName,
        columnId: rep.columnId,
        columnTitle: rep.columnTitle,
        mode: rep.mode,
        syncedStudentIds: rep.syncedStudentIds,
        allStudentsSynced: rep.allStudentsSynced,
      },
    });

    if (resp?.ok) {
      uiState.queueItems = resp.queueItems || {};
      uiState.lastFillReport = null;
      uiState.bannerMsg = {
        tone: 'ok',
        text: `Sincronizado en el Cuaderno: «${rep.columnTitle}».`,
      };
      render();
    } else {
      uiState.bannerMsg = {
        tone: 'err',
        text: `No se pudo confirmar la sincronización: ${resp?.error || 'error desconocido'}`,
      };
      render();
    }
  }

  async function handlePasteJsonImport(rawText) {
    try {
      const parsed = JSON.parse(rawText.trim());
      if (!parsed || parsed.protocol !== 'CUADERNO_EDUCAMOS_BRIDGE_V1' || !Array.isArray(parsed.items)) {
        uiState.bannerMsg = {
          tone: 'err',
          text: 'El texto del portapapeles no es un lote válido del Cuaderno.',
        };
        render();
        return false;
      }
      const resp = await safeSendMessage({
        type: 'SAVE_BATCH',
        batch: parsed,
      });
      if (resp?.ok) {
        await refreshExtensionState();
        uiState.showPasteBox = false;
        uiState.bannerMsg = {
          tone: 'ok',
          text: `Lote importado (${parsed.items.length} ${parsed.items.length === 1 ? 'columna' : 'columnas'}).`,
        };
        render();
        return true;
      }
      return false;
    } catch {
      uiState.bannerMsg = {
        tone: 'err',
        text: 'No hay un lote válido del Cuaderno en el portapapeles. Pulsa «Enviar a Educamos» primero.',
      };
      render();
      return false;
    }
  }

  async function handleOneClickClipboardImport() {
    if (navigator.clipboard?.readText) {
      try {
        const clipText = await navigator.clipboard.readText();
        if (clipText && clipText.trim().startsWith('{')) {
          const ok = await handlePasteJsonImport(clipText);
          if (ok) return;
        }
      } catch {
        // Fallback to manual paste box if clipboard read permission is denied
      }
    }
    uiState.showPasteBox = true;
    uiState.showSettings = false;
    render();
  }

  function render() {
    if (!isEvaluationPageContext()) {
      clearHeaderHighlight();
      container.innerHTML = '';
      return;
    }

    const snapshot = uiState.tableSnapshot;
    const allItems = Object.values(uiState.queueItems || {});
    const ranked = snapshot
      ? M.rankQueuedItemsForPage(allItems, pageSchool, snapshot.rows)
      : { matching: [], otherClassSameSchool: allItems.map((item) => ({ item, score: { schoolMatches: true, overlapRatio: 0, matchedRosterCount: 0, rosterCount: item.grades?.length || 0, isClassMatch: false } })), otherSchool: [] };

    if (!uiState.open) {
      clearHeaderHighlight();
      const matchCount = ranked.matching.length;
      const totalCount = allItems.length;
      const classText = snapshot ? snapshot.classLabel : pageSchool;
      const badgeText =
        matchCount > 0
          ? `${matchCount} ${matchCount === 1 ? 'lista' : 'listas'}`
          : totalCount > 0
            ? `${totalCount} en cola`
            : 'Sin cola';

      container.innerHTML = `
        <button type="button" class="pill ${matchCount > 0 ? 'has-match' : ''}" id="open-panel-btn" title="Abrir puente Cuaderno → Educamos">
          <span class="pill-dot"></span>
          <span>Cuaderno · ${escapeHtml(classText)}</span>
          <span class="pill-badge">${escapeHtml(badgeText)}</span>
        </button>
      `;
      shadow.getElementById('open-panel-btn')?.addEventListener('click', async () => {
        await refreshExtensionState();
        uiState.tableSnapshot = await readEducamosTableAsync();
        uiState.open = true;
        render();
      });
      return;
    }

    // Panel open
    const selectedEntry = getSelectedItem(ranked);
    const selectedItem = selectedEntry?.item || null;
    const selectedScore = selectedEntry?.score || null;
    const isCommentsItem = selectedItem?.itemKind === 'COMMENTS';
    const commentsCol = snapshot?.commentsColumn || null;
    const selectedCol =
      !isCommentsItem && selectedItem && snapshot
        ? getSelectedColumnForItem(selectedItem, snapshot)
        : null;

    if (!isCommentsItem && selectedCol) {
      const liveTh =
        selectedCol.thEl?.isConnected
          ? selectedCol.thEl
          : findHeaderThForColumn(selectedCol.code, selectedCol.fullTitle);
      if (liveTh) highlightHeaderColumn(liveTh);
      else clearHeaderHighlight();
    } else {
      clearHeaderHighlight();
    }

    const plan =
      selectedItem && snapshot
        ? isCommentsItem
          ? M.buildCommentsFillPlan(selectedItem, commentsCol, snapshot.rows)
          : M.buildFillPlan(selectedItem, selectedCol, snapshot.rows)
        : null;
    const checkedMap = selectedItem && plan ? getCheckedStateForItem(selectedItem, plan) : {};
    const checkedCount = plan
      ? plan.actions.filter(
          (a) => a.educamosRow && a.selectable !== false && checkedMap[a.studentId]
        ).length
      : 0;
    const gradesSafetyBlocked = Boolean(
      !isCommentsItem &&
        selectedScore &&
        (!selectedScore.schoolMatches || !selectedScore.isClassMatch)
    );
    const commentsSafetyBlocked = Boolean(
      isCommentsItem &&
        ((selectedScore && (!selectedScore.schoolMatches || !selectedScore.isClassMatch)) ||
          !commentsCol ||
          commentsCol.soloLectura)
    );
    const nonEmptyCommentCount = isCommentsItem
      ? (selectedItem.comments || []).filter((c) => (c.comment || '').trim().length > 0).length
      : 0;

    const schoolTagCls =
      pageSchool === 'Ribarroja'
        ? 'tag-riba'
        : pageSchool === 'Manises'
          ? 'tag-manises'
          : 'tag-slate';

    const activityCols = snapshot ? snapshot.columns.filter((c) => !c.isEvalColumn) : [];
    const evalCols = snapshot ? snapshot.columns.filter((c) => c.isEvalColumn) : [];

    const ignoredSummary =
      snapshot && snapshot.ignoredRows.length > 0
        ? `${snapshot.ignoredRows.length} ${
            snapshot.ignoredRows.length === 1 ? 'fila ignorada' : 'filas ignoradas'
          } (${snapshot.ignoredRows
            .map((r) => r.fullName.slice(0, 18))
            .join(', ')})`
        : '';

    const visibleActions = plan
      ? plan.actions.filter((a) => uiState.showUnchanged || a.status !== 'UNCHANGED')
      : [];

    const reportMatchesCurrent =
      uiState.lastFillReport && selectedItem && uiState.lastFillReport.itemKey === selectedItem.itemKey;

    container.innerHTML = `
      <aside class="panel" role="dialog" aria-label="Puente Cuaderno a Educamos">
        <div class="header">
          <div style="min-width:0;">
            <div class="header-title">
              <span>Cuaderno → Educamos</span>
              <span class="tag ${schoolTagCls}">${escapeHtml(pageSchool)}</span>
            </div>
            <div class="subline">
              ${
                snapshot
                  ? `<strong>${escapeHtml(snapshot.classLabel)}</strong> · ${snapshot.rows.length} alumnos · ${activityCols.length} col. editables`
                  : 'No se detectó todavía la tabla de notas. Pulsa ↻ cuando cargue.'
              }
            </div>
            ${ignoredSummary ? `<div class="subline-muted">Ignorado: ${escapeHtml(ignoredSummary)}</div>` : ''}
          </div>
          <div class="icon-actions">
            <button type="button" class="icon-btn" id="btn-refresh" title="Releer tabla de Educamos">↻</button>
            <button type="button" class="icon-btn" id="btn-paste-toggle" title="Pegar lote JSON desde portapapeles">📋</button>
            <button type="button" class="icon-btn" id="btn-settings-toggle" title="Ajustes e ignorados">⚙</button>
            <button type="button" class="icon-btn" id="btn-close" title="Minimizar panel">✕</button>
          </div>
        </div>

        <div class="body">
          ${
            uiState.bannerMsg
              ? `<div class="banner banner-${uiState.bannerMsg.tone}">${escapeHtml(uiState.bannerMsg.text)}</div>`
              : ''
          }

          ${
            uiState.showPasteBox
              ? `
                <div class="card card-soft">
                  <label class="field-label" for="paste-json-area">Pegar lote JSON del Cuaderno (respaldo)</label>
                  <textarea id="paste-json-area" rows="3" placeholder="Pega aquí el JSON copiado desde el Cuaderno..."></textarea>
                  <div class="btn-row">
                    <button type="button" class="btn btn-primary" id="btn-paste-apply">Cargar lote</button>
                    <button type="button" class="btn btn-secondary" id="btn-paste-cancel">Cancelar</button>
                  </div>
                </div>
              `
              : ''
          }

          ${
            uiState.showSettings
              ? `
                <div class="card card-soft">
                  <label class="field-label" for="ignored-prefixes-input">Prefijos de alumnos ficticios a ignorar (separados por ;)</label>
                  <input type="text" id="ignored-prefixes-input" value="${escapeHtml(uiState.ignoredPrefixes.join('; '))}" placeholder="ZZ," />
                  <div class="btn-row">
                    <button type="button" class="btn btn-primary" id="btn-save-settings">Guardar regla</button>
                    <button type="button" class="btn btn-danger-ghost" id="btn-clear-queue">Vaciar toda la cola</button>
                  </div>
                </div>
              `
              : ''
          }

          ${
            allItems.length === 0
              ? `
                <div class="empty-state">
                  <p><strong>No hay columnas en cola en este Espacio.</strong></p>
                  <p>Pulsa <strong>«Enviar a Educamos»</strong> en tu Cuaderno. Si tienes el Cuaderno en otro Espacio de Crest, tráelo en 1 clic:</p>
                  <button type="button" class="btn btn-primary" id="btn-empty-clipboard" style="margin-top:8px;">
                    📋 Traer del portapapeles (otro Espacio)
                  </button>
                </div>
              `
              : `
                ${
                  ranked.matching.length > 0
                    ? `
                      <div>
                        <label class="field-label">Listas para esta clase (${ranked.matching.length})</label>
                        <div class="tabs">
                          ${ranked.matching
                            .map(
                              ({ item }) => `
                                <button type="button" class="tab-pill ${selectedItem?.itemKey === item.itemKey ? 'active' : ''}" data-pick-item="${escapeHtml(item.itemKey)}">
                                  <span>${escapeHtml(item.columnTitle)}</span>
                                  <span class="tab-pill-sub">${
                                    item.itemKind === 'COMMENTS'
                                      ? `(${(item.comments || []).filter((c) => (c.comment || '').trim().length > 0).length} com.)`
                                      : item.mode === 'DIFF_ONLY'
                                        ? `(${item.grades.length} camb.)`
                                        : '(completa)'
                                  }</span>
                                </button>
                              `
                            )
                            .join('')}
                        </div>
                      </div>
                    `
                    : `
                      <div class="banner banner-warn">
                        Ninguna columna en cola coincide automáticamente con los alumnos de <strong>${escapeHtml(snapshot?.classLabel || 'esta tabla')}</strong> (${escapeHtml(pageSchool)}).
                      </div>
                    `
                }

                ${
                  ranked.otherClassSameSchool.length + ranked.otherSchool.length > 0
                    ? `
                      <div>
                        <button type="button" class="link-btn" id="btn-toggle-others">
                          ${uiState.showOtherClasses ? '▾' : '▸'} Otras clases en cola (${ranked.otherClassSameSchool.length + ranked.otherSchool.length})
                        </button>
                        ${
                          uiState.showOtherClasses
                            ? `
                              <div class="tabs" style="margin-top:6px;">
                                ${[...ranked.otherClassSameSchool, ...ranked.otherSchool]
                                  .map(
                                    ({ item, score }) => `
                                      <button type="button" class="tab-pill ${selectedItem?.itemKey === item.itemKey ? 'active' : ''}" data-pick-item="${escapeHtml(item.itemKey)}">
                                        <span>${escapeHtml(item.bookName)} · ${escapeHtml(item.columnTitle)}</span>
                                        <span class="tab-pill-sub">${!score.schoolMatches ? `(${escapeHtml(item.school)})` : ''}</span>
                                      </button>
                                    `
                                  )
                                  .join('')}
                              </div>
                            `
                            : ''
                        }
                      </div>
                    `
                    : ''
                }
              `
          }

          ${
            selectedItem && snapshot
              ? `
                <div class="card">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                    <div style="min-width:0;">
                      <div style="font-weight:800;font-size:13.5px;color:#0f172a;">${escapeHtml(selectedItem.columnTitle)}</div>
                      <div class="subline-muted">
                        ${escapeHtml(selectedItem.bookName)}${selectedItem.school ? ` · ${escapeHtml(selectedItem.school)}` : ''}${selectedItem.tabTitle ? ` · ${escapeHtml(selectedItem.tabTitle)}` : ''}
                      </div>
                    </div>
                    <span class="tag ${
                      isCommentsItem
                        ? selectedItem.mode === 'DIFF_ONLY'
                          ? 'tag-orange'
                          : 'tag-teal'
                        : selectedItem.mode === 'DIFF_ONLY'
                          ? 'tag-orange'
                          : 'tag-indigo'
                    }">
                      ${
                        isCommentsItem
                          ? selectedItem.mode === 'DIFF_ONLY'
                            ? `Solo cambios (${(selectedItem.comments || []).length} com.)`
                            : `Comentarios (${nonEmptyCommentCount} alum.)`
                          : selectedItem.mode === 'DIFF_ONLY'
                            ? `Solo cambios (${selectedItem.grades.length})`
                            : `Reflejo total (${selectedItem.grades.length})`
                      }
                    </span>
                  </div>

                  ${
                    selectedScore && !selectedScore.schoolMatches
                      ? `<div class="banner banner-err">⚠ Atención: esta columna es de <strong>${escapeHtml(selectedItem.school)}</strong>, pero estás en Educamos de <strong>${escapeHtml(pageSchool)}</strong>. Botones bloqueados por seguridad.</div>`
                      : ''
                  }

                  ${
                    selectedScore && selectedScore.schoolMatches && !selectedScore.isClassMatch
                      ? `<div class="banner banner-err">⚠ Los alumnos de <strong>${escapeHtml(selectedItem.bookName)}</strong> apenas coinciden con esta tabla (${selectedScore.matchedRosterCount}/${selectedScore.rosterCount}). Comprueba que estás en el curso correcto. Botones bloqueados por seguridad.</div>`
                      : ''
                  }

                  ${
                    isCommentsItem
                      ? `
                        ${
                          commentsCol && !commentsCol.soloLectura
                            ? `
                              <div class="target-box">
                                <div style="font-weight:800;">✓ Destino: ${escapeHtml(commentsCol.fullTitle || 'Comentarios del profesor')}</div>
                                <div style="font-size:10.5px;margin-top:2px;opacity:0.9;">
                                  Verificación triple por alumno (DOM + Modelo + ID) · ${
                                    commentsCol.maxCommentLength
                                      ? `Límite Educamos: ${commentsCol.maxCommentLength} car.`
                                      : 'Sin límite fijo detectado'
                                  }
                                </div>
                              </div>
                            `
                            : commentsCol && commentsCol.soloLectura
                              ? `<div class="banner banner-err">⚠ La columna «Comentarios del profesor» está en modo solo lectura en esta página de Educamos.</div>`
                              : `<div class="banner banner-err" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                                  <span>⚠ «Comentarios del profesor» no está en pantalla. Desplaza la tabla hasta la derecha y pulsa releer.</span>
                                  <button type="button" class="link-btn" id="btn-locate-comments" style="color:#991b1b;">↻ Releer pantalla</button>
                                </div>`
                        }

                        ${
                          plan
                            ? `
                              <div class="stats-row">
                                <span class="tag tag-teal">Escribir: ${plan.counts.willSet}</span>
                                ${plan.counts.willOverwrite > 0 ? `<span class="tag tag-orange">Actualizar/sobrescr.: ${plan.counts.willOverwrite}</span>` : ''}
                                ${plan.counts.willClear > 0 ? `<span class="tag tag-orange">Vaciar: ${plan.counts.willClear}</span>` : ''}
                                <span class="tag tag-emerald">Ya aplicados: ${plan.counts.unchanged}</span>
                                ${plan.counts.conflicts > 0 ? `<span class="tag tag-red">Conflictos: ${plan.counts.conflicts}</span>` : ''}
                                ${plan.counts.tooLong > 0 ? `<span class="tag tag-red">Exceden límite: ${plan.counts.tooLong}</span>` : ''}
                                ${plan.counts.unmatched > 0 ? `<span class="tag tag-red">Sin coincidencia: ${plan.counts.unmatched}</span>` : ''}
                              </div>

                              ${
                                plan.counts.unmatched > 0
                                  ? `<div class="banner banner-err">⚠ ${plan.counts.unmatched} ${plan.counts.unmatched === 1 ? 'alumno no coincide' : 'alumnos no coinciden'} por nombre exacto en Educamos (se omitirán y nunca se desplazará ninguna fila).</div>`
                                  : ''
                              }

                              ${
                                plan.counts.tooLong > 0
                                  ? `<div class="banner banner-err">⚠ ${plan.counts.tooLong} ${plan.counts.tooLong === 1 ? 'comentario supera' : 'comentarios superan'} el límite de ${plan.maxCommentLength} caracteres de Educamos y están bloqueados para evitar recortes.</div>`
                                  : ''
                              }

                              ${
                                plan.counts.conflicts > 0
                                  ? `
                                    <div class="banner banner-warn" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                                      <span>⚠ En ${plan.counts.conflicts} ${plan.counts.conflicts === 1 ? 'alumno, lo que hay en Educamos NO coincide' : 'alumnos, lo que hay en Educamos NO coincide'} con lo que había antes del cambio en el Cuaderno (desmarcados por seguridad).</span>
                                      <button type="button" class="link-btn" id="btn-check-overwrites" style="color:#92400e;">Marcar para sobrescribir</button>
                                    </div>
                                  `
                                  : plan.counts.willOverwrite > 0 && selectedItem.mode !== 'DIFF_ONLY'
                                    ? `
                                      <div class="banner banner-warn" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                                        <span>⚠ ${plan.counts.willOverwrite} ${plan.counts.willOverwrite === 1 ? 'alumno ya tiene' : 'alumnos ya tienen'} comentario distinto en Educamos (desmarcados por seguridad).</span>
                                        <button type="button" class="link-btn" id="btn-check-overwrites" style="color:#92400e;">Marcar sobrescrituras (${plan.counts.willOverwrite})</button>
                                      </div>
                                    `
                                    : ''
                              }

                              <div class="preview-wrap">
                                <div class="preview-head">
                                  <span>Vista previa (${checkedCount} seleccionados)</span>
                                  <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;">
                                    <input type="checkbox" id="toggle-unchanged" ${uiState.showUnchanged ? 'checked' : ''} style="width:auto;" />
                                    <span>Ver iguales (${plan.counts.unchanged})</span>
                                  </label>
                                </div>
                                <div class="preview-list">
                                  ${
                                    visibleActions.length === 0
                                      ? `<div class="empty-state" style="padding:14px;">✅ Todos los comentarios ya coinciden exactamente con Educamos.</div>`
                                      : visibleActions
                                          .map((act) => {
                                            const rowCls =
                                              act.status === 'UNMATCHED' ||
                                              act.status === 'AMBIGUOUS' ||
                                              act.status === 'TOO_LONG' ||
                                              act.status === 'READ_ONLY'
                                                ? 'is-unmatched'
                                                : act.status === 'WILL_OVERWRITE'
                                                  ? 'is-conflict'
                                                  : act.status === 'WILL_CLEAR'
                                                    ? 'is-clear'
                                                    : act.status === 'UNCHANGED'
                                                      ? 'is-unchanged'
                                                      : '';
                                            const isChecked = Boolean(
                                              act.educamosRow && act.selectable && checkedMap[act.studentId]
                                            );
                                            const statusTag =
                                              act.status === 'WILL_SET'
                                                ? '<span class="tag tag-teal">NUEVO</span>'
                                                : act.status === 'WILL_OVERWRITE'
                                                  ? '<span class="tag tag-orange">SOBRESCRIBIRÁ</span>'
                                                  : act.status === 'WILL_CLEAR'
                                                    ? '<span class="tag tag-orange">VACIARÍA</span>'
                                                    : act.status === 'UNCHANGED'
                                                      ? '<span class="tag tag-emerald">IGUAL ✓</span>'
                                                      : act.status === 'TOO_LONG'
                                                        ? `<span class="tag tag-red">${act.targetLength}/${act.maxCommentLength}</span>`
                                                        : act.status === 'READ_ONLY'
                                                          ? '<span class="tag tag-red">SOLO LECT.</span>'
                                                          : '<span class="tag tag-red">BLOQUEADO</span>';

                                            return `
                                              <div class="preview-row ${rowCls}" style="align-items:start;">
                                                <input
                                                  type="checkbox"
                                                  data-st-check="${escapeHtml(act.studentId)}"
                                                  ${isChecked ? 'checked' : ''}
                                                  ${!act.educamosRow || !act.selectable || uiState.isFilling ? 'disabled' : ''}
                                                  style="width:auto;margin-top:2px;"
                                                />
                                                <div style="min-width:0;">
                                                  <div class="st-name" title="${escapeHtml(act.fullName)}">${escapeHtml(act.fullName)}</div>
                                                  ${
                                                    act.educamosName
                                                      ? `<div style="font-size:10px;color:#0f766e;font-weight:600;">✓ Educamos: ${escapeHtml(act.educamosName)}</div>`
                                                      : ''
                                                  }
                                                  ${
                                                    act.status === 'UNMATCHED'
                                                      ? '<div class="st-err">No encontrado en esta tabla de Educamos</div>'
                                                      : act.status === 'AMBIGUOUS'
                                                        ? '<div class="st-err">Nombre ambiguo o duplicado en Educamos</div>'
                                                        : act.status === 'TOO_LONG'
                                                          ? `<div class="st-err">Excede límite (${act.targetLength} / ${act.maxCommentLength} car.)</div>`
                                                          : act.status === 'READ_ONLY'
                                                            ? '<div class="st-err">Celda de comentarios en solo lectura</div>'
                                                            : ''
                                                  }
                                                  ${
                                                    act.conflictWithEducamos
                                                      ? `<div class="comment-prev"><strong>⚠ Conflicto con Educamos:</strong> Cuaderno esperaba «${escapeHtml((act.previousComment || '(vacío)').slice(0, 90))}${(act.previousComment || '').length > 90 ? '…' : ''}», pero en Educamos hay «${escapeHtml((act.currentText || '(vacío)').slice(0, 90))}${(act.currentText || '').length > 90 ? '…' : ''}»</div>`
                                                      : act.status === 'WILL_OVERWRITE' && act.currentText
                                                        ? `<div class="comment-prev"><strong>Actual en Educamos:</strong> ${escapeHtml(act.currentText.slice(0, 120))}${act.currentText.length > 120 ? '…' : ''}</div>`
                                                        : ''
                                                  }
                                                  ${
                                                    act.targetText
                                                      ? `
                                                        <div class="comment-snippet">${escapeHtml(act.targetText)}</div>
                                                        <details class="comment-details">
                                                          <summary>Ver texto completo (${act.targetLength} car.)</summary>
                                                          <div class="comment-full">${escapeHtml(act.targetText)}</div>
                                                        </details>
                                                      `
                                                      : '<div class="subline-muted">(Sin comentario en Cuaderno)</div>'
                                                  }
                                                </div>
                                                <div style="text-align:right;flex-shrink:0;">
                                                  ${statusTag}
                                                </div>
                                              </div>
                                            `;
                                          })
                                          .join('')
                                  }
                                </div>
                              </div>

                              ${
                                uiState.isFilling
                                  ? `<div id="fill-progress-banner" class="banner banner-warn">⏳ ${escapeHtml(uiState.fillProgress || 'Escribiendo y verificando comentarios...')}</div>`
                                  : ''
                              }

                              <div class="btn-row">
                                <button
                                  type="button"
                                  class="btn btn-teal"
                                  id="btn-fill-all"
                                  ${uiState.isFilling || checkedCount === 0 || commentsSafetyBlocked ? 'disabled' : ''}
                                >
                                  Rellenar comentarios (${checkedCount})
                                </button>
                                <button
                                  type="button"
                                  class="btn btn-secondary"
                                  id="btn-test-one"
                                  ${uiState.isFilling || checkedCount === 0 || commentsSafetyBlocked ? 'disabled' : ''}
                                  title="Rellena y verifica únicamente el 1º alumno marcado para comprobar que todo funciona perfecto antes de rellenar la clase entera"
                                >
                                  Probar 1º alumno
                                </button>
                              </div>

                              ${
                                reportMatchesCurrent
                                  ? `
                                    <div class="banner ${uiState.lastFillReport.failCount === 0 ? 'banner-ok' : 'banner-err'}">
                                      ${
                                        uiState.lastFillReport.failCount === 0
                                          ? `✅ ${uiState.lastFillReport.okCount - (uiState.lastFillReport.skippedCount || 0)} ${(uiState.lastFillReport.okCount - (uiState.lastFillReport.skippedCount || 0)) === 1 ? 'comentario escrito y verificado' : 'comentarios escritos y verificados'}${uiState.lastFillReport.skippedCount ? ` · ${uiState.lastFillReport.skippedCount} ya estaban aplicados` : ''}. Revisa en Educamos y pulsa <strong>Guardar</strong>.`
                                          : `⚠ Detenido por seguridad (${uiState.lastFillReport.okCount} correctos, ${uiState.lastFillReport.failCount} con error): ${escapeHtml(uiState.lastFillReport.failedNames.join('; '))}`
                                      }
                                    </div>
                                    ${
                                      uiState.lastFillReport.okCount > 0 && !uiState.lastFillReport.isTestOnly && uiState.lastFillReport.failCount === 0
                                        ? `
                                          <button type="button" class="btn btn-emerald" id="btn-confirm-sync">
                                            ✓ Ya guardé en Educamos → Marcar sincronizado en Cuaderno
                                          </button>
                                        `
                                        : ''
                                    }
                                  `
                                  : ''
                              }

                              ${
                                !reportMatchesCurrent &&
                                !commentsSafetyBlocked &&
                                plan.counts.willSet === 0 &&
                                plan.counts.willOverwrite === 0 &&
                                plan.counts.willClear === 0 &&
                                plan.counts.unmatched === 0 &&
                                plan.counts.tooLong === 0
                                  ? `
                                    <button type="button" class="btn btn-emerald" id="btn-mark-already-synced">
                                      ✓ Todos los comentarios ya coinciden → Marcar sincronizado en Cuaderno
                                    </button>
                                  `
                                  : ''
                              }
                            `
                            : ''
                        }
                      `
                      : `
                  <div>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
                      <label class="field-label" for="educamos-col-select" style="margin-bottom:0;">
                        Columna en pantalla (${snapshot.columns.length})
                      </label>
                      <button type="button" class="link-btn" id="btn-reread-visible" title="Relee las columnas visibles actualmente en pantalla tras desplazarte manualmente">
                        ↻ Releer pantalla
                      </button>
                    </div>
                    <select id="educamos-col-select">
                      <option value="-1">— Selecciona la columna de Educamos —</option>
                      ${
                        activityCols.length > 0
                          ? `<optgroup label="Actividades (exacto hasta 2 decimales, sin redondeos)">
                              ${activityCols
                                .map(
                                  (c) => `
                                    <option value="${c.bodyColIdx}" ${selectedCol?.bodyColIdx === c.bodyColIdx ? 'selected' : ''}>
                                      ${escapeHtml(c.code)}${c.fullTitle && c.fullTitle !== c.code ? ` — ${escapeHtml(c.fullTitle)}` : ''}
                                    </option>
                                  `
                                )
                                .join('')}
                            </optgroup>`
                          : ''
                      }
                      ${
                        evalCols.length > 0
                          ? `<optgroup label="Evaluación (solo enteros · bloquea decimales sin redondear)">
                              ${evalCols
                                .map(
                                  (c) => `
                                    <option value="${c.bodyColIdx}" ${selectedCol?.bodyColIdx === c.bodyColIdx ? 'selected' : ''}>
                                      ${escapeHtml(c.code)} — ${escapeHtml(c.fullTitle)}
                                    </option>
                                  `
                                )
                                .join('')}
                            </optgroup>`
                          : ''
                      }
                    </select>
                  </div>

                  ${
                    plan && selectedCol
                      ? `
                        <div class="stats-row">
                          <span class="tag tag-indigo">Escribir: ${plan.counts.willSet}</span>
                          ${plan.counts.willClear > 0 ? `<span class="tag tag-orange">Vaciar: ${plan.counts.willClear}</span>` : ''}
                          <span class="tag tag-emerald">Ya aplicados: ${plan.counts.unchanged}</span>
                          ${(plan.counts.blocked || 0) > 0 ? `<span class="tag tag-red">Bloqueadas (sin redondeo): ${plan.counts.blocked}</span>` : ''}
                          ${plan.counts.unmatched > 0 ? `<span class="tag" style="background:#fee2e2;color:#991b1b;">Sin coincidencia: ${plan.counts.unmatched}</span>` : ''}
                        </div>

                        ${
                          (plan.counts.blocked || 0) > 0
                            ? `<div class="banner banner-err">⚠ ${plan.counts.blocked} ${plan.counts.blocked === 1 ? 'nota está bloqueada' : 'notas están bloqueadas'} porque NO se puede replicar exactamente en esta columna de Educamos sin redondear ni aproximar. No se aplicará ningún cambio en esas celdas.</div>`
                            : ''
                        }

                        ${
                          plan.counts.unmatched > 0
                            ? `<div class="banner banner-err">⚠ ${plan.counts.unmatched} ${plan.counts.unmatched === 1 ? 'alumno no coincide' : 'alumnos no coinciden'} por nombre exacto en Educamos (se omitirán y nunca se desplazará ninguna fila).</div>`
                            : ''
                        }

                        ${
                          plan.counts.conflicts > 0
                            ? `<div class="banner banner-warn">⚠ En ${plan.counts.conflicts} ${plan.counts.conflicts === 1 ? 'celda' : 'celdas'}, Educamos tiene un valor distinto al último guardado en el Cuaderno. Revisa antes de rellenar.</div>`
                            : ''
                        }

                        <div class="preview-wrap">
                          <div class="preview-head">
                            <span>Vista previa (${checkedCount} seleccionadas)</span>
                            <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;">
                              <input type="checkbox" id="toggle-unchanged" ${uiState.showUnchanged ? 'checked' : ''} style="width:auto;" />
                              <span>Ver iguales (${plan.counts.unchanged})</span>
                            </label>
                          </div>
                          <div class="preview-list">
                            ${
                              visibleActions.length === 0
                                ? `<div class="empty-state" style="padding:14px;">✅ Todas las notas ya coinciden exactamente con Educamos.</div>`
                                : visibleActions
                                    .map((act) => {
                                      const isBlockedStatus =
                                        act.status === 'PRECISION_BLOCKED' ||
                                        act.status === 'OUT_OF_RANGE' ||
                                        act.status === 'INVALID_GRADE';
                                      const rowCls =
                                        act.status === 'UNMATCHED' ||
                                        act.status === 'AMBIGUOUS' ||
                                        isBlockedStatus
                                          ? 'is-unmatched'
                                          : act.conflictWithEducamos
                                            ? 'is-conflict'
                                            : act.status === 'WILL_CLEAR'
                                              ? 'is-clear'
                                              : act.status === 'UNCHANGED'
                                                ? 'is-unchanged'
                                                : '';
                                      const oldDisp = act.currentText || '(vacío)';
                                      const newDisp = act.targetText || '(vacío)';
                                      const isChecked = Boolean(
                                        act.educamosRow && act.selectable !== false && checkedMap[act.studentId]
                                      );

                                      return `
                                        <div class="preview-row ${rowCls}">
                                          <input
                                            type="checkbox"
                                            data-st-check="${escapeHtml(act.studentId)}"
                                            ${isChecked ? 'checked' : ''}
                                            ${!act.educamosRow || act.selectable === false || uiState.isFilling ? 'disabled' : ''}
                                            style="width:auto;"
                                          />
                                          <div style="min-width:0;">
                                            <div class="st-name" title="${escapeHtml(act.fullName)}">${escapeHtml(act.fullName)}</div>
                                            ${
                                              act.status === 'UNMATCHED'
                                                ? '<div class="st-err">No encontrado en esta tabla de Educamos</div>'
                                                : act.status === 'AMBIGUOUS'
                                                  ? '<div class="st-err">Nombre ambiguo o duplicado en Educamos</div>'
                                                  : isBlockedStatus
                                                    ? `<div class="st-err">${escapeHtml(act.blockReason || 'Bloqueada para evitar redondeo')}</div>`
                                                    : act.conflictWithEducamos
                                                      ? `<div class="st-note">Cuaderno esperaba ${act.previousGrade === null || act.previousGrade === undefined ? '(vacío)' : M.formatExactGradeForDisplay(act.previousGrade)}</div>`
                                                      : ''
                                            }
                                          </div>
                                          <div class="grade-diff">
                                            ${
                                              isBlockedStatus
                                                ? `<span class="tag tag-red">BLOQ. (${escapeHtml(newDisp)})</span>`
                                                : act.status === 'UNCHANGED'
                                                  ? `<span class="g-same">${escapeHtml(newDisp)} ✓</span>`
                                                  : `<span class="g-old">${escapeHtml(oldDisp)}</span><span class="g-arrow">→</span><span class="${act.status === 'WILL_CLEAR' ? 'g-clear' : 'g-new'}">${escapeHtml(newDisp)}</span>`
                                            }
                                          </div>
                                        </div>
                                      `;
                                    })
                                    .join('')
                            }
                          </div>
                        </div>

                        ${
                          uiState.isFilling
                            ? `<div id="fill-progress-banner" class="banner banner-warn">⏳ ${escapeHtml(uiState.fillProgress || 'Rellenando celdas...')}</div>`
                            : ''
                        }

                        <div class="btn-row">
                          <button
                            type="button"
                            class="btn btn-primary"
                            id="btn-fill-all"
                            ${uiState.isFilling || checkedCount === 0 || gradesSafetyBlocked ? 'disabled' : ''}
                          >
                            Rellenar en Educamos (${checkedCount})
                          </button>
                          <button
                            type="button"
                            class="btn btn-secondary"
                            id="btn-test-one"
                            ${uiState.isFilling || checkedCount === 0 || gradesSafetyBlocked ? 'disabled' : ''}
                            title="Rellena únicamente el primer alumno marcado para comprobar que Educamos lo acepta exactamente sin redondeos"
                          >
                            Probar 1ª
                          </button>
                        </div>

                        ${
                          reportMatchesCurrent
                            ? `
                              <div class="banner ${uiState.lastFillReport.failCount === 0 && !uiState.lastFillReport.aborted ? 'banner-ok' : 'banner-err'}">
                                ${
                                  uiState.lastFillReport.failCount === 0 && !uiState.lastFillReport.aborted
                                    ? `✅ ${uiState.lastFillReport.okCount - (uiState.lastFillReport.skippedCount || 0)} ${(uiState.lastFillReport.okCount - (uiState.lastFillReport.skippedCount || 0)) === 1 ? 'celda rellenada y verificada con exactitud' : 'celdas rellenadas y verificadas con exactitud'}${uiState.lastFillReport.skippedCount ? ` · ${uiState.lastFillReport.skippedCount} ya estaban aplicadas` : ''}. Revisa las medias en Educamos y pulsa <strong>Guardar</strong>.`
                                    : `⚠ Detenido por seguridad (${uiState.lastFillReport.okCount} exactas, ${uiState.lastFillReport.failCount} con error): ${escapeHtml(uiState.lastFillReport.failedNames.join('; '))}`
                                }
                              </div>
                              ${
                                uiState.lastFillReport.okCount > 0 &&
                                !uiState.lastFillReport.isTestOnly &&
                                uiState.lastFillReport.failCount === 0 &&
                                !uiState.lastFillReport.aborted
                                  ? `
                                    <button type="button" class="btn btn-emerald" id="btn-confirm-sync">
                                      ✓ Ya guardé en Educamos → Marcar sincronizado en Cuaderno
                                    </button>
                                  `
                                  : ''
                              }
                            `
                            : ''
                        }

                        ${
                          !reportMatchesCurrent &&
                          !gradesSafetyBlocked &&
                          plan.counts.willSet === 0 &&
                          plan.counts.willClear === 0 &&
                          plan.counts.unmatched === 0 &&
                          (plan.counts.blocked || 0) === 0
                            ? `
                              <button type="button" class="btn btn-emerald" id="btn-mark-already-synced">
                                ✓ Todo coincide → Marcar sincronizado en Cuaderno
                              </button>
                            `
                            : ''
                        }
                      `
                      : `
                        <div class="subline-muted">
                          Selecciona arriba la columna de Educamos donde quieres volcar las notas para ver la vista previa alumno por alumno.
                        </div>
                      `
                  }
                      `
                  }

                  <div style="display:flex;justify-content:space-between;align-items:center;padding-top:2px;">
                    <button type="button" class="link-btn" id="btn-clear-highlights" style="color:#059669;">
                      Quitar resaltado de celdas
                    </button>
                    <button type="button" class="link-btn" id="btn-remove-item" style="color:#64748b;">
                      Quitar esta columna de la cola
                    </button>
                  </div>
                </div>
              `
              : ''
          }
        </div>

        <div class="footer">
          <span>Nunca pulsa Guardar por ti</span>
          <span>v1.5.1 · Ribarroja &amp; Manises</span>
        </div>
      </aside>
    `;

    // Bind events cleanly (no inline handlers)
    shadow.getElementById('btn-close')?.addEventListener('click', () => {
      uiState.open = false;
      clearHeaderHighlight();
      render();
    });

    const handleRereadVisibleScreen = async () => {
      await refreshExtensionState();
      uiState.tableSnapshot = await readEducamosTableAsync();
      uiState.bannerMsg = {
        tone: 'ok',
        text: isCommentsItem
          ? uiState.tableSnapshot?.commentsColumn
            ? 'Columna «Comentarios del profesor» detectada en pantalla y lista.'
            : 'No se ve «Comentarios del profesor» en pantalla. Desplaza la tabla hasta ella y vuelve a pulsar ↻.'
          : uiState.tableSnapshot
            ? `Leídas ${uiState.tableSnapshot.columns.length} columnas editables en pantalla.`
            : 'Tabla de Educamos releída.',
      };
      render();
    };

    shadow.getElementById('btn-refresh')?.addEventListener('click', handleRereadVisibleScreen);
    shadow.getElementById('btn-reread-visible')?.addEventListener('click', handleRereadVisibleScreen);
    shadow.getElementById('btn-locate-comments')?.addEventListener('click', handleRereadVisibleScreen);

    shadow.getElementById('btn-paste-toggle')?.addEventListener('click', async () => {
      if (uiState.showPasteBox) {
        uiState.showPasteBox = false;
        render();
        return;
      }
      await handleOneClickClipboardImport();
    });

    shadow.getElementById('btn-empty-clipboard')?.addEventListener('click', async () => {
      await handleOneClickClipboardImport();
    });

    shadow.getElementById('btn-settings-toggle')?.addEventListener('click', () => {
      uiState.showSettings = !uiState.showSettings;
      uiState.showPasteBox = false;
      render();
    });

    shadow.getElementById('btn-paste-cancel')?.addEventListener('click', () => {
      uiState.showPasteBox = false;
      render();
    });

    shadow.getElementById('btn-paste-apply')?.addEventListener('click', async () => {
      const val = shadow.getElementById('paste-json-area')?.value || '';
      await handlePasteJsonImport(val);
    });

    shadow.getElementById('btn-save-settings')?.addEventListener('click', async () => {
      const raw = shadow.getElementById('ignored-prefixes-input')?.value || '';
      const prefixes = raw
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      const resp = await safeSendMessage({
        type: 'SAVE_IGNORED_PREFIXES',
        prefixes: prefixes.length > 0 ? prefixes : ['ZZ,'],
      });
      if (resp?.ok) {
        uiState.ignoredPrefixes = resp.ignoredPrefixes;
        uiState.tableSnapshot = await readEducamosTableAsync();
        uiState.showSettings = false;
        uiState.bannerMsg = { tone: 'ok', text: 'Regla de alumnos ignorados guardada.' };
        render();
      }
    });

    shadow.getElementById('btn-clear-queue')?.addEventListener('click', async () => {
      const resp = await safeSendMessage({ type: 'CLEAR_QUEUE' });
      if (resp?.ok) {
        uiState.queueItems = {};
        uiState.selectedItemKey = null;
        uiState.lastFillReport = null;
        uiState.showSettings = false;
        uiState.bannerMsg = { tone: 'ok', text: 'Cola vaciada.' };
        render();
      }
    });

    shadow.getElementById('btn-toggle-others')?.addEventListener('click', () => {
      uiState.showOtherClasses = !uiState.showOtherClasses;
      render();
    });

    shadow.querySelectorAll('[data-pick-item]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        uiState.selectedItemKey = btn.getAttribute('data-pick-item');
        uiState.bannerMsg = null;
        render();
      });
    });

    shadow.getElementById('educamos-col-select')?.addEventListener('change', async (e) => {
      if (!selectedItem || !snapshot) return;
      const bodyIdx = Number(e.target.value);
      uiState.selectedColIdxByItem[selectedItem.itemKey] = bodyIdx;
      delete uiState.checkedMapByItem[selectedItem.itemKey];
      uiState.lastFillReport = null;

      const picked = snapshot.columns.find((c) => c.bodyColIdx === bodyIdx);
      if (picked) {
        const resp = await safeSendMessage({
          type: 'SAVE_COLUMN_MAPPING',
          mappingKey: getMappingKey(selectedItem),
          code: picked.code,
          fullTitle: picked.fullTitle,
        });
        if (resp?.ok && resp.columnMappings) {
          uiState.columnMappings = resp.columnMappings;
        }
        await focusColumnInEducamos(picked);
      } else {
        clearHeaderHighlight();
      }
      render();
    });

    shadow.getElementById('toggle-unchanged')?.addEventListener('change', (e) => {
      uiState.showUnchanged = Boolean(e.target.checked);
      render();
    });

    shadow.querySelectorAll('[data-st-check]').forEach((cb) => {
      cb.addEventListener('change', () => {
        if (!selectedItem || !plan) return;
        const stId = cb.getAttribute('data-st-check');
        const map = getCheckedStateForItem(selectedItem, plan);
        map[stId] = Boolean(cb.checked);
        render();
      });
    });

    shadow.getElementById('btn-check-overwrites')?.addEventListener('click', () => {
      if (!selectedItem || !plan) return;
      const map = getCheckedStateForItem(selectedItem, plan);
      for (const act of plan.actions) {
        if (
          (act.status === 'WILL_OVERWRITE' || act.conflictWithEducamos) &&
          act.educamosRow &&
          act.selectable
        ) {
          map[act.studentId] = true;
        }
      }
      render();
    });

    shadow.getElementById('btn-test-one')?.addEventListener('click', async () => {
      if (!selectedItem || !plan) return;
      if (isCommentsItem) {
        if (commentsSafetyBlocked || !commentsCol) return;
        await executeCommentsFill(selectedItem, commentsCol, plan, true);
        return;
      }
      if (gradesSafetyBlocked || !selectedCol) return;
      await executeFill(selectedItem, selectedCol, plan, true);
    });

    shadow.getElementById('btn-fill-all')?.addEventListener('click', async () => {
      if (!selectedItem || !plan) return;
      if (isCommentsItem) {
        if (commentsSafetyBlocked || !commentsCol) return;
        await executeCommentsFill(selectedItem, commentsCol, plan, false);
        return;
      }
      if (gradesSafetyBlocked || !selectedCol) return;
      await executeFill(selectedItem, selectedCol, plan, false);
    });

    shadow.getElementById('btn-confirm-sync')?.addEventListener('click', async () => {
      await handleConfirmSync();
    });

    shadow.getElementById('btn-mark-already-synced')?.addEventListener('click', async () => {
      if (!selectedItem || !plan) return;
      if (!isCommentsItem && (gradesSafetyBlocked || (plan.counts.blocked || 0) > 0)) return;
      const matchedIds = plan.actions
        .filter((a) => a.educamosRow && a.status === 'UNCHANGED')
        .map((a) => a.studentId);
      uiState.lastFillReport = {
        itemKey: selectedItem.itemKey,
        itemKind: isCommentsItem ? 'COMMENTS' : 'GRADES',
        bookId: selectedItem.bookId,
        bookName: selectedItem.bookName,
        columnId: selectedItem.columnId,
        columnTitle: selectedItem.columnTitle,
        mode: selectedItem.mode,
        okCount: matchedIds.length,
        failCount: 0,
        syncedStudentIds: matchedIds,
        allStudentsSynced:
          selectedItem.mode === 'FULL' &&
          plan.counts.unmatched === 0 &&
          (plan.counts.blocked || 0) === 0,
        isTestOnly: false,
        failedNames: [],
      };
      await handleConfirmSync();
    });

    shadow.getElementById('btn-clear-highlights')?.addEventListener('click', async () => {
      await callPageBridge('CLEAR_HIGHLIGHTS', {}, 1500);
      uiState.bannerMsg = { tone: 'ok', text: 'Resaltado de celdas limpiado.' };
      render();
    });

    shadow.getElementById('btn-remove-item')?.addEventListener('click', async () => {
      if (!selectedItem) return;
      const resp = await safeSendMessage({
        type: 'REMOVE_QUEUE_ITEM',
        itemKey: selectedItem.itemKey,
      });
      if (resp?.ok) {
        uiState.queueItems = resp.queueItems || {};
        uiState.selectedItemKey = null;
        uiState.lastFillReport = null;
        render();
      }
    });
  }

  // =========================================================================
  // Initialization & Live Observers
  // =========================================================================

  let rescanTimer = null;
  function scheduleTableRescan() {
    if (uiState.isFilling || uiState.isScanning) return;
    if (rescanTimer) clearTimeout(rescanTimer);
    rescanTimer = setTimeout(async () => {
      if (uiState.isFilling || uiState.isScanning) return;
      const quickDom = readEducamosTable();
      const prevClass = uiState.tableSnapshot
        ? `${uiState.tableSnapshot.classLabel}|${uiState.tableSnapshot.rows.length}`
        : '';
      const nextClass = quickDom
        ? `${quickDom.classLabel}|${quickDom.rows.length}`
        : '';

      if (!uiState.open) {
        // When panel is minimized, keep pill updated without moving Educamos's slider
        uiState.tableSnapshot = quickDom;
        if (prevClass !== nextClass) {
          uiState.checkedMapByItem = {};
          uiState.lastFillReport = null;
          render();
        }
        return;
      }

      if (prevClass !== nextClass) {
        uiState.tableSnapshot = await readEducamosTableAsync();
        uiState.checkedMapByItem = {};
        uiState.lastFillReport = null;
        render();
      }
    }, 400);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.queueItems) {
      uiState.queueItems = changes.queueItems.newValue || {};
      uiState.checkedMapByItem = {};
    }
    if (changes.columnMappings) {
      uiState.columnMappings = changes.columnMappings.newValue || {};
    }
    if (changes.ignoredPrefixes) {
      uiState.ignoredPrefixes = changes.ignoredPrefixes.newValue || ['ZZ,'];
      void (async () => {
        uiState.tableSnapshot = uiState.open
          ? await readEducamosTableAsync()
          : readEducamosTable();
        render();
      })();
      return;
    }
    render();
  });

  const observer = new MutationObserver((mutations) => {
    if (uiState.isFilling || uiState.isScanning) return;
    for (const m of mutations) {
      if (m.target === host || host.contains(m.target)) continue;
      if (m.addedNodes.length > 0 || m.removedNodes.length > 0) {
        scheduleTableRescan();
        break;
      }
    }
  });

  let lastFocusSyncAt = 0;
  function triggerFocusCloudRefresh() {
    if (uiState.isFilling || uiState.isScanning) return;
    const now = Date.now();
    if (now - lastFocusSyncAt < 2500) return;
    lastFocusSyncAt = now;
    void (async () => {
      await refreshExtensionState();
      render();
    })();
  }

  (async () => {
    await refreshExtensionState();
    uiState.tableSnapshot = readEducamosTable();
    render();
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('hashchange', scheduleTableRescan);
    window.addEventListener('focus', triggerFocusCloudRefresh);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        triggerFocusCloudRefresh();
      }
    });
  })();
})();
