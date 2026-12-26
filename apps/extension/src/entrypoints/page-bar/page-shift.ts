/**
 * Makes room in a web page for the bookmark bar that is always on screen, as the browser's own bar
 * takes room from the page:
 *
 * - `<html>` gets a transparent border as high as the bar, inside its height, so everything in the
 *   page's flow moves and `height: 100%` layouts shrink with it.
 * - What is as high as the window (`100vh` app layouts) is cut by the bar's height, or the page
 *   would scroll by that much and hide its own last line.
 * - The page's fixed, sticky, and top-level absolute bars under the bar move out from under it.
 *   They are found by looking at what is on screen there, not by reading the page's styles, so it
 *   works on any page and only touches what the bar would cover.
 *
 * Every change is an inline style whose former value is kept; `release` puts it back, unless the
 * page has set the property itself since.
 */

import type { PageBarView } from '@/lib/page-bar-protocol';

type Edge = PageBarView['position'];

/** How far apart two edges may be and still count as the same, for rounding on zoomed pages. */
const SAME_EDGE_PX = 1;
/** How far apart the page is looked at along the bar: the width of a small button, so none is missed. */
const SCAN_STEP_PX = 32;
/** Bars stacked under one another (a header, its tabs, a sidebar) that move together, at most. */
const MAX_STACKED_BARS = 6;
/** Nested layout elements looked at for being as high as the window, at most. */
const MAX_LAYOUT_DEPTH = 8;

/** An inline style this file set, and what was there before. */
type Change = { property: string; value: string; before: string; beforePriority: string };

