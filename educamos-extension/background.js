/* Service worker for Puente Cuaderno -> Educamos (Manifest V3)
 * All state is persisted strictly in chrome.storage.local (never in volatile globals).
 */

const STORAGE_KEYS = {
  QUEUE_ITEMS: 'queueItems',
  LAST_UPDATED_AT: 'lastUpdatedAt',
  COLUMN_MAPPINGS: 'columnMappings',
  IGNORED_PREFIXES: 'ignoredPrefixes',
  PENDING_CONFIRMATIONS: 'pendingConfirmations',
};

const DEFAULT_IGNORED_PREFIXES = ['ZZ,'];

const CUADERNO_TAB_PATTERNS = [
  'https://virtualreli-cyber.github.io/Mi-Cuaderno/*',
  'http://localhost/*',
  'http://127.0.0.1/*',
];

async function readAllState() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.QUEUE_ITEMS,
    STORAGE_KEYS.LAST_UPDATED_AT,
    STORAGE_KEYS.COLUMN_MAPPINGS,
    STORAGE_KEYS.IGNORED_PREFIXES,
    STORAGE_KEYS.PENDING_CONFIRMATIONS,
  ]);
  return {
    queueItems: stored[STORAGE_KEYS.QUEUE_ITEMS] || {},
    lastUpdatedAt: stored[STORAGE_KEYS.LAST_UPDATED_AT] || null,
    columnMappings: stored[STORAGE_KEYS.COLUMN_MAPPINGS] || {},
    ignoredPrefixes: Array.isArray(stored[STORAGE_KEYS.IGNORED_PREFIXES])
      ? stored[STORAGE_KEYS.IGNORED_PREFIXES]
      : DEFAULT_IGNORED_PREFIXES,
    pendingConfirmations: Array.isArray(stored[STORAGE_KEYS.PENDING_CONFIRMATIONS])
      ? stored[STORAGE_KEYS.PENDING_CONFIRMATIONS]
      : [],
  };
}

async function refreshActionBadge(queueItems) {
  const count = Object.keys(queueItems || {}).length;
  try {
    await chrome.action.setBadgeText({ text: count > 0 ? String(count > 99 ? '99+' : count) : '' });
    if (count > 0) {
      await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
    }
  } catch (err) {
    console.warn('[EducamosBridge] Badge update failed:', err);
  }
}

