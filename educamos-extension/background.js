/* Service worker for Puente Cuaderno -> Educamos (Manifest V3)
 * All state is persisted strictly in chrome.storage.local (never in volatile globals).
 * Supports cross-Space / cross-Profile cloud sync via Firebase Realtime Database
 * (`users/{uid}/educamosBridge`) using the authenticated user's token linked from Mi Cuaderno.
 */

const STORAGE_KEYS = {
  QUEUE_ITEMS: 'queueItems',
  LAST_UPDATED_AT: 'lastUpdatedAt',
  COLUMN_MAPPINGS: 'columnMappings',
  IGNORED_PREFIXES: 'ignoredPrefixes',
  PENDING_CONFIRMATIONS: 'pendingConfirmations',
  CLOUD_AUTH: 'cloudAuth',
};

const DEFAULT_IGNORED_PREFIXES = ['ZZ,'];

const CUADERNO_TAB_PATTERNS = [
  'https://virtualreli-cyber.github.io/Mi-Cuaderno/*',
  'http://localhost/*',
  'http://127.0.0.1/*',
];

function encodeRtdbKey(key) {
  return encodeURIComponent(String(key || '')).replace(/\./g, '%2E');
}

function decodeRtdbKey(encoded) {
  try {
    return decodeURIComponent(String(encoded || ''));
  } catch {
    return String(encoded || '');
  }
}

function toRtdbQueue(queueItems) {
  const out = {};
  for (const [k, item] of Object.entries(queueItems || {})) {
    if (!item || typeof item !== 'object') continue;
    const itemKey = item.itemKey || k;
    out[encodeRtdbKey(itemKey)] = { ...item, itemKey };
  }
  return Object.keys(out).length > 0 ? out : null;
}

function fromRtdbQueue(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [rk, item] of Object.entries(raw)) {
    if (!item || typeof item !== 'object') continue;
    const itemKey = typeof item.itemKey === 'string' && item.itemKey ? item.itemKey : decodeRtdbKey(rk);
    out[itemKey] = {
      ...item,
      itemKey,
      itemKind: item.itemKind === 'COMMENTS' ? 'COMMENTS' : 'GRADES',
      grades: Array.isArray(item.grades) ? item.grades : [],
      ...(Array.isArray(item.comments) ? { comments: item.comments } : {}),
      classRosterNames: Array.isArray(item.classRosterNames) ? item.classRosterNames : [],
    };
  }
  return out;
}

function fromRtdbMappings(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [rk, val] of Object.entries(raw)) {
    if (!val || typeof val !== 'object') continue;
    const key =
      typeof val.mappingKey === 'string' && val.mappingKey ? val.mappingKey : decodeRtdbKey(rk);
    out[key] = {
      code: String(val.code || ''),
      fullTitle: String(val.fullTitle || ''),
      updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : new Date().toISOString(),
    };
  }
  return out;
}

async function readAllState() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.QUEUE_ITEMS,
    STORAGE_KEYS.LAST_UPDATED_AT,
    STORAGE_KEYS.COLUMN_MAPPINGS,
    STORAGE_KEYS.IGNORED_PREFIXES,
    STORAGE_KEYS.PENDING_CONFIRMATIONS,
    STORAGE_KEYS.CLOUD_AUTH,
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
    cloudAuth:
      stored[STORAGE_KEYS.CLOUD_AUTH] && typeof stored[STORAGE_KEYS.CLOUD_AUTH] === 'object'
        ? stored[STORAGE_KEYS.CLOUD_AUTH]
        : null,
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
    cloudConnected: Boolean(state.cloudAuth?.uid && state.cloudAuth?.databaseURL),
    cloudEmail: state.cloudAuth?.email || '',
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

