import { describe, expect, it } from 'vitest';
import {
  hasViewportScrollDrift,
  isAppleTouchPlatform,
} from '../../hooks/useIOSViewportStabilizer';

describe('iOS / iPadOS viewport stabilizer detection', () => {
  it('detects iPadOS desktop-class Safari (MacIntel + multi-touch) and classic iPad/iPhone UAs', () => {
    expect(
      isAppleTouchPlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
        'MacIntel',
        5
      )
    ).toBe(true);
    expect(
      isAppleTouchPlatform(
        'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15',
        'iPad',
        5
      )
    ).toBe(true);
    expect(
      isAppleTouchPlatform(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
        'iPhone',
        5
      )
    ).toBe(true);
  });

  it('does not misclassify desktop macOS or Windows browsers as Apple touch', () => {
    expect(
      isAppleTouchPlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
        'MacIntel',
        0
      )
    ).toBe(false);
    expect(
      isAppleTouchPlatform(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Win32',
        0
      )
    ).toBe(false);
  });

  it('detects root scroll or visualViewport offsetTop drift that causes touch target shift', () => {
    const clean = {
      scrollX: 0,
      scrollY: 0,
      docScrollLeft: 0,
      docScrollTop: 0,
      bodyScrollLeft: 0,
      bodyScrollTop: 0,
      vvOffsetLeft: 0,
      vvOffsetTop: 0,
    };
    expect(hasViewportScrollDrift(clean)).toBe(false);
    expect(hasViewportScrollDrift({ ...clean, scrollY: 84 })).toBe(true);
    expect(hasViewportScrollDrift({ ...clean, docScrollTop: 48 })).toBe(true);
    expect(hasViewportScrollDrift({ ...clean, vvOffsetTop: 112 })).toBe(true);
    expect(hasViewportScrollDrift({ ...clean, vvOffsetTop: 0.2 })).toBe(false);
  });
});
