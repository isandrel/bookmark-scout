/**
 * The bookmark bar's own elements in a web page: a toolbar of bookmarks and folders, a menu per
 * open folder with its subfolders beside it, a menu with what does not fit, and the bar's own menu.
 * Plain DOM in a closed shadow root (`lib/page-overlay.ts`), so the page cannot read a title or an
 * address in it. Only real clicks and keys act (`isTrusted`), so a page cannot press its buttons.
 *
 * It works like the browser's bar: a click opens a folder, and then moving over the other folders
 * opens theirs; a click elsewhere, Escape, or leaving the page closes them. Links are links, so
 * the status bar and the browser's own right-click menu work, but the background opens them
 * (`services/page-bar.ts`): a page may not open every address a bookmark can hold, and would be
 * told where the visit came from.
 */

import type {
  PageBarFolder,
  PageBarItem,
  PageBarOpenWhere,
  PageBarView,
} from '@/lib/page-bar-protocol';

/** Names the bar's host among what the extension draws in pages. */
export const PAGE_BAR_HOST = 'page-bar';

/** Room between a menu and the window's edges. */
const MENU_EDGE_PX = 4;

/** Lucide (ISC license), as path data. */
const ICONS = {
  bookmark: [
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
    'M3 12h18',
    'M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18',
  ],
  folder: [
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  ],
  overflow: ['m6 17 5-5-5-5', 'm13 17 5-5-5-5'],
  menu: ['M12 5h.01', 'M12 12h.01', 'M12 19h.01'],
  submenu: ['m9 18 6-6-6-6'],
} as const;

const STYLES = `
* { box-sizing: border-box; }
.frame { ${pageOverlayThemeProperties('light')} color: var(--ink);
  font-family: ${PAGE_OVERLAY_FONT_STACK}; font-size: 13px; line-height: 1.3;
  -webkit-font-smoothing: antialiased; }
.frame[data-theme="dark"] { ${pageOverlayThemeProperties('dark')} }
.bar { display: flex; align-items: center; gap: 2px; height: var(--bar-height); padding: 0 6px;
  background: var(--surface); transition: transform 150ms ease-out, visibility 150ms; }
.frame[data-position="top"] .bar { border-bottom: 1px solid var(--line); }
.frame[data-position="bottom"] .bar { border-top: 1px solid var(--line); }
.frame[data-hover] .bar { box-shadow: var(--shadow); }
.frame[data-hidden] .bar { box-shadow: none; opacity: 0; }
.frame[data-hidden][data-position="top"] .bar { transform: translateY(-100%); }
.frame[data-hidden][data-position="bottom"] .bar { transform: translateY(100%); }
.items { display: flex; align-items: center; gap: 2px; flex: 1 1 0; min-width: 0; overflow: hidden; }
.item { display: inline-flex; align-items: center; gap: 6px; flex: none; min-width: 0;
  max-width: var(--item-width); height: 26px; margin: 0; padding: 0 7px; border: 0; border-radius: 6px;
  background: transparent; color: inherit; font: inherit; text-decoration: none; text-align: start;
  white-space: nowrap; cursor: default; user-select: none; -webkit-user-select: none; }
.item[hidden] { display: none; }
.item.square { width: 26px; padding: 0; justify-content: center; }
.item:hover, .item[aria-expanded="true"], .menu .item:focus-visible { background: var(--teal-wash); }
.item:focus { outline: none; }
.item:focus-visible { outline: 2px solid var(--teal); outline-offset: -2px; }
.item > span { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.item svg, .item img { flex: none; width: 16px; height: 16px; }
.item svg { color: var(--ink-soft); }
.item .dots { stroke-width: 3; }
.item img { object-fit: contain; border-radius: 2px; }
.divider { flex: none; width: 1px; height: 16px; margin: 0 4px; background: var(--line); }
.menu { position: absolute; display: flex; flex-direction: column; min-width: 160px;
  max-width: min(var(--menu-width), calc(100vw - ${2 * MENU_EDGE_PX}px)); padding: 4px; overflow-y: auto;
  overscroll-behavior: contain; border: 1px solid var(--line); border-radius: 8px;
  background: var(--surface); box-shadow: var(--shadow); }
.menu .item { width: 100%; max-width: none; height: 28px; }
.menu .item > span { flex: 1 1 auto; }
.menu .submenu { width: 14px; height: 14px; }
.frame[dir="rtl"] .submenu, .frame[dir="rtl"] .flip { transform: scaleX(-1); }
.menu .divider { width: auto; height: 1px; margin: 4px; }
.note { padding: 6px 8px; color: var(--ink-soft); }
@media (prefers-reduced-motion: reduce) { .bar { transition: none; } }
@media (forced-colors: active) { .bar, .menu { border: 1px solid CanvasText; }
  .item:hover, .item[aria-expanded="true"] { outline: 1px solid Highlight; } }
`;

