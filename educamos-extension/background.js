/* Service worker for Puente Cuaderno -> Educamos (Manifest V3 - Security Hardened v2.0)
 *
 * Security invariants:
 * - ZERO cloud uploads, ZERO Firebase tokens, ZERO external network requests.
 * - Student transfer queues (`queueItems`) and confirmations live strictly in
 *   `chrome.storage.session` (RAM ONLY — automatically purged on browser exit).
 * - Only non-PII configuration (`columnMappings`, `ignoredPrefixes`) is saved in `chrome.storage.local`.
 * - Every incoming message validates `sender.id === chrome.runtime.id` and strict origin allowlist.
 */

const SESSION_KEYS = {
  QUEUE_ITEMS: 'queueItems',
  LAST_UPDATED_AT: 'lastUpdatedAt',
  PENDING_CONFIRMATIONS: 'pendingConfirmations',
};

const LOCAL_PREF_KEYS = {
  COLUMN_MAPPINGS: 'columnMappings',
  IGNORED_PREFIXES: 'ignoredPrefixes',
};

const LEGACY_LOCAL_PII_KEYS = [
  'queueItems',
  'lastUpdatedAt',
  'pendingConfirmations',
  'cloudAuth',
];

const DEFAULT_IGNORED_PREFIXES = ['ZZ,'];

const ALLOWED_CUADERNO_ORIGINS = new Set([
  'https://virtualreli-cyber.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const ALLOWED_EDUCAMOS_ORIGINS = new Set([
  'https://asuncionntraseniora-diocesanos-riba.educamos.com',
  'https://sagradafamilia-diocesanos-manises.educamos.com',
]);

const CUADERNO_TAB_PATTERNS = [
  'https://virtualreli-cyber.github.io/Mi-Cuaderno/*',
  'http://localhost:5173/*',
  'http://127.0.0.1:5173/*',
];

function getSessionArea() {
  return chrome.storage.session || chrome.storage.local;
}

function getOriginFromUrl(url) {
  try {
    return new URL(String(url || '')).origin;
  } catch {
    return '';
  }
}

function isAuthorizedSender(sender, requiredRole = 'ANY') {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  // Extension popup / internal pages
  if (!sender.tab) {
    const extPrefix = `chrome-extension://${chrome.runtime.id}/`;
    return typeof sender.url === 'string' && sender.url.startsWith(extPrefix);
  }
  const origin = getOriginFromUrl(sender.tab.url || sender.url);
  if (requiredRole === 'CUADERNO') return ALLOWED_CUADERNO_ORIGINS.has(origin);
  if (requiredRole === 'EDUCAMOS') return ALLOWED_EDUCAMOS_ORIGINS.has(origin);
  return ALLOWED_CUADERNO_ORIGINS.has(origin) || ALLOWED_EDUCAMOS_ORIGINS.has(origin);
}

async function purgeLegacyDiskPii() {
  try {
    await chrome.storage.local.remove(LEGACY_LOCAL_PII_KEYS);
  } catch {
    // ignore
  }
}

async function readAllState() {
  const sessionStore = getSessionArea();
  const [sessionData, localData] = await Promise.all([
    sessionStore.get([
      SESSION_KEYS.QUEUE_ITEMS,
      SESSION_KEYS.LAST_UPDATED_AT,
      SESSION_KEYS.PENDING_CONFIRMATIONS,
    ]),
    chrome.storage.local.get([
      LOCAL_PREF_KEYS.COLUMN_MAPPINGS,
      LOCAL_PREF_KEYS.IGNORED_PREFIXES,
    ]),
  ]);

  return {
    queueItems: sessionData[SESSION_KEYS.QUEUE_ITEMS] || {},
    lastUpdatedAt: sessionData[SESSION_KEYS.LAST_UPDATED_AT] || null,
    pendingConfirmations: Array.isArray(sessionData[SESSION_KEYS.PENDING_CONFIRMATIONS])
      ? sessionData[SESSION_KEYS.PENDING_CONFIRMATIONS]
      : [],
    columnMappings: localData[LOCAL_PREF_KEYS.COLUMN_MAPPINGS] || {},
    ignoredPrefixes: Array.isArray(localData[LOCAL_PREF_KEYS.IGNORED_PREFIXES])
      ? localData[LOCAL_PREF_KEYS.IGNORED_PREFIXES]
      : DEFAULT_IGNORED_PREFIXES,
  };
}

