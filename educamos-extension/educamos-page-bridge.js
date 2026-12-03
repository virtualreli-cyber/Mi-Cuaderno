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

  async function fillColumnCells({ globalColIdx, isEvalCol, targets }) {
    const ctx = getEducamosContext();
    if (!ctx) return { ok: false, reason: 'NO_KO_CONTEXT' };
    if (!ctx.admEd || typeof ctx.admEd.modificarCelda !== 'function') {
      return { ok: false, reason: 'NO_MODIFICAR_CELDA' };
    }

    const visIdx = await ensureColumnVisible(ctx, globalColIdx);
    if (visIdx < 0) {
      return { ok: false, reason: 'No se pudo posicionar Educamos en la columna elegida' };
    }

    const freshCtx = getEducamosContext() || ctx;
    const contenido = unwrap(freshCtx.root.contenido);
    const celdas = Array.isArray(contenido?.celdas) ? contenido.celdas : [];
    const results = [];

    for (const target of targets || []) {
      const { rowIndex, studentId, fullName, targetText } = target;
      const celda = celdas[rowIndex]?.[visIdx];
      const subCelda = celda?.subCeldas?.[0];

      if (!celda || !subCelda) {
        results.push({
          rowIndex,
          studentId,
          fullName,
          ok: false,
          actualText: '',
          reason: 'Celda no encontrada en el modelo de Educamos',
        });
        continue;
      }

      if (subCelda.soloLectura === true) {
        results.push({
          rowIndex,
          studentId,
          fullName,
          ok: false,
          actualText: String(unwrap(subCelda.texto) ?? ''),
          reason: 'Celda marcada como solo lectura en Educamos',
        });
        continue;
      }

      const hadProp0 = Object.prototype.hasOwnProperty.call(celda, 0);
      const prevProp0 = celda[0];
      let modRes = null;

      try {
        celda[0] = targetText;
        modRes = freshCtx.admEd.modificarCelda(celda, 0);
      } catch (err) {
        results.push({
          rowIndex,
          studentId,
          fullName,
          ok: false,
          actualText: String(unwrap(subCelda.texto) ?? ''),
          reason: err instanceof Error ? err.message : String(err),
        });
        if (hadProp0) celda[0] = prevProp0;
        else delete celda[0];
        continue;
      }

      if (hadProp0) celda[0] = prevProp0;
      else delete celda[0];

      const actualText = String(unwrap(subCelda.texto) ?? '').trim();
      const verified = gradesEqual(
        parseNumeric(actualText),
        parseNumeric(targetText),
        Boolean(isEvalCol)
      );

      if (modRes && modRes.seHaModificado === false) {
        results.push({
          rowIndex,
          studentId,
          fullName,
          ok: false,
          actualText,
          reason: modRes.mensajeError || 'Educamos rechazó el valor',
        });
      } else if (!verified) {
        results.push({
          rowIndex,
          studentId,
          fullName,
          ok: false,
          actualText,
          reason: `Esperado «${targetText || '(vacío)'}», quedó «${actualText || '(vacío)'}»`,
        });
      } else {
        results.push({
          rowIndex,
          studentId,
          fullName,
          ok: true,
          actualText,
        });
      }
    }

    // Notify Knockout / dirty flags so Educamos repaints cells, colors & averages
    try {
      if (window.ko && window.ko.isObservable && window.ko.isObservable(freshCtx.root.contenido)) {
        if (typeof freshCtx.root.contenido.valueHasMutated === 'function') {
          freshCtx.root.contenido.valueHasMutated();
        }
      }
      if (window.ko && window.ko.isObservable && window.ko.isObservable(freshCtx.root.seHaModificado)) {
        freshCtx.root.seHaModificado(true);
      }
      if (window.ko && window.ko.isObservable && window.ko.isObservable(freshCtx.root.modificado)) {
        freshCtx.root.modificado(true);
      }
    } catch {
      // ignore optional observable hooks
    }

    await sleep(40);

    // Verify visual DOM repaint; if Knockout didn't repaint the cell text automatically,
    // trigger a clean refresh on the same slider position
    const postCtx = getEducamosContext() || freshCtx;
    const domCols = getVisibleDomColumnMeta(postCtx.headerTable, postCtx.bodyTable);
    const domMeta = domCols[visIdx];
    if (domMeta && results.length > 0) {
      const sampleRes = results.find((r) => r.ok);
      if (sampleRes) {
        const bodyTrs = [...postCtx.bodyTable.querySelectorAll('tbody tr')];
        const sampleTd = bodyTrs[sampleRes.rowIndex]?.children?.[domMeta.bodyColIdx];
        const sampleDiv = sampleTd?.querySelector('[id*="-celda-"], .elemento') || sampleTd;
        const domTxt = (sampleDiv?.innerText || '').trim();
        if (!gradesEqual(parseNumeric(domTxt), parseNumeric(sampleRes.actualText), Boolean(isEvalCol))) {
          const { slider, currentCol } = getSliderState(postCtx.root);
          if (slider && typeof slider.trigger === 'function') {
            slider.trigger('change', { value: currentCol });
            await sleep(60);
          }
        }
      }
    }

    // Highlight every modified cell in the live DOM (green = verified OK, red = error)
    const finalCtx = getEducamosContext() || postCtx;
    const freshDomCols = getVisibleDomColumnMeta(finalCtx.headerTable, finalCtx.bodyTable);
    const freshDomMeta = freshDomCols[visIdx];
    if (freshDomMeta) {
      const bodyTrs = [...finalCtx.bodyTable.querySelectorAll('tbody tr')];
      await new Promise((resolve) =>
        requestAnimationFrame(() => {
          for (const r of results) {
            const td = bodyTrs[r.rowIndex]?.children?.[freshDomMeta.bodyColIdx];
            if (!td) continue;
            if (r.ok) {
              td.style.outline = '2px solid #10b981';
              td.style.outlineOffset = '-2px';
              td.style.backgroundColor = 'rgba(16, 185, 129, 0.14)';
            } else {
              td.style.outline = '2px solid #ef4444';
              td.style.outlineOffset = '-2px';
              td.style.backgroundColor = 'rgba(239, 68, 68, 0.16)';
            }
          }
          resolve();
        })
      );
    }

    return {
      ok: true,
      visIdx,
      bodyColIdx: freshDomMeta ? freshDomMeta.bodyColIdx : -1,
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