/** What the bar asks for; `index.ts` passes it to the background. */
export type PageBarActions = {
  open: (id: string, where: PageBarOpenWhere) => void;
  loadFolder: (id: string) => Promise<PageBarFolder | null>;
  showFolder: (id: string) => void;
  hideSite: () => void;
  openSettings: () => void;
};

export type PageBar = {
  host: HTMLElement;
  /** Puts the bar in the page, or back in after the page removed it. */
  attach: () => void;
  /** While the bar shows on hover: whether it is slid in. */
  setRevealed: (revealed: boolean) => void;
  /** Whether a menu is open or the keyboard is in the bar, so it must stay. */
  isInUse: () => boolean;
  destroy: () => void;
};

/**
 * How many of the first items fit in `availablePx`, each `gapPx` after the one before, keeping
 * room for the overflow button (`overflowPx`) when not all of them do.
 */
export function countFitting(
  widths: readonly number[],
  availablePx: number,
  overflowPx: number,
  gapPx: number,
): number {
  const total = widths.reduce((sum, width) => sum + width + gapPx, -gapPx);
  if (total <= availablePx) return widths.length;
  let used = overflowPx;
  for (const [index, width] of widths.entries()) {
    used += width + gapPx;
    if (used > availablePx) return index;
  }
  return widths.length;
}

/** Where a click opens a bookmark, by the button and the keys held, as on a link. */
export function openWhere(
  event: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): PageBarOpenWhere {
  if (event.button === 1 || event.ctrlKey || event.metaKey) {
    return event.shiftKey ? 'new_tab' : 'background_tab';
  }
  return event.shiftKey ? 'window' : 'setting';
}

/**
 * Where a menu goes on one axis: at `start`, or, when it does not fit there, ending at `end`; and
 * in any case inside the window, `MENU_EDGE_PX` from its edges.
 */
export function placeMenu(start: number, end: number, size: number, windowPx: number): number {
  const fits = start + size <= windowPx - MENU_EDGE_PX;
  const wanted = fits || end - size < MENU_EDGE_PX ? start : end - size;
  return Math.max(MENU_EDGE_PX, Math.min(wanted, windowPx - MENU_EDGE_PX - size));
}

type OpenMenu = { panel: HTMLElement; opener: HTMLElement };

