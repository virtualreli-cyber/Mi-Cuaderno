/* MAIN-world bridge for Educamos (Manifest V3 world: "MAIN").
 * Accesses Educamos's live Knockout ViewModel (contenido, administradorEdicion, kendoSlider)
 * cleanly WITHOUT disturbing the page on panel open:
 *  1) READ_CURRENT_TABLE: reads currently visible editable columns & students instantaneously (zero slider movement).
 *  2) SCAN_ALL_COLUMNS: on explicit user click, sweeps kendoSlider cleanly to discover all off-screen columns.
 *  3) FOCUS_COLUMN: slides only if the chosen column is off-screen.
 *  4) FILL_COLUMN_CELLS: writes grades via Educamos's official administradorEdicion.modificarCelda()
 *     so averages, colors, and pilaModificaciones (Guardar) update cleanly and instantly.
 */

(() => {
  if (window.__CUADERNO_EDUCAMOS_PAGE_BRIDGE__) return;
  window.__CUADERNO_EDUCAMOS_PAGE_BRIDGE__ = true;

  const REQ_SOURCE = 'CUADERNO_EDUCAMOS_ISOLATED_REQ';
  const RES_SOURCE = 'CUADERNO_EDUCAMOS_MAIN_RES';
  const HIGHLIGHT_STYLE_ID = 'cuaderno-educamos-highlight-style';

  function ensureHighlightStyles() {
    if (document.getElementById(HIGHLIGHT_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = HIGHLIGHT_STYLE_ID;
    style.textContent = `
      td.cuaderno-ext-updated-cell {
        background-color: #d1fae5 !important;
        box-shadow: inset 0 0 0 2px #059669 !important;
        transition: background-color 0.15s ease;
      }
      td.cuaderno-ext-cleared-cell {
        background-color: #fef3c7 !important;
        box-shadow: inset 0 0 0 2px #d97706 !important;
        transition: background-color 0.15s ease;
      }
      td.cuaderno-ext-error-cell {
        background-color: #fee2e2 !important;
        box-shadow: inset 0 0 0 2px #dc2626 !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function clearAllCellHighlights() {
    document
      .querySelectorAll(
        'td.cuaderno-ext-updated-cell, td.cuaderno-ext-cleared-cell, td.cuaderno-ext-error-cell'
      )
      .forEach((td) => {
        td.classList.remove(
          'cuaderno-ext-updated-cell',
          'cuaderno-ext-cleared-cell',
          'cuaderno-ext-error-cell'
        );
      });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function unwrap(v) {
    return window.ko && window.ko.isObservable && window.ko.isObservable(v) ? v() : v;
  }

  function getEducamosContext() {
    if (!window.ko) return null;
    const tables = [...document.querySelectorAll('table.table')];
    const headerTable = tables.find(
      (t) =>
        t.querySelector('thead th') &&
        ([...t.querySelectorAll('thead th')].some((th) =>
          (th.innerText || '').toUpperCase().includes('NOMBRE')
        ) ||
          t.querySelector('thead th.has-tip'))
    );
    const bodyTable = tables.find(
      (t) =>
        t.querySelector('tbody tr td[id*="-alumno-"]') ||
        t.querySelector('tbody tr td.nota')
    );
    if (!headerTable || !bodyTable) return null;

    const ctx =
      window.ko.contextFor(headerTable) ||
      window.ko.contextFor(bodyTable) ||
      window.ko.contextFor(document.body);
    const root = ctx && ctx.$root;
    if (!root) return null;

    const contenido = unwrap(root.contenido);
    const admEd = unwrap(root.administradorEdicion);
    if (!contenido || !Array.isArray(contenido.cabeceras) || !Array.isArray(contenido.celdas)) {
      return null;
    }

    return { headerTable, bodyTable, root, contenido, admEd, slider: root.kendoSlider || null };
  }

  function parseNumeric(text) {
    const clean = String(text || '').trim().replace(',', '.');
    if (!clean) return null;
    const num = Number(clean);
    return Number.isFinite(num) ? num : null;
  }

  function gradesEqual(a, b, isEvalCol) {
    if (a === null && b === null) return true;
    if (a === null || b === null) return false;
    if (isEvalCol) return Math.round(a) === Math.round(b);
    return Math.round(a * 100) === Math.round(b * 100);
  }

  function getSliderState(root) {
    const estado = unwrap(root._estado) || {};
    const slider = root.kendoSlider || null;
    const totalCols = Number(unwrap(estado.tamanoColumna)) || 0;
    const visibleCols = Number(unwrap(estado.tamanoColumnaVista)) || 0;
    const currentCol =
      slider && typeof slider.value === 'function'
        ? Number(slider.value()) || 0
        : Number(unwrap(estado.columnaActual)) || 0;
    const maxSlider =
      slider && slider.options && typeof slider.options.max === 'number'
        ? slider.options.max
        : Math.max(0, totalCols - 1);
    return { slider, totalCols, visibleCols, currentCol, maxSlider };
  }

  async function moveSliderTo(root, targetVal) {
    const { slider, maxSlider } = getSliderState(root);
    if (!slider || typeof slider.value !== 'function') return false;
    const clamped = Math.max(0, Math.min(maxSlider, targetVal));
    const prevFirst = unwrap(root.contenido)?.cabeceras?.[0]?.indiceColumnaSobreTotal;
    if (Number(slider.value()) === clamped && prevFirst === clamped) return true;

    slider.value(clamped);
    if (typeof slider.trigger === 'function') {
      slider.trigger('change', { value: clamped });
    }

    // Wait cleanly for Educamos to finish updating both model & rendered table rows
    for (let i = 0; i < 35; i += 1) {
      await sleep(25);
      const contenido = unwrap(root.contenido);
      const cab0 = contenido?.cabeceras?.[0];
      const firstGlobal = cab0?.indiceColumnaSobreTotal;
      const bodyReady = document.querySelectorAll('table.table tbody tr td.nota').length > 0;
      if (bodyReady && typeof firstGlobal === 'number' && firstGlobal !== prevFirst) {
        await sleep(35);
        return true;
      }
      if (bodyReady && firstGlobal === clamped) {
        await sleep(35);
        return true;
      }
    }
    await sleep(60);
    return true;
  }

  function getVisibleDomColumnMeta(headerTable, bodyTable) {
    const headerTrs = [...headerTable.querySelectorAll('thead tr')];
    const headerTr =
      headerTrs.find((tr) => tr.querySelector('th.has-tip')) || headerTrs[headerTrs.length - 1];
    const firstBodyRow = bodyTable.querySelector('tbody tr');
    if (!headerTr || !firstBodyRow) return [];

    const meta = [];
    let bodyColIdx = 0;
    for (const th of [...headerTr.children]) {
      const span = Math.max(1, Number(th.colSpan) || 1);
      const sampleTd = firstBodyRow.children[bodyColIdx];
      if (sampleTd && sampleTd.classList.contains('nota')) {
        const isMediaOrReadOnly =
          sampleTd.classList.contains('media') || sampleTd.classList.contains('noeditable');
        meta.push({
          bodyColIdx,
          th,
          isMediaOrReadOnly,
        });
      }
      bodyColIdx += span;
    }
    return meta;
  }

  /**
   * Determines whether a column is editable using verified Educamos model + DOM flags.
   * Deliberately does NOT call admEd.puedoEditarCelda() whose internal arguments vary.
   */
  function isColumnEditableInModel(cab, sampleSubCelda, domMeta) {
    if (domMeta && domMeta.isMediaOrReadOnly) return false;
    const tipoCab = String(cab?.tipoCabecera || '').toLowerCase();
    if (tipoCab.includes('media') || tipoCab.includes('categoria')) return false;
    const codeUpper = String(unwrap(cab?.texto) || '').trim().toUpperCase();
    if (codeUpper === 'MEDIA') return false;
    if (sampleSubCelda) {
      if (sampleSubCelda.soloLectura === true) return false;
      if (sampleSubCelda.tipoSubCelda && sampleSubCelda.tipoSubCelda !== 'calificacion') {
        return false;
      }
    }
    return true;
  }

  function readStudentRows(bodyTable, contenido) {
    const bodyTrs = [...bodyTable.querySelectorAll('tbody tr')].filter(
      (tr) => tr.children.length >= 3
    );
    const titulos = Array.isArray(contenido.titulos) ? contenido.titulos : [];
    const count = Math.max(bodyTrs.length, titulos.length);
    const rows = [];

    for (let rowIndex = 0; rowIndex < count; rowIndex += 1) {
      const tr = bodyTrs[rowIndex];
      const tit = titulos[rowIndex];
      const nameTd = tr ? tr.querySelector('td[id*="-alumno-"]') || tr.children[1] : null;
      const classTd = tr ? tr.children[2] : null;

      const domName = (nameTd?.getAttribute('title') || nameTd?.innerText || '').trim();
      const domClass = (classTd?.getAttribute('title') || classTd?.innerText || '').trim();

      const sub0 = tit?.subTitulos?.[0];
      const sub1 = tit?.subTitulos?.[1];
      const modelName = String(unwrap(sub0?.nombre) || unwrap(sub0?.texto) || '').trim();
      const modelClass = String(unwrap(sub1?.nombre) || unwrap(sub1?.texto) || '').trim();

      const fullName = domName || modelName;
      const className = domClass || modelClass;
      if (!fullName) continue;

      rows.push({
        rowIndex,
        fullName,
        className,
        cellsByColKey: {}, // globalColIdx -> { text }
      });
    }

    return rows;
  }

  function captureCurrentWindow(ctx, columnsByGlobalIdx, rowsByIdx) {
    // Re-query tables in case Educamos swapped table DOM nodes after slider change
    const freshCtx = getEducamosContext() || ctx;
    const contenido = unwrap(freshCtx.root.contenido);
    const cabeceras = Array.isArray(contenido?.cabeceras) ? contenido.cabeceras : [];
    const celdas = Array.isArray(contenido?.celdas) ? contenido.celdas : [];
    const domCols = getVisibleDomColumnMeta(freshCtx.headerTable, freshCtx.bodyTable);

    cabeceras.forEach((cab, visIdx) => {
      const globalColIdx =
        typeof cab.indiceColumnaSobreTotal === 'number' ? cab.indiceColumnaSobreTotal : visIdx;
      const sampleCelda = celdas[0]?.[visIdx];
      const sampleSub = sampleCelda?.subCeldas?.[0];
      const domMeta = domCols[visIdx] || null;

      if (!isColumnEditableInModel(cab, sampleSub, domMeta)) {
        return;
      }

      if (!columnsByGlobalIdx.has(globalColIdx)) {
        const code = String(unwrap(cab.texto) || '').trim();
        const fullTitle = String(unwrap(cab.title) || code).trim();
        columnsByGlobalIdx.set(globalColIdx, {
          globalColIdx,
          code,
          fullTitle,
          tipoCabecera: String(cab.tipoCabecera || ''),
        });
      }

      for (let r = 0; r < celdas.length; r += 1) {
        const rowObj = rowsByIdx.get(r);
        if (!rowObj) continue;
        const sub = celdas[r]?.[visIdx]?.subCeldas?.[0];
        const txt = sub ? String(unwrap(sub.texto) ?? '').trim() : '';
        rowObj.cellsByColKey[globalColIdx] = { text: txt };
      }
    });
  }

  /**
   * Instant, non-intrusive read of the currently visible columns (ZERO slider movement).
   */
  function readCurrentTable() {
    const ctx = getEducamosContext();
    if (!ctx) return { ok: false, reason: 'NO_KO_CONTEXT' };

    const { totalCols, visibleCols } = getSliderState(ctx.root);
    const rows = readStudentRows(ctx.bodyTable, ctx.contenido);
    const rowsByIdx = new Map(rows.map((r) => [r.rowIndex, r]));
    const columnsByGlobalIdx = new Map();

    captureCurrentWindow(ctx, columnsByGlobalIdx, rowsByIdx);

    const columns = [...columnsByGlobalIdx.values()].sort(
      (a, b) => a.globalColIdx - b.globalColIdx
    );

    return {
      ok: true,
      scannedAll: !(totalCols > visibleCols && visibleCols > 0),
      totalColumnsInEducamos: totalCols || columns.length,
      visibleColumnsCount: visibleCols || columns.length,
      columns,
      rows,
    };
  }

  /**
   * Explicitly sweeps kendoSlider across all pages to catalog ALL columns (including off-screen)
   * and restores the user's original horizontal position.
   */
  async function scanAllColumns() {
    const ctx = getEducamosContext();
    if (!ctx) return { ok: false, reason: 'NO_KO_CONTEXT' };

    const { slider, totalCols, visibleCols, currentCol, maxSlider } = getSliderState(ctx.root);
    const rows = readStudentRows(ctx.bodyTable, ctx.contenido);
    const rowsByIdx = new Map(rows.map((r) => [r.rowIndex, r]));
    const columnsByGlobalIdx = new Map();

    captureCurrentWindow(ctx, columnsByGlobalIdx, rowsByIdx);

    if (slider && totalCols > visibleCols && visibleCols > 0) {
      const step = Math.max(1, visibleCols);
      const positions = [];
      for (let p = 0; p < totalCols; p += step) {
        const clamped = Math.min(maxSlider, p);
        if (!positions.includes(clamped)) positions.push(clamped);
      }
      const lastPos = Math.min(maxSlider, Math.max(0, totalCols - visibleCols));
      if (!positions.includes(lastPos)) positions.push(lastPos);

      for (const pos of positions) {
        if (pos === currentCol) continue;
        await moveSliderTo(ctx.root, pos);
        captureCurrentWindow(ctx, columnsByGlobalIdx, rowsByIdx);
      }

      await moveSliderTo(ctx.root, currentCol);
    }

    const columns = [...columnsByGlobalIdx.values()].sort(
      (a, b) => a.globalColIdx - b.globalColIdx
    );

    return {
      ok: true,
      scannedAll: true,
      totalColumnsInEducamos: totalCols || columns.length,
      visibleColumnsCount: visibleCols || columns.length,
      columns,
      rows,
    };
  }

  async function ensureColumnVisible(ctx, targetGlobalColIdx) {
    const findVisIdx = () => {
      const contenido = unwrap(ctx.root.contenido);
      const cabeceras = Array.isArray(contenido?.cabeceras) ? contenido.cabeceras : [];
      return cabeceras.findIndex((c, i) => {
        const g = typeof c.indiceColumnaSobreTotal === 'number' ? c.indiceColumnaSobreTotal : i;
        return g === targetGlobalColIdx;
      });
    };

    let visIdx = findVisIdx();
    if (visIdx >= 0) return visIdx;

    const { slider, visibleCols, maxSlider } = getSliderState(ctx.root);
    if (!slider) return -1;

    const desiredStart = Math.max(
      0,
      Math.min(maxSlider, targetGlobalColIdx - Math.floor(Math.max(1, visibleCols) / 3))
    );
    await moveSliderTo(ctx.root, desiredStart);
    visIdx = findVisIdx();
    if (visIdx >= 0) return visIdx;

    await moveSliderTo(ctx.root, Math.min(maxSlider, targetGlobalColIdx));
    return findVisIdx();
  }

  async function focusColumn(targetGlobalColIdx) {
    const ctx = getEducamosContext();
    if (!ctx) return { ok: false, reason: 'NO_KO_CONTEXT' };

    const visIdx = await ensureColumnVisible(ctx, targetGlobalColIdx);
    if (visIdx < 0) return { ok: false, reason: 'COLUMN_NOT_FOUND' };

    const fresh = getEducamosContext() || ctx;
    const domCols = getVisibleDomColumnMeta(fresh.headerTable, fresh.bodyTable);
    const domMeta = domCols[visIdx];
    return {
      ok: true,
      visIdx,
      bodyColIdx: domMeta ? domMeta.bodyColIdx : -1,
    };
  }

  function createNativeKeyEvent(type, key, code, keyCode) {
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
      // ignore
    }
    return ev;
  }

  function dispatchNativeClick(el) {
    if (!el) return;
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.dispatchEvent(new MouseEvent('click', opts));
  }

  /**
   * Edits a single live Educamos cell using native click to open #editor
   * and BOTH Educamos's MAIN-world jQuery + native Enter/blur/outside-click to commit cleanly.
   * Re-queries live DOM rows by (rowIndex, visIdx) on every step so Knockout row/cell
   * re-renders never leave stale detached references.
   */
  async function writeCellViaMainEditor(rowIndex, visIdx, initialBodyColIdx, targetText, isEvalCol) {
    const $ = window.jQuery || window.$ || null;

    const getLiveNodes = () => {
      const liveCtx = getEducamosContext();
      if (!liveCtx) return { tr: null, td: null, div: null, subCelda: null, bodyColIdx: initialBodyColIdx };

      const domCols = getVisibleDomColumnMeta(liveCtx.headerTable, liveCtx.bodyTable);
      const liveBodyColIdx = domCols[visIdx] ? domCols[visIdx].bodyColIdx : initialBodyColIdx;

      const trs = [...liveCtx.bodyTable.querySelectorAll('tbody tr')].filter(
        (tr) => tr.children.length >= 3
      );
      const tr = trs[rowIndex] || null;
      const td = tr ? tr.children[liveBodyColIdx] || null : null;
      const div = td ? td.querySelector('[id*="-celda-"], .elemento') || td : null;

      const contenido = unwrap(liveCtx.root?.contenido);
      const subCelda = contenido?.celdas?.[rowIndex]?.[visIdx]?.subCeldas?.[0] || null;

      return { tr, td, div, subCelda, bodyColIdx: liveBodyColIdx };
    };

    const findCellInput = () => {
      const { td, div } = getLiveNodes();
      if (!td) return null;
      const inside = div?.querySelector('input#editor, input[type="text"], input');
      if (inside) return inside;
      const tdInside = td.querySelector('input#editor, input');
      if (tdInside) return tdInside;
      const globalEd = document.querySelector('input#editor');
      if (globalEd && (td.contains(globalEd) || div?.contains(globalEd))) return globalEd;
      return null;
    };

    const initial = getLiveNodes();
    if (!initial.td || !initial.div) {
      return { ok: false, actualText: '', reason: 'Celda no encontrada en la tabla' };
    }

    // Close any stray #editor open in another cell first
    const stray = document.querySelector('input#editor');
    if (stray && !initial.td.contains(stray)) {
      if ($) {
        $(stray).trigger($.Event('keydown', { key: 'Enter', keyCode: 13, which: 13 }));
        $(stray).trigger('blur').trigger('focusout');
      }
      stray.blur();
      dispatchNativeClick(initial.tr?.querySelector('td.indice') || document.body);
      for (let i = 0; i < 15; i += 1) {
        if (!document.querySelector('input#editor')) break;
        await sleep(15);
      }
    }

    initial.div.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    // 1) Open #editor inside this cell using native MouseEvents
    let input = findCellInput();
    if (!input) {
      initial.div.focus();
      dispatchNativeClick(initial.div);
      for (let i = 0; i < 20; i += 1) {
        input = findCellInput();
        if (input) break;
        await sleep(15);
      }
    }

    if (!input) {
      const retryNodes = getLiveNodes();
      if (retryNodes.td && retryNodes.div) {
        dispatchNativeClick(retryNodes.td);
        retryNodes.div.dispatchEvent(
          new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window })
        );
      }
      for (let i = 0; i < 20; i += 1) {
        input = findCellInput();
        if (input) break;
        await sleep(15);
      }
    }

    if (!input) {
      return { ok: false, actualText: '', reason: 'No se abrió el editor (#editor) en Educamos' };
    }

    // 2) Set the value cleanly via native setter + jQuery .val()
    input.focus();
    await sleep(10);
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(input, targetText);
    } else {
      input.value = targetText;
    }

    if ($) {
      $(input).val(targetText);
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if ($) {
      $(input).trigger('input');
    }

    const waitClosed = async (ticks) => {
      for (let i = 0; i < ticks; i += 1) {
        if (!input.isConnected && !findCellInput()) return true;
        await sleep(15);
      }
      return !input.isConnected && !findCellInput();
    };

    // 3) Commit using BOTH jQuery and native Enter -> blur/focusout -> native click outside
    let closed = false;
    if ($) {
      $(input).trigger($.Event('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
      $(input).trigger($.Event('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
      $(input).trigger($.Event('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
    }
    input.dispatchEvent(createNativeKeyEvent('keydown', 'Enter', 'Enter', 13));
    input.dispatchEvent(createNativeKeyEvent('keyup', 'Enter', 'Enter', 13));
    closed = await waitClosed(10);

    if (!closed) {
      if ($) {
        $(input).trigger('change');
        $(input).trigger('blur');
        $(input).trigger('focusout');
      }
      input.blur();
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      closed = await waitClosed(12);
    }

    if (!closed) {
      const liveForBlur = getLiveNodes();
      const outside =
        liveForBlur.tr?.querySelector('td.indice') ||
        document.querySelector('table.table thead th') ||
        document.body;
      if (outside && outside !== document.body) {
        const hadTab = outside.hasAttribute('tabindex');
        if (!hadTab) outside.setAttribute('tabindex', '-1');
        outside.focus({ preventScroll: true });
        dispatchNativeClick(outside);
        if (!hadTab) outside.removeAttribute('tabindex');
      } else {
        dispatchNativeClick(document.body);
      }
      if ($) {
        $(input).trigger($.Event('keydown', { key: 'Tab', code: 'Tab', keyCode: 9, which: 9 }));
      }
      closed = await waitClosed(18);
    }

    // 4) Poll FRESH live DOM nodes + Knockout model until Educamos finishes any re-render (up to 1200ms)
    const expectedNum = parseNumeric(targetText);
    let actualText = '';
    let verified = false;
    let editorRemainedOpen = false;

    for (let tick = 0; tick < 48; tick += 1) {
      const { td, div, subCelda } = getLiveNodes();
      const stillHasInput = Boolean(
        div?.querySelector('input#editor, input') || td?.querySelector('input#editor, input')
      );
      editorRemainedOpen = stillHasInput;

      if (!stillHasInput) {
        const domTxt = (div?.innerText || div?.textContent || td?.innerText || td?.textContent || '').trim();
        const koTxt = subCelda ? String(unwrap(subCelda.texto) ?? '').trim() : '';
        actualText = domTxt || koTxt;

        if (
          gradesEqual(parseNumeric(domTxt), expectedNum, Boolean(isEvalCol)) ||
          (subCelda && gradesEqual(parseNumeric(koTxt), expectedNum, Boolean(isEvalCol)))
        ) {
          verified = true;
          break;
        }
      }
      await sleep(25);
    }

    // Small settle wait so if Knockout just replaced the <tr>, the final DOM cell is ready for highlight
    await sleep(20);
    const finalNodes = getLiveNodes();
    if (!verified) {
      const domTxt = (
        finalNodes.div?.innerText ||
        finalNodes.div?.textContent ||
        finalNodes.td?.innerText ||
        finalNodes.td?.textContent ||
        ''
      ).trim();
      const koTxt = finalNodes.subCelda
        ? String(unwrap(finalNodes.subCelda.texto) ?? '').trim()
        : '';
      actualText = domTxt || koTxt;
    }

    ensureHighlightStyles();
    if (finalNodes.td) {
      finalNodes.td.classList.remove(
        'cuaderno-ext-updated-cell',
        'cuaderno-ext-cleared-cell',
        'cuaderno-ext-error-cell'
      );
      if (verified) {
        finalNodes.td.classList.add(
          expectedNum === null ? 'cuaderno-ext-cleared-cell' : 'cuaderno-ext-updated-cell'
        );
      } else {
        finalNodes.td.classList.add('cuaderno-ext-error-cell');
      }
    }

    if (!verified) {
      return {
        ok: false,
        actualText,
        reason: editorRemainedOpen
          ? `El editor (#editor) no se cerró (valor escrito: «${targetText || '(vacío)'}»)`
          : `Esperado «${targetText || '(vacío)'}», quedó «${actualText || '(vacío)'}»`,
      };
    }

    return { ok: true, actualText };
  }

  async function fillColumnCells({ globalColIdx, isEvalCol, targets }) {
    const ctx = getEducamosContext();
    if (!ctx) return { ok: false, reason: 'NO_KO_CONTEXT' };

    const visIdx = await ensureColumnVisible(ctx, globalColIdx);
    if (visIdx < 0) {
      return { ok: false, reason: 'No se pudo posicionar Educamos en la columna elegida' };
    }

    const freshCtx = getEducamosContext() || ctx;
    const domCols = getVisibleDomColumnMeta(freshCtx.headerTable, freshCtx.bodyTable);
    const domMeta = domCols[visIdx];
    if (!domMeta) {
      return { ok: false, reason: 'No se encontró la columna visible en la tabla de Educamos' };
    }

    ensureHighlightStyles();
    const results = [];

    for (const target of targets || []) {
      const { rowIndex, studentId, fullName, targetText } = target;
      const res = await writeCellViaMainEditor(
        rowIndex,
        visIdx,
        domMeta.bodyColIdx,
        targetText,
        isEvalCol
      );
      results.push({
        rowIndex,
        studentId,
        fullName,
        ok: res.ok,
        actualText: res.actualText,
        reason: res.reason,
      });
    }

    // Re-apply highlights across all freshly rendered cells at the end so a row re-render
    // on student N+1 never strips the green highlight from student N
    const postCtx = getEducamosContext();
    if (postCtx) {
      const postDomCols = getVisibleDomColumnMeta(postCtx.headerTable, postCtx.bodyTable);
      const postCol = postDomCols[visIdx];
      const postTrs = [...postCtx.bodyTable.querySelectorAll('tbody tr')].filter(
        (tr) => tr.children.length >= 3
      );
      if (postCol) {
        const targetByRow = new Map((targets || []).map((t) => [t.rowIndex, t.targetText]));
        for (const r of results) {
          const td = postTrs[r.rowIndex]?.children?.[postCol.bodyColIdx];
          if (!td) continue;
          td.classList.remove(
            'cuaderno-ext-updated-cell',
            'cuaderno-ext-cleared-cell',
            'cuaderno-ext-error-cell'
          );
          if (r.ok) {
            const isEmpty = parseNumeric(targetByRow.get(r.rowIndex)) === null;
            td.classList.add(isEmpty ? 'cuaderno-ext-cleared-cell' : 'cuaderno-ext-updated-cell');
          } else {
            td.classList.add('cuaderno-ext-error-cell');
          }
        }
      }
    }

    return {
      ok: true,
      visIdx,
      bodyColIdx: domMeta.bodyColIdx,
      results,
    };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.source !== REQ_SOURCE) return;

    const { requestId, action, payload } = data;
    (async () => {
      let response;
      try {
        if (action === 'PING') {
          response = { ok: true, hasKoContext: Boolean(getEducamosContext()) };
        } else if (action === 'READ_CURRENT_TABLE') {
          response = readCurrentTable();
        } else if (action === 'SCAN_ALL_COLUMNS') {
          response = await scanAllColumns();
        } else if (action === 'FOCUS_COLUMN') {
          response = await focusColumn(payload?.globalColIdx);
        } else if (action === 'FILL_COLUMN_CELLS') {
          response = await fillColumnCells(payload || {});
        } else if (action === 'CLEAR_HIGHLIGHTS') {
          clearAllCellHighlights();
          response = { ok: true };
        } else {
          response = { ok: false, reason: `Unknown action: ${action}` };
        }
      } catch (err) {
        response = {
          ok: false,
          reason: err instanceof Error ? err.message : String(err),
        };
      }

      window.postMessage(
        {
          source: RES_SOURCE,
          requestId,
          response,
        },
        window.location.origin
      );
    })();
  });
})();
