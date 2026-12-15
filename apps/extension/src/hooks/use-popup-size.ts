/**
 * Apply the popupWidth/popupHeight settings to the popup document. Only popup.html reads the
 * `--popup-width`/`--popup-height` variables; the side panel always fills its pane.
 */

import { useLayoutEffect } from 'react';

/** CSS variables popup.html sizes itself with; its inline defaults are unit-tested. */
export const POPUP_SIZE_CSS_VARS = { width: '--popup-width', height: '--popup-height' } as const;

/** Last applied size, read by public/popup-size-init.js before the popup's first paint. */
export const POPUP_SIZE_CACHE_STORAGE_KEY = 'popup-size';

/** The popupWidth/popupHeight bounds from config/settings/appearance.toml ([popup]). */
export const POPUP_SIZE_LIMITS = {
  width: SETTING_NUMBER_BOUNDS.popupWidth,
  height: SETTING_NUMBER_BOUNDS.popupHeight,
} as const;

export function clampPopupSize(width: number, height: number): { width: number; height: number } {
  const clamp = (value: number, { min, max }: { min: number; max: number }) =>
    Math.min(max, Math.max(min, Number.isFinite(value) ? Math.round(value) : min));
  return {
    width: clamp(width, POPUP_SIZE_LIMITS.width),
    height: clamp(height, POPUP_SIZE_LIMITS.height),
  };
}

export function usePopupSize(): void {
  const { settings, isLoading } = useSettings();
  const { popupWidth, popupHeight } = settings;

  // Settings are preloaded before the first render, so this runs before that frame's paint. It
  // also caches the result for the next popup, whose init script applies it before any paint.
  useLayoutEffect(() => {
    if (isLoading) return;
    const { width, height } = clampPopupSize(popupWidth, popupHeight);
    const root = document.documentElement.style;
    root.setProperty(POPUP_SIZE_CSS_VARS.width, `${width}px`);
    root.setProperty(POPUP_SIZE_CSS_VARS.height, `${height}px`);
    try {
      localStorage.setItem(POPUP_SIZE_CACHE_STORAGE_KEY, JSON.stringify({ width, height }));
    } catch {
      // localStorage can be unavailable; the next popup simply starts at the defaults.
    }
  }, [isLoading, popupWidth, popupHeight]);
}
