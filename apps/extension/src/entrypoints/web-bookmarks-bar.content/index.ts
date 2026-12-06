/**
 * A fixed horizontal bookmarks bar at the top of every web page. It is not the browser's own
 * bookmarks bar (extensions cannot draw there); it is an injected strip in the page's content
 * area, isolated in a shadow root so page CSS cannot restyle or hide it.
 */
import {
  WEB_BOOKMARKS_BAR_MESSAGE,
  type WebBookmarksBarItem,
  type WebBookmarksBarResponse,
} from '@/lib/web-bookmarks-bar-protocol';

const HOST_ATTRIBUTE = 'data-bookmark-scout-web-bar';
const SPACER_ATTRIBUTE = 'data-bookmark-scout-web-bar-spacer';
const HEIGHT_PX = 32;

const FOLDER_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1.5 3.5h4.8l1.4 1.8h6.8v7.2H1.5z"/></svg>';
const LINK_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M4.5 2h7A1.5 1.5 0 0 1 13 3.5v9a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 12.5v-9A1.5 1.5 0 0 1 4.5 2Zm0 1.5v9h7v-9z"/></svg>';

const HOST_STYLES: Readonly<Record<string, string>> = {
  all: 'initial',
  display: 'block',
  position: 'fixed',
  top: '0',
  left: '0',
  right: '0',
  height: `${HEIGHT_PX}px`,
  margin: '0',
  padding: '0',
  border: '0',
  background: 'transparent',
  overflow: 'visible',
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
  height: ${HEIGHT_PX}px;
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
  height: 24px;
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
.icon { display: inline-flex; width: 14px; height: 14px; flex: 0 0 14px; }
.icon svg { width: 14px; height: 14px; }
.label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.menu {
  position: absolute;
  top: ${HEIGHT_PX}px;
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
  .menu { background: #292a2d; color: #e8eaed; border-color: #3c4043; }
  .empty { color: #9aa0a6; }
}
`;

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

function icon(markup: string): HTMLSpanElement {
  const node = element('span', 'icon');
  node.innerHTML = markup;
  return node;
}

/** Opens a URL the same way Chrome's bookmarks bar does: in a new tab. */
function openUrl(url: string | undefined): void {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

function renderMenuItems(
  items: readonly WebBookmarksBarItem[],
  container: HTMLElement,
  menu: HTMLElement,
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
      button.append(chevron, icon(FOLDER_ICON), label);
      const children = element('div', 'children');
      children.hidden = true;
      children.style.paddingLeft = `${depth * 12}px`;
      renderMenuItems(item.children, children, menu, depth + 1);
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
    link.append(icon(LINK_ICON));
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
): void {
  const rect = trigger.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 228))}px`;
  menu.replaceChildren();
  if (item.children?.length) {
    renderMenuItems(item.children, menu, menu);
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
): void {
  list.replaceChildren();
  for (const item of items) {
    if (item.children) {
      const button = element('button', 'item folder');
      button.type = 'button';
      button.dataset.itemId = item.id;
      button.append(icon(FOLDER_ICON));
      const label = element('span', 'label');
      label.textContent = item.title;
      button.append(label);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        showFolderMenu(button, item, menu);
      });
      list.append(button);
      continue;
    }
    const link = element('a', 'item link');
    link.href = item.url ?? '#';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.dataset.itemId = item.id;
    link.append(icon(LINK_ICON));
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
  spacer.style.cssText = `height:${HEIGHT_PX}px;width:100%;flex:0 0 ${HEIGHT_PX}px;`;
  document.body.prepend(spacer);
}

async function load(items: HTMLElement, menu: HTMLElement): Promise<void> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: WEB_BOOKMARKS_BAR_MESSAGE,
    })) as WebBookmarksBarResponse | undefined;
    renderItems(response?.items ?? [], items, menu);
  } catch {
    renderItems([], items, menu);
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

  void load(items, menu);
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    mount();
  },
});
