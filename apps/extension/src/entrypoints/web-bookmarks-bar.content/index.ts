/**
 * A fixed horizontal bookmarks bar at the top of every web page. It is not the browser's own
 * bookmarks bar (extensions cannot draw there); it is an injected strip in the page's content
 * area, isolated in a shadow root so page CSS cannot restyle or hide it.
 */
import {
  WEB_BOOKMARKS_BAR_ICONS_PORT,
  WEB_BOOKMARKS_BAR_MESSAGE,
  type WebBookmarksBarFaviconDisplay,
  type WebBookmarksBarIcon,
  type WebBookmarksBarIconLink,
  type WebBookmarksBarIconsMessage,
  type WebBookmarksBarIconsRequest,
  type WebBookmarksBarItem,
  type WebBookmarksBarResponse,
} from '@/lib/web-bookmarks-bar-protocol';

const HOST_ATTRIBUTE = 'data-bookmark-scout-web-bar';
const SPACER_ATTRIBUTE = 'data-bookmark-scout-web-bar-spacer';
const BASE_HEIGHT_PX = 32;
const ROW_PADDING_PX = 4;
const DEFAULT_FAVICON_SIZE = 16;
const FOLDER_ICON_SIZE = 16;

const FOLDER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`;
const GLOBE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`;

const HOST_STYLES: Readonly<Record<string, string>> = {
  all: 'initial',
  display: 'block',
  position: 'fixed',
  top: '0',
  left: '0',
  right: '0',
  'z-index': '2147483647',
  'unicode-bidi': 'isolate',
  'writing-mode': 'horizontal-tb',
  filter: 'none',
  transform: 'none',
  translate: 'none',
  rotate: 'none',
  scale: 'none',
  opacity: '1',
  visibility: 'visible',
  'pointer-events': 'auto',
};

const STYLES = `
* { box-sizing: border-box; }
.bar {
  display: flex;
  align-items: center;
  gap: 4px;
  height: var(--bar-height, 32px);
  padding: 0 8px;
  background: #ffffff;
  color: #202124;
  border-bottom: 1px solid #dadce0;
  font: 12px/1.2 Arial, sans-serif;
}
.items {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  flex: 1;
  overflow-x: auto;
  scrollbar-width: none;
}
.items::-webkit-scrollbar { display: none; }
.item, .menu-item {
  all: unset;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 160px;
  height: var(--item-height, 24px);
  padding: 0 8px;
  border-radius: 4px;
  color: inherit;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.item:hover, .menu-item:hover { background: #f1f3f4; }
.item:focus-visible, .menu-item:focus-visible { outline: 2px solid #1a73e8; outline-offset: -2px; }
.link { cursor: pointer; }
.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--site-icon-size, 16px);
  height: var(--site-icon-size, 16px);
  flex: 0 0 var(--site-icon-size, 16px);
  color: #80868b;
}
.icon svg { display: block; width: 100%; height: 100%; }
.icon.folder-icon {
  width: 16px;
  height: 16px;
  flex-basis: 16px;
}
.icon.bookmark-favicon { border-radius: 2px; object-fit: contain; }
.label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.menu {
  position: absolute;
  top: var(--bar-height, 32px);
  min-width: 220px;
  max-height: 70vh;
  overflow: auto;
  padding: 4px;
  background: #ffffff;
  color: #202124;
  border: 1px solid #dadce0;
  border-radius: 6px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
  font: 12px/1.2 Arial, sans-serif;
}
.menu[hidden], .children[hidden] { display: none; }
.menu-row { display: block; }
.menu-item { display: flex; width: 100%; max-width: none; }
.children { padding-left: 14px; }
.chevron { display: inline-block; width: 10px; transition: transform 120ms ease; }
.chevron.open { transform: rotate(90deg); }
.empty { padding: 6px 8px; color: #80868b; }
@media (prefers-color-scheme: dark) {
  .bar { background: #202124; color: #e8eaed; border-bottom-color: #3c4043; }
  .item:hover, .menu-item:hover { background: #303134; }
  .icon { color: #9aa0a6; }
  .menu { background: #292a2d; color: #e8eaed; border-color: #3c4043; }
  .empty { color: #9aa0a6; }
}
`;