async function notifyCuadernoTabs(confirmations) {
  if (!Array.isArray(confirmations) || confirmations.length === 0) return;
  try {
    const tabs = await chrome.tabs.query({ url: CUADERNO_TAB_PATTERNS });
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      try {
        await chrome.tabs.sendMessage(tab.id, {
          type: 'FLUSH_CONFIRMATIONS',
          confirmations,
        });
      } catch {
        // Tab may not have content script ready; confirmations remain persisted until ACKed
      }
    }
  } catch (err) {
    console.warn('[EducamosBridge] Could not query Cuaderno tabs:', err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const state = await readAllState();
  if (!Array.isArray(state.ignoredPrefixes) || state.ignoredPrefixes.length === 0) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.IGNORED_PREFIXES]: DEFAULT_IGNORED_PREFIXES,
    });
  }
  await refreshActionBadge(state.queueItems);
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await readAllState();
  await refreshActionBadge(state.queueItems);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (!message || typeof message.type !== 'string') {
        sendResponse({ ok: false, error: 'Invalid message' });
        return;
      }

      if (message.type === 'GET_STATE') {
        const state = await readAllState();
        sendResponse({ ok: true, state });
        return;
      }

      if (message.type === 'SAVE_BATCH') {
        const batch = message.batch;
        if (!batch || !Array.isArray(batch.items)) {
          sendResponse({ ok: false, error: 'Invalid batch payload' });
          return;
        }
        const state = await readAllState();
        const nextQueue = { ...state.queueItems };

        if (batch.mergeStrategy === 'REPLACE_ALL') {
          if (batch.replaceSchool) {
            for (const key of Object.keys(nextQueue)) {
              if ((nextQueue[key]?.school || '') === batch.replaceSchool) {
                delete nextQueue[key];
              }
            }
          } else {
            for (const key of Object.keys(nextQueue)) {
              delete nextQueue[key];
            }
          }
        }

        for (const item of batch.items) {
          if (!item || !item.itemKey) continue;
          nextQueue[item.itemKey] = item;
        }

        const now = new Date().toISOString();
        await chrome.storage.local.set({
          [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue,
          [STORAGE_KEYS.LAST_UPDATED_AT]: now,
        });
        await refreshActionBadge(nextQueue);
        sendResponse({ ok: true, queuedCount: Object.keys(nextQueue).length });
        return;
      }

      if (message.type === 'SAVE_COLUMN_MAPPING') {
        const { mappingKey, code, fullTitle } = message;
        if (!mappingKey) {
          sendResponse({ ok: false, error: 'Missing mappingKey' });
          return;
        }
        const state = await readAllState();
        const nextMappings = {
          ...state.columnMappings,
          [mappingKey]: {
            code: String(code || ''),
            fullTitle: String(fullTitle || ''),
            updatedAt: new Date().toISOString(),
          },
        };
        await chrome.storage.local.set({ [STORAGE_KEYS.COLUMN_MAPPINGS]: nextMappings });
        sendResponse({ ok: true, columnMappings: nextMappings });
        return;
      }

      if (message.type === 'SAVE_IGNORED_PREFIXES') {
        const list = Array.isArray(message.prefixes)
          ? message.prefixes.map((s) => String(s || '').trim()).filter(Boolean)
          : DEFAULT_IGNORED_PREFIXES;
        await chrome.storage.local.set({ [STORAGE_KEYS.IGNORED_PREFIXES]: list });
        sendResponse({ ok: true, ignoredPrefixes: list });
        return;
      }

      if (message.type === 'REMOVE_QUEUE_ITEM') {
        const { itemKey } = message;
        const state = await readAllState();
        const nextQueue = { ...state.queueItems };
        delete nextQueue[itemKey];
        await chrome.storage.local.set({ [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue });
        await refreshActionBadge(nextQueue);
        sendResponse({ ok: true, queueItems: nextQueue });
        return;
      }

      if (message.type === 'CLEAR_QUEUE') {
        const { school } = message;
        const state = await readAllState();
        let nextQueue = {};
        if (school) {
          nextQueue = { ...state.queueItems };
          for (const key of Object.keys(nextQueue)) {
            if ((nextQueue[key]?.school || '') === school) {
              delete nextQueue[key];
            }
          }
        }
        await chrome.storage.local.set({ [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue });
        await refreshActionBadge(nextQueue);
        sendResponse({ ok: true, queueItems: nextQueue });
        return;
      }

      if (message.type === 'CONFIRM_SYNC') {
        const conf = message.confirmation;
        if (!conf || !conf.itemKey || !conf.bookId || !conf.columnId) {
          sendResponse({ ok: false, error: 'Invalid sync confirmation' });
          return;
        }
        const state = await readAllState();
        const nextQueue = { ...state.queueItems };
        const existingItem = nextQueue[conf.itemKey];

        if (existingItem) {
          const syncedSet = new Set(conf.syncedStudentIds || []);
          if (conf.allStudentsSynced) {
            delete nextQueue[conf.itemKey];
          } else {
            const remainingGrades = (existingItem.grades || []).filter(
              (g) => !syncedSet.has(g.studentId)
            );
            if (remainingGrades.length === 0) {
              delete nextQueue[conf.itemKey];
            } else {
              nextQueue[conf.itemKey] = {
                ...existingItem,
                grades: remainingGrades,
              };
            }
          }
        }

        const confirmationRecord = {
          confirmationId: `conf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          itemKey: conf.itemKey,
          bookId: conf.bookId,
          columnId: conf.columnId,
          columnTitle: conf.columnTitle || '',
          bookName: conf.bookName || '',
          mode: conf.mode || 'FULL',
          syncedStudentIds: Array.isArray(conf.syncedStudentIds) ? conf.syncedStudentIds : [],
          allStudentsSynced: Boolean(conf.allStudentsSynced),
          confirmedAt: new Date().toISOString(),
        };

        const nextConfirmations = [...state.pendingConfirmations, confirmationRecord];
        await chrome.storage.local.set({
          [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue,
          [STORAGE_KEYS.PENDING_CONFIRMATIONS]: nextConfirmations,
        });
        await refreshActionBadge(nextQueue);
        await notifyCuadernoTabs(nextConfirmations);

        sendResponse({
          ok: true,
          queueItems: nextQueue,
          confirmation: confirmationRecord,
        });
        return;
      }

      if (message.type === 'GET_PENDING_CONFIRMATIONS') {
        const state = await readAllState();
        sendResponse({ ok: true, confirmations: state.pendingConfirmations });
        return;
      }

      if (message.type === 'ACK_CONFIRMATIONS') {
        const ackSet = new Set(Array.isArray(message.confirmationIds) ? message.confirmationIds : []);
        const state = await readAllState();
        const remaining = state.pendingConfirmations.filter(
          (c) => !ackSet.has(c.confirmationId)
        );
        await chrome.storage.local.set({
          [STORAGE_KEYS.PENDING_CONFIRMATIONS]: remaining,
        });
        sendResponse({ ok: true, remainingCount: remaining.length });
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    } catch (err) {
      console.error('[EducamosBridge] SW error:', err);
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  })();
  return true;
});
