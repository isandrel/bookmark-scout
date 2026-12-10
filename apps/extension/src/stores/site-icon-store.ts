/**
 * Icons saved by Refresh Site Icons, loaded from local storage once per page and kept in sync
 * with later saves and clears, so bookmark rows never read storage themselves.
 */

import { create } from 'zustand';
import type { SiteIconLookup } from '@/lib/site-icon-storage';

type SiteIconState = SiteIconLookup & {
  count: number;
  /** Stored size in bytes (data URL characters). */
  bytes: number;
  loaded: boolean;
};

export const useSiteIconStore = create<SiteIconState>(() => ({
  byOrigin: {},
  byHost: {},
  count: 0,
  bytes: 0,
  loaded: false,
}));

function applySiteIconCache(cache: SiteIconCache) {
  const lookup = buildSiteIconLookup(cache);
  useSiteIconStore.setState({
    ...lookup,
    count: Object.keys(cache).length,
    bytes: siteIconCacheBytes(cache),
    loaded: true,
  });
}

let siteIconsStarted = false;

/** Loads the cache once and follows later changes for the life of the page. */
export function ensureSiteIconsLoaded(): void {
  if (siteIconsStarted) return;
  siteIconsStarted = true;
  siteIconCacheValue.observe(applySiteIconCache);
}

/**
 * The saved icon for a page: its exact origin, then the same host under the other scheme, then
 * the host with or without `www.`.
 */
export function lookupSiteIcon(state: SiteIconLookup, pageUrl: string): string | undefined {
  return lookupSiteIconFromLookup(state, pageUrl);
}
