# Permission Justifications

Derived from the built manifests, which `apps/extension/manifest.config.ts` and WXT's content-script entry generate per browser (checked by `tests/unit/manifest-config.test.ts`, and by `tests/e2e/install-warnings.spec.ts`, which asks Chromium for the install-time and prompt warnings of the built manifest and expects the bookmarks and all-websites warnings):

```bash
NX_DAEMON=false bunx nx run extension:build:chrome
NX_DAEMON=false bunx nx run extension:build:firefox
NX_DAEMON=false bunx nx run extension:build:edge
# then read apps/extension/dist/{chrome-mv3,firefox-mv3,edge-mv3}/manifest.json
```

Rebuild and compare before each submission. If a permission is added or removed, update this file, the docs `permissions.mdx`, and the privacy documents; update the README's Permissions summary (`templates/README*.md`) only if what the browser asks at install changes.

## Built manifests at version 0.3.7

Every API permission that a browser lets an extension ask for later is optional and requested only when the user turns on or runs the feature that needs it. The fixed bookmarks bar's content script adds `<all_urls>` host access at install, so the optional host patterns below need no further prompt. The table of permissions and features is `apps/extension/src/lib/permission-catalog.ts`; the manifests and the runtime requests both read it.

| Key | Chrome `chrome-mv3` | Edge `edge-mv3` | Firefox `firefox-mv3` |
| --- | --- | --- | --- |
| `manifest_version` | 3 | 3 | 2 |
| `permissions` (granted at install) | `bookmarks`, `storage`, `activeTab`, `sidePanel`, `scripting`, `offscreen`, `alarms` | Same as Chrome | `bookmarks`, `storage`, `activeTab`, `scripting`, `alarms`, `contextMenus` |
| `optional_permissions` | `tabs`, `favicon`, `contextMenus`, `nativeMessaging` | Same as Chrome | `tabs`, `nativeMessaging`, `http://*/*`, `https://*/*`, `<all_urls>` |
| Optional host access | `optional_host_permissions`: `http://*/*`, `https://*/*`, `<all_urls>` | Same as Chrome | Same as Chrome |
| Host permissions at install | `<all_urls>` from the `web-bookmarks-bar` content script | Same as Chrome | Same as Chrome |
| `chrome_url_overrides` | `bookmarks` → `bookmarks.html` | Same as Chrome | Absent |
| Side panel or sidebar | `side_panel.default_path` | Same as Chrome | `sidebar_action.default_panel` |
| `web_accessible_resources` | None | None | None |
| Content scripts | `web-bookmarks-bar` on `<all_urls>`, `document_idle`, top frames only, for the fixed horizontal bookmarks bar in web pages. After a quick save shortcut, `quick-save-toast.js` is injected into that one tab with `scripting.executeScript`, and with Save a Cover With Quick Save and Fetch Covers on, one packaged function that returns its preview image meta tags. With Index Page Text on, the popup's Index this page's text runs one packaged function in the active tab after that click | Same as Chrome | Same as Chrome |
| `commands` | `quick-save` (⌥⇧S on Mac (Alt+Shift+S on Windows and Linux)) and `ai-quick-save` (⌥⇧D on Mac (Alt+Shift+D on Windows and Linux)), the suggested keys in `[commands]` of `apps/extension/config/ui/shortcuts.toml` | Same as Chrome | Same as Chrome |
| `omnibox` | `keyword` from `apps/extension/config/ui/omnibox.toml`, for Address Bar Search (off until the user turns it on in Options; it asks for no permission, and the search runs on the device) | Same as Chrome | Same as Chrome |
| `browser_specific_settings.gecko` | Not applicable | Not applicable | `id`: `bookmark-scout@isandrel.github.io`, `strict_min_version`: `140.0`, `data_collection_permissions`: `required: ["none"]`, `optional: ["authenticationInfo", "bookmarksInfo", "browsingActivity", "websiteContent"]` (see [`privacy-disclosures.md`](privacy-disclosures.md#firefox-add-ons-data-collection-declaration)); no `gecko_android`, so AMO lists the add-on for desktop only |

Why the rest stay required: `bookmarks` is the product; `storage` holds settings every page reads, has no warning, and cannot be optional in Firefox; `activeTab` has no warning and gives the toolbar popup and right-click menu the current page; `sidePanel` has no warning, and Chrome registers a side panel granted at runtime only after the extension reloads; `scripting` and `offscreen` have no warning, and quick save needs them at the moment a shortcut is pressed, with no page open to ask from; `alarms` has no warning, and a background task needs it to pick up again after the browser stops the background, when no page may be open. Firefox cannot make `contextMenus` optional, so it stays required there (it shows no prompt).

### Install-time warnings

| Browser | Before (0.2.0 as released) | After |
| --- | --- | --- |
| Chrome and Edge | "Read and change your bookmarks", "Read your browsing history" (`tabs`) | "Read and change your bookmarks", "Read and change all your data on all websites" (the fixed bookmarks bar); the optional `favicon` has its own warning, "Read the icons of the websites you visit", shown only when it is requested |
| Firefox | "Read and modify bookmarks", "Access browser tabs" | "Read and modify bookmarks", access to all websites for the fixed bookmarks bar; data collection: "doesn't require data collection" |

### When each optional permission is requested

| Permission or consent | Browsers | Requested when | If declined | If revoked later |
| --- | --- | --- | --- | --- |
| `tabs` | All | The user saves the current page, or asks for AI folder suggestions, from a page without `activeTab` (the side panel). A dialog explains it first and offers the ways that need no permission: the toolbar popup (clicking the toolbar button grants `activeTab`) and the quick save shortcut, with the keys the browser assigned. | Nothing is saved; a toast says how to allow it later | The side panel asks again next time |
| `contextMenus` | Chrome, Edge | The user turns on **Right-Click Menu** in Settings (off by default). No prompt: Chrome grants permissions without a warning silently. | The switch stays off; a toast explains | The menu is removed and the switch shows off |
| `favicon` | Chrome, Edge | The user clicks **Show browser icons** on the Refresh Site Icons card, which offers it first as the milder way to real icons, or turns on **Use the browser's icon cache** in Settings (off by default). A dialog explains it first. | The switch stays off; bookmarks keep saved or generic icons | Icons fall back to saved or generic ones |
| Sites of one tool run (`http://*.<site>/*`, `https://*.<site>/*` per site), or `http://*/*`, `https://*/*` | All | The user runs Check Dead Links, Metadata Fetcher, Refresh Site Icons, Index Page Text, or Fetch Covers: the request names only the sites of the bookmarks in that run (each registrable domain with its subdomains), or all websites when the run covers more than `max_sites_per_request` sites (20, `apps/extension/config/network/site-access.toml`). A dialog explains it first and lists the sites. Turning on Read page content asks for all websites. | Nothing is scanned, or the setting stays off | Tools ask again; page reading stops |
| `<all_urls>` | All | The user turns on **Capture Covers While Browsing** in Settings > Page Details > Fetch Covers (off by default). A dialog explains it first: pictures only of bookmarked pages in the active tab, not in private windows unless the user also turns on **Also Capture in Private Windows** (off by default), kept on this device, and that the same access lets the website tools run without asking. | The switch stays off; a toast explains | Pictures stop and the switch shows off |
| One provider origin | All | The user clicks Verify Service or Refresh Models | The check still runs if the provider allows CORS | Not applicable |
| Data collection: `authenticationInfo`, `bookmarksInfo`, `browsingActivity` | Firefox | The user turns on **Enable AI**. A dialog explains first that "the developer" in Firefox's prompt is the AI provider the user chose | AI stays off | AI calls stop; the switch shows off |
| Data collection: `websiteContent` (with all websites) | Firefox | The user turns on Read page content | The setting stays off | Page reading stops |
| Data collection: `authenticationInfo` | Firefox | The user clicks Verify Service or Refresh Models (same prompt as the provider origin) | Nothing is sent | Not applicable |
| `nativeMessaging` (and in Firefox, data collection: `bookmarksInfo`, `browsingActivity`) | All | The user turns on **Allow local AI agents** in Settings > For developers, or **Skills From This Computer** in Settings > AI (both off by default; Firefox asks for the data collection only for local agents). A dialog explains it first. | The switch stays off; a toast explains | The bridge program is stopped and the switch shows off |

A feature works only while its setting is on and its permission is granted. Revoking a permission turns the feature off at once (`permissions.onRemoved`), and Options shows the switch as off, but the synced setting is not rewritten, so a revoke on one device does not switch the feature off on another where it is still granted. Code: `src/services/permissions.ts`, `src/hooks/use-permission.tsx`, and `PermissionDialog`.

## Chrome Web Store single purpose

Paste into the "Single purpose" field:

```text
Bookmark Scout helps users find, save, and organize their browser bookmarks. Every feature works on the user's own bookmarks: searching them, saving the current page or a link into a folder, editing and moving them, cleaning up duplicates, tracking parameters, and dead links, importing and exporting them, and, only if the user turns it on, asking an AI provider of the user's choice to suggest folders, tags, or summaries, or letting AI agents the user runs on their own computer look up their bookmarks.
```

## Per-permission justification

The text in each block is written to be pasted into the Chrome Web Store "Permission justification" fields. The same reasoning answers Edge and AMO reviewers.

### `bookmarks`

```text
Core function. The extension reads the bookmark tree to show and search it, and creates, edits, moves, and deletes bookmarks and folders only when the user acts in the popup, side panel, bookmarks manager, or right-click menu. Destructive actions are confirmed (by default) and can be undone.
```

Code: `apps/extension/src/services/bookmarks.ts` and the background listeners in `src/entrypoints/background.ts`.

### `activeTab`

```text
When the user clicks the toolbar button or a right-click menu entry, or presses a quick save shortcut, the extension reads the title and URL of that tab only, to save the page the user is viewing into a folder (and, with AI on, suggest one), to name a right-click save after the page, and to show a small notification in that tab after a quick save. Only after the user's own click or shortcut, never in a private window, and kept on the device: with Fetch Covers on, Use this view as the cover takes one picture of that tab (tabs.captureVisibleTab), shown to the user before it is kept; with Save a Cover With Quick Save on (off by default), a quick save reads the page's preview image tags or takes one picture as the bookmark's cover, which the notification's Remove cover undoes; with Index Page Text on, Index this page's text reads the page's text, shown to the user before it is kept, for search only. No access to other tabs and no browsing history.
```

Code: `getCurrentTab` in `src/services/bookmarks.ts`, `PopupPage.tsx`, `getBookmarkTitle` in `src/services/context-menu.ts`, `runQuickSave` in `src/services/quick-save.ts`, `startQuickSaveCover` in `src/services/quick-save-cover.ts`, `captureTabCover` in `src/services/covers.ts`, `readTabPageText` in `src/services/page-text.ts`, and `withActiveTabAt` in `src/services/active-tab.ts`, which both use.

### `scripting`

```text
Shows the quick save notification. After a quick save shortcut, the extension injects one small script, packaged with the extension, into that tab only (allowed by activeTab for that moment) to show where the page was saved, with Undo and other folders to move it to; it reads nothing from the page and sends nothing. With Save a Cover With Quick Save on, one packaged function returns the page's address and its preview image meta tags, so that image can become the bookmark's cover on the device. With Index Page Text on, the popup's Index this page's text button runs one packaged function in that tab (allowed by activeTab for that click) that returns the page with the values typed into its fields removed, so its text can be read on the device after the user reviews it. Nothing is sent anywhere. On pages the browser does not allow, nothing is injected and the toolbar badge and popup show the result.
```

Code: `showInTab` in `src/services/quick-save.ts`, `src/entrypoints/quick-save-toast/`, `readTabPageText` in `src/services/page-text.ts`. No warning in any browser.

### `offscreen` (Chrome and Edge)

```text
Used by AI quick save (a shortcut the user presses after turning on AI), by local AI agents the user connected that read a page, and by the Metadata Fetcher, Index Page Text, and AI Folder Reorganization, which run in the background. The background service worker cannot load the AI library or parse HTML, so it opens a hidden extension page (an offscreen document) while that work runs. For AI quick save and AI Folder Reorganization it builds the request to the AI provider the user configured (with the page's text only if the user turned on Read page content); every request is sent and logged by the background, like AI folder suggestions in the popup. For the Metadata Fetcher and Index Page Text it reads titles, descriptions, and readable text from pages the background already downloaded, and sends nothing. The page closes when the work ends.
```

Code: `src/services/quick-save-ai-host.ts`, `src/services/quick-save-ai-runner.ts`, `src/entrypoints/ai-host/`, and `withJobTools` in `src/services/job-coordinator.ts`. No warning. Firefox's background is a page, so it holds the same page in a frame and the Firefox manifest has no `offscreen`.

### `alarms`

```text
Keeps background tasks going. A long tool the user starts, such as Check Dead Links, runs in the background and keeps going after the user closes the page that started it. While a task is waiting or running, one alarm wakes the background about once a minute, so a task picks up again from its saved results after the browser stops the background. The alarm is removed when no task is left to run. It reads no data and sends nothing.
```

Code: `src/services/job-coordinator.ts` (the watchdog interval is `watchdog_minutes` in `config/jobs/scheduler.toml`). No warning in any browser.

### `tabs` (optional)

```text
Optional, never granted at install. The side panel stays open while the user switches tabs and gets no activeTab, so when the user saves the current page or asks for a folder suggestion from the side panel, the extension first explains why, points to the toolbar popup and the quick save shortcut, which need no permission, and asks for this permission only if the user still chooses the side panel. It reads only the active tab's title and URL, only at that moment, and stores nothing else. If the user declines, nothing is saved.
```

Code: `currentTab` in `src/lib/permission-catalog.ts`, `usePermissionGate` in `src/hooks/use-permission.tsx`, `PopupPage.tsx`.

### `favicon` (optional, Chrome and Edge)

```text
Optional, never granted at install. When the user clicks "Show browser icons" on the Refresh Site Icons card or turns on "Use the browser's icon cache" in Settings, the extension first explains it and then asks for this permission; bookmarks then show the site icons the browser has already cached, read through the chrome-extension://<id>/_favicon/ URL. No network request is made for these icons. Without it, bookmarks show icons the user saved with Refresh Site Icons, or a generic icon.
```

Code: `getFaviconUrl` and `getSiteIconUrl` in `src/services/bookmarks.ts`, `useSiteIconUrl` in `src/hooks/use-site-icon.ts`. The extension's own pages load these icons without any `web_accessible_resources` entry, so web pages cannot load icons through the extension (`tests/e2e/favicon-access.spec.ts`). Firefox has no such permission, so the Firefox manifest leaves it out, the setting is hidden there, and bookmarks show icons saved by Refresh Site Icons or a generic icon (covered by the Firefox smoke suite).

### `storage`

```text
Saves the user's settings (synced through the browser account where supported) and, in local storage only, AI provider settings including the user's own API key, saved tags and summaries, saved searches, Smart Rules and what they last changed, recent folders, and recent searches. Nothing is stored on a server.
```

Code: `src/lib/*-storage.ts`. See [`privacy-disclosures.md`](privacy-disclosures.md) for the full list.

### `sidePanel` (Chrome and Edge)

```text
Provides the side panel view, which shows the same bookmark tree and search as the popup so users can keep it open while browsing.
```

Required by the `side_panel` manifest key, and kept required because it has no warning and Chrome does not register a side panel granted at runtime until the extension reloads. The code does not call the `sidePanel` API. Invalid in Firefox, which uses `sidebar_action` instead.

### `contextMenus` (optional in Chrome and Edge)

```text
Optional in Chrome and Edge, never granted at install. When the user turns on Right-Click Menu in Settings (off by default), the extension asks for this permission and adds a right-click menu, on links by default, so the user can save a link into a recent folder or the Bookmarks Bar. If the user also chooses Pages or Selected text under Show Menu On, the menu shows there too and saves the page itself, named after the selected text or the page title. A click reads only what the browser passes with it: the link or page address, the selected text, and the tab's title. Turning the setting off removes the menu.
```

Code: `src/services/context-menu.ts`. The menu is registered for `link` contexts by default, and for `page` and `selection` only when the user chooses them under Show Menu On (`contexts` in `[context_menu]` of `apps/extension/config/settings/search.toml`; what each saves is in `apps/extension/config/ui/context-menu.toml`). Firefox does not allow `contextMenus` as an optional permission, so it is declared at install there (no prompt), and the menu still appears only after the user turns the setting on.

### `nativeMessaging` (optional)

```text
Optional, never granted at install. Requested only when the user turns on "Allow local AI agents" (Settings > For developers) or "Skills From This Computer" (Settings > AI), both off by default, after a dialog explains it. It lets the extension talk to the bookmark-scout-mcp program the user installed on the same computer. For local agents, AI agents the user runs there (such as Claude Code or Codex) can look up bookmarks: titles, URLs, folder paths, the current page's title and URL, and page text only while Read page content is on; each change waits for the user's approval, and only if "Allow changes" is on. For skills, the program reads the Agent Skills text files in folders the user chose, never running their scripts, so Ask AI can use them. The program talks only over a per-user socket or named pipe, never a network port, and nothing is sent to the developer. Turning a setting off stops its use.
```

Code: `agentBridge` and `localSkills` in `src/lib/permission-catalog.ts`, `src/services/agent-bridge.ts`, `src/services/ask-ai-local-skills.ts`, and the program in `packages/mcp-bridge`. The native host name is `com.bookmark_scout.bridge`; its manifest allows only this extension's store id (`chrome-extension://<id>/`, or the Firefox add-on id).

### Host access: `http://*/*`, `https://*/*`, `<all_urls>`

```text
All-site access (`<all_urls>`) is granted at install for the fixed bookmarks bar, so the optional `http://*/*` and `https://*/*` patterns add no further prompt. (1) When the user runs Check Dead Links, Metadata Fetcher, Refresh Site Icons, Index Page Text (which keeps the readable text of the pages on this device for search), or Fetch Covers (which keeps a small copy of each page's preview image on this device for the manager's cards), the extension still limits the browser request to the sites of the bookmarks in that run (each site with its subdomains, so its own redirects and icon files stay inside), so it can request the bookmarked pages (and, for Refresh Site Icons, an icon file on each bookmarked site; for Fetch Covers, the preview image a page names, on its own site or another granted site) directly; a run over more than 20 sites uses all websites, which is already granted. Ask AI can also check bookmarked links the same way. Requests are sent without cookies. Check Dead Links, Metadata Fetcher, Refresh Site Icons, and Fetch Covers read only the page head (titles, descriptions, icon links, preview images); Index Page Text downloads each page, up to 2 MB, and keeps only its readable text. If the user revokes the all-site access later, the bar is no longer injected and these tools lose that access. (2) When the user clicks Verify Service or Refresh Models for an AI provider, the same grant covers that one provider origin, so no second prompt appears. (3) When the user turns on Read page content in the AI settings, folder recommendations, Auto-Tagging, and Content Summarizer use the all-site access already granted, downloading the pages without cookies and sending their readable text to the AI provider the user configured. Pages on the local network are not read while Skip Local Network Pages is on (the default). If the user declines the setting, it stays off.
```

Code: `webAccess` and `pageReading` in `src/lib/permission-catalog.ts`, the per-run sites in `src/lib/site-access.ts`, `requestProviderHostAccess` in `src/services/ai-settings.ts`, `requestWithTimeout` in `src/services/bookmark-network-tools.ts` (`credentials: 'omit'`), `readPageText` in `src/services/page-reader.ts`, and `scanPageTexts` in `src/services/page-text.ts` (the per-page size limit is `max_bytes` in `apps/extension/config/bookmarks/page-text.toml`).

### Host access: `<all_urls>` for the fixed bar and Capture Covers While Browsing

```text
Granted at install because the `web-bookmarks-bar` content script matches `<all_urls>`. It draws a fixed horizontal strip at the top of ordinary web pages, showing the direct children of the browser's bookmarks bar; bookmarks open in a new tab and folders open a nested menu. The bar receives bookmark titles and addresses from the background and does not read page text or send page data. The optional declaration for "Capture Covers While Browsing" uses the same grant: Settings still explains why the setting needs it (off by default), but no new site-access prompt appears. With it, when a bookmarked page finishes loading in the active tab of the focused window, the extension waits a moment, checks the tab still shows that page, and takes one picture of the visible tab with tabs.captureVisibleTab, which browsers allow without a click only with <all_urls>; the http and https patterns are not enough. The picture is shrunk and kept on this device as the bookmark's cover in the manager's cards; it is never sent anywhere. No picture is taken in private windows unless the user also turns on "Also Capture in Private Windows" (off by default) and the browser lets the extension run there, and none of the extension's or the browser's own pages, of local files, of pages that are not bookmarked, or of sites the user lists under "Never Capture These Sites". The extension reads the address of pages that load in the active tab only to compare it with the bookmarks. Turning the setting off stops the pictures.
```

Code: `src/entrypoints/web-bookmarks-bar.content/`, `src/services/web-bookmarks-bar.ts`, `browseCovers` in `src/lib/permission-catalog.ts`, `src/services/browse-covers.ts`, `shrinkTabPicture` in `src/services/covers.ts`, and `src/lib/cover-store.ts`.

### Bookmarks page override (Chrome and Edge)

Not a permission, but reviewers check it. The `chrome_url_overrides.bookmarks` key replaces the browser's Bookmarks page with the Bookmark Scout manager. The listing says so in its own paragraph, as the Chrome Web Store expects for page overrides. The popup and side panel also open the manager with **Open bookmark manager**, which is the only way in from Firefox.

## Remote code (Chrome Web Store)

Answer "No, I am not using remote code." All JavaScript ships in the package. The only network calls are user-triggered requests to bookmarked pages and to the user's chosen AI provider API, and their responses are treated as data.

## Linter results

`bunx addons-linter@latest --output json apps/extension/dist/firefox-mv3` (addons-linter 10.14.0) on 2026-10-23 reported 0 errors, 0 notices, and 8 warnings, on the 0.3.4 build and again on the 0.3.5 release package (`bookmark-scout-v0.3.5-firefox.zip`), with the same warnings in the same chunks. On 2026-10-31 the first Manifest V3 build for Firefox reported the same with addons-linter 10.15.0. Since `gecko_android` was removed (2026-11-01), there are 9 warnings: the Android one below as well. The four manifest warnings of 2026-10-01 (`MANIFEST_PERMISSIONS` for `favicon` and `sidePanel`, `MISSING_DATA_COLLECTION_PERMISSIONS`, `MISSING_ADDON_ID`) are fixed. What remains is third-party library code:

| Code | Where | Meaning and action |
| --- | --- | --- |
| `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION` (1) | `manifest.json` | Firefox for Android supports `data_collection_permissions` from 142. The manifest has no `gecko_android` on purpose: AMO would mark the add-on compatible with Android, which has no bookmarks API, and lock that setting. Explain in reviewer notes. |
| `DANGEROUS_EVAL` (2) | `background.js`, `chunks/settings-storage-*.js` | Zod 4's capability probe `Function('')` inside `try`/`catch`. The extension CSP blocks it, and Zod falls back to its non-JIT path. Explain in reviewer notes. |
| `UNSAFE_VAR_ASSIGNMENT` (2) | `chunks/mount-extension-page-*.js` | React DOM's `dangerouslySetInnerHTML` support. The extension source never uses `dangerouslySetInnerHTML` or `innerHTML` (checked with `grep`). Explain in reviewer notes. |
| `UNSAFE_VAR_ASSIGNMENT` (2) | `chunks/page-reader.lazy-*.js` | Mozilla Readability moving markup inside its own copy of a downloaded page, a document from `DOMParser` that runs no scripts and is never shown. Explain in reviewer notes. |
| `UNSAFE_VAR_ASSIGNMENT` (1) | `chunks/AskAIPanel.lazy-*.js` | The Markdown parser behind the Ask AI answers decoding a named character reference (`&name;`) through a detached element (`decode-named-character-reference`). Explain in reviewer notes. |
| `UNSAFE_VAR_ASSIGNMENT` (1) | `chunks/AskAIPanel.lazy-*.js` | "Unsafe call to `document().write`": the same parser (`mdast-util-from-markdown`) calls `write` on its own tokenizer object, not on a DOM document. Explain in reviewer notes. |

Chrome and Edge have no equivalent offline linter; their review is manual.

## Package size

The 5.1 MB source icon (`icon-original.png`), which no manifest key or source file references, moved from `apps/extension/public/` to `store/assets/`, so it is no longer copied into every package or into the Firefox sources ZIP.
