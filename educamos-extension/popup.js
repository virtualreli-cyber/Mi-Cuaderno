/* Toolbar popup for Puente Cuaderno -> Educamos */

const URLS = {
  cuaderno: 'https://virtualreli-cyber.github.io/Mi-Cuaderno/',
  ribarroja:
    'https://asuncionntraseniora-diocesanos-riba.educamos.com/Evaluacion/EvaluacionPerfilCompetenciasGrupo/Index#',
  manises:
    'https://sagradafamilia-diocesanos-manises.educamos.com/Evaluacion/EvaluacionPerfilCompetenciasGrupo/Index#',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function openOrFocusUrl(targetUrl, matchPrefix) {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => typeof t.url === 'string' && t.url.startsWith(matchPrefix));
  if (existing && typeof existing.id === 'number') {
    await chrome.tabs.update(existing.id, { active: true });
    if (typeof existing.windowId === 'number') {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: targetUrl });
}

async function renderPopup() {
  const subtitle = document.getElementById('status-subtitle');
  const container = document.getElementById('queue-container');
  const clearBtn = document.getElementById('clear-all');
  const cloudBar = document.getElementById('cloud-status');

  const resp = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  const state = resp?.state || {};
  const items = Object.values(state.queueItems || {});

  if (cloudBar) {
    cloudBar.style.display = 'flex';
    if (state.cloudConnected) {
      cloudBar.className = 'cloud-bar connected';
      const label = state.cloudEmail ? `Nube conectada · ${state.cloudEmail}` : 'Nube sincronizada entre espacios';
      cloudBar.innerHTML = `<span class="cloud-text" title="${escapeHtml(label)}">☁️ ${escapeHtml(label)}</span><button type="button" class="btn-mini" id="btn-sync-cloud">Sincronizar</button>`;
      document.getElementById('btn-sync-cloud')?.addEventListener('click', async () => {
        subtitle.textContent = 'Sincronizando con la nube...';
        await renderPopup();
      });
    } else {
      cloudBar.className = 'cloud-bar disconnected';
      cloudBar.innerHTML =
        '<span class="cloud-text">Solo local · Abre Mi Cuaderno aquí para enlazar espacios</span><button type="button" class="btn-mini" id="btn-link-cloud">Conectar</button>';
      document.getElementById('btn-link-cloud')?.addEventListener('click', async () => {
        await openOrFocusUrl(URLS.cuaderno, 'https://virtualreli-cyber.github.io/Mi-Cuaderno');
      });
    }
  }

  if (items.length === 0) {
    subtitle.textContent = 'Sin columnas pendientes en cola';
    container.innerHTML =
      '<div class="group empty">Envía una columna o un lote desde tu <strong>Cuaderno</strong> y abre Educamos para rellenar con el botón flotante.</div>';
    clearBtn.style.display = 'none';
    return;
  }

  const bySchool = new Map();
  for (const item of items) {
    const key = item.school || 'Sin centro';
    if (!bySchool.has(key)) bySchool.set(key, []);
    bySchool.get(key).push(item);
  }

  subtitle.textContent = `${items.length} ${items.length === 1 ? 'columna lista' : 'columnas listas'} para pasar a Educamos`;
  clearBtn.style.display = 'block';

  container.innerHTML = [...bySchool.entries()]
    .map(
      ([school, list]) => `
        <div class="group">
          <div class="group-title">
            <span>${escapeHtml(school)}</span>
            <span>${list.length} col.</span>
          </div>
          ${list
            .map(
              (item) => `
                <div class="item">
                  <div class="item-main">
                    <div class="item-title">${escapeHtml(item.bookName)} · ${escapeHtml(item.columnTitle)}</div>
                    <div class="item-sub">${escapeHtml(item.tabTitle || '')}</div>
                  </div>
                  <span class="badge ${item.itemKind === 'COMMENTS' ? 'badge-full' : item.mode === 'DIFF_ONLY' ? 'badge-diff' : 'badge-full'}" ${item.itemKind === 'COMMENTS' ? 'style="background:#ccfbf1;color:#0f766e;"' : ''}>
                    ${
                      item.itemKind === 'COMMENTS'
                        ? `${(item.comments || []).filter((c) => (c.comment || '').trim().length > 0).length} com.`
                        : item.mode === 'DIFF_ONLY'
                          ? `${item.grades.length} camb.`
                          : `${item.grades.length} alum.`
                    }
                  </span>
                </div>
              `
            )
            .join('')}
        </div>
      `
    )
    .join('');
}

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('open-cuaderno')?.addEventListener('click', async () => {
    await openOrFocusUrl(URLS.cuaderno, 'https://virtualreli-cyber.github.io/Mi-Cuaderno');
  });
  document.getElementById('open-riba')?.addEventListener('click', async () => {
    await openOrFocusUrl(
      URLS.ribarroja,
      'https://asuncionntraseniora-diocesanos-riba.educamos.com'
    );
  });
  document.getElementById('open-manises')?.addEventListener('click', async () => {
    await openOrFocusUrl(
      URLS.manises,
      'https://sagradafamilia-diocesanos-manises.educamos.com'
    );
  });
  document.getElementById('clear-all')?.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_QUEUE' });
    await renderPopup();
  });

  await renderPopup();
});
