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
  type WebBookmarksBarSettings,
} from '@/lib/web-bookmarks-bar-protocol';

const HOST_ATTRIBUTE = 'data-bookmark-scout-web-bar';
const BASE_HEIGHT_PX = 32;
const ROW_PADDING_PX = 4;
const DEFAULT_FAVICON_SIZE = 16;

const FOLDER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`;
const GLOBE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`;
const BUILTIN_FOLDER_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#f9ab00" d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4.2c.7 0 1.4.3 1.8.9l1.3 1.8h7.7A2.5 2.5 0 0 1 23 9.2v8.3a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 3 17.5Z"/><path fill="#ffd580" d="M3 10.5h18v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z"/></svg>`;
const BUILTIN_LINK_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#1a73e8"/><path d="M10.2 13.8a3.2 3.2 0 0 1 0-4.5l1.6-1.6a3.2 3.2 0 0 1 4.5 4.5l-1.1 1.1M13.8 10.2a3.2 3.2 0 0 1 0 4.5l-1.6 1.6a3.2 3.2 0 0 1-4.5-4.5l1.1-1.1" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/></svg>`;

const HOST_STYLES: Readonly<Record<string, string>> = {
  all: 'initial',
  display: 'block',
  position: 'sticky',
  flex: '0 0 auto',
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
[hidden] { display: none !important; }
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
  transition: opacity 120ms ease, transform 120ms ease;
}
.hover-mode .bar { opacity: 0; transform: translateY(-100%); }
.hover-mode:hover .bar, .hover-mode.menu-open .bar { opacity: 1; transform: none; }
.items {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  flex: 1;
  overflow-x: hidden;
  scrollbar-width: none;
}
.item, .menu-item {
  all: unset;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: var(--item-max-width, 160px);
  height: var(--item-height, 24px);
  padding: 0 8px;
  border-radius: 4px;
  color: inherit;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.item:hover, .menu-item:hover { background: #f1f3f4; }
.item.clicked, .menu-item.clicked { background: #d2e3fc; }
.item.clicked:hover, .menu-item.clicked:hover { background: #c7daf7; }
.menu-item.tree-clicked { background: #d2e3fc; }
.menu-item.tree-clicked:hover { background: #c7daf7; }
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
:host(.icons-only) .bar .link .label { display: none; }
.overflow {
  all: unset;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 28px;
  width: 28px;
  height: var(--item-height, 24px);
  border-radius: 4px;
  color: inherit;
  cursor: pointer;
}
.overflow:hover { background: #f1f3f4; }
.overflow:focus-visible { outline: 2px solid #1a73e8; outline-offset: -2px; }
.label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.menu {
  position: absolute;
  top: var(--bar-height, 32px);
  min-width: var(--menu-column-width, 229px);
  max-width: calc(100vw - 16px);
  max-height: calc(var(--menu-max-rows, 30) * var(--item-height, 24px) + 8px);
  overflow-x: auto;
  overflow-y: auto;
  scrollbar-width: none;
  padding: 4px;
  background: #ffffff;
  color: #202124;
  border: 1px solid #dadce0;
  border-radius: 6px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
  font: 12px/1.2 Arial, sans-serif;
  column-width: auto;
  column-gap: 8px;
}
.menu.multi-column { column-width: var(--menu-column-width, 229px); }
.menu::-webkit-scrollbar { display: none; }
.menu-row, .menu-item { break-inside: avoid; }
.menu[hidden], .children[hidden] { display: none; }
.menu-row { display: block; }
.menu-item { display: flex; width: 100%; max-width: none; }
.menu-item.folder .chevron { margin-left: auto; }
.children { padding-left: 14px; }
.chevron { display: inline-block; width: 10px; transition: transform 120ms ease; }
.chevron.open { transform: rotate(90deg); }
.empty { padding: 6px 8px; color: #80868b; }
@media (prefers-color-scheme: dark) {
  .bar { background: #202124; color: #e8eaed; border-bottom-color: #3c4043; }
  .item:hover, .menu-item:hover, .overflow:hover { background: #303134; }
  .item.clicked, .menu-item.clicked { background: #28436a; }
  .item.clicked:hover, .menu-item.clicked:hover { background: #31507d; }
  .menu-item.tree-clicked { background: #28436a; }
  .menu-item.tree-clicked:hover { background: #31507d; }
  .icon { color: #9aa0a6; }
  .menu { background: #292a2d; color: #e8eaed; border-color: #3c4043; }
  .empty { color: #9aa0a6; }
}
`;

function defaultBarSettings(): WebBookmarksBarSettings {
  return {
    enabled: true,
    iconStyle: 'popup',
    itemMaxWidth: 160,
    menuMultiColumn: true,
    menuColumnWidth: 229,
    menuMaxRows: 30,
    hoverMenu: false,
    hoverEdgePx: 10,
    hoverOpenDelayMs: 50,
    hoverCloseDistancePx: 100,
    newestFirst: false,
    iconsOnly: false,
    newTabAlways: true,
    middleClickFolder: true,
    displayMode: 'always',
  };
}

let barSettings: WebBookmarksBarSettings = defaultBarSettings();
let iconPort: ReturnType<typeof browser.runtime.connect> | undefined;
let iconById = new Map<string, WebBookmarksBarIcon>();
let requestedIconIds = new Set<string>();
let currentRoot: ShadowRoot | undefined;
let currentHost: HTMLElement | undefined;
let currentMenu: HTMLElement | undefined;
let currentItems: WebBookmarksBarItem[] = [];
let currentOverflowItems: WebBookmarksBarItem[] = [];
let overflowLayoutPending = false;
let overflowObserver: ResizeObserver | undefined;
let submenuPanels: HTMLElement[] = [];
let menuLeaveTimer: number | undefined;
let clickedBookmarkId: string | undefined;
const treeClickedIds = new Map<string, string>();
let currentFavicon: WebBookmarksBarFaviconDisplay = {
  show: true,
  size: DEFAULT_FAVICON_SIZE,
};
let loadGeneration = 0;
let hoverTimer: number | undefined;
let hoverMenuShown = false;

function markClickedBookmark(itemId: string, node: HTMLElement): void {
  clickedBookmarkId = itemId;
  currentRoot?.querySelectorAll('.bar .clicked').forEach((node) => {
    node.classList.remove('clicked');
  });
  node.classList.add('clicked');
}

function restoreClickedState(node: HTMLElement, itemId: string): void {
  node.classList.toggle('clicked', clickedBookmarkId === itemId);
}

function treeKeyOf(menu: HTMLElement): string {
  return menu.dataset.treeKey ?? 'menu';
}

function restoreTreeClickedState(menu: HTMLElement, itemId: string, node: HTMLElement): void {
  node.classList.toggle('tree-clicked', treeClickedIds.get(treeKeyOf(menu)) === itemId);
}

function markTreeClicked(menu: HTMLElement, itemId: string, node: HTMLElement): void {
  treeClickedIds.set(treeKeyOf(menu), itemId);
  menu.querySelectorAll('.tree-clicked').forEach((node) => {
    node.classList.remove('tree-clicked');
  });
  node.classList.add('tree-clicked');
}

function clearTreeClickedStates(): void {
  treeClickedIds.clear();
  currentRoot?.querySelectorAll('.tree-clicked').forEach((node) => {
    node.classList.remove('tree-clicked');
  });
}

function clearClickedBookmark(): void {
  clickedBookmarkId = undefined;
  clearTreeClickedStates();
  currentRoot?.querySelectorAll('.bar .clicked').forEach((node) => {
    node.classList.remove('clicked');
  });
}

function hoverClickedBookmark(itemId: string, node: HTMLElement): void {
  if (clickedBookmarkId === undefined || clickedBookmarkId === itemId) return;
  markClickedBookmark(itemId, node);
}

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
  const builtin = barSettings.iconStyle === 'builtin';
  const node = icon(
    builtin ? BUILTIN_FOLDER_ICON : FOLDER_ICON,
    `icon folder-icon${builtin ? ' builtin-icon' : ''}`,
  );
  node.dataset.iconSource = builtin ? 'builtin' : 'folder';
  return node;
}

function builtinLinkIcon(): HTMLSpanElement {
  const node = icon(BUILTIN_LINK_ICON, 'icon builtin-icon');
  node.dataset.iconSource = 'builtin';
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
 * icon over the port. The built-in style uses local SVG instead and never opens the port.
 */
function siteIcon(
  item: WebBookmarksBarItem,
  favicon: WebBookmarksBarFaviconDisplay,
): HTMLElement | null {
  if (!favicon.show) return null;
  if (barSettings.iconStyle === 'builtin') return builtinLinkIcon();
  const resolved = iconById.get(item.id) ?? item.icon;
  return resolved ? iconImage(resolved, iconSize(favicon), item.id) : fallbackIcon(item.id);
}

/** Replaces every placeholder for one link, including copies already open in a folder menu. */
function applyIcon(id: string, resolved: WebBookmarksBarIcon): void {
  if (!currentRoot || !currentFavicon.show || barSettings.iconStyle !== 'popup') return;
  const size = iconSize(currentFavicon);
  for (const node of currentRoot.querySelectorAll<HTMLElement>('[data-icon-for]')) {
    if (node.dataset.iconFor === id) node.replaceWith(iconImage(resolved, size, id));
  }
}

function orderedItems(items: readonly WebBookmarksBarItem[]): WebBookmarksBarItem[] {
  const copy = items.map((item) =>
    item.children ? { ...item, children: orderedItems(item.children) } : { ...item },
  );
  return barSettings.newestFirst ? copy.reverse() : copy;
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

function collectUrls(items: readonly WebBookmarksBarItem[]): string[] {
  return items.flatMap((item) =>
    item.children ? collectUrls(item.children) : item.url ? [item.url] : [],
  );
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
  if (!currentFavicon.show || barSettings.iconStyle !== 'popup' || links.length === 0) return;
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

function isNewTabPage(): boolean {
  try {
    const url = new URL(location.href);
    return (
      (url.protocol === 'chrome:' && url.pathname === 'newtab') ||
      (url.protocol === 'about:' && url.pathname === 'newtab')
    );
  } catch {
    return false;
  }
}

function applyBarSettings(host: HTMLElement, favicon: WebBookmarksBarFaviconDisplay): void {
  const size = iconSize(favicon);
  const height = Math.max(BASE_HEIGHT_PX, size + ROW_PADDING_PX * 2);
  host.style.setProperty('--site-icon-size', `${size}px`, 'important');
  host.style.setProperty('--item-height', `${Math.max(24, size)}px`, 'important');
  host.style.setProperty('--bar-height', `${height}px`, 'important');
  host.style.setProperty('--item-max-width', `${barSettings.itemMaxWidth}px`, 'important');
  host.style.setProperty('--menu-column-width', `${barSettings.menuColumnWidth}px`, 'important');
  host.style.setProperty('--menu-max-rows', `${barSettings.menuMaxRows}`, 'important');
  host.style.setProperty('height', `${height}px`, 'important');
  host.classList.toggle('icons-only', barSettings.iconsOnly);
  host.classList.toggle('single-column', !barSettings.menuMultiColumn);
  host.classList.toggle(
    'hover-mode',
    barSettings.displayMode === 'hover' && !(barSettings.newTabAlways && isNewTabPage()),
  );
}

function setBarEnabled(host: HTMLElement, enabled: boolean): void {
  // Start hidden and only show after the persisted setting is loaded. Otherwise the
  // default-enabled bar is painted for a moment while the async message round-trip waits
  // on the bookmark tree, producing a white flash when the bar is actually disabled.
  // Use inline display: the host has display:block !important, which overrides `hidden`.
  host.style.setProperty('display', enabled ? 'block' : 'none', 'important');
  if (!enabled && currentMenu) {
    currentMenu.hidden = true;
    closeSubmenus();
  }
}

/** Open a URL the same way Chrome's bookmarks bar does: in a new tab. */
function openUrl(url: string | undefined): void {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

function closeSubmenus(): void {
  for (const panel of submenuPanels) panel.hidden = true;
  submenuPanels = [];
}

function closeSubmenuFrom(panel: HTMLElement): void {
  const index = submenuPanels.indexOf(panel);
  if (index < 0) return;
  for (const child of submenuPanels.slice(index)) child.hidden = true;
  submenuPanels = submenuPanels.slice(0, index);
}

function closeDescendantSubmenus(parent: HTMLElement): void {
  const index = submenuPanels.indexOf(parent);
  if (index < 0) {
    closeSubmenus();
    return;
  }
  for (const child of submenuPanels.slice(index + 1)) child.hidden = true;
  submenuPanels = submenuPanels.slice(0, index + 1);
}

function hideMenu(): void {
  clearTimeout(menuLeaveTimer);
  closeSubmenus();
  if (!currentMenu) return;
  currentMenu.hidden = true;
  currentHost?.classList.remove('menu-open');
  hoverMenuShown = false;
}

/** A menu with multi-column overflow has no visible scrollbar; the wheel scrolls it sideways. */
function enableMenuWheel(menu: HTMLElement): void {
  if (menu.dataset.wheelReady === '1') return;
  menu.dataset.wheelReady = '1';
  menu.addEventListener(
    'wheel',
    (event) => {
      if (event.deltaX !== 0 || menu.scrollWidth <= menu.clientWidth) return;
      event.preventDefault();
      menu.scrollLeft = Math.max(
        0,
        Math.min(menu.scrollWidth - menu.clientWidth, menu.scrollLeft + event.deltaY),
      );
    },
    { passive: false },
  );
}

/** Use columns only when the menu has more rows than the configured single-column limit. */
function applyMenuColumns(menu: HTMLElement): void {
  menu.classList.remove('multi-column');
  if (!barSettings.menuMultiColumn) return;
  if (menu.children.length > barSettings.menuMaxRows) menu.classList.add('multi-column');
}

function isNodeWithinMenu(target: EventTarget | null, menu: HTMLElement): boolean {
  return target instanceof Node && menu.contains(target);
}

function pointerEnteredSubmenu(event: MouseEvent): boolean {
  const target = event.relatedTarget;
  return submenuPanels.some((panel) => !panel.hidden && isNodeWithinMenu(target, panel));
}

function pointerEnteredTopBarFolder(event: MouseEvent): boolean {
  const target = event.relatedTarget;
  return target instanceof Element && target.closest('.bar .item.folder') !== null;
}

function pointerEnteredDescendantSubmenu(event: MouseEvent, parent: HTMLElement): boolean {
  const target = event.relatedTarget;
  const index = submenuPanels.indexOf(parent);
  if (index < 0) return false;
  return submenuPanels
    .slice(index + 1)
    .some((panel) => !panel.hidden && isNodeWithinMenu(target, panel));
}

/** Hide a menu as soon as the pointer leaves it, unless it moved into one of its submenus. */
function enableMenuDismiss(menu: HTMLElement, onLeave: (event: MouseEvent) => void): void {
  if (menu.dataset.dismissReady === '1') return;
  menu.dataset.dismissReady = '1';
  menu.addEventListener('mouseenter', () => clearTimeout(menuLeaveTimer));
  menu.addEventListener('mouseleave', (event) => {
    clearTimeout(menuLeaveTimer);
    onLeave(event);
  });
}

/** Open a folder in its own menu panel to the right, like the browser's bookmarks bar. */
function showSubmenu(
  trigger: HTMLElement,
  item: WebBookmarksBarItem,
  parent: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
): void {
  closeDescendantSubmenus(parent);
  const panel = element('div', 'menu submenu');
  panel.hidden = true;
  panel.dataset.slot = 'submenu';
  currentRoot?.append(panel);
  enableMenuWheel(panel);
  enableMenuDismiss(panel, (event) => {
    if (clickedBookmarkId !== undefined) return;
    if (pointerEnteredDescendantSubmenu(event, panel)) return;
    closeSubmenuFrom(panel);
  });
  panel.dataset.treeKey = item.id;
  if (item.children?.length) {
    renderMenuItems(item.children, panel, panel, favicon);
  } else {
    const empty = element('div', 'empty');
    empty.textContent = '—';
    panel.append(empty);
  }
  panel.hidden = false;
  applyMenuColumns(panel);
  const rect = trigger.getBoundingClientRect();
  const { height } = panel.getBoundingClientRect();
  panel.style.left = `${rect.right}px`;
  panel.style.top = `${Math.max(8, Math.min(rect.top - 4, window.innerHeight - height - 8))}px`;
  submenuPanels.push(panel);
  requestIcons(iconLinks(item.children ?? [], true));
}

function renderMenuItems(
  items: readonly WebBookmarksBarItem[],
  container: HTMLElement,
  menu: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
): void {
  for (const item of items) {
    if (item.children) {
      const row = element('div', 'menu-row');
      const button = element('button', 'menu-item folder');
      button.type = 'button';
      restoreTreeClickedState(menu, item.id, button);
      const label = element('span', 'label');
      label.textContent = item.title;
      const chevron = element('span', 'chevron');
      chevron.textContent = '›';
      button.append(folderIcon(), label, chevron);
      button.addEventListener('mouseenter', () => {
        markTreeClicked(menu, item.id, button);
        if (!menu.hidden) showSubmenu(button, item, menu, favicon);
      });
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        markTreeClicked(menu, item.id, button);
        showSubmenu(button, item, menu, favicon);
      });
      row.append(button);
      container.append(row);
      continue;
    }
    const link = element('a', 'menu-item link');
    link.href = item.url ?? '#';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.dataset.itemId = item.id;
    restoreTreeClickedState(menu, item.id, link);
    const linkIcon = siteIcon(item, favicon);
    if (linkIcon) link.append(linkIcon);
    const label = element('span', 'label');
    label.textContent = item.title;
    link.append(label);
    link.addEventListener('mouseenter', () => markTreeClicked(menu, item.id, link));
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      markTreeClicked(menu, item.id, link);
      openUrl(item.url);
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
  closeSubmenus();
  enableMenuWheel(menu);
  const rect = trigger.getBoundingClientRect();
  menu.replaceChildren();
  menu.dataset.treeKey = item.id;
  if (item.children?.length) {
    renderMenuItems(item.children, menu, menu, favicon);
    requestIcons(iconLinks(item.children, true));
  } else {
    const empty = element('div', 'empty');
    empty.textContent = '—';
    menu.append(empty);
  }
  menu.hidden = false;
  applyMenuColumns(menu);
  const width = menu.getBoundingClientRect().width;
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  currentHost?.classList.add('menu-open');
}

function showRootMenu(menu: HTMLElement, favicon: WebBookmarksBarFaviconDisplay): void {
  closeSubmenus();
  enableMenuWheel(menu);
  menu.style.left = '8px';
  menu.replaceChildren();
  menu.dataset.treeKey = 'root';
  renderMenuItems(currentItems, menu, menu, favicon);
  requestIcons(iconLinks(currentItems, true));
  menu.hidden = false;
  applyMenuColumns(menu);
  currentHost?.classList.add('menu-open');
  hoverMenuShown = true;
}

function createItemNode(
  item: WebBookmarksBarItem,
  menu: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
): HTMLElement {
  if (item.children) {
    const button = element('button', 'item folder');
    button.type = 'button';
    button.dataset.itemId = item.id;
    restoreClickedState(button, item.id);
    button.append(folderIcon());
    const label = element('span', 'label');
    label.textContent = item.title;
    button.append(label);
    button.addEventListener('mouseenter', () => {
      hoverClickedBookmark(item.id, button);
      if (menu.hidden && clickedBookmarkId === undefined) return;
      clearTimeout(menuLeaveTimer);
      showFolderMenu(button, item, menu, favicon);
    });
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      markClickedBookmark(item.id, button);
      showFolderMenu(button, item, menu, favicon);
    });
    button.addEventListener('auxclick', (event) => {
      if (event.button !== 1 || !barSettings.middleClickFolder) return;
      event.preventDefault();
      for (const url of collectUrls(item.children ?? [])) openUrl(url);
    });
    return button;
  }
  const link = element('a', 'item link');
  link.href = item.url ?? '#';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.dataset.itemId = item.id;
  restoreClickedState(link, item.id);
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
    markClickedBookmark(item.id, link);
    openUrl(item.url);
  });
  return link;
}

/** Chrome-style overflow: a button opens the items that do not fit on the bar. */
function showOverflowMenu(
  trigger: HTMLElement,
  menu: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
): void {
  closeSubmenus();
  enableMenuWheel(menu);
  const rect = trigger.getBoundingClientRect();
  menu.replaceChildren();
  menu.dataset.treeKey = 'overflow';
  if (currentOverflowItems.length > 0) {
    renderMenuItems(currentOverflowItems, menu, menu, favicon);
    requestIcons(iconLinks(currentOverflowItems, true));
  } else {
    const empty = element('div', 'empty');
    empty.textContent = '—';
    menu.append(empty);
  }
  menu.hidden = false;
  applyMenuColumns(menu);
  const width = menu.getBoundingClientRect().width;
  menu.style.left = `${Math.max(
    8,
    Math.min(rect.right - width, window.innerWidth - width - 8),
  )}px`;
  currentHost?.classList.add('menu-open');
}

/** Hide the trailing items when the bar is full and move them into the overflow menu. */
function layoutOverflow(
  items: readonly WebBookmarksBarItem[],
  list: HTMLElement,
  overflow: HTMLButtonElement,
): void {
  if (overflowLayoutPending) return;
  overflowLayoutPending = true;
  const nodes = Array.from(list.children) as HTMLElement[];
  for (const node of nodes) node.hidden = false;
  overflow.hidden = true;
  currentOverflowItems = [];
  if (nodes.length === 0 || list.scrollWidth <= list.clientWidth + 1) {
    overflowLayoutPending = false;
    return;
  }
  const label = browser.i18n.getMessage('askAI_allBookmarks') || 'All bookmarks';
  overflow.textContent = '»';
  overflow.title = label;
  overflow.setAttribute('aria-label', label);
  overflow.hidden = false;
  let visible = nodes.length;
  while (visible > 0 && list.scrollWidth > list.clientWidth + 1) {
    visible -= 1;
    nodes[visible].hidden = true;
  }
  currentOverflowItems = items.slice(visible);
  overflowLayoutPending = false;
}

function renderItems(
  items: readonly WebBookmarksBarItem[],
  list: HTMLElement,
  menu: HTMLElement,
  favicon: WebBookmarksBarFaviconDisplay,
  overflow: HTMLButtonElement,
): void {
  list.replaceChildren();
  for (const item of items) list.append(createItemNode(item, menu, favicon));
  layoutOverflow(items, list, overflow);
}

async function load(
  items: HTMLElement,
  overflow: HTMLButtonElement,
  menu: HTMLElement,
  host: HTMLElement,
  root: ShadowRoot,
): Promise<void> {
  const generation = ++loadGeneration;
  disconnectIcons();
  currentRoot = root;
  currentHost = host;
  currentMenu = menu;
  try {
    // The tree contains no icon data, so the bar can render without waiting on the icon cache.
    const response = (await browser.runtime.sendMessage({
      type: WEB_BOOKMARKS_BAR_MESSAGE,
    })) as WebBookmarksBarResponse | undefined;
    if (generation !== loadGeneration) return;
    barSettings = response?.settings ?? defaultBarSettings();
    currentFavicon = response?.favicon ?? {
      show: true,
      size: DEFAULT_FAVICON_SIZE,
    };
    currentItems = orderedItems(response?.items ?? []);
    applyBarSettings(host, currentFavicon);
    setBarEnabled(host, barSettings.enabled);
    renderItems(currentItems, items, menu, currentFavicon, overflow);
    if (barSettings.enabled) requestIcons(iconLinks(currentItems, false));
  } catch {
    if (generation !== loadGeneration) return;
    barSettings = defaultBarSettings();
    currentItems = [];
    currentFavicon = { show: true, size: DEFAULT_FAVICON_SIZE };
    applyBarSettings(host, currentFavicon);
    setBarEnabled(host, false);
    renderItems([], items, menu, currentFavicon, overflow);
  }
}

function mount(): void {
  if (document.documentElement.querySelector(`[${HOST_ATTRIBUTE}]`)) return;
  const host = document.createElement('div');
  host.setAttribute(HOST_ATTRIBUTE, '');
  for (const [name, value] of Object.entries(HOST_STYLES)) {
    host.style.setProperty(name, value, 'important');
  }
  // HOST_STYLES is display:block !important, so start hidden with the same specificity.
  host.style.setProperty('display', 'none', 'important');
  const root = host.attachShadow({ mode: 'open' });
  applyStyles(root);
  const bar = element('div', 'bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Bookmarks bar');
  const items = element('div', 'items');
  items.dataset.slot = 'items';
  const overflow = element('button', 'overflow');
  overflow.type = 'button';
  overflow.hidden = true;
  bar.append(items, overflow);
  const menu = element('div', 'menu');
  menu.hidden = true;
  menu.dataset.slot = 'menu';
  enableMenuWheel(menu);
  enableMenuDismiss(menu, (event) => {
    if (clickedBookmarkId !== undefined) {
      if (pointerEnteredTopBarFolder(event)) closeSubmenus();
      return;
    }
    if (pointerEnteredSubmenu(event)) return;
    if (pointerEnteredTopBarFolder(event)) {
      closeSubmenus();
      return;
    }
    hideMenu();
  });
  root.append(bar, menu);
  if (document.body) document.body.prepend(host);
  else document.documentElement.append(host);
  applyBarSettings(host, currentFavicon);
  overflow.addEventListener('click', (event) => {
    event.stopPropagation();
    showOverflowMenu(overflow, menu, currentFavicon);
  });
  if (typeof ResizeObserver !== 'undefined') {
    overflowObserver = new ResizeObserver(() => layoutOverflow(currentItems, items, overflow));
    overflowObserver.observe(bar);
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.composedPath().includes(host)) {
        clearClickedBookmark();
        hideMenu();
      }
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') hideMenu();
    },
    true,
  );
  document.addEventListener('mousemove', (event) => {
    clearTimeout(hoverTimer);
    if (!barSettings.enabled || !barSettings.hoverMenu) {
      if (hoverMenuShown) hideMenu();
      return;
    }
    if (event.clientX <= barSettings.hoverEdgePx) {
      if (!hoverMenuShown) {
        hoverTimer = window.setTimeout(() => {
          if (barSettings.enabled && barSettings.hoverMenu) showRootMenu(menu, currentFavicon);
        }, barSettings.hoverOpenDelayMs);
      }
    } else if (hoverMenuShown && event.clientX > barSettings.hoverCloseDistancePx) {
      hideMenu();
    }
  });
  // Settings and saved icons can change while a page stays open; the popup follows them at once.
  browser.storage.onChanged.addListener((changes, areaName) => {
    const keys = Object.keys(changes);
    const settingsChanged =
      (areaName === 'sync' &&
        keys.some((key) => key === 'settings' || key === 'settings.list')) ||
      (areaName === 'local' &&
        keys.some((key) => key === 'settings' || key === 'site-icons.cache'));
    if (settingsChanged) void load(items, overflow, menu, host, root);
  });

  void load(items, overflow, menu, host, root);
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    mount();
  },
});