let iconPort: ReturnType<typeof browser.runtime.connect> | undefined;
let iconById = new Map<string, WebBookmarksBarIcon>();
let requestedIconIds = new Set<string>();
let currentRoot: ShadowRoot | undefined;
let currentItems: WebBookmarksBarItem[] = [];
let currentFavicon: WebBookmarksBarFaviconDisplay = {
  show: true,
  size: DEFAULT_FAVICON_SIZE,
};
let loadGeneration = 0;

function applyStyles(root: ShadowRoot): void {
  try {
    // A constructed sheet is not blocked by the page's Content-Security-Policy for inline styles.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = STYLES;
    root.append(style);
  }
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function icon(markup: string, className: string): HTMLSpanElement {
  const node = element('span', className);
  node.innerHTML = markup;
  return node;
}

function folderIcon(): HTMLSpanElement {
  const node = icon(FOLDER_ICON, 'icon folder-icon');
  node.dataset.iconSource = 'folder';
  return node;
}

function fallbackIcon(id?: string): HTMLSpanElement {
  const node = icon(GLOBE_ICON, 'icon fallback-icon');
  node.dataset.iconSource = 'fallback';
  if (id) node.dataset.iconFor = id;
  return node;
}

function iconSize(favicon: WebBookmarksBarFaviconDisplay): number {
  return favicon.show && Number.isFinite(favicon.size) && favicon.size > 0
    ? favicon.size
    : DEFAULT_FAVICON_SIZE;
}

function iconImage(resolved: WebBookmarksBarIcon, size: number, id?: string): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'icon bookmark-favicon';
  image.src = resolved.src;
  image.alt = '';
  image.width = size;
  image.height = size;
  image.dataset.iconSource = resolved.source;
  if (id) image.dataset.iconFor = id;
  image.addEventListener('error', () => image.replaceWith(fallbackIcon(id)), { once: true });
  return image;
}

/**
 * The popup's `SiteIcon`, filled in progressively: the globe shows until the background sends an
 * icon over the port. Web pages cannot load the extension's `_favicon/` endpoint directly.
 */
function siteIcon(
  item: WebBookmarksBarItem,
  favicon: WebBookmarksBarFaviconDisplay,
): HTMLElement | null {
  if (!favicon.show) return null;
  const resolved = iconById.get(item.id) ?? item.icon;
  return resolved ? iconImage(resolved, iconSize(favicon), item.id) : fallbackIcon(item.id);
}

/** Replaces every placeholder for one link, including copies already open in a folder menu. */
function applyIcon(id: string, resolved: WebBookmarksBarIcon): void {
  if (!currentRoot || !currentFavicon.show) return;
  const size = iconSize(currentFavicon);
  for (const node of currentRoot.querySelectorAll<HTMLElement>('[data-icon-for]')) {
    if (node.dataset.iconFor === id) node.replaceWith(iconImage(resolved, size, id));
  }
}

/** Collect the links a render is about to show; folder descendants are requested on menu open. */
function iconLinks(
  items: readonly WebBookmarksBarItem[],
  recursive: boolean,
): WebBookmarksBarIconLink[] {
  const links: WebBookmarksBarIconLink[] = [];
  const walk = (nodes: readonly WebBookmarksBarItem[]) => {
    for (const item of nodes) {
      if (item.children) {
        if (recursive) walk(item.children);
      } else if (item.url) {
        links.push({ id: item.id, url: item.url });
      }
    }
  };
  walk(items);
  return links;
}

