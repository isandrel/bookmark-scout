import { describe, expect, it } from 'vitest';
import type { Browser } from 'wxt/browser';
import {
  BOOKMARK_SHORTCUT_TAKEOVER,
  BROWSER_KEPT_SHORTCUTS,
  COMMAND_SUGGESTED_KEYS,
} from '@/lib/keyboard-shortcuts';
import { buildFolder, MANIFEST_VERSIONS, sharedManifestVersion } from '../../build/browser-targets';
import { createManifest, FIREFOX_ADDON_ID } from '../../manifest.config';

describe('manifest config', () => {
  it('gives the Firefox build its permanent add-on ID and asks for no data at install', () => {
    const manifest = createManifest({ browser: 'firefox' });

    expect(FIREFOX_ADDON_ID).toBe('bookmark-scout@isandrel.github.io');
    expect(manifest.browser_specific_settings?.gecko).toEqual({
      id: 'bookmark-scout@isandrel.github.io',
      strict_min_version: '140.0',
      data_collection_permissions: {
        required: ['none'],
        optional: ['authenticationInfo', 'bookmarksInfo', 'browsingActivity', 'websiteContent'],
      },
    });
    // Desktop only: `gecko_android` would make AMO list the add-on for Android, which has no
    // bookmarks API, and lock that setting.
    expect(manifest.browser_specific_settings).not.toHaveProperty('gecko_android');
  });

  it.each(['chrome', 'edge'])('leaves browser_specific_settings out of the %s build', (browser) => {
    expect(createManifest({ browser })).not.toHaveProperty('browser_specific_settings');
  });

  it('asks at install only for what the extension cannot work without', () => {
    for (const browser of ['chrome', 'edge']) {
      const manifest = createManifest({ browser });
      expect(manifest.permissions).toEqual([
        'bookmarks',
        'storage',
        'activeTab',
        'sidePanel',
        'scripting',
        'offscreen',
        'alarms',
      ]);
      expect(manifest.optional_permissions).toEqual([
        'tabs',
        'favicon',
        'contextMenus',
        'nativeMessaging',
      ]);
      // Optional host patterns for the website tools and Capture Covers While Browsing. The fixed
      // bar's `<all_urls>` content script grants all-site access at install, so these add no prompt.
      expect(manifest.optional_host_permissions).toEqual([
        'http://*/*',
        'https://*/*',
        '<all_urls>',
      ]);
    }
    // Firefox cannot make contextMenus optional and has no favicon or sidePanel permission.
    const firefox = createManifest({ browser: 'firefox' });
    expect(firefox.permissions).toEqual([
      'bookmarks',
      'storage',
      'activeTab',
      'scripting',
      'alarms',
      'contextMenus',
    ]);
    expect(firefox.optional_permissions).toEqual(['tabs', 'nativeMessaging']);
  });

  it.each(['chrome', 'edge', 'firefox'] as const)(
    'declares only bookmarks as a warned API permission at install in %s',
    (browser) => {
      // Permissions no browser warns about at install (checked with Chromium's
      // getPermissionWarningsByManifest and Firefox's permission strings). WXT adds the
      // `<all_urls>` fixed-bar content script outside this pure manifest function, so the
      // install-time all-websites warning is covered by tests/e2e/install-warnings.spec.ts.
      const warningFree = [
        'storage',
        'activeTab',
        'sidePanel',
        'scripting',
        'offscreen',
        'alarms',
        'contextMenus',
      ];
      const manifest = createManifest({ browser }) as Browser.runtime.Manifest & {
        host_permissions?: string[];
      };
      const warned = (manifest.permissions ?? []).filter(
        (permission) => !warningFree.includes(String(permission)),
      );
      expect(warned).toEqual(['bookmarks']);
      expect(manifest.host_permissions ?? []).toEqual([]);
    },
  );

  it.each(['chrome', 'edge', 'firefox'] as const)(
    'suggests no key the %s build would leave unassigned or never receive',
    (browser) => {
      const manifest = createManifest({ browser });
      const suggested = Object.values(manifest.commands ?? {}).flatMap((command) =>
        command.suggested_key?.default ? [command.suggested_key.default] : [],
      );
      expect(suggested).toEqual(Object.values(COMMAND_SUGGESTED_KEYS));
      // Chrome and Edge never auto-assign their bookmark keys, and Firefox keeps them for itself.
      const bookmarkKeys = [
        BOOKMARK_SHORTCUT_TAKEOVER.shortcut,
        ...(BROWSER_KEPT_SHORTCUTS.firefox ?? []),
      ];
      for (const key of bookmarkKeys) expect(suggested).not.toContain(key);
      // The command offered the bookmark keys exists, and no manifest asks to take them over.
      expect(manifest.commands).toHaveProperty(BOOKMARK_SHORTCUT_TAKEOVER.command);
      expect(manifest).not.toHaveProperty('chrome_ui_overrides');
    },
  );

  it('declares the toolbar button command everywhere and the sidebar one in Firefox, with no keys', () => {
    for (const browser of ['chrome', 'edge', 'firefox'] as const) {
      const commands = createManifest({ browser }).commands ?? {};
      expect(commands._execute_action).toEqual({});
      expect('_execute_sidebar_action' in commands).toBe(browser === 'firefox');
    }
    expect(createManifest({ browser: 'firefox' }).commands?._execute_sidebar_action).toEqual({});
  });

  it('declares the Address Bar Search keyword in every build, from config/ui/omnibox.toml', () => {
    for (const browser of ['chrome', 'edge', 'firefox']) {
      expect(createManifest({ browser }).omnibox).toEqual({ keyword: ADDRESS_BAR_KEYWORD });
    }
  });

  it('exposes no extension resources to web pages', () => {
    for (const browser of ['chrome', 'edge', 'firefox']) {
      expect(createManifest({ browser })).not.toHaveProperty('web_accessible_resources');
    }
  });

  it('builds every browser for Manifest V3, Firefox included, from build/browser-targets.toml', () => {
    expect(MANIFEST_VERSIONS).toEqual({ chrome: 3, edge: 3, firefox: 3 });
    expect(sharedManifestVersion()).toBe(3);
    expect(buildFolder('firefox')).toBe('firefox-mv3');
    // Manifest V3 keeps optional website access in its own key in Firefox too.
    expect(createManifest({ browser: 'firefox' }).optional_host_permissions).toEqual([
      'http://*/*',
      'https://*/*',
      '<all_urls>',
    ]);
  });
});