export function createPageBar(view: PageBarView, actions: PageBarActions): PageBar {
  const { labels, position } = view;
  const { host, root } = createOverlayHost(
    PAGE_BAR_HOST,
    { inset: position === 'top' ? '0 0 auto 0' : 'auto 0 0 0', width: 'auto' },
    STYLES,
  );
  const frame = createOverlayElement('div', 'frame');
  frame.lang = view.lang;
  frame.dir = view.dir;
  frame.dataset.position = position;
  frame.style.setProperty('--bar-height', `${view.heightPx}px`);
  frame.style.setProperty('--item-width', `${view.itemWidthPx}px`);
  frame.style.setProperty('--menu-width', `${view.menuMaxWidthPx}px`);
  frame.toggleAttribute('data-hover', view.display === 'hover');

  const bar = createOverlayElement('div', 'bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', labels.bar);
  const items = createOverlayElement('div', 'items');
  const isRtl = view.dir === 'rtl';
  const signal = new AbortController();
  const listening = { signal: signal.signal };

  /** What a key does on an item where a click made by script would not count as a real one. */
  const keyActions = new WeakMap<HTMLElement, () => void>();
  let menus: OpenMenu[] = [];
  let submenuTimer: ReturnType<typeof setTimeout> | undefined;
  /** What had the focus before a menu took it, to give it back on Escape. */
  let focusBefore: HTMLElement | null = null;
  /** The button of the bar whose menu opened because the pointer moved onto it. */
  let openedByHover: HTMLElement | null = null;
  /** Counts what the pointer asked for, so a folder that answers late opens no menu. */
  let asked = 0;

  const closeMenus = (keep = 0) => {
    clearTimeout(submenuTimer);
    asked += 1;
    for (const { panel, opener } of menus.slice(keep)) {
      panel.remove();
      opener.setAttribute('aria-expanded', 'false');
    }
    menus = menus.slice(0, keep);
  };

  const focusItem = (item: HTMLElement | undefined) => item?.focus({ preventScroll: false });
  const itemsOf = (parent: Element) =>
    [...parent.querySelectorAll<HTMLElement>(':scope > .item, :scope > .items > .item')].filter(
      (item) => !item.hidden,
    );

  /** Closes the menus from `level` on and puts the focus back on what opened the first of them. */
  const closeToOpener = (level: number) => {
    const opener = menus[level]?.opener;
    const hadFocus = root.activeElement !== null;
    closeMenus(level);
    // Opened with the pointer, it never had the focus, which stays where it is in the page.
    if (hadFocus) {
      if (level === 0 && focusBefore?.isConnected) focusBefore.focus({ preventScroll: true });
      else focusItem(opener);
    }
    if (level === 0) focusBefore = null;
  };

  const place = (panel: HTMLElement, opener: HTMLElement, isSubmenu: boolean) => {
    const windowWidth = document.documentElement.clientWidth || window.innerWidth;
    const windowHeight = window.innerHeight;
    const around = opener.getBoundingClientRect();
    const frameBox = frame.getBoundingClientRect();
    const room = windowHeight - view.heightPx - 2 * MENU_EDGE_PX;
    panel.style.maxHeight = `${isSubmenu ? windowHeight - 2 * MENU_EDGE_PX : room}px`;
    const { width, height } = panel.getBoundingClientRect();
    const beside = isSubmenu
      ? { start: around.right, end: around.left }
      : { start: around.left, end: around.right };
    // Right to left, the menu lines up with the opener's other side.
    const left = isRtl
      ? windowWidth -
        width -
        placeMenu(windowWidth - beside.end, windowWidth - beside.start, width, windowWidth)
      : placeMenu(beside.start, beside.end, width, windowWidth);
    const top = isSubmenu
      ? placeMenu(around.top - MENU_EDGE_PX, around.bottom + MENU_EDGE_PX, height, windowHeight)
      : position === 'top'
        ? view.heightPx + MENU_EDGE_PX / 2
        : windowHeight - view.heightPx - MENU_EDGE_PX / 2 - height;
    panel.style.left = `${left - frameBox.left}px`;
    panel.style.top = `${top - frameBox.top}px`;
  };

  const openMenu = (opener: HTMLElement, level: number, content: Node[], focusFirst: boolean) => {
    closeMenus(level);
    const panel = createOverlayElement('div', 'menu');
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', opener.getAttribute('aria-label') ?? opener.textContent ?? '');
    panel.append(...content);
    frame.append(panel);
    opener.setAttribute('aria-expanded', 'true');
    menus.push({ panel, opener });
    place(panel, opener, level > 0);
    if (focusFirst) focusItem(itemsOf(panel)[0]);
  };

  /** Opens a folder's menu once its bookmarks are here, unless something else was asked since. */
  const openFolder = async (
    opener: HTMLElement,
    folderId: string,
    level: number,
    focusFirst: boolean,
  ) => {
    asked += 1;
    const ask = asked;
    const folder = await actions.loadFolder(folderId);
    if (ask !== asked || !folder || !opener.isConnected) return;
    openMenu(opener, level, folderContent(folder, level + 1), focusFirst);
  };

  const button = (label: string, inMenu: boolean) => {
    const node = createOverlayElement('button', 'item');
    node.type = 'button';
    node.tabIndex = -1;
    if (inMenu) node.setAttribute('role', 'menuitem');
    node.setAttribute('aria-label', label);
    // A press on the bar leaves the focus where the user was typing, as the browser's bar does.
    node.addEventListener('mousedown', (event) => event.preventDefault());
    return node;
  };

  const textOf = (title: string) => createOverlayElement('span', undefined, title);

  const bookmarkNode = (item: PageBarItem & { kind: 'bookmark' }, inMenu: boolean) => {
    const link = createOverlayElement('a', 'item');
    link.href = item.url;
    link.rel = 'noreferrer noopener';
    link.tabIndex = -1;
    link.draggable = false;
    link.title = item.title === item.url ? item.url : `${item.title}\n${item.url}`;
    link.setAttribute('aria-label', item.title);
    if (inMenu) link.setAttribute('role', 'menuitem');
    const genericIcon = () => createOverlayIcon(ICONS.bookmark);
    const showsTitle = inMenu || view.buttonStyle === 'icon_title' || !item.icon;
    if (item.icon) {
      const image = createOverlayElement('img');
      image.alt = '';
      image.addEventListener('error', () => {
        image.replaceWith(genericIcon());
        if (!showsTitle) {
          link.classList.remove('square');
          link.append(textOf(item.title));
        }
      });
      image.src = item.icon;
      link.append(image);
    } else link.append(genericIcon());
    if (showsTitle) link.append(textOf(item.title));
    else link.classList.add('square');
    link.addEventListener('mousedown', (event) => event.preventDefault());
    const open = (event: MouseEvent) => {
      // The right button opens the browser's own menu for the link.
      if (event.button > 1) return;
      event.preventDefault();
      if (!event.isTrusted) return;
      closeMenus();
      actions.open(item.id, openWhere(event));
    };
    link.addEventListener('click', open);
    link.addEventListener('auxclick', open);
    keyActions.set(link, () => {
      closeMenus();
      actions.open(item.id, 'setting');
    });
    return link;
  };

  /** A button that opens a menu: a folder, what does not fit, or the bar's own menu. */
  const openerNode = (
    label: string,
    level: number,
    openIt: (opener: HTMLElement, focusFirst: boolean) => void,
  ) => {
    const node = button(label, level > 0);
    node.setAttribute('aria-haspopup', 'menu');
    node.setAttribute('aria-expanded', 'false');
    keyActions.set(node, () => openIt(node, true));
    node.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      const isOpen = node.getAttribute('aria-expanded') === 'true';
      // Moving onto it opened its menu a moment before the click that was meant to.
      if (isOpen && openedByHover === node) openedByHover = null;
      else if (isOpen && level === 0) closeMenus();
      // A click from the keyboard has no press count.
      else openIt(node, event.detail === 0);
    });
    node.addEventListener('pointerenter', (event) => {
      if (!event.isTrusted || event.pointerType === 'touch') return;
      if (node.getAttribute('aria-expanded') === 'true') return;
      clearTimeout(submenuTimer);
      if (level > 0) submenuTimer = setTimeout(() => openIt(node, false), view.submenuDelayMs);
      // With a menu open, moving along the bar opens the next one, as in the browser.
      else if (menus.length > 0) {
        openedByHover = node;
        openIt(node, false);
      }
    });
    return node;
  };

  const folderNode = (item: PageBarItem & { kind: 'folder' }, level: number) => {
    const node = openerNode(item.title, level, (opener, focusFirst) => {
      void openFolder(opener, item.id, level, focusFirst);
    });
    const text = textOf(item.title);
    node.append(createOverlayIcon(ICONS.folder), text);
    // Only a title cut short is told again: a tooltip would cover the menu that opens.
    node.addEventListener('pointerenter', () => {
      node.title = text.scrollWidth > text.clientWidth ? item.title : '';
    });
    if (level > 0) node.append(createOverlayIcon(ICONS.submenu, 'submenu'));
    return node;
  };

  const divider = () => {
    const node = createOverlayElement('div', 'divider');
    node.setAttribute('role', 'separator');
    return node;
  };

  /** `level` is 0 on the bar and the number of menus open around the item in a menu. */
  const itemNode = (item: PageBarItem, level: number): HTMLElement => {
    if (item.kind === 'separator') return divider();
    const node = item.kind === 'folder' ? folderNode(item, level) : bookmarkNode(item, level > 0);
    if (level > 0 && item.kind === 'bookmark') {
      // Resting on a bookmark closes the menu of the folder left for it.
      node.addEventListener('pointerenter', () => {
        clearTimeout(submenuTimer);
        submenuTimer = setTimeout(() => closeMenus(level), view.submenuDelayMs);
      });
    }
    return node;
  };

  const actionNode = (label: string, act: () => void) => {
    const node = button(label, true);
    node.append(textOf(label));
    node.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      closeMenus();
      act();
    });
    return node;
  };

  const showAllNodes = (folder: PageBarFolder) =>
    folder.hasMore
      ? [divider(), actionNode(labels.showAll, () => actions.showFolder(folder.id))]
      : [];

  function folderContent(folder: PageBarFolder, level: number): Node[] {
    if (folder.items.length === 0) return [createOverlayElement('div', 'note', labels.empty)];
    return [...folder.items.map((item) => itemNode(item, level)), ...showAllNodes(folder)];
  }

  // The bar itself. What does not fit moves to the overflow menu, in the same order.
  const barItems = view.folder.items;
  items.append(...barItems.map((item) => itemNode(item, 0)));
  let fitting = barItems.length;
  const overflow = openerNode(labels.overflow, 0, (opener, focusFirst) => {
    const rest = barItems.slice(fitting).map((item) => itemNode(item, 1));
    openMenu(opener, 0, [...rest, ...showAllNodes(view.folder)], focusFirst);
  });
  overflow.title = labels.overflow;
  overflow.classList.add('square');
  overflow.append(createOverlayIcon(ICONS.overflow, 'flip'));
  const ownMenu = openerNode(labels.menu, 0, (opener, focusFirst) => {
    const content = [
      actionNode(labels.hideSite, actions.hideSite),
      actionNode(labels.settings, actions.openSettings),
    ];
    openMenu(opener, 0, content, focusFirst);
  });
  ownMenu.title = labels.menu;
  ownMenu.classList.add('square');
  ownMenu.append(createOverlayIcon(ICONS.menu, 'dots'));
  if (barItems.length === 0) items.append(createOverlayElement('div', 'note', labels.empty));
  bar.append(items, overflow, ownMenu);
  frame.append(bar);
  root.append(frame);

  /** One item of the bar is in the Tab order; the arrow keys move along it. */
  const setTabStop = (node: HTMLElement | undefined) => {
    for (const item of itemsOf(bar)) item.tabIndex = item === node ? 0 : -1;
  };

  const layOut = () => {
    const nodes = [...items.children] as HTMLElement[];
    for (const node of nodes) node.hidden = false;
    overflow.hidden = false;
    if (barItems.length > 0) {
      const gap = Number.parseFloat(getComputedStyle(items).columnGap) || 0;
      const widths = nodes.map((node) => {
        const style = getComputedStyle(node);
        const margins = Number.parseFloat(style.marginLeft) + Number.parseFloat(style.marginRight);
        return node.getBoundingClientRect().width + margins;
      });
      const overflowPx = overflow.getBoundingClientRect().width + gap;
      // `items` was measured beside the overflow button, whose room it gets when all of them fit.
      const available = items.getBoundingClientRect().width + overflowPx;
      fitting = view.folder.hasMore
        ? countFitting([...widths, available], available, overflowPx, gap)
        : countFitting(widths, available, overflowPx, gap);
    }
    for (const [index, node] of nodes.entries()) node.hidden = index >= fitting && index > 0;
    if (barItems.length > 0) fitting = Math.max(1, fitting);
    overflow.hidden = barItems.length === fitting && !view.folder.hasMore;
    setTabStop(itemsOf(bar)[0]);
  };

  const refreshTheme = () => {
    frame.dataset.theme = resolveOverlayTheme(view.theme);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.isTrusted) return;
    const inside = root.activeElement instanceof HTMLElement ? root.activeElement : null;
    const level = menus.length;
    if (event.key === 'Escape') {
      if (level > 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeToOpener(level - 1);
      }
      return;
    }
    // The keyboard is in the page and no menu is open: its keys are the page's.
    if (!inside && level === 0) return;
    const inMenu = level > 0;
    const parent = inMenu ? menus[level - 1].panel : bar;
    const list = itemsOf(parent);
    const at = inside ? list.indexOf(inside) : -1;
    const go = (index: number) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (inMenu && !focusBefore && !inside && document.activeElement instanceof HTMLElement) {
        focusBefore = document.activeElement;
      }
      const item = list[(index + list.length) % list.length];
      if (!inMenu) setTabStop(item);
      focusItem(item);
    };
    const forward = isRtl ? 'ArrowLeft' : 'ArrowRight';
    const back = isRtl ? 'ArrowRight' : 'ArrowLeft';
    const previous = inMenu ? 'ArrowUp' : back;
    const next = inMenu ? 'ArrowDown' : forward;
    if (list.length === 0) return;
    if (event.key === next) go(at + 1);
    else if (event.key === previous) go(at < 0 ? list.length - 1 : at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(list.length - 1);
    else if (event.key === 'Tab' && inMenu) closeMenus();
    else if (inMenu && event.key === back) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (level > 1) closeToOpener(level - 1);
    } else if (
      // Space presses a link too, like any item of a menu; and an arrow opens a menu's opener.
      (event.key === ' ' && inside instanceof HTMLAnchorElement) ||
      (inside?.getAttribute('aria-haspopup') === 'menu' &&
        event.key === (inMenu ? forward : position === 'top' ? 'ArrowDown' : 'ArrowUp'))
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      keyActions.get(inside)?.();
    }
  };

  const attach = () => {
    resetPageZoomAndDirection(host, view.dir);
    refreshTheme();
    showOverlayHost(host);
    layOut();
  };

  window.addEventListener('keydown', onKeyDown, { capture: true, ...listening });
  // The page's own shortcuts do not run on keys typed in the bar.
  for (const type of ['keydown', 'keyup', 'keypress'] as const) {
    host.addEventListener(type, (event) => event.stopPropagation(), listening);
  }
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (menus.length > 0 && !event.composedPath().includes(host)) closeMenus();
    },
    { capture: true, ...listening },
  );
  window.addEventListener('blur', () => closeMenus(), listening);
  window.addEventListener(
    'resize',
    () => {
      closeMenus();
      layOut();
    },
    listening,
  );
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', refreshTheme, listening);

  return {
    host,
    attach,
    setRevealed: (revealed) => {
      frame.toggleAttribute('data-hidden', !revealed);
      host.style.setProperty('pointer-events', revealed ? 'auto' : 'none', 'important');
      if (!revealed) closeMenus();
    },
    isInUse: () => menus.length > 0 || root.activeElement !== null,
    destroy: () => {
      closeMenus();
      signal.abort();
      host.remove();
    },
  };
}