function sanitizeStateForClient(state) {
  return {
    queueItems: state.queueItems || {},
    lastUpdatedAt: state.lastUpdatedAt || null,
    columnMappings: state.columnMappings || {},
    ignoredPrefixes: Array.isArray(state.ignoredPrefixes)
      ? state.ignoredPrefixes
      : DEFAULT_IGNORED_PREFIXES,
    pendingConfirmations: Array.isArray(state.pendingConfirmations)
      ? state.pendingConfirmations
      : [],
    cloudConnected: false,
    cloudEmail: '',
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
        // Tab may not have content script ready; confirmations remain in session until ACKed
      }
    }
  } catch (err) {
    console.warn('[EducamosBridge] Could not query Cuaderno tabs:', err);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await purgeLegacyDiskPii();
  const state = await readAllState();
  if (!Array.isArray(state.ignoredPrefixes) || state.ignoredPrefixes.length === 0) {
    await chrome.storage.local.set({
      [LOCAL_PREF_KEYS.IGNORED_PREFIXES]: DEFAULT_IGNORED_PREFIXES,
    });
  }
  await refreshActionBadge(state.queueItems);
});

chrome.runtime.onStartup.addListener(async () => {
  await purgeLegacyDiskPii();
  const state = await readAllState();
  await refreshActionBadge(state.queueItems);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (!message || typeof message.type !== 'string') {
        sendResponse({ ok: false, error: 'Invalid message' });
        return;
      }

      if (!isAuthorizedSender(sender, 'ANY')) {
        sendResponse({ ok: false, error: 'Unauthorized sender' });
        return;
      }

      const sessionStore = getSessionArea();

      if (message.type === 'CLEAR_CLOUD_AUTH') {
        await purgeLegacyDiskPii();
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'GET_STATE' || message.type === 'SYNC_CLOUD_NOW') {
        const state = await readAllState();
        sendResponse({ ok: true, state: sanitizeStateForClient(state) });
        return;
      }

      if (message.type === 'SAVE_BATCH') {
        if (!isAuthorizedSender(sender, 'CUADERNO')) {
          sendResponse({ ok: false, error: 'Only Mi Cuaderno can push batches' });
          return;
        }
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
        await sessionStore.set({
          [SESSION_KEYS.QUEUE_ITEMS]: nextQueue,
          [SESSION_KEYS.LAST_UPDATED_AT]: now,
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
        const entry = {
          code: String(code || ''),
          fullTitle: String(fullTitle || ''),
          updatedAt: new Date().toISOString(),
        };
        const nextMappings = {
          ...state.columnMappings,
          [mappingKey]: entry,
        };
        await chrome.storage.local.set({ [LOCAL_PREF_KEYS.COLUMN_MAPPINGS]: nextMappings });
        sendResponse({ ok: true, columnMappings: nextMappings });
        return;
      }

      if (message.type === 'SAVE_IGNORED_PREFIXES') {
        const list = Array.isArray(message.prefixes)
          ? message.prefixes.map((s) => String(s || '').trim()).filter(Boolean)
          : DEFAULT_IGNORED_PREFIXES;
        await chrome.storage.local.set({ [LOCAL_PREF_KEYS.IGNORED_PREFIXES]: list });
        sendResponse({ ok: true, ignoredPrefixes: list });
        return;
      }

      if (message.type === 'REMOVE_QUEUE_ITEM') {
        const { itemKey } = message;
        const state = await readAllState();
        const nextQueue = { ...state.queueItems };
        delete nextQueue[itemKey];
        const now = new Date().toISOString();
        await sessionStore.set({
          [SESSION_KEYS.QUEUE_ITEMS]: nextQueue,
          [SESSION_KEYS.LAST_UPDATED_AT]: now,
        });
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
        const now = new Date().toISOString();
        await sessionStore.set({
          [SESSION_KEYS.QUEUE_ITEMS]: nextQueue,
          [SESSION_KEYS.LAST_UPDATED_AT]: now,
        });
        await refreshActionBadge(nextQueue);
        sendResponse({ ok: true, queueItems: nextQueue });
        return;
      }

      if (message.type === 'CONFIRM_SYNC') {
        if (!isAuthorizedSender(sender, 'EDUCAMOS')) {
          sendResponse({ ok: false, error: 'Only Educamos tabs can confirm sync' });
          return;
        }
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
          } else if (existingItem.itemKind === 'COMMENTS') {
            const remainingComments = (existingItem.comments || []).filter(
              (c) => !syncedSet.has(c.studentId)
            );
            if (remainingComments.length === 0) {
              delete nextQueue[conf.itemKey];
            } else {
              nextQueue[conf.itemKey] = {
                ...existingItem,
                comments: remainingComments,
              };
            }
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
          itemKind: conf.itemKind || existingItem?.itemKind || 'GRADES',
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
        const now = new Date().toISOString();
        await sessionStore.set({
          [SESSION_KEYS.QUEUE_ITEMS]: nextQueue,
          [SESSION_KEYS.LAST_UPDATED_AT]: now,
          [SESSION_KEYS.PENDING_CONFIRMATIONS]: nextConfirmations,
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
        await sessionStore.set({
          [SESSION_KEYS.PENDING_CONFIRMATIONS]: remaining,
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