/** The parent of `element`, out of a shadow root too. */
function parentOf(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/** The elements at a point, inside open shadow roots too, topmost first. */
function elementsAt(x: number, y: number, root: Document | ShadowRoot = document): Element[] {
  return root.elementsFromPoint(x, y).flatMap((element) => {
    const inner = element.shadowRoot;
    // A shadow root answers with what is around it too, which is not looked into again.
    return inner && element.getRootNode() === root
      ? [...elementsAt(x, y, inner).filter((found) => found.getRootNode() === inner), element]
      : [element];
  });
}

/** Whether a sticky element sticks to the window, not to a scrolling box inside the page. */
function sticksToWindow(element: Element): boolean {
  for (
    let parent = parentOf(element);
    parent && parent !== document.body && parent !== document.documentElement;
    parent = parentOf(parent)
  ) {
    if (!/^(?:visible|clip)$/.test(getComputedStyle(parent).overflowY)) return false;
  }
  return true;
}

/** Whether an absolute element is placed from the top of the document, which does not move. */
function placedFromDocument(element: HTMLElement): boolean {
  const { offsetParent } = element;
  if (offsetParent !== null && offsetParent !== document.body) return false;
  return getComputedStyle(document.body).position === 'static';
}

export type PageShift = {
  /** Makes room, or looks again for what the page has put under the bar since. */
  update: () => void;
  /** Puts back every style this changed. */
  release: () => void;
};

/**
 * Room for a bar `barPx` high at `edge`, drawn by `ownHost`. A zoom the page sets on `<html>` is
 * taken out of the room, since the bar cancels it for itself.
 */
export function createPageShift(edge: Edge, barPx: number, ownHost: Element): PageShift {
  const changes = new Map<HTMLElement, Change[]>();
  /** The bars moved out from under the bar, and how each was positioned then. */
  const moved = new Map<HTMLElement, string>();

  const isOurs = (element: HTMLElement, property: string) => {
    const change = changes.get(element)?.find((entry) => entry.property === property);
    return change !== undefined && element.style.getPropertyValue(property) === change.value;
  };

  const set = (element: HTMLElement, property: string, value: string) => {
    const before = element.style.getPropertyValue(property);
    const beforePriority = element.style.getPropertyPriority(property);
    const kept = changes.get(element) ?? [];
    const known = kept.find((entry) => entry.property === property);
    element.style.setProperty(property, value, 'important');
    // Read back: the browser may write a value its own way ("0px" for "0").
    const written = element.style.getPropertyValue(property);
    if (known && before === known.value) {
      known.value = written;
      return;
    }
    changes.set(element, [
      ...kept.filter((entry) => entry !== known),
      { property, value: written, before, beforePriority },
    ]);
  };

  /** Puts back what this changed on `element`, unless the page has set it itself since. */
  const restore = (element: HTMLElement) => {
    for (const { property, value, before, beforePriority } of changes.get(element) ?? []) {
      if (element.style.getPropertyValue(property) !== value) continue;
      if (before) element.style.setProperty(property, before, beforePriority);
      else element.style.removeProperty(property);
    }
    if (element.getAttribute('style') === '') element.removeAttribute('style');
    changes.delete(element);
    moved.delete(element);
  };

  /** The distance from the bar's edge of the window to an edge of `rect`. */
  const near = (rect: DOMRect) => (edge === 'top' ? rect.top : window.innerHeight - rect.bottom);
  const far = (rect: DOMRect) => (edge === 'top' ? rect.bottom : window.innerHeight - rect.top);

  const makeRoom = () => {
    const root = document.documentElement;
    const roomPx = barPx * Number(counterZoom(getComputedStyle(root).zoom));
    if (!isOurs(root, 'box-sizing')) set(root, 'box-sizing', 'border-box');
    for (const [name, value] of [
      ['width', `${roomPx}px`],
      ['style', 'solid'],
      ['color', 'transparent'],
    ] as const) {
      if (!isOurs(root, `border-${edge}-${name}`)) set(root, `border-${edge}-${name}`, value);
    }
    const padding = `scroll-padding-${edge}`;
    if (!isOurs(root, padding)) {
      const own = Number.parseFloat(getComputedStyle(root).getPropertyValue(padding)) || 0;
      set(root, padding, `${own + roomPx}px`);
    }
  };

  /** Cuts elements in the flow that are exactly as high as the window, from the outside in. */
  const cutWindowHigh = (element: Element, depth: number) => {
    if (depth > MAX_LAYOUT_DEPTH) return;
    const windowPx = window.innerHeight;
    for (const child of element.children) {
      if (!(child instanceof HTMLElement) || child === ownHost) continue;
      const height = child.getBoundingClientRect().height;
      // Lower ones hold nothing as high as the window that is not cut off by them already.
      if (height < windowPx - barPx - SAME_EDGE_PX) continue;
      if (Math.abs(height - windowPx) <= SAME_EDGE_PX) {
        const style = getComputedStyle(child);
        const value = `calc(100vh - ${barPx}px)`;
        if (/^(?:static|relative)$/.test(style.position) && style.display !== 'inline') {
          const least = Number.parseFloat(style.minHeight);
          if (Math.abs(least - windowPx) <= SAME_EDGE_PX) set(child, 'min-height', value);
          if (child.getBoundingClientRect().height > windowPx - barPx + SAME_EDGE_PX) {
            set(child, 'max-height', value);
          }
        }
      }
      cutWindowHigh(child, depth + 1);
    }
  };

  /** Moves `element` away from the edge by the bar's height, and keeps its far end on screen. */
  const moveAway = (element: HTMLElement, position: string) => {
    const style = getComputedStyle(element);
    // A sticky element's margin is part of the flow; how far from the edge it sticks is not.
    const property = position === 'sticky' ? edge : `margin-${edge}`;
    const own = Number.parseFloat(style.getPropertyValue(property)) || 0;
    const before = element.getBoundingClientRect();
    set(element, property, `${own + barPx}px`);
    moved.set(element, position);
    if (position !== 'fixed') return;
    const after = element.getBoundingClientRect();
    const windowPx = window.innerHeight;
    const fitted = before.top >= -SAME_EDGE_PX && before.bottom <= windowPx + SAME_EDGE_PX;
    if (!fitted || before.height <= windowPx - barPx) return;
    if (after.height <= windowPx - barPx + SAME_EDGE_PX) return;
    set(element, 'box-sizing', 'border-box');
    set(element, 'max-height', `calc(100vh - ${barPx}px)`);
  };

  /** Whether nothing around `element` moves it along: the window or the document places it. */
  const standsAlone = (element: HTMLElement, position: string) =>
    position === 'fixed' ||
    (position === 'sticky' && sticksToWindow(element)) ||
    (position === 'absolute' && placedFromDocument(element));

  const hasToMove = (element: HTMLElement, position: string) => {
    // Once the page is scrolled, an absolute one passes under the bar like the rest of the page.
    const atStart = edge === 'top' && window.scrollY < SAME_EDGE_PX;
    return (position !== 'absolute' || atStart) && standsAlone(element, position);
  };

  /** Lets go of bars the page has since put inside another one, which moves them already. */
  const letGoOfPlaced = () => {
    for (const [element, position] of [...moved]) {
      const now = getComputedStyle(element).position;
      if (now !== position || !standsAlone(element, now)) restore(element);
    }
  };

  /** What is on screen between `from` and `to`, counted from the bar's edge, that has to move. */
  const barsBetween = (from: number, to: number): [HTMLElement, string][] => {
    const found = new Map<HTMLElement, string>();
    for (const distance of [(from + to) / 2, to - 2 * SAME_EDGE_PX]) {
      const y = edge === 'top' ? distance : window.innerHeight - distance;
      for (let x = SCAN_STEP_PX / 2; x < window.innerWidth; x += SCAN_STEP_PX) {
        for (const hit of elementsAt(x, y)) {
          for (
            let element: Element | null = hit === ownHost ? null : hit;
            element && element !== document.body && element !== document.documentElement;
            element = parentOf(element)
          ) {
            if (!(element instanceof HTMLElement) || found.has(element)) continue;
            const { position } = getComputedStyle(element);
            if (hasToMove(element, position)) found.set(element, position);
          }
        }
      }
    }
    // Outermost first: moving a bar moves what is inside it.
    return [...found].reverse().filter(([element, position]) => {
      const property = position === 'sticky' ? edge : `margin-${edge}`;
      return !isOurs(element, property);
    });
  };

  const moveBars = () => {
    let from = 0;
    let to = barPx;
    for (let step = 0; step < MAX_STACKED_BARS; step += 1) {
      for (const [element, position] of barsBetween(from, to)) {
        const distance = near(element.getBoundingClientRect());
        // Moved by an element around it already, or it starts before what moved.
        if (distance >= to || (from > 0 && distance < from)) continue;
        moveAway(element, position);
      }
      // What moved now ends lower by the bar's height, and covers what sticks right after it.
      const ends = [...changes.keys()]
        .filter((element) => element.isConnected && element !== document.documentElement)
        .filter((element) => isOurs(element, edge) || isOurs(element, `margin-${edge}`))
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.height > 0 && far(rect) < window.innerHeight / 2)
        .map(far)
        .filter((end) => end > to);
      if (ends.length === 0) return;
      const next = Math.min(...ends);
      from = next - barPx;
      to = next;
    }
  };

  return {
    update: () => {
      makeRoom();
      if (!document.body) return;
      letGoOfPlaced();
      cutWindowHigh(document.documentElement, 0);
      moveBars();
    },
    release: () => {
      for (const element of [...changes.keys()]) restore(element);
    },
  };
}