async function refreshCloudIdToken(auth) {
  if (!auth?.apiKey || !auth?.refreshToken) return null;
  try {
    const resp = await fetch(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(auth.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(auth.refreshToken)}`,
      }
    );
    if (!resp.ok) {
      return null;
    }
    const data = await resp.json();
    if (!data?.id_token) return null;
    const expiresInSec = Math.max(300, Number(data.expires_in) || 3600);
    const updatedAuth = {
      ...auth,
      idToken: String(data.id_token),
      refreshToken: String(data.refresh_token || auth.refreshToken),
      expiresAt: Date.now() + expiresInSec * 1000 - 60_000,
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.CLOUD_AUTH]: updatedAuth });
    return updatedAuth;
  } catch {
    return null;
  }
}

async function getValidCloudAuth(storedAuth, forceRefresh = false) {
  const auth = storedAuth || (await readAllState()).cloudAuth;
  if (!auth || !auth.uid || !auth.databaseURL || !auth.apiKey) return null;
  if (
    !forceRefresh &&
    auth.idToken &&
    typeof auth.expiresAt === 'number' &&
    Date.now() < auth.expiresAt - 30_000
  ) {
    return auth;
  }
  const refreshed = await refreshCloudIdToken(auth);
  return refreshed || (forceRefresh ? null : auth.idToken ? auth : null);
}

async function rtdbRequest(auth, subpath, method = 'GET', body = undefined) {
  const valid = await getValidCloudAuth(auth, false);
  if (!valid || !valid.idToken) return { ok: false, status: 0, data: null };

  const baseUrl = String(valid.databaseURL).replace(/\/+$/, '');
  const cleanSubpath = subpath ? `/${subpath.replace(/^\/+/, '')}` : '';
  const buildUrl = (token) =>
    `${baseUrl}/users/${encodeURIComponent(valid.uid)}/educamosBridge${cleanSubpath}.json?auth=${encodeURIComponent(token)}`;

  const run = async (token) => {
    const opts = { method };
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    return fetch(buildUrl(token), opts);
  };

  try {
    let resp = await run(valid.idToken);
    if (resp.status === 401 && valid.refreshToken) {
      const refreshed = await getValidCloudAuth(valid, true);
      if (refreshed?.idToken) {
        resp = await run(refreshed.idToken);
      }
    }
    if (!resp.ok) {
      return { ok: false, status: resp.status, data: null };
    }
    const text = await resp.text();
    const data = text ? JSON.parse(text) : null;
    return { ok: true, status: resp.status, data };
  } catch (err) {
    console.warn('[EducamosBridge] RTDB request failed:', err);
    return { ok: false, status: 0, data: null };
  }
}

async function pullCloudStateIntoLocal(state) {
  if (!state.cloudAuth?.uid) return state;
  const res = await rtdbRequest(state.cloudAuth, '', 'GET');
  if (!res.ok || !res.data || typeof res.data !== 'object') {
    return state;
  }

  const remote = res.data;
  const hasRemoteQueueInfo = 'queueItems' in remote || 'lastUpdatedAt' in remote;
  const nextQueue = hasRemoteQueueInfo ? fromRtdbQueue(remote.queueItems) : state.queueItems;
  const nextLastUpdatedAt =
    typeof remote.lastUpdatedAt === 'string' ? remote.lastUpdatedAt : state.lastUpdatedAt;
  const nextMappings = {
    ...state.columnMappings,
    ...fromRtdbMappings(remote.columnMappings),
  };
  const nextIgnored =
    Array.isArray(remote.ignoredPrefixes) && remote.ignoredPrefixes.length > 0
      ? remote.ignoredPrefixes.map((s) => String(s || '').trim()).filter(Boolean)
      : state.ignoredPrefixes;

  await chrome.storage.local.set({
    [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue,
    [STORAGE_KEYS.LAST_UPDATED_AT]: nextLastUpdatedAt,
    [STORAGE_KEYS.COLUMN_MAPPINGS]: nextMappings,
    [STORAGE_KEYS.IGNORED_PREFIXES]: nextIgnored,
  });
  await refreshActionBadge(nextQueue);

  return {
    ...state,
    queueItems: nextQueue,
    lastUpdatedAt: nextLastUpdatedAt,
    columnMappings: nextMappings,
    ignoredPrefixes: nextIgnored,
  };
}

async function pushQueueToCloud(cloudAuth, queueItems, lastUpdatedAt) {
  if (!cloudAuth?.uid) return false;
  const qRes = await rtdbRequest(cloudAuth, 'queueItems', 'PUT', toRtdbQueue(queueItems));
  if (!qRes.ok) return false;
  await rtdbRequest(
    cloudAuth,
    'lastUpdatedAt',
    'PUT',
    lastUpdatedAt || new Date().toISOString()
  );
  return true;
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
  const synced = await pullCloudStateIntoLocal(state);
  await refreshActionBadge(synced.queueItems);
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await readAllState();
  const synced = await pullCloudStateIntoLocal(state);
  await refreshActionBadge(synced.queueItems);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (!message || typeof message.type !== 'string') {
        sendResponse({ ok: false, error: 'Invalid message' });
        return;
      }

      if (message.type === 'SYNC_CLOUD_AUTH') {
        const incoming = message.auth;
        if (!incoming || !incoming.uid || !incoming.databaseURL || !incoming.apiKey) {
          sendResponse({ ok: false, error: 'Invalid cloud auth payload' });
          return;
        }
        const state = await readAllState();
        const nextAuth = {
          uid: String(incoming.uid),
          email: String(incoming.email || ''),
          apiKey: String(incoming.apiKey),
          databaseURL: String(incoming.databaseURL),
          idToken: String(incoming.idToken || ''),
          refreshToken: String(incoming.refreshToken || state.cloudAuth?.refreshToken || ''),
          expiresAt:
            typeof incoming.expiresAt === 'number'
              ? incoming.expiresAt
              : Date.now() + 50 * 60 * 1000,
        };
        await chrome.storage.local.set({ [STORAGE_KEYS.CLOUD_AUTH]: nextAuth });
        const synced = await pullCloudStateIntoLocal({ ...state, cloudAuth: nextAuth });
        sendResponse({ ok: true, state: sanitizeStateForClient(synced) });
        return;
      }

      if (message.type === 'CLEAR_CLOUD_AUTH') {
        await chrome.storage.local.remove(STORAGE_KEYS.CLOUD_AUTH);
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'GET_STATE' || message.type === 'SYNC_CLOUD_NOW') {
        const state = await readAllState();
        const fresh = await pullCloudStateIntoLocal(state);
        sendResponse({ ok: true, state: sanitizeStateForClient(fresh) });
        return;
      }

      if (message.type === 'SAVE_BATCH') {
        const batch = message.batch;
        if (!batch || !Array.isArray(batch.items)) {
          sendResponse({ ok: false, error: 'Invalid batch payload' });
          return;
        }
        const state = await readAllState();
        const synced = await pullCloudStateIntoLocal(state);
        const nextQueue = { ...synced.queueItems };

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
        await pushQueueToCloud(synced.cloudAuth, nextQueue, now);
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
        await chrome.storage.local.set({ [STORAGE_KEYS.COLUMN_MAPPINGS]: nextMappings });
        if (state.cloudAuth?.uid) {
          await rtdbRequest(
            state.cloudAuth,
            `columnMappings/${encodeRtdbKey(mappingKey)}`,
            'PUT',
            { mappingKey, ...entry }
          );
        }
        sendResponse({ ok: true, columnMappings: nextMappings });
        return;
      }

      if (message.type === 'SAVE_IGNORED_PREFIXES') {
        const list = Array.isArray(message.prefixes)
          ? message.prefixes.map((s) => String(s || '').trim()).filter(Boolean)
          : DEFAULT_IGNORED_PREFIXES;
        const state = await readAllState();
        await chrome.storage.local.set({ [STORAGE_KEYS.IGNORED_PREFIXES]: list });
        if (state.cloudAuth?.uid) {
          await rtdbRequest(state.cloudAuth, 'ignoredPrefixes', 'PUT', list);
        }
        sendResponse({ ok: true, ignoredPrefixes: list });
        return;
      }

      if (message.type === 'REMOVE_QUEUE_ITEM') {
        const { itemKey } = message;
        const state = await readAllState();
        const synced = await pullCloudStateIntoLocal(state);
        const nextQueue = { ...synced.queueItems };
        delete nextQueue[itemKey];
        const now = new Date().toISOString();
        await chrome.storage.local.set({
          [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue,
          [STORAGE_KEYS.LAST_UPDATED_AT]: now,
        });
        await refreshActionBadge(nextQueue);
        await pushQueueToCloud(synced.cloudAuth, nextQueue, now);
        sendResponse({ ok: true, queueItems: nextQueue });
        return;
      }

      if (message.type === 'CLEAR_QUEUE') {
        const { school } = message;
        const state = await readAllState();
        const synced = await pullCloudStateIntoLocal(state);
        let nextQueue = {};
        if (school) {
          nextQueue = { ...synced.queueItems };
          for (const key of Object.keys(nextQueue)) {
            if ((nextQueue[key]?.school || '') === school) {
              delete nextQueue[key];
            }
          }
        }
        const now = new Date().toISOString();
        await chrome.storage.local.set({
          [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue,
          [STORAGE_KEYS.LAST_UPDATED_AT]: now,
        });
        await refreshActionBadge(nextQueue);
        await pushQueueToCloud(synced.cloudAuth, nextQueue, now);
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
        const synced = await pullCloudStateIntoLocal(state);
        const nextQueue = { ...synced.queueItems };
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

        const nextConfirmations = [...synced.pendingConfirmations, confirmationRecord];
        const now = new Date().toISOString();
        await chrome.storage.local.set({
          [STORAGE_KEYS.QUEUE_ITEMS]: nextQueue,
          [STORAGE_KEYS.LAST_UPDATED_AT]: now,
          [STORAGE_KEYS.PENDING_CONFIRMATIONS]: nextConfirmations,
        });
        await refreshActionBadge(nextQueue);
        await notifyCuadernoTabs(nextConfirmations);

        // Sync updated queue + confirmation to Firebase RTDB so Cuaderno in ANY Space updates immediately
        if (synced.cloudAuth?.uid) {
          await pushQueueToCloud(synced.cloudAuth, nextQueue, now);
          await rtdbRequest(
            synced.cloudAuth,
            `confirmations/${encodeRtdbKey(confirmationRecord.confirmationId)}`,
            'PUT',
            confirmationRecord
          );
        }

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