function connectIconPort(): ReturnType<typeof browser.runtime.connect> | undefined {
  const generation = loadGeneration;
  try {
    const port = browser.runtime.connect({ name: WEB_BOOKMARKS_BAR_ICONS_PORT });
    port.onDisconnect.addListener(() => {
      if (iconPort === port) iconPort = undefined;
    });
    port.onMessage.addListener((message) => {
      if (generation !== loadGeneration) return;
      const { id, icon: resolved } = message as WebBookmarksBarIconsMessage;
      if (!id || !resolved) return;
      iconById.set(id, resolved);
      applyIcon(id, resolved);
    });
    return port;
  } catch {
    return undefined;
  }
}

function requestIcons(links: readonly WebBookmarksBarIconLink[]): void {
  if (!currentFavicon.show || links.length === 0) return;
  const fresh = links.filter((link) => !requestedIconIds.has(link.id));
  if (fresh.length === 0) return;
  iconPort ??= connectIconPort();
  if (!iconPort) return;
  try {
    iconPort.postMessage({
      links: fresh,
      size: iconSize(currentFavicon),
    } satisfies WebBookmarksBarIconsRequest);
    for (const link of fresh) requestedIconIds.add(link.id);
  } catch {
    iconPort = undefined;
  }
}

function disconnectIcons(): void {
  if (iconPort) {
    iconPort.disconnect();
    iconPort = undefined;
  }
  iconById = new Map();
  requestedIconIds = new Set();
}

/** The bar grows with a larger favicon setting, as the popup's bookmark rows do. */
function applyFaviconDisplay(
  host: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
): void {
  const size = iconSize(favicon);
  const height = Math.max(BASE_HEIGHT_PX, size + ROW_PADDING_PX * 2);
  host.style.setProperty('--site-icon-size', `${size}px`, 'important');
  host.style.setProperty('--item-height', `${Math.max(24, size)}px`, 'important');
  host.style.setProperty('--bar-height', `${height}px`, 'important');
  host.style.setProperty('height', `${height}px`, 'important');
  const spacer = document.body?.querySelector<HTMLElement>(`[${SPACER_ATTRIBUTE}]`);
  if (spacer) {
    spacer.style.height = `${height}px`;
    spacer.style.flexBasis = `${height}px`;
  }
}

/** Open a URL the same way Chrome's bookmarks bar does: in a new tab. */
function openUrl(url: string | undefined): void {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

function renderMenuItems(
  items: readonly WebBookmarksBarItem[],
  container: HTMLElement,
  menu: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
  depth = 0,
): void {
  for (const item of items) {
    if (item.children) {
      const row = element('div', 'menu-row');
      const button = element('button', 'menu-item folder');
      button.type = 'button';
      const chevron = element('span', 'chevron');
      chevron.textContent = '›';
      const label = element('span', 'label');
      label.textContent = item.title;
      button.append(chevron, folderIcon(), label);
      const children = element('div', 'children');
      children.hidden = true;
      // Folders keep the popup's fixed 16px glyph, whatever the favicon size setting is.
      children.style.paddingLeft = `${FOLDER_ICON_SIZE + depth * 12}px`;
      renderMenuItems(item.children, children, menu, favicon, depth + 1);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        children.hidden = !children.hidden;
        chevron.classList.toggle('open', !children.hidden);
      });
      row.append(button, children);
      container.append(row);
      continue;
    }
    const link = element('a', 'menu-item link');
    link.href = item.url ?? '#';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.dataset.itemId = item.id;
    const linkIcon = siteIcon(item, favicon);
    if (linkIcon) link.append(linkIcon);
    const label = element('span', 'label');
    label.textContent = item.title;
    link.append(label);
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      openUrl(item.url);
      menu.hidden = true;
    });
    container.append(link);
  }
}

