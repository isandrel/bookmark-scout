import { readOmniboxKeyword, readShortcutConfig, site } from '@bookmark-scout/config';
import type { ConfigEnv, FirefoxDataCollectionPermissions, UserManifest } from 'wxt';
import { getManifestCommands } from './src/lib/command-catalog';
import {
  getFirefoxDataCollectionPermissions,
  getManifestApiPermissions,
  getManifestOptionalOrigins,
} from './src/lib/permission-catalog';
import type { SupportedBrowser } from './src/lib/supported-browsers';

/**
 * The manifest for each browser build, as a pure function so `tests/unit/manifest-config.test.ts`
 * can check what every store receives. `wxt.config.ts` uses it. Which permissions are required
 * or optional comes from `src/lib/permission-catalog.ts`, the table the runtime requests from.
 * Store reviewers read the result, so keep `store/permissions.md` in step with any change.
 */

/** Permanent AMO add-on ID. It cannot change once a version is published on addons.mozilla.org. */
export const FIREFOX_ADDON_ID = 'bookmark-scout@isandrel.github.io';

/**
 * Desktop only: there is no `gecko_android` key. Firefox for Android has no bookmarks API, and
 * AMO marks an add-on whose manifest has `gecko_android` as compatible with Android and locks that
 * setting (Extension Workshop, "Firefox version compatibility"). addons-linter's
 * KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION warning about Android 142 follows from this.
 *
 * Firefox 140 (also an ESR) is the first desktop release with built-in data collection consent
 * (`data_collection_permissions`). Every other key and API the build uses is older.
 */
export const FIREFOX_STRICT_MIN_VERSION = '140.0';

/**
 * Nothing at install and nothing to the developer. When the user turns on an AI feature, Firefox
 * asks for the categories it sends to the AI provider the user chose; see
 * store/privacy-disclosures.md.
 */
export const FIREFOX_DATA_COLLECTION_PERMISSIONS =
  getFirefoxDataCollectionPermissions() satisfies FirefoxDataCollectionPermissions;

/**
 * There is no `web_accessible_resources` entry: the extension's own pages read `_favicon/` without
 * one, and declaring it for `<all_urls>` would only let web pages load icons through the extension.
 */
export function createManifest({ browser }: Pick<ConfigEnv, 'browser'>): UserManifest {
  // Every build is for a browser in `[browsers] supported` of config/project.toml, which has a
  // profile in config/browsers/profiles.toml; the extension reads it from this build target.
  if (!site.browsers.supported.includes(browser)) {
    throw new Error(
      `Unsupported browser build: ${browser}; supported: ${site.browsers.supported.join(', ')}`,
    );
  }
  const { permissions, optional } = getManifestApiPermissions(browser as SupportedBrowser);
  return {
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    // The workspace default locale (config/project.toml); _locales must contain it.
    default_locale: site.locales.default,
    icons: {
      16: 'icon-16.png',
      32: 'icon-32.png',
      48: 'icon-48.png',
      96: 'icon-96.png',
      128: 'icon-128.png',
    },
    action: {
      default_icon: {
        16: 'icon-16.png',
        32: 'icon-32.png',
        48: 'icon-48.png',
      },
    },
    // The extension's shortcuts, with the keys config/ui/shortcuts.toml suggests, and the
    // browser's commands for the toolbar button and sidebar, which the user gives keys.
    commands: getManifestCommands(readShortcutConfig().commands, browser as SupportedBrowser),
    // Address Bar Search: the keyword that hands the address bar to the extension. Declaring it
    // asks for no permission; the search stays off until the user turns it on in Options.
    omnibox: { keyword: readOmniboxKeyword() },
    permissions: permissions as UserManifest['permissions'],
    optional_permissions: optional as UserManifest['optional_permissions'],
    // Declared for click-time website access (network tools, page reading, one AI provider origin,
    // and Capture Covers While Browsing). The web-bookmarks-bar content-script entrypoint matches
    // `<all_urls>`, so that host access is already granted at install and these requests add no
    // further site-access prompt; WXT adds that content script when it builds the entrypoint.
    optional_host_permissions: getManifestOptionalOrigins(),
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: FIREFOX_ADDON_ID,
              strict_min_version: FIREFOX_STRICT_MIN_VERSION,
              data_collection_permissions: FIREFOX_DATA_COLLECTION_PERMISSIONS,
            },
          },
        }
      : {}),
  };
}
