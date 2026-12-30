export type DeviceTier = 'phone_sm' | 'phone' | 'tablet' | 'desktop';

export interface DeviceLayoutInfo {
  tier: DeviceTier;
  isMobile: boolean; // true for phones & tablets (uses touch controls)
  isTablet: boolean; // true for iPads & Android tablets (enlarged touch HUD & mini-map)
  isSmallPhone: boolean;
  isPortrait: boolean;
  width: number;
  height: number;
}

export function detectDeviceLayout(): DeviceLayoutInfo {
  if (typeof window === 'undefined') {
    return {
      tier: 'desktop',
      isMobile: false,
      isTablet: false,
      isSmallPhone: false,
      isPortrait: false,
      width: 1280,
      height: 720,
    };
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;

  const isIPadOS = /iPad/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
  const isAndroidTablet = /Android/i.test(ua) && !/Mobile/i.test(ua);
  const hasTouch =
    'ontouchstart' in window ||
    maxTouch > 0 ||
    window.matchMedia('(pointer: coarse)').matches;

  const isCompactViewport = shortSide <= 540;
  const isTablet =
    isIPadOS ||
    isAndroidTablet ||
    (hasTouch && shortSide >= 600 && longSide >= 760);

  const isMobile = hasTouch || isCompactViewport || isTablet;
  const isSmallPhone = isMobile && !isTablet && (shortSide < 385 || longSide < 700);

  const tier: DeviceTier = !isMobile
    ? 'desktop'
    : isTablet
    ? 'tablet'
    : isSmallPhone
    ? 'phone_sm'
    : 'phone';

  const isPortrait =
    window.matchMedia('(orientation: portrait)').matches || height > width;

  return {
    tier,
    isMobile,
    isTablet,
    isSmallPhone,
    isPortrait,
    width,
    height,
  };
}
