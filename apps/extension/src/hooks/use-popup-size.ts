/**
 * Apply the popupWidth/popupHeight settings to the popup document. Only popup.html reads the
 * `--popup-width`/`--popup-height` variables; the side panel always fills its pane.
 */

import { useEffect, useLayoutEffect } from 'react';

/** CSS variables popup.html sizes itself with; its inline defaults are unit-tested. */
export const POPUP_SIZE_CSS_VARS = { width: '--popup-width', height: '--popup-height' } as const;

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

function applySize({ width, height }: { width: number; height: number }): void {
  const root = document.documentElement.style;
  root.setProperty(POPUP_SIZE_CSS_VARS.width, `${width}px`);
  root.setProperty(POPUP_SIZE_CSS_VARS.height, `${height}px`);
}

/**
 * Sizes the popup from the page's cache, before anything is awaited: the browser shows the popup
 * once its scripts have run, while the settings are still being read, so a changed size showed
 * the default one first. Without a cached size (a new install), the popup opens at the default.
 */
export function applyCachedPopupSize(): void {
  const cached = localStorage.getItem(POPUP_SIZE_CACHE_STORAGE_KEY)?.match(/^(\d+)x(\d+)$/);
  if (cached) applySize(clampPopupSize(Number(cached[1]), Number(cached[2])));
}

/** Keeps the size `applyCachedPopupSize` reads, on the pages that apply or change it. */
export function usePopupSizeCache(): void {
  const { settings, isLoading } = useSettings();
  const { popupWidth, popupHeight } = settings;
  useEffect(() => {
    if (isLoading) return;
    const { width, height } = clampPopupSize(popupWidth, popupHeight);
    localStorage.setItem(POPUP_SIZE_CACHE_STORAGE_KEY, `${width}x${height}`);
  }, [isLoading, popupWidth, popupHeight]);
}

export function usePopupSize(): void {
  const { settings, isLoading } = useSettings();
  const { popupWidth, popupHeight } = settings;
  usePopupSizeCache();

  // Before paint: with settings read before the first render, the first frame has the right size.
  useLayoutEffect(() => {
    if (!isLoading) applySize(clampPopupSize(popupWidth, popupHeight));
  }, [isLoading, popupWidth, popupHeight]);
}
