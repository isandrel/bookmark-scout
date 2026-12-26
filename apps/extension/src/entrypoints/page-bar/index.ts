import {
  PAGE_BAR_MESSAGE,
  type PageBarFolder,
  type PageBarRequest,
  type PageBarView,
} from '@/lib/page-bar-protocol';
import { createPageBar, PAGE_BAR_HOST, type PageBar } from './bar';
import { createPageShift, type PageShift } from './page-shift';

/**
 * The bookmark bar in web pages. The background registers this script for web pages only while
 * Bookmark Bar in Web Pages is on and website access is granted (`services/page-bar.ts`). It runs
 * in the extension's isolated world, once per document, and asks the background what to show;
 * where the answer is nothing, it draws nothing and changes nothing in the page.
 */
export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __bookmarkScoutPageBar?: boolean };
  if (scope.__bookmarkScoutPageBar) return;
  scope.__bookmarkScoutPageBar = true;
  // Pictures, PDFs, and data the browser shows in a page of its own are not web pages.
  if (
    window.top !== window ||
    !/^(?:text\/html|application\/xhtml\+xml)$/.test(document.contentType)
  ) {
    return;
  }

  let drawn: { bar: PageBar; view: PageBarView; key: string; shift: PageShift | null } | null =
    null;
  let folders = new Map<string, Promise<PageBarFolder | null>>();
  /** Set while the tab is hidden: the bar is asked for again when it shows. */
  let isStale = false;
  let revision = 0;
  let reattached = 0;
  let isHidden = false;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let revealTimer: ReturnType<typeof setTimeout> | undefined;
  let isRevealed = false;

  /** False once the extension was updated, turned off, or removed under this page. */
  const isConnected = () => Boolean(browser.runtime?.id);

  const remove = () => {
    clearTimeout(scanTimer);
    clearTimeout(revealTimer);
    scanTimer = undefined;
    revealTimer = undefined;
    drawn?.shift?.release();
    drawn?.bar.destroy();
    drawn = null;
  };

  const ask = async <T>(request: PageBarRequest): Promise<T | null> => {
    if (!isConnected()) {
      remove();
      return null;
    }
    try {
      return ((await browser.runtime.sendMessage(request)) as T | undefined) ?? null;
    } catch {
      // The extension went away while it answered; the page keeps no bar that cannot work.
      if (!isConnected()) remove();
      return null;
    }
  };

  const loadFolder = (folderId: string) => {
    const known = folders.get(folderId);
    if (known) return known;
    const loading = ask<PageBarFolder>({ type: PAGE_BAR_MESSAGE.children, folderId });
    folders.set(folderId, loading);
    return loading;
  };

  const scan = () => {
    if (!drawn?.shift || scanTimer !== undefined || isHidden) return;
    scanTimer = setTimeout(() => {
      scanTimer = undefined;
      if (isHidden) return;
      drawn?.shift?.update();
    }, drawn.view.scanIntervalMs);
  };

  const setRevealed = (revealed: boolean) => {
    isRevealed = revealed;
    drawn?.bar.setRevealed(revealed);
  };

  const draw = (view: PageBarView, key: string) => {
    remove();
    const bar = createPageBar(view, {
      open: (id, where) => void ask({ type: PAGE_BAR_MESSAGE.open, id, where }),
      loadFolder,
      showFolder: (folderId) => void ask({ type: PAGE_BAR_MESSAGE.showFolder, folderId }),
      hideSite: () => void ask({ type: PAGE_BAR_MESSAGE.hideSite }),
      openSettings: () => void ask({ type: PAGE_BAR_MESSAGE.openSettings }),
    });
    const shift =
      view.display === 'always' ? createPageShift(view.position, view.heightPx, bar.host) : null;
    drawn = { bar, view, key, shift };
    bar.attach();
    if (view.display === 'hover') setRevealed(false);
    shift?.update();
    if (isHidden) hide();
  };

  const refresh = async () => {
    // A page being loaded ahead has no tab yet; it asks when it is shown.
    if (document.visibilityState === 'hidden' && drawn) {
      isStale = true;
      return;
    }
    isStale = false;
    revision += 1;
    const asked = revision;
    folders = new Map();
    const view = await ask<PageBarView>({ type: PAGE_BAR_MESSAGE.get });
    if (asked !== revision) return;
    if (!view) {
      remove();
      return;
    }
    const key = JSON.stringify(view);
    // A bookmark changed elsewhere: the bar, and a menu that may be open, stay as they are.
    if (drawn?.key !== key) draw(view, key);
  };

  /** Out of the way of a full-screen video and of paper, with the page's own layout back. */
  const hide = () => {
    isHidden = true;
    drawn?.shift?.release();
    drawn?.bar.host.style.setProperty('display', 'none', 'important');
  };
  const show = () => {
    isHidden = false;
    drawn?.bar.host.style.setProperty('display', 'block', 'important');
    drawn?.shift?.update();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (drawn?.view.display !== 'hover' || !event.isTrusted) return;
    const { bar, view } = drawn;
    const distance =
      view.position === 'top'
        ? event.clientY
        : document.documentElement.clientHeight - event.clientY;
    const wanted = isRevealed
      ? distance <= view.heightPx || bar.isInUse()
      : // A button held is a selection or a drag, not a reach for the bar.
        distance <= view.revealEdgePx && event.buttons === 0;
    if (wanted === isRevealed) {
      clearTimeout(revealTimer);
      revealTimer = undefined;
      return;
    }
    if (revealTimer !== undefined) return;
    revealTimer = setTimeout(
      () => {
        revealTimer = undefined;
        if (wanted || !drawn?.bar.isInUse()) setRevealed(wanted);
      },
      wanted ? view.revealDelayMs : view.hideDelayMs,
    );
  };

  const start = () => {
    // An earlier version of the extension left its bar here when it was updated.
    findOverlayHost(PAGE_BAR_HOST)?.remove();

    browser.runtime.onMessage.addListener((message, sender) => {
      if (sender.id !== browser.runtime.id || !isPlainObject(message)) return undefined;
      if (message.type === PAGE_BAR_MESSAGE.changed) void refresh();
      return undefined;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') return;
      if (!isConnected()) remove();
      else if (isStale) void refresh();
    });
    // Back from the browser's page cache, where no message reached the page.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) void refresh();
    });
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) hide();
      else show();
    });
    window.addEventListener('beforeprint', hide);
    window.addEventListener('afterprint', show);
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    // The keyboard reached the bar: it slides in, as it does for the pointer.
    document.addEventListener('focusin', (event) => {
      if (drawn?.view.display !== 'hover') return;
      const isBar = event.target === drawn.bar.host;
      if (isBar || !drawn.bar.isInUse()) setRevealed(isBar);
    });

    for (const type of ['scroll', 'resize', 'load', 'transitionend'] as const) {
      window.addEventListener(type, scan, { capture: true, passive: true });
    }
    document.addEventListener('DOMContentLoaded', scan);
    new MutationObserver(() => {
      if (!drawn) return;
      if (!drawn.bar.host.isConnected) {
        // The page threw out what it did not put there, or a newer version took this one's place.
        if (!isConnected() || reattached >= drawn.view.reattachLimit) {
          remove();
          return;
        }
        reattached += 1;
        drawn.bar.attach();
      }
      scan();
    }).observe(document, { childList: true, subtree: true });

    void refresh();
  };

  // A page the browser loads ahead has no tab to answer for until the user opens it.
  const page = document as Document & { prerendering?: boolean };
  if (page.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
  else start();
});