function showFolderMenu(
  trigger: HTMLElement,
  item: WebBookmarksBarItem,
  menu: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
): void {
  const rect = trigger.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 228))}px`;
  menu.replaceChildren();
  if (item.children?.length) {
    renderMenuItems(item.children, menu, menu, favicon);
    requestIcons(iconLinks(item.children, true));
  } else {
    const empty = element('div', 'empty');
    empty.textContent = '—';
    menu.append(empty);
  }
  menu.hidden = false;
}

function renderItems(
  items: readonly WebBookmarksBarItem[],
  list: HTMLElement,
  menu: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
): void {
  list.replaceChildren();
  for (const item of items) {
    if (item.children) {
      const button = element('button', 'item folder');
      button.type = 'button';
      button.dataset.itemId = item.id;
      button.append(folderIcon());
      const label = element('span', 'label');
      label.textContent = item.title;
      button.append(label);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        showFolderMenu(button, item, menu, favicon);
      });
      list.append(button);
      continue;
    }
    const link = element('a', 'item link');
    link.href = item.url ?? '#';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.dataset.itemId = item.id;
    const linkIcon = siteIcon(item, favicon);
    if (linkIcon) link.append(linkIcon);
    const label = element('span', 'label');
    label.textContent = item.title;
    link.append(label);
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      openUrl(item.url);
    });
    list.append(link);
  }
}

/** Keep the page's normal content below the fixed bar, as the browser's own bar does. */
function addSpacer(): void {
  if (!document.body || document.body.querySelector(`[${SPACER_ATTRIBUTE}]`)) return;
  const spacer = document.createElement('div');
  spacer.setAttribute(SPACER_ATTRIBUTE, '');
  spacer.style.cssText = `height:${BASE_HEIGHT_PX}px;width:100%;flex:0 0 ${BASE_HEIGHT_PX}px;`;
  document.body.prepend(spacer);
}

async function load(
  items: HTMLElement,
  menu: HTMLElement,
  host: HTMLElement,
  root: ShadowRoot,
): Promise<void> {
  const generation = ++loadGeneration;
  disconnectIcons();
  currentRoot = root;
  try {
    // The tree contains no icon data, so the bar can render without waiting on the icon cache.
    const response = (await browser.runtime.sendMessage({
      type: WEB_BOOKMARKS_BAR_MESSAGE,
    })) as WebBookmarksBarResponse | undefined;
    if (generation !== loadGeneration) return;
    currentItems = response?.items ?? [];
    currentFavicon = response?.favicon ?? {
      show: true,
      size: DEFAULT_FAVICON_SIZE,
    };
    applyFaviconDisplay(host, currentFavicon);
    renderItems(currentItems, items, menu, currentFavicon);
    requestIcons(iconLinks(currentItems, false));
  } catch {
    if (generation !== loadGeneration) return;
    currentItems = [];
    currentFavicon = { show: true, size: DEFAULT_FAVICON_SIZE };
    applyFaviconDisplay(host, currentFavicon);
    renderItems([], items, menu, currentFavicon);
  }
}

function mount(): void {
  if (document.documentElement.querySelector(`[${HOST_ATTRIBUTE}]`)) return;
  const host = document.createElement('div');
  host.setAttribute(HOST_ATTRIBUTE, '');
  for (const [name, value] of Object.entries(HOST_STYLES)) {
    host.style.setProperty(name, value, 'important');
  }
  const root = host.attachShadow({ mode: 'open' });
  applyStyles(root);
  const bar = element('div', 'bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Bookmarks bar');
  const items = element('div', 'items');
  items.dataset.slot = 'items';
  bar.append(items);
  const menu = element('div', 'menu');
  menu.hidden = true;
  menu.dataset.slot = 'menu';
  root.append(bar, menu);
  document.documentElement.append(host);
  addSpacer();
  applyFaviconDisplay(host, currentFavicon);

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.composedPath().includes(host)) menu.hidden = true;
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') menu.hidden = true;
    },
    true,
  );
  // Settings and saved icons can change while a page stays open; the popup follows them at once.
  browser.storage.onChanged.addListener((changes, areaName) => {
    const keys = Object.keys(changes);
    const settingsChanged =
      (areaName === 'sync' &&
        keys.some((key) => key === 'settings' || key === 'settings.list')) ||
      (areaName === 'local' &&
        keys.some((key) => key === 'settings' || key === 'site-icons.cache'));
    if (settingsChanged) void load(items, menu, host, root);
  });

  void load(items, menu, host, root);
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    mount();
  },
});
