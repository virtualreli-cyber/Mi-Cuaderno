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

  function normalizeName(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9,]+/g, ' ')
      .replace(/\s*,\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeNameTokens(str) {
    return normalizeName(str)
      .replace(/,/g, ' ')
      .split(' ')
      .filter(Boolean)
      .sort()
      .join(' ');
  }

  function namesMatchStrictly(a, b) {
    const na = normalizeName(a);
    const nb = normalizeName(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const ta = normalizeNameTokens(a);
    const tb = normalizeNameTokens(b);
    return Boolean(ta && ta === tb);
  }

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

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findCommentsColumnIndex(contenido) {
    const cabeceras = Array.isArray(contenido?.cabeceras) ? contenido.cabeceras : [];
    const byTipo = cabeceras.findIndex(
      (c) => String(c?.tipoCabecera || '').toLowerCase() === 'prismaticos'
    );
    if (byTipo >= 0) return byTipo;

    const firstRowCeldas = Array.isArray(contenido?.celdas?.[0]) ? contenido.celdas[0] : [];
    const bySub = firstRowCeldas.findIndex(
      (cel) => String(cel?.subCeldas?.[0]?.tipoSubCelda || '') === 'observacionesProfesor'
    );
    if (bySub >= 0) return bySub;

    return cabeceras.findIndex((c) => {
      const txt = normalizeName(unwrap(c?.texto) || unwrap(c?.title) || '');
      return txt.includes('COMENTARIOS DEL PROFESOR') || txt === 'OBSERVACIONES';
    });
  }

  function findCommentsTdInRow(tr) {
    if (!tr) return null;
    for (const td of [...tr.children]) {
      // IMPORTANT: NEVER match `.elemento.comentarios` alone — grade cells in Educamos ALSO carry that class!
      // Only the real "Comentarios del profesor" column has `-prismaticos-`, `-editar-`, `span.comentario`, or `.glyph_observaciones`.
      if (
        td.querySelector(
          'span[id*="-prismaticos-"], span[id*="-editar-"], span.comentario, .glyph_observaciones'
        )
      ) {
        return td;
      }
    }
    return null;
  }

  function readLiveCommentFromCell(subCelda, td) {
    const alumno = subCelda?.alumno || null;
    const nuevo =
      alumno && 'nuevoObservacionesProfesor' in alumno
        ? unwrap(alumno.nuevoObservacionesProfesor)
        : undefined;
    const obsTexto =
      alumno && '_observacionesTexto' in alumno ? unwrap(alumno._observacionesTexto) : undefined;
    const saved =
      alumno && 'observacionesProfesor' in alumno
        ? unwrap(alumno.observacionesProfesor)
        : undefined;
    const subTxt = subCelda && 'texto' in subCelda ? unwrap(subCelda.texto) : undefined;

    const commentSpan = td?.querySelector('span[id*="-editar-"], span.comentario') || null;
    const domTitle = (commentSpan?.getAttribute('title') || '').trim();
    const domText = (commentSpan?.innerText || commentSpan?.textContent || '').trim();

    // Determine effective current text (prefer modified model fields, then saved, then DOM title)
    let text = '';
    const modelCandidates = [nuevo, obsTexto, saved, subTxt];
    let hasExplicitEmptyNuevo = typeof nuevo === 'string' && nuevo.trim() === '' && nuevo !== null;

    if (typeof nuevo === 'string' && nuevo.trim().length > 0) {
      text = nuevo.trim();
    } else if (typeof obsTexto === 'string' && obsTexto.trim().length > 0) {
      text = obsTexto.trim();
    } else if (!hasExplicitEmptyNuevo && typeof saved === 'string' && saved.trim().length > 0) {
      text = saved.trim();
    } else if (!hasExplicitEmptyNuevo && typeof subTxt === 'string' && subTxt.trim().length > 0) {
      text = subTxt.trim();
    } else if (domTitle.length > 0) {
      text = domTitle;
    } else if (domText.length > 0) {
      text = domText;
    }

    const permiso =
      alumno && 'permisoObservacionesProfesor' in alumno
        ? unwrap(alumno.permisoObservacionesProfesor)
        : undefined;
    const limiteRaw =
      alumno && 'limiteObservaciones' in alumno ? unwrap(alumno.limiteObservaciones) : undefined;
    const limiteNum = Number(limiteRaw);
    const maxCommentLength =
      Number.isFinite(limiteNum) && limiteNum > 0 ? Math.floor(limiteNum) : null;

    // Educamos exposes `subCelda.soloLectura` as the canonical boolean flag.
    // `permisoObservacionesProfesor` can be boolean `true` or numeric `1`/`2` when editable
    // (Note: `Number(true)` is `1`, so NEVER use `< 2` — only treat explicit `false` or `0` as denied).
    const explicitDenied = permiso === false || permiso === 0 || permiso === '0';
    const soloLectura = unwrap(subCelda?.soloLectura) === true || explicitDenied;

    const educamosStudentId = alumno?.id ? String(alumno.id) : '';
    const alumnoModelName = String(
      unwrap(alumno?.nombreCompleto) || unwrap(alumno?.nombre) || ''
    ).trim();

    return {
      text,
      domTitle,
      domText,
      modelValues: modelCandidates
        .filter((v) => typeof v === 'string')
        .map((v) => v.trim()),
      educamosStudentId,
      alumnoModelName,
      soloLectura,
      maxCommentLength,
    };
  }

  function captureCommentsMetadata(ctx, rowsByIdx) {
    const freshCtx = getEducamosContext() || ctx;
    const contenido = unwrap(freshCtx.root.contenido);
    const obsColIdx = findCommentsColumnIndex(contenido);
    if (obsColIdx < 0) return null;

    const cab = contenido?.cabeceras?.[obsColIdx];
    const celdas = Array.isArray(contenido?.celdas) ? contenido.celdas : [];
    const bodyTrs = [...freshCtx.bodyTable.querySelectorAll('tbody tr')].filter(
      (tr) => tr.children.length >= 3
    );

    const rootHasPermiteObs =
      freshCtx.root && 'permiteEditarObservaciones' in freshCtx.root;
    const rootPermiteObsVal = rootHasPermiteObs
      ? unwrap(freshCtx.root.permiteEditarObservaciones)
      : true;
    const rootHasPermiteNotas =
      freshCtx.root && 'permiteEditarPuestaNotas' in freshCtx.root;
    const rootPermiteNotasVal = rootHasPermiteNotas
      ? unwrap(freshCtx.root.permiteEditarPuestaNotas)
      : true;
    // Only consider root read-only if BOTH obs and notas editing are explicitly false
    const rootExplicitlyBlocked =
      rootHasPermiteObs && rootPermiteObsVal === false &&
      (!rootHasPermiteNotas || rootPermiteNotasVal === false);

    let detectedMaxLen = null;
    let anyEditable = false;

    for (let r = 0; r < Math.max(celdas.length, bodyTrs.length); r += 1) {
      const rowObj = rowsByIdx.get(r);
      const sub = celdas[r]?.[obsColIdx]?.subCeldas?.[0] || null;
      const td = findCommentsTdInRow(bodyTrs[r]);
      const info = readLiveCommentFromCell(sub, td);

      if (info.maxCommentLength && (!detectedMaxLen || info.maxCommentLength < detectedMaxLen)) {
        detectedMaxLen = info.maxCommentLength;
      }
      if (!info.soloLectura) {
        anyEditable = true;
      }

      if (rowObj) {
        rowObj.currentComment = info.text;
        rowObj.educamosStudentId = info.educamosStudentId;
        rowObj.alumnoModelName = info.alumnoModelName;
        rowObj.commentReadOnly = rootExplicitlyBlocked || info.soloLectura;
      }
    }

    const code = String(unwrap(cab?.texto) || 'Comentarios del profesor').trim();
    const fullTitle = String(unwrap(cab?.title) || code).trim();

    return {
      obsColIdx,
      code,
      fullTitle,
      soloLectura: rootExplicitlyBlocked || !anyEditable,
      maxCommentLength: detectedMaxLen,
    };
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
    const commentsColumn = captureCommentsMetadata(ctx, rowsByIdx);

    const columns = [...columnsByGlobalIdx.values()].sort(
      (a, b) => a.globalColIdx - b.globalColIdx
    );

    return {
      ok: true,
      scannedAll: !(totalCols > visibleCols && visibleCols > 0),
      totalColumnsInEducamos: totalCols || columns.length,
      visibleColumnsCount: visibleCols || columns.length,
      columns,
      commentsColumn,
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
    let commentsColumn = captureCommentsMetadata(ctx, rowsByIdx);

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
        if (!commentsColumn) {
          commentsColumn = captureCommentsMetadata(ctx, rowsByIdx);
        }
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
      commentsColumn,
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

  async function ensureCommentsColumnVisible(ctx) {
    const isVisibleNow = () => {
      const live = getEducamosContext() || ctx;
      const contenido = unwrap(live.root.contenido);
      const obsColIdx = findCommentsColumnIndex(contenido);
      if (obsColIdx < 0) return { ok: false, obsColIdx: -1, ctx: live };
      const firstTr = [...live.bodyTable.querySelectorAll('tbody tr')].find(
        (tr) => tr.children.length >= 3
      );
      const hasTd = Boolean(findCommentsTdInRow(firstTr));
      return { ok: hasTd, obsColIdx, ctx: live };
    };

    let state = isVisibleNow();
    if (state.ok) return state;

    const { slider, maxSlider } = getSliderState(ctx.root);
    if (slider && maxSlider > 0) {
      await moveSliderTo(ctx.root, maxSlider);
      for (let i = 0; i < 25; i += 1) {
        state = isVisibleNow();
        if (state.ok) return state;
        await sleep(30);
      }
    }

    return isVisibleNow();
  }

  /**
   * Slides to the far right (if needed) so "Comentarios del profesor" is rendered in the DOM,
   * then returns the full table + live comments metadata & student UUIDs.
   */
  async function readCommentsTable() {
    const ctx = getEducamosContext();
    if (!ctx) return { ok: false, reason: 'NO_KO_CONTEXT' };

    await ensureCommentsColumnVisible(ctx);
    return readCurrentTable();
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

    const expectedNum = parseNumeric(targetText);

    // Already-applied guard: if Educamos ALREADY holds the exact target grade (or is already empty), skip cleanly!
    const preDomTxt = (
      initial.div?.innerText ||
      initial.div?.textContent ||
      initial.td?.innerText ||
      initial.td?.textContent ||
      ''
    ).trim();
    const preKoTxt = initial.subCelda ? String(unwrap(initial.subCelda.texto) ?? '').trim() : '';
    const alreadyMatchesDom = gradesEqual(parseNumeric(preDomTxt), expectedNum, Boolean(isEvalCol));
    const alreadyMatchesKo =
      !initial.subCelda || gradesEqual(parseNumeric(preKoTxt), expectedNum, Boolean(isEvalCol));
    if (alreadyMatchesDom && alreadyMatchesKo) {
      ensureHighlightStyles();
      initial.td.classList.remove(
        'cuaderno-ext-updated-cell',
        'cuaderno-ext-cleared-cell',
        'cuaderno-ext-error-cell'
      );
      initial.td.classList.add(
        expectedNum === null ? 'cuaderno-ext-cleared-cell' : 'cuaderno-ext-updated-cell'
      );
      return { ok: true, skippedAlreadyEqual: true, actualText: preDomTxt || preKoTxt };
    }

    const performSingleEditAttempt = async (commitMode) => {
      // Close any stray #editor open in another cell first
      const liveStart = getLiveNodes();
      if (!liveStart.td || !liveStart.div) {
        return { ok: false, actualText: '', editorRemainedOpen: false, reason: 'Celda no encontrada en la tabla' };
      }

      const stray = document.querySelector('input#editor');
      if (stray && !liveStart.td.contains(stray)) {
        if ($) {
          $(stray).trigger($.Event('keydown', { key: 'Enter', keyCode: 13, which: 13 }));
          $(stray).trigger('blur').trigger('focusout');
        }
        stray.blur();
        dispatchNativeClick(liveStart.tr?.querySelector('td.indice') || document.body);
        for (let i = 0; i < 15; i += 1) {
          if (!document.querySelector('input#editor')) break;
          await sleep(15);
        }
      }

      liveStart.div.scrollIntoView({ block: 'nearest', inline: 'nearest' });

      // 1) Open #editor inside this cell using native MouseEvents
      let input = findCellInput();
      if (!input) {
        liveStart.div.focus();
        dispatchNativeClick(liveStart.div);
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
        return { ok: false, actualText: '', editorRemainedOpen: false, reason: 'No se abrió el editor (#editor) en Educamos' };
      }

      // 2) Set or clear the value cleanly
      input.focus();
      await sleep(10);
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;

      if (expectedNum === null) {
        // Dedicated blank-cell clear path: select all + Backspace/Delete + execCommand('delete') + empty setter + Kendo null
        try {
          input.select();
        } catch {
          // ignore
        }
        if ($) {
          $(input).trigger($.Event('keydown', { key: 'Backspace', code: 'Backspace', keyCode: 8, which: 8 }));
          $(input).trigger($.Event('keydown', { key: 'Delete', code: 'Delete', keyCode: 46, which: 46 }));
        }
        input.dispatchEvent(createNativeKeyEvent('keydown', 'Backspace', 'Backspace', 8));
        try {
          document.execCommand('delete');
        } catch {
          // ignore if deprecated/unavailable
        }
        if (nativeSetter) {
          nativeSetter.call(input, '');
        } else {
          input.value = '';
        }
        if ($) {
          $(input).val('');
          const kendoNum = $(input).data('kendoNumericTextBox');
          if (kendoNum && typeof kendoNum.value === 'function') {
            kendoNum.value(null);
            kendoNum.trigger?.('change');
          }
        }
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(createNativeKeyEvent('keyup', 'Backspace', 'Backspace', 8));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        if ($) {
          $(input).trigger('input').trigger('change');
        }
      } else {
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
      }

      const waitClosed = async (ticks) => {
        for (let i = 0; i < ticks; i += 1) {
          if (!input.isConnected && !findCellInput()) return true;
          await sleep(15);
        }
        return !input.isConnected && !findCellInput();
      };

      // 3) Commit
      let closed = false;
      if (commitMode !== 'BLUR_ONLY') {
        if ($) {
          $(input).trigger($.Event('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
          $(input).trigger($.Event('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
          $(input).trigger($.Event('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
        }
        input.dispatchEvent(createNativeKeyEvent('keydown', 'Enter', 'Enter', 13));
        input.dispatchEvent(createNativeKeyEvent('keyup', 'Enter', 'Enter', 13));
        closed = await waitClosed(10);
      }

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

      // 4) Poll FRESH live DOM nodes + Knockout model until Educamos finishes any re-render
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

          if (expectedNum === null) {
            // For clearing a cell to empty, require visible DOM text to be genuinely empty (null)
            if (parseNumeric(domTxt) === null) {
              verified = true;
              break;
            }
          } else if (
            gradesEqual(parseNumeric(domTxt), expectedNum, Boolean(isEvalCol)) ||
            (subCelda && gradesEqual(parseNumeric(koTxt), expectedNum, Boolean(isEvalCol)))
          ) {
            verified = true;
            break;
          }
        }
        await sleep(25);
      }

      return { ok: verified, actualText, editorRemainedOpen };
    };

    let attemptRes = await performSingleEditAttempt('ENTER_THEN_BLUR');

    // If clearing to empty failed on Enter-first, retry with pure blur commit AND direct Delete key on focused cell
    if (!attemptRes.ok && expectedNum === null) {
      await sleep(40);
      attemptRes = await performSingleEditAttempt('BLUR_ONLY');
    }
    if (!attemptRes.ok && expectedNum === null) {
      const liveForDel = getLiveNodes();
      if (liveForDel.div) {
        liveForDel.div.focus();
        if ($) {
          $(liveForDel.div).trigger($.Event('keydown', { key: 'Delete', code: 'Delete', keyCode: 46, which: 46 }));
          $(liveForDel.div).trigger($.Event('keyup', { key: 'Delete', code: 'Delete', keyCode: 46, which: 46 }));
          $(liveForDel.div).trigger($.Event('keydown', { key: 'Backspace', code: 'Backspace', keyCode: 8, which: 8 }));
        }
        liveForDel.div.dispatchEvent(createNativeKeyEvent('keydown', 'Delete', 'Delete', 46));
        liveForDel.div.dispatchEvent(createNativeKeyEvent('keyup', 'Delete', 'Delete', 46));
        for (let tick = 0; tick < 25; tick += 1) {
          await sleep(25);
          const check = getLiveNodes();
          const domTxt = (check.div?.innerText || check.td?.innerText || '').trim();
          if (parseNumeric(domTxt) === null) {
            attemptRes = { ok: true, actualText: '', editorRemainedOpen: false };
            break;
          }
        }
      }
    }

    const verified = attemptRes.ok;
    let actualText = attemptRes.actualText;
    const editorRemainedOpen = attemptRes.editorRemainedOpen;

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
        skippedAlreadyEqual: Boolean(res.skippedAlreadyEqual),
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

  function findModalContainerForTextarea(textarea) {
    if (!textarea) return null;
    const explicit = textarea.closest(
      '.k-window, .ui-dialog, .modal, [role="dialog"], .popup, .ventana, .dialog, .k-widget.k-window'
    );
    if (explicit && explicit !== document.body && explicit !== document.documentElement) {
      return explicit;
    }
    let cur = textarea.parentElement;
    for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
      const btns = cur.querySelectorAll('button, input[type="button"], input[type="submit"], a.button, a.btn');
      if (btns.length > 0) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return textarea.parentElement || null;
  }

  function isMainPageGuardarButton(el) {
    if (!el) return false;
    const db = String(el.getAttribute('data-bind') || '');
    if (db.includes('enviarModificaciones')) return true;
    return false;
  }

  function getButtonLabel(el) {
    return String(el.value || el.innerText || el.textContent || el.getAttribute('title') || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function findModalButtons(modalContainer) {
    if (!modalContainer) return { acceptBtn: null, cancelBtn: null, allLabels: [] };

    // Exact verified Educamos jQuery UI dialog Accept button
    const exactAccept = modalContainer.querySelector('button#btnAceptarObservaciones, #btnAceptarObservaciones');

    const candidates = [
      ...modalContainer.querySelectorAll(
        'button, input[type="button"], input[type="submit"], a.button, a.btn, a.k-button, a.k-window-action, span.button, [role="button"]'
      ),
    ].filter((el) => isElementVisible(el) && !el.disabled && !isMainPageGuardarButton(el));

    const allLabels = candidates.map((el) => getButtonLabel(el)).filter(Boolean);

    const scoreAccept = (el) => {
      if (el.id === 'btnAceptarObservaciones') return 200;
      const label = normalizeName(getButtonLabel(el));
      const db = String(el.getAttribute('data-bind') || '').toLowerCase();
      if (/CANCELAR|CERRAR|SALIR|ANULAR|BORRAR|ELIMINAR|LIMPIAR/.test(label)) return -1;
      if (/cancelar|cerrar|limpiar/.test(db)) return -1;
      if (/^(ACEPTAR|APLICAR|CONFIRMAR)$/.test(label)) return 100;
      if (/^(GUARDAR|OK)$/.test(label)) return 90;
      if (/ACEPTAR|APLICAR|CONFIRMAR|GUARDAR/.test(label)) return 75;
      if (/aceptar|aplicar|guardar/.test(db)) return 60;
      return 0;
    };

    const scoreCancel = (el) => {
      const label = normalizeName(getButtonLabel(el));
      const cls = String(el.className || '').toLowerCase();
      const db = String(el.getAttribute('data-bind') || '').toLowerCase();
      if (/^(CERRAR|CANCELAR|SALIR)$/.test(label)) return 100;
      if (cls.includes('ui-dialog-titlebar-close') || cls.includes('close') || cls.includes('k-i-close') || el.querySelector('.k-i-close')) {
        return 80;
      }
      if (/cancelar|cerrar/.test(db)) return 70;
      return 0;
    };

    let acceptBtn =
      exactAccept && isElementVisible(exactAccept) && !exactAccept.disabled && !isMainPageGuardarButton(exactAccept)
        ? exactAccept
        : null;
    let bestAccept = acceptBtn ? 200 : 0;
    let cancelBtn = null;
    let bestCancel = 0;

    for (const el of candidates) {
      const sa = scoreAccept(el);
      if (sa > bestAccept) {
        bestAccept = sa;
        acceptBtn = el;
      }
      const sc = scoreCancel(el);
      if (sc > bestCancel) {
        bestCancel = sc;
        cancelBtn = el;
      }
    }

    return { acceptBtn, cancelBtn, allLabels };
  }

  async function closeModalWithoutSaving(textarea) {
    const container = findModalContainerForTextarea(textarea);
    const { cancelBtn } = findModalButtons(container);
    if (cancelBtn) {
      cancelBtn.click();
    } else if (textarea) {
      textarea.dispatchEvent(createNativeKeyEvent('keydown', 'Escape', 'Escape', 27));
      document.dispatchEvent(createNativeKeyEvent('keydown', 'Escape', 'Escape', 27));
    }
    for (let i = 0; i < 30; i += 1) {
      if (!isElementVisible(document.getElementById('editorBancoObservaciones'))) break;
      await sleep(30);
    }
    await sleep(80);
  }

  /**
   * Zero-error single-student comment writer for Educamos "Comentarios del profesor".
   * Enforces:
   *  1) Triple Just-in-Time Identity Lock (DOM name, Titulo model name, subCelda.alumno.nombreCompleto + UUID).
   *  2) Modal-Open Identity Lock (selectorAlumnos.alumnoSeleccionado() must match exact student).
   *  3) Official Educamos UI commit (inline editor or #editorBancoObservaciones modal Accept — NEVER main Guardar).
   *  4) Strict Post-Write exact normalized readback verification + seHaModificado dirty check.
   */
  async function writeCommentCellSafely(rowIndex, target, maxCommentLength) {
    const $ = window.jQuery || window.$ || null;
    const targetText = String(target.targetText ?? '').trim();
    const expectedNorm = normalizeCommentText(targetText);

    const getLiveCommentNodes = () => {
      const liveCtx = getEducamosContext();
      if (!liveCtx) return null;
      const contenido = unwrap(liveCtx.root.contenido);
      const obsColIdx = findCommentsColumnIndex(contenido);
      if (obsColIdx < 0) return null;

      const bodyTrs = [...liveCtx.bodyTable.querySelectorAll('tbody tr')].filter(
        (tr) => tr.children.length >= 3
      );
      const tr = bodyTrs[rowIndex] || null;
      const td = findCommentsTdInRow(tr);
      const nameTd = tr ? tr.querySelector('td[id*="-alumno-"]') || tr.children[1] : null;
      const domName = (nameTd?.getAttribute('title') || nameTd?.innerText || '').trim();

      const tit = contenido?.titulos?.[rowIndex];
      const titName = String(
        unwrap(tit?.subTitulos?.[0]?.nombre) || unwrap(tit?.subTitulos?.[0]?.texto) || ''
      ).trim();

      const subCelda = contenido?.celdas?.[rowIndex]?.[obsColIdx]?.subCeldas?.[0] || null;
      const info = readLiveCommentFromCell(subCelda, td);

      return {
        liveCtx,
        contenido,
        obsColIdx,
        tr,
        td,
        domName,
        titName,
        subCelda,
        info,
      };
    };

    const paintTd = (td, cls) => {
      ensureHighlightStyles();
      if (!td) return;
      td.classList.remove(
        'cuaderno-ext-updated-cell',
        'cuaderno-ext-cleared-cell',
        'cuaderno-ext-error-cell'
      );
      if (cls) td.classList.add(cls);
    };

    const initial = getLiveCommentNodes();
    if (!initial || !initial.tr || !initial.td) {
      return {
        ok: false,
        fatal: true,
        actualText: '',
        reason: 'No se encontró la celda de comentarios en la tabla de Educamos',
      };
    }

    // 1) TRIPLE JUST-IN-TIME IDENTITY LOCK
    if (!namesMatchStrictly(initial.domName, target.fullName)) {
      paintTd(initial.td, 'cuaderno-ext-error-cell');
      return {
        ok: false,
        fatal: true,
        actualText: initial.info.text,
        reason: `BLOQUEO DE SEGURIDAD (DOM): fila ${rowIndex + 1} muestra «${initial.domName}», se esperaba «${target.fullName}»`,
      };
    }
    if (initial.titName && !namesMatchStrictly(initial.titName, target.fullName)) {
      paintTd(initial.td, 'cuaderno-ext-error-cell');
      return {
        ok: false,
        fatal: true,
        actualText: initial.info.text,
        reason: `BLOQUEO DE SEGURIDAD (Modelo fila): «${initial.titName}» ≠ «${target.fullName}»`,
      };
    }
    if (
      initial.info.alumnoModelName &&
      !namesMatchStrictly(initial.info.alumnoModelName, target.fullName)
    ) {
      paintTd(initial.td, 'cuaderno-ext-error-cell');
      return {
        ok: false,
        fatal: true,
        actualText: initial.info.text,
        reason: `BLOQUEO DE SEGURIDAD (Objeto comentario): «${initial.info.alumnoModelName}» ≠ «${target.fullName}»`,
      };
    }
    if (
      target.educamosStudentId &&
      initial.info.educamosStudentId &&
      target.educamosStudentId !== initial.info.educamosStudentId
    ) {
      paintTd(initial.td, 'cuaderno-ext-error-cell');
      return {
        ok: false,
        fatal: true,
        actualText: initial.info.text,
        reason: `BLOQUEO DE SEGURIDAD (ID Educamos): el ID interno no coincide para «${target.fullName}»`,
      };
    }

    if (initial.info.soloLectura) {
      paintTd(initial.td, 'cuaderno-ext-error-cell');
      return {
        ok: false,
        fatal: false,
        actualText: initial.info.text,
        reason: 'Celda de comentarios en solo lectura',
      };
    }

    const effectiveMaxLen = initial.info.maxCommentLength || maxCommentLength || null;
    if (effectiveMaxLen && targetText.length > effectiveMaxLen) {
      paintTd(initial.td, 'cuaderno-ext-error-cell');
      return {
        ok: false,
        fatal: false,
        actualText: initial.info.text,
        reason: `Excede el límite de Educamos (${targetText.length}/${effectiveMaxLen} caracteres)`,
      };
    }

    const prevNorm = normalizeCommentText(initial.info.text);

    // Already-applied guard BEFORE opening modal: if Educamos ALREADY has this exact comment, skip cleanly!
    if (prevNorm === expectedNorm) {
      paintTd(
        initial.td,
        expectedNorm === '' ? 'cuaderno-ext-cleared-cell' : 'cuaderno-ext-updated-cell'
      );
      return { ok: true, fatal: false, skippedAlreadyEqual: true, actualText: targetText };
    }

    // Close any stray modal left open from a previous interaction
    const strayModalTa = document.getElementById('editorBancoObservaciones');
    if (isElementVisible(strayModalTa)) {
      await closeModalWithoutSaving(strayModalTa);
    }

    initial.td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    await sleep(25);

    const findInlineEditor = () => {
      const live = getLiveCommentNodes();
      if (!live?.td) return null;
      const el = live.td.querySelector(
        'textarea, input#editor, input[type="text"], input:not([type="hidden"])'
      );
      return isElementVisible(el) ? el : null;
    };

    const getVisibleModalTextarea = () => {
      const ta = document.getElementById('editorBancoObservaciones');
      return isElementVisible(ta) ? ta : null;
    };

    // 2) Open Educamos's official comment editor modal (#editorBancoObservaciones)
    // Prefer clicking the binoculars/observations icon (`-prismaticos-`) FIRST so we always get the
    // verified jQuery UI Dialog with Modal Identity Lock (`selectorAlumnos.alumnoSeleccionado()` + `btnAceptarObservaciones`).
    const prismSpan =
      initial.td.querySelector('span[id*="-prismaticos-"]') ||
      initial.td.querySelector('.glyph_observaciones');
    const editSpan =
      initial.td.querySelector('span[id*="-editar-"]') ||
      initial.td.querySelector('span.comentario');

    let modalTa = getVisibleModalTextarea();
    let inlineEl = findInlineEditor();

    // IMPORTANT: Fire EXACTLY ONE click! Firing both dispatchNativeClick() AND el.click()
    // triggers two concurrent AJAX requests in Educamos, causing a second empty modal for the
    // previous student to pop up after the first modal closes.
    const triggerSingleClick = (el) => {
      if (!el) return;
      if (typeof el.click === 'function') {
        el.click();
      } else {
        dispatchNativeClick(el);
      }
    };

    if (!modalTa && !inlineEl && prismSpan) {
      triggerSingleClick(prismSpan);
      for (let i = 0; i < 60; i += 1) {
        modalTa = getVisibleModalTextarea();
        inlineEl = findInlineEditor();
        if (modalTa || inlineEl) break;
        await sleep(35);
      }
    }

    if (!modalTa && !inlineEl && editSpan) {
      triggerSingleClick(editSpan);
      for (let i = 0; i < 40; i += 1) {
        modalTa = getVisibleModalTextarea();
        inlineEl = findInlineEditor();
        if (modalTa || inlineEl) break;
        await sleep(30);
      }
    }

    if (!inlineEl && !modalTa) {
      paintTd(initial.td, 'cuaderno-ext-error-cell');
      return {
        ok: false,
        fatal: true,
        actualText: initial.info.text,
        reason: 'No se abrió ni el cuadro de observaciones (#editorBancoObservaciones) ni un editor inline en Educamos',
      };
    }

    if (modalTa) {
      // 3A) MODAL PATH (#editorBancoObservaciones)
      // Verify MODAL IDENTITY LOCK right before typing!
      const taCtx = window.ko?.contextFor ? window.ko.contextFor(modalTa) : null;
      const modalVm = taCtx?.$data || null;
      const selAlumno = modalVm?.selectorAlumnos?.alumnoSeleccionado
        ? unwrap(modalVm.selectorAlumnos.alumnoSeleccionado)
        : null;
      const selName = selAlumno
        ? String(unwrap(selAlumno.nombreCompleto) || unwrap(selAlumno.nombre) || '').trim()
        : '';
      const selId = selAlumno?.id ? String(selAlumno.id) : '';

      if (selName && !namesMatchStrictly(selName, target.fullName)) {
        await closeModalWithoutSaving(modalTa);
        paintTd(initial.td, 'cuaderno-ext-error-cell');
        return {
          ok: false,
          fatal: true,
          actualText: initial.info.text,
          reason: `BLOQUEO DE SEGURIDAD (Modal): Educamos abrió «${selName}» en lugar de «${target.fullName}»`,
        };
      }
      if (target.educamosStudentId && selId && selId !== target.educamosStudentId) {
        await closeModalWithoutSaving(modalTa);
        paintTd(initial.td, 'cuaderno-ext-error-cell');
        return {
          ok: false,
          fatal: true,
          actualText: initial.info.text,
          reason: `BLOQUEO DE SEGURIDAD (Modal ID): el alumno del modal no coincide con «${target.fullName}»`,
        };
      }

      if (modalTa.readOnly || modalTa.disabled) {
        await closeModalWithoutSaving(modalTa);
        paintTd(initial.td, 'cuaderno-ext-error-cell');
        return {
          ok: false,
          fatal: false,
          actualText: initial.info.text,
          reason: 'El cuadro de comentarios está en modo solo lectura',
        };
      }

      if (modalTa.maxLength > 0 && targetText.length > modalTa.maxLength) {
        await closeModalWithoutSaving(modalTa);
        paintTd(initial.td, 'cuaderno-ext-error-cell');
        return {
          ok: false,
          fatal: false,
          actualText: initial.info.text,
          reason: `Excede el máximo del editor (${targetText.length}/${modalTa.maxLength} caracteres)`,
        };
      }

      modalTa.focus();
      await sleep(15);

      // In-modal already-applied guard: even if Educamos lazy-loaded the comment from server,
      // if it ALREADY equals targetText, close without modifying so we NEVER duplicate or re-save unnecessarily!
      const liveModalNorm = normalizeCommentText(modalTa.value);
      if (liveModalNorm === expectedNorm) {
        await closeModalWithoutSaving(modalTa);
        paintTd(
          initial.td,
          expectedNorm === '' ? 'cuaderno-ext-cleared-cell' : 'cuaderno-ext-updated-cell'
        );
        return { ok: true, fatal: false, skippedAlreadyEqual: true, actualText: targetText };
      }

      // If clearing to empty and Educamos provides #btnLimpiarObservaciones, use it cleanly first
      if (expectedNorm === '') {
        const limpiarBtn = document.getElementById('btnLimpiarObservaciones');
        if (limpiarBtn && isElementVisible(limpiarBtn) && !limpiarBtn.disabled) {
          triggerSingleClick(limpiarBtn);
          await sleep(30);
        }
      }

      // Always REPLACE full textarea value (never append/accumulate)
      const taSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        'value'
      )?.set;
      if (taSetter) {
        taSetter.call(modalTa, targetText);
      } else {
        modalTa.value = targetText;
      }
      if ($) {
        $(modalTa).val(targetText);
      }
      modalTa.dispatchEvent(new Event('input', { bubbles: true }));
      modalTa.dispatchEvent(new Event('change', { bubbles: true }));
      if ($) {
        $(modalTa).trigger('input').trigger('change');
      }
      await sleep(25);

      // Immediate truncation check inside the textarea itself
      if (normalizeCommentText(modalTa.value) !== expectedNorm) {
        const truncatedLen = modalTa.value.length;
        await closeModalWithoutSaving(modalTa);
        paintTd(initial.td, 'cuaderno-ext-error-cell');
        return {
          ok: false,
          fatal: true,
          actualText: initial.info.text,
          reason: `El editor truncó o alteró el texto (${truncatedLen}/${targetText.length} caracteres). Abortado.`,
        };
      }

      // Click the modal's Accept/Apply button ONCE (NEVER the main page's enviarModificaciones button!)
      const modalContainer = findModalContainerForTextarea(modalTa);
      const { acceptBtn, allLabels } = findModalButtons(modalContainer);
      if (acceptBtn) {
        triggerSingleClick(acceptBtn);
      } else {
        await closeModalWithoutSaving(modalTa);
        paintTd(initial.td, 'cuaderno-ext-error-cell');
        return {
          ok: false,
          fatal: true,
          actualText: initial.info.text,
          reason: `No se encontró el botón Aceptar del modal (botones vistos: ${allLabels.join(', ') || 'ninguno'})`,
        };
      }

      // Wait for modal to close cleanly
      let modalClosed = false;
      for (let i = 0; i < 45; i += 1) {
        if (!getVisibleModalTextarea()) {
          modalClosed = true;
          break;
        }
        await sleep(30);
      }
      if (!modalClosed) {
        await closeModalWithoutSaving(modalTa);
        paintTd(initial.td, 'cuaderno-ext-error-cell');
        return {
          ok: false,
          fatal: true,
          actualText: initial.info.text,
          reason: 'El cuadro de comentarios de Educamos no se cerró tras pulsar Aceptar',
        };
      }
    } else if (inlineEl) {
      // 3B) INLINE EDITOR PATH
      inlineEl.focus();
      await sleep(15);

      const proto =
        inlineEl.tagName === 'TEXTAREA'
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(inlineEl, targetText);
      } else {
        inlineEl.value = targetText;
      }
      if ($) {
        $(inlineEl).val(targetText);
      }
      inlineEl.dispatchEvent(new Event('input', { bubbles: true }));
      inlineEl.dispatchEvent(new Event('change', { bubbles: true }));
      if ($) {
        $(inlineEl).trigger('input').trigger('change');
      }

      if (inlineEl.tagName !== 'TEXTAREA') {
        if ($) {
          $(inlineEl).trigger($.Event('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
          $(inlineEl).trigger($.Event('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
        }
        inlineEl.dispatchEvent(createNativeKeyEvent('keydown', 'Enter', 'Enter', 13));
        inlineEl.dispatchEvent(createNativeKeyEvent('keyup', 'Enter', 'Enter', 13));
      }

      await sleep(30);
      if (inlineEl.isConnected) {
        if ($) {
          $(inlineEl).trigger('blur').trigger('focusout');
        }
        inlineEl.blur();
        inlineEl.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));

        const liveNow = getLiveCommentNodes();
        const neutral =
          liveNow?.tr?.querySelector('td.indice') ||
          document.querySelector('table.table thead th') ||
          document.body;
        if (neutral && neutral !== document.body) {
          const hadTab = neutral.hasAttribute('tabindex');
          if (!hadTab) neutral.setAttribute('tabindex', '-1');
          neutral.focus({ preventScroll: true });
          dispatchNativeClick(neutral);
          if (!hadTab) neutral.removeAttribute('tabindex');
        }
      }

      for (let i = 0; i < 30; i += 1) {
        if (!findInlineEditor()) break;
        await sleep(25);
      }
    }

    // 4) STRICT POST-WRITE EXACT CHARACTER-FOR-CHARACTER READBACK VERIFICATION
    let verified = false;
    let actualText = '';
    let identityMismatch = '';
    let dirtyFailed = false;

    for (let tick = 0; tick < 50; tick += 1) {
      const live = getLiveCommentNodes();
      if (live && !findInlineEditor() && !getVisibleModalTextarea()) {
        if (!namesMatchStrictly(live.domName, target.fullName)) {
          identityMismatch = `La fila cambió tras escribir («${live.domName}» ≠ «${target.fullName}»)`;
          break;
        }
        actualText = live.info.text;

        const modelMatches =
          expectedNorm === ''
            ? normalizeCommentText(live.info.text) === '' && normalizeCommentText(live.info.domTitle) === ''
            : live.info.modelValues.some((mv) => normalizeCommentText(mv) === expectedNorm) ||
              normalizeCommentText(live.info.domTitle) === expectedNorm;

        const hasDirtyFlag = live.liveCtx.root && 'seHaModificado' in live.liveCtx.root;
        const dirtyOk =
          expectedNorm === prevNorm ||
          !hasDirtyFlag ||
          Boolean(unwrap(live.liveCtx.root.seHaModificado));

        if (modelMatches && dirtyOk) {
          verified = true;
          break;
        }
        if (modelMatches && !dirtyOk) {
          dirtyFailed = true;
        }
      }
      await sleep(30);
    }

    const finalLive = getLiveCommentNodes();
    if (finalLive?.td) {
      paintTd(
        finalLive.td,
        verified
          ? expectedNorm === ''
            ? 'cuaderno-ext-cleared-cell'
            : 'cuaderno-ext-updated-cell'
          : 'cuaderno-ext-error-cell'
      );
    }

    if (identityMismatch) {
      return { ok: false, fatal: true, actualText, reason: identityMismatch };
    }
    if (!verified) {
      return {
        ok: false,
        fatal: true,
        actualText,
        reason: dirtyFailed
          ? 'El texto se escribió pero Educamos no activó el botón Guardar (seHaModificado = false). Abortado por seguridad.'
          : `Verificación fallida: esperados ${expectedNorm.length} caracteres, Educamos devolvió ${normalizeCommentText(actualText).length} caracteres.`,
      };
    }

    return { ok: true, fatal: false, actualText: targetText };
  }

  async function fillCommentCells({ targets, maxCommentLength }) {
    const ctx = getEducamosContext();
    if (!ctx) return { ok: false, reason: 'NO_KO_CONTEXT' };

    const vis = await ensureCommentsColumnVisible(ctx);
    if (!vis.ok || vis.obsColIdx < 0) {
      return { ok: false, reason: 'No se encontró la columna «Comentarios del profesor» en Educamos (ni tras desplazar la tabla a la derecha)' };
    }

    ensureHighlightStyles();
    const results = [];
    let abortedReason = '';

    for (const target of targets || []) {
      const res = await writeCommentCellSafely(target.rowIndex, target, maxCommentLength);
      results.push({
        rowIndex: target.rowIndex,
        studentId: target.studentId,
        fullName: target.fullName,
        ok: res.ok,
        skippedAlreadyEqual: Boolean(res.skippedAlreadyEqual),
        actualText: res.actualText,
        reason: res.reason,
      });

      // ZERO-ERROR POLICY: halt immediately on ANY fatal mismatch or verification error
      if (!res.ok && res.fatal) {
        abortedReason = res.reason || 'Error de verificación';
        break;
      }

      // Brief settle between students so Educamos finishes destroying the jQuery UI dialog cleanly
      await sleep(120);
    }

    // Re-apply green/amber/red highlights across all processed comment cells
    const postCtx = getEducamosContext();
    if (postCtx) {
      const postTrs = [...postCtx.bodyTable.querySelectorAll('tbody tr')].filter(
        (tr) => tr.children.length >= 3
      );
      const targetByRow = new Map((targets || []).map((t) => [t.rowIndex, t.targetText]));
      for (const r of results) {
        const td = findCommentsTdInRow(postTrs[r.rowIndex]);
        if (!td) continue;
        td.classList.remove(
          'cuaderno-ext-updated-cell',
          'cuaderno-ext-cleared-cell',
          'cuaderno-ext-error-cell'
        );
        if (r.ok) {
          const isEmpty = normalizeCommentText(targetByRow.get(r.rowIndex)) === '';
          td.classList.add(isEmpty ? 'cuaderno-ext-cleared-cell' : 'cuaderno-ext-updated-cell');
        } else {
          td.classList.add('cuaderno-ext-error-cell');
        }
      }
    }

    return {
      ok: true,
      aborted: Boolean(abortedReason),
      abortedReason,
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
        } else if (action === 'READ_COMMENTS_TABLE') {
          response = await readCommentsTable();
        } else if (action === 'SCAN_ALL_COLUMNS') {
          response = await scanAllColumns();
        } else if (action === 'FOCUS_COLUMN') {
          response = await focusColumn(payload?.globalColIdx);
        } else if (action === 'FILL_COLUMN_CELLS') {
          response = await fillColumnCells(payload || {});
        } else if (action === 'FILL_COMMENT_CELLS') {
          response = await fillCommentCells(payload || {});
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
