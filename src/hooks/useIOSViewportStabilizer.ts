import { useEffect } from 'react';

export function isAppleTouchPlatform(
  userAgent: string,
  platform: string,
  maxTouchPoints: number
): boolean {
  return (
    /iPad|iPhone|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)
  );
}

export function hasViewportScrollDrift(metrics: {
  scrollX: number;
  scrollY: number;
  docScrollLeft: number;
  docScrollTop: number;
  bodyScrollLeft: number;
  bodyScrollTop: number;
  vvOffsetLeft?: number;
  vvOffsetTop?: number;
}): boolean {
  return (
    metrics.scrollY !== 0 ||
    metrics.scrollX !== 0 ||
    metrics.docScrollTop !== 0 ||
    metrics.docScrollLeft !== 0 ||
    metrics.bodyScrollTop !== 0 ||
    metrics.bodyScrollLeft !== 0 ||
    Math.abs(metrics.vvOffsetTop ?? 0) > 0.5 ||
    Math.abs(metrics.vvOffsetLeft ?? 0) > 0.5
  );
}

function isAppleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return isAppleTouchPlatform(
    navigator.userAgent || '',
    navigator.platform || '',
    navigator.maxTouchPoints || 0
  );
}

function isTouchEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    isAppleTouchDevice() ||
    window.matchMedia('(pointer: coarse)').matches ||
    window.matchMedia('(hover: none)').matches
  );
}

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(
      type
    );
  }
  return false;
}

function safeScrollRootToOrigin(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    document.documentElement.scrollTop = 0;
    document.documentElement.scrollLeft = 0;
    document.body.scrollTop = 0;
    document.body.scrollLeft = 0;
  } catch {
    // ignore read-only scroll setters
  }
  try {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  } catch {
    window.scrollTo(0, 0);
  }
}

function hasRootViewportDrift(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const vv = window.visualViewport;
  return hasViewportScrollDrift({
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    docScrollLeft: document.documentElement.scrollLeft,
    docScrollTop: document.documentElement.scrollTop,
    bodyScrollLeft: document.body.scrollLeft,
    bodyScrollTop: document.body.scrollTop,
    vvOffsetLeft: vv?.offsetLeft ?? 0,
    vvOffsetTop: vv?.offsetTop ?? 0,
  });
}

/**
 * Prevents and self-heals the iOS / iPadOS WebKit (Safari & Standalone PWA) touch hit-testing
 * vertical offset bug where visual elements stay painted in place while touch targets shift
 * upward after software keyboard open/dismiss, modal unmount, orientation change, or app wake.
 *
 * Strictly scoped to touch / Apple touch devices (desktop is completely untouched) and NEVER
 * uses `display: none` so internal scroll positions (e.g. GradebookGrid) are always preserved.
 */
export function useIOSViewportStabilizer(): void {
  useEffect(() => {
    if (!isTouchEnvironment()) return;

    const appleTouch = isAppleTouchDevice();
    const pendingTimers = new Set<number>();
    let rafA: number | null = null;
    let rafB: number | null = null;
    let keyboardWasOpen = false;

    const clearPending = () => {
      for (const id of pendingTimers) {
        window.clearTimeout(id);
      }
      pendingTimers.clear();
      if (rafA !== null) {
        window.cancelAnimationFrame(rafA);
        rafA = null;
      }
      if (rafB !== null) {
        window.cancelAnimationFrame(rafB);
        rafB = null;
      }
    };

    const reconcileNow = (forceHitTestFlush: boolean) => {
      // Never disturb active typing while an editable field still holds focus
      if (isEditableElement(document.activeElement)) return;

      const drifted = hasRootViewportDrift();
      if (!drifted && !forceHitTestFlush) return;

      // Flush WebKit's cached layout/hit-test geometry without toggling display (preserves inner scroll)
      void document.documentElement.offsetHeight;
      void document.documentElement.getBoundingClientRect().top;
      safeScrollRootToOrigin();
    };

    const scheduleDoubleRafReconcile = (forceHitTestFlush: boolean) => {
      if (rafA !== null) window.cancelAnimationFrame(rafA);
      if (rafB !== null) window.cancelAnimationFrame(rafB);
      rafA = window.requestAnimationFrame(() => {
        rafA = null;
        rafB = window.requestAnimationFrame(() => {
          rafB = null;
          reconcileNow(forceHitTestFlush);
        });
      });
    };

    const scheduleSettledReconcile = (delaysMs: number[], forceHitTestFlush: boolean) => {
      for (const delay of delaysMs) {
        const timerId = window.setTimeout(() => {
          pendingTimers.delete(timerId);
          scheduleDoubleRafReconcile(forceHitTestFlush);
        }, delay);
        pendingTimers.add(timerId);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      if (isEditableElement(e.target as Element | null)) {
        // Cancel any post-blur reset while user transitions between inputs
        clearPending();
      }
    };

    const onFocusOut = (e: FocusEvent) => {
      if (!isEditableElement(e.target as Element | null)) return;
      // Wait for iPadOS keyboard dismissal animation (~120ms-360ms) to finish before reconciling
      scheduleSettledReconcile([120, 360], appleTouch);
    };

    const onVisualViewportChange = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const kbDelta = window.innerHeight - vv.height;
      const kbOpenNow = kbDelta > 120;

      if (kbOpenNow) {
        keyboardWasOpen = true;
        return;
      }

      if (keyboardWasOpen && kbDelta <= 80) {
        keyboardWasOpen = false;
        scheduleSettledReconcile([60, 260], appleTouch);
        return;
      }

      if (!isEditableElement(document.activeElement) && hasRootViewportDrift()) {
        scheduleDoubleRafReconcile(appleTouch);
      }
    };

    const onWindowScroll = () => {
      if (isEditableElement(document.activeElement)) return;
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        scheduleDoubleRafReconcile(false);
      }
    };

    const onWakeOrRotate = () => {
      scheduleSettledReconcile([80, 320], appleTouch);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        onWakeOrRotate();
      }
    };

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    window.addEventListener('orientationchange', onWakeOrRotate);
    window.addEventListener('pageshow', onWakeOrRotate);
    window.addEventListener('focus', onWakeOrRotate);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.visualViewport?.addEventListener('resize', onVisualViewportChange);
    window.visualViewport?.addEventListener('scroll', onVisualViewportChange);

    // Ensure clean (0, 0) state on initial mount
    scheduleDoubleRafReconcile(false);

    return () => {
      clearPending();
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('scroll', onWindowScroll);
      window.removeEventListener('orientationchange', onWakeOrRotate);
      window.removeEventListener('pageshow', onWakeOrRotate);
      window.removeEventListener('focus', onWakeOrRotate);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.visualViewport?.removeEventListener('resize', onVisualViewportChange);
      window.visualViewport?.removeEventListener('scroll', onVisualViewportChange);
    };
  }, []);
}
