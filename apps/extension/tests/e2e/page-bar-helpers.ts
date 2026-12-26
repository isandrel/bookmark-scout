/**
 * Reads and uses the bookmark bar in web pages as its user does. It lives in a closed shadow root,
 * which page scripts (and Playwright selectors) cannot reach, so it is read through the browser's
 * own debugging protocol, and used with real mouse and key input.
 */
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect } from './fixtures';

export type Box = { x: number; y: number; width: number; height: number };

export type PageBarState = {
  /** Whether the page has the bar's element at all, and whether it is drawn on screen. */
  isShown: boolean;
  box: Box;
  /** The buttons on the bar, in order, without its own two at the end. */
  items: { label: string; text: string; box: Box }[];
  /** The bar's own buttons: what does not fit, and its menu. */
  buttons: { label: string; box: Box }[];
  /** The open menus, outermost first. */
  menus: { box: Box; items: { label: string; box: Box }[]; text: string }[];
  focused: string | null;
};

type DomNode = {
  backendNodeId: number;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
};

/** Runs in the page, on the bar's shadow root. */
function readShadowRoot(this: ShadowRoot): PageBarState {
  const boxOf = (element: Element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  };
  const labelOf = (element: Element) => element.getAttribute('aria-label') ?? '';
  const shown = (selector: string, parent: ParentNode) =>
    [...parent.querySelectorAll<HTMLElement>(selector)].filter((element) => !element.hidden);
  const bar = this.querySelector('.bar') as HTMLElement;
  const style = getComputedStyle(bar);
  return {
    isShown: getComputedStyle(this.host).display !== 'none' && style.opacity !== '0',
    box: boxOf(bar),
    items: shown('.items > .item', bar).map((element) => ({
      label: labelOf(element),
      text: element.textContent ?? '',
      box: boxOf(element),
    })),
    buttons: shown(':scope > .item', bar).map((element) => ({
      label: labelOf(element),
      box: boxOf(element),
    })),
    menus: [...this.querySelectorAll('.menu')].map((menu) => ({
      box: boxOf(menu),
      text: menu.textContent ?? '',
      items: shown(':scope > .item', menu).map((element) => ({
        label: labelOf(element),
        box: boxOf(element),
      })),
    })),
    focused: this.activeElement ? labelOf(this.activeElement) : null,
  };
}

/** The bar in `page`, or null when the page has none. */
export async function readPageBar(page: Page): Promise<PageBarState | null> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as {
      root: DomNode;
    };
    const find = (node: DomNode): DomNode | undefined => {
      const at = node.attributes?.indexOf('data-bookmark-scout') ?? -1;
      if (at >= 0 && node.attributes?.[at + 1] === 'page-bar') return node;
      for (const child of node.children ?? []) {
        const found = find(child);
        if (found) return found;
      }
      return undefined;
    };
    const shadow = find(root)?.shadowRoots?.[0];
    if (!shadow) return null;
    const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: shadow.backendNodeId });
    const { result } = await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: readShadowRoot.toString(),
      returnByValue: true,
    });
    return (result.value as PageBarState | undefined) ?? null;
  } catch (error) {
    // The page navigated, or drew the bar again, while it was read; the caller polls.
    if (error instanceof Error && /node|context|navigat/i.test(error.message)) return null;
    throw error;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/** The labels on the bar, once it is shown. */
export async function barLabels(page: Page): Promise<string[] | null> {
  const bar = await readPageBar(page);
  return bar?.isShown ? bar.items.map((item) => item.label) : null;
}

/** The labels in the open menus, outermost first. */
export async function menuLabels(page: Page): Promise<string[][]> {
  return ((await readPageBar(page))?.menus ?? []).map((menu) =>
    menu.items.map((item) => item.label),
  );
}

/** The middle of the button or menu item named `label`, once it is there. */
export async function barPoint(page: Page, label: string): Promise<{ x: number; y: number }> {
  let box: Box | undefined;
  await expect
    .poll(async () => {
      const bar = await readPageBar(page);
      const all = bar
        ? [...bar.menus.flatMap((menu) => menu.items).reverse(), ...bar.items, ...bar.buttons]
        : [];
      box = all.find((item) => item.label === label)?.box;
      return box !== undefined;
    })
    .toBe(true);
  const { x, y, width, height } = box as Box;
  return { x: x + width / 2, y: y + height / 2 };
}

/** Clicks what is named `label` with the real mouse. */
export async function clickBar(
  page: Page,
  label: string,
  options?: { button?: 'left' | 'middle' },
): Promise<void> {
  const { x, y } = await barPoint(page, label);
  await page.mouse.click(x, y, options);
}

export async function hoverBar(page: Page, label: string): Promise<void> {
  const { x, y } = await barPoint(page, label);
  // Two moves: a pointer that appears on a spot has not entered it.
  await page.mouse.move(x - 1, y);
  await page.mouse.move(x, y);
}

/** The ids of the scripts the extension has registered for web pages. */
export function registeredScripts(worker: Worker): Promise<string[]> {
  return worker.evaluate(async () =>
    (await chrome.scripting.getRegisteredContentScripts()).map(({ id }) => id),
  );
}

export type SitePage = { body?: string; headers?: Record<string, string> };

/** Serves every `*.e2e.invalid` page: `pages` by path, else a small article titled after its host. */
export async function routeSites(
  context: BrowserContext,
  pages: Record<string, SitePage> = {},
): Promise<void> {
  await context.route('https://*.e2e.invalid/**', async (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    const { body, headers } = pages[pathname] ?? {};
    await route.fulfill({
      headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
      body: `<!doctype html><title>${hostname}</title>${body ?? `<h1>${hostname}</h1><p>An article.</p>`}`,
    });
  });
}
