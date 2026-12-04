/* Content script injected into Mi-Cuaderno to bridge window.postMessage <-> chrome.runtime */

(() => {
  const APP_SOURCE = 'CUADERNO_EDUCAMOS_APP';
  const EXT_SOURCE = 'CUADERNO_EDUCAMOS_EXT';
  const VERSION = '1.0.0';

  document.documentElement.dataset.educamosBridge = VERSION;

  function postToApp(payload) {
    window.postMessage(
      {
        source: EXT_SOURCE,
        ...payload,
      },
      window.location.origin
    );
  }

  async function flushPendingConfirmations() {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'GET_PENDING_CONFIRMATIONS' });
      if (resp?.ok && Array.isArray(resp.confirmations) && resp.confirmations.length > 0) {
        postToApp({
          type: 'APPLY_SYNC_CONFIRMATIONS',
          confirmations: resp.confirmations,
        });
      }
    } catch (err) {
      console.warn('[EducamosBridge] Could not flush confirmations:', err);
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.source !== APP_SOURCE) return;

    if (data.type === 'BRIDGE_PING') {
      postToApp({ type: 'BRIDGE_READY', version: VERSION });
      void flushPendingConfirmations();
      return;
    }

    if (data.type === 'PUSH_BATCH') {
      const requestId = data.requestId;
      (async () => {
        try {
          const resp = await chrome.runtime.sendMessage({
            type: 'SAVE_BATCH',
            batch: data.payload,
          });
          postToApp({
            type: 'BATCH_SAVED',
            requestId,
            ok: Boolean(resp?.ok),
            queuedCount: resp?.queuedCount ?? 0,
            error: resp?.error,
          });
        } catch (err) {
          postToApp({
            type: 'BATCH_SAVED',
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })();
      return;
    }

    if (data.type === 'ACK_SYNC_CONFIRMATIONS') {
      (async () => {
        try {
          await chrome.runtime.sendMessage({
            type: 'ACK_CONFIRMATIONS',
            confirmationIds: data.confirmationIds || [],
          });
        } catch {
          // ignore
        }
      })();
      return;
    }

    if (data.type === 'SYNC_CLOUD_AUTH' && data.payload && typeof data.payload === 'object') {
      (async () => {
        try {
          await chrome.runtime.sendMessage({
            type: 'SYNC_CLOUD_AUTH',
            auth: data.payload,
          });
        } catch {
          // ignore
        }
      })();
      return;
    }

    if (data.type === 'CLEAR_CLOUD_AUTH') {
      (async () => {
        try {
          await chrome.runtime.sendMessage({ type: 'CLEAR_CLOUD_AUTH' });
        } catch {
          // ignore
        }
      })();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'FLUSH_CONFIRMATIONS' && Array.isArray(message.confirmations)) {
      postToApp({
        type: 'APPLY_SYNC_CONFIRMATIONS',
        confirmations: message.confirmations,
      });
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  // Announce presence and flush any pending confirmations saved while Cuaderno was closed
  postToApp({ type: 'BRIDGE_READY', version: VERSION });
  void flushPendingConfirmations();
})();
