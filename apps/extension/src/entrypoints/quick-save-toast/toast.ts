/**
 * The quick save notification, drawn inside the web page the shortcut was pressed in. Plain DOM in
 * a closed shadow root, so the page's styles and scripts cannot reach it and it adds no framework
 * to the page. Every string arrives from the background already in the app language, and is set as
 * text, never as HTML. It never takes focus: it is a polite live region the keyboard can tab to,
 * Escape closes it, and its countdown pauses while it is hovered or focused. A folder button's
 * tooltip has the folder's full path, after the Tooltip Delay setting or at once on keyboard focus.
 *
 * How it is kept apart from the page is `lib/page-overlay.ts`. After drawing, it checks it is really
 * on screen, and removes itself when not, so the background can show the result in the popup
 * instead.
 */

import {
  QUICK_SAVE_MESSAGE,
  type QuickSaveActionMessage,
  type QuickSaveActionResponse,
  type QuickSaveRenderResult,
  type QuickSaveToastBinding,
  type QuickSaveToastView,
} from '@/lib/quick-save-protocol';

/** Sends an action to the background and resolves to its answer. */
export type QuickSaveToastSend = (
  message: QuickSaveActionMessage,
) => Promise<QuickSaveActionResponse | undefined>;

const HOST_NAME = 'quick-save';

/** 16px from the top inline-end corner. */
const HOST_PLACEMENT = {
  'inset-block-start': '16px',
  'inset-inline-end': '16px',
  width: 'min(360px, calc(100vw - 32px))',
};

/** The space between a folder button and its tooltip, and between the tooltip and the edges. */
const TOOLTIP_GAP_PX = 4;

/** Light values first, dark in the `[data-theme=dark]` rule. */
const STYLES = `
:host { all: initial; }
.toast, .tooltip { ${pageOverlayThemeProperties('light')} }
.toast[data-theme="dark"], .tooltip[data-theme="dark"] { ${pageOverlayThemeProperties('dark')} }
.toast {
  box-sizing: border-box; position: relative; width: 100%; margin: 0; padding: 12px 12px 14px;
  overflow: hidden; display: flex; flex-direction: column; gap: 10px;
  background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: 8px;
  box-shadow: var(--shadow);
  font: 400 14px/1.45 ${PAGE_OVERLAY_FONT_STACK};
  text-align: start; letter-spacing: normal; text-transform: none;
}
.toast *, .toast *::before, .toast *::after { box-sizing: border-box; }
.head { display: flex; align-items: flex-start; gap: 10px; }
.icon { flex: none; width: 16px; height: 16px; margin-top: 2px; }
.icon svg { display: block; width: 16px; height: 16px; }
.toast[data-status="saved"] .icon { color: var(--success); }
.toast[data-status="duplicate"] .icon, .toast[data-status="removed"] .icon,
.toast[data-status="expired"] .icon { color: var(--ink-soft); }
.toast[data-status="failed"] .icon { color: var(--danger); }
.toast[data-status="saving"] .icon { color: var(--teal); }
.text { flex: 1; min-width: 0; }
.title { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.detail { margin: 2px 0 0; color: var(--ink-soft); font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
.note { margin: 6px 0 0; font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
.toast[data-status="failed"] .note { color: var(--danger); }
button {
  font: inherit; color: inherit; margin: 0; cursor: pointer; -webkit-appearance: none; appearance: none;
}
button:focus-visible { outline: 2px solid var(--teal); outline-offset: 2px; }
button:disabled { cursor: default; opacity: 0.6; }
.close {
  flex: none; display: inline-grid; place-items: center; width: 24px; height: 24px; padding: 0;
  margin: -2px 0 0; margin-inline-end: -2px; border: 0; border-radius: 6px; background: transparent;
  color: var(--ink-soft);
}
.close:hover { background: var(--sunken); color: var(--ink); }
.close svg { width: 14px; height: 14px; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; padding-inline-start: 26px; }
.action {
  height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 6px;
  background: var(--surface); font-size: 13px; font-weight: 500;
}
.action:hover { background: var(--sunken); }
.action[data-primary] { background: var(--teal); border-color: var(--teal); color: var(--teal-ink); }
/* A long list scrolls, so the notification stays inside the window; the padding is room for the
   focus ring, which scrolling would cut off. */
.alternatives {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: -4px; padding: 4px;
  padding-inline-start: 30px; max-height: 40vh; overflow-y: auto; overscroll-behavior: contain;
}
.alternatives-label { color: var(--ink-soft); font-size: 12px; margin-inline-end: 2px; }
.chip {
  max-width: 100%; height: 24px; padding: 0 10px; border: 1px solid var(--line); border-radius: 9999px;
  background: var(--surface); font-size: 12px; line-height: 22px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.chip:hover { background: var(--teal-wash); }
.tooltip {
  box-sizing: border-box; position: absolute; width: max-content; max-width: 100%;
  padding: 6px 12px; border: 1px solid var(--line); border-radius: 6px;
  background: var(--surface); color: var(--ink); box-shadow: var(--shadow);
  font: 400 12px/1.4 ${PAGE_OVERLAY_FONT_STACK};
  text-align: start; overflow-wrap: anywhere; pointer-events: none;
}
.tooltip[hidden] { display: none; }
.progress { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; }
.progress span {
  display: block; height: 100%; background: var(--teal); transform-origin: left;
  animation: countdown var(--duration) linear forwards;
}
.toast[dir="rtl"] .progress span { transform-origin: right; }
.toast[data-paused] .progress span { animation-play-state: paused; }
@keyframes countdown { from { transform: scaleX(1); } to { transform: scaleX(0); } }
.spin { animation: spin 0.9s linear infinite; transform-origin: 50% 50%; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .progress { display: none; }
  .spin { animation: none; }
}
`;

/** Lucide icons (ISC license) as path data: circle-check, info, circle-alert, loader, x. */
const ICONS: Record<QuickSaveToastView['status'] | 'close', string[]> = {
  saved: ['M21.801 10A10 10 0 1 1 17 3.335', 'm9 11 3 3L22 4'],
  duplicate: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
  removed: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
  expired: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
  failed: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 8v4', 'M12 16h.01'],
  saving: ['M21 12a9 9 0 1 1-6.219-8.56'],
  close: ['M18 6 6 18', 'm6 6 12 12'],
};

/** Where the notification ended up, as measured in the page. */
export type ToastPlacement = {
  rect: { left: number; top: number; right: number; bottom: number };
  viewport: { width: number; height: number };
  /** Whether the page's hit test at the notification's center reaches it. */
  hitsCenter: boolean;
};

/**
 * Whether the notification is really on screen: inside the viewport, give or take `tolerancePx`,
 * and on top at its center. A `transform` or `filter` on an ancestor, where the top layer is not
 * available, can leave it scrolled away or under the page's own fixed elements.
 */
export function isToastOnScreen(placement: ToastPlacement, tolerancePx: number): boolean {
  const { rect, viewport, hitsCenter } = placement;
  return (
    hitsCenter &&
    rect.right > rect.left &&
    rect.bottom > rect.top &&
    rect.left >= -tolerancePx &&
    rect.top >= -tolerancePx &&
    rect.right <= viewport.width + tolerancePx &&
    rect.bottom <= viewport.height + tolerancePx
  );
}

function withoutFragment(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * Whether the page still shows what `binding` names: the same document (its token) and the same
 * address, ignoring the `#fragment`, which scrolling within the page changes.
 */
export function isBoundPage(
  binding: QuickSaveToastBinding | undefined,
  current: { document: string; url: string },
): boolean {
  if (binding?.document !== undefined && binding.document !== current.document) return false;
  return (
    binding?.url === undefined || withoutFragment(binding.url) === withoutFragment(current.url)
  );
}

/** A random id for this document; `crypto.randomUUID` is missing on plain `http:` pages. */
function newDocumentToken(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, byteToHex).join('');
}

function measure(host: HTMLElement): ToastPlacement {
  const box = host.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return {
    rect: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    hitsCenter: hit === host,
  };
}

/**
 * Where a tooltip goes, relative to the notification's box: centered over its button, or under it
 * where there is no room above in the viewport, and within the notification's width.
 */
export function placeTooltip(
  button: { left: number; right: number; top: number; bottom: number },
  host: { left: number; top: number; width: number },
  tooltip: { width: number; height: number },
  gap: number,
): { left: number; top: number } {
  const centered = (button.left + button.right - tooltip.width) / 2 - host.left;
  const above = button.top - gap - tooltip.height;
  return {
    left: Math.max(0, Math.min(centered, host.width - tooltip.width)),
    top: (above >= gap ? above : button.bottom + gap) - host.top,
  };
}

type Mounted = {
  host: HTMLElement;
  toast: HTMLElement;
  /** Beside the notification, not in it: outside its live region, and never clipped by it. */
  tooltip: HTMLElement;
  tooltipTimer?: ReturnType<typeof setTimeout>;
  /** The button the open tooltip is for. */
  tooltipButton?: HTMLElement;
  view?: QuickSaveToastView;
  timer?: ReturnType<typeof setTimeout>;
  /** Milliseconds left on the countdown, and when it last resumed. */
  remaining?: number;
  resumedAt?: number;
  hovered: boolean;
  focused: boolean;
};

/**
 * Creates the notification controller for this page. `render` shows a view, replacing the one on
 * screen; `send` delivers button presses to the background.
 */
export function createQuickSaveToast(send: QuickSaveToastSend) {
  let mounted: Mounted | undefined;
  // One controller per document: a page the tab navigated to gets a new one, with a new token,
  // made on the first view, which says how long it is.
  let documentToken: string | undefined;

  const stopTimer = (state: Mounted) => {
    if (state.timer !== undefined) clearTimeout(state.timer);
    state.timer = undefined;
    if (state.resumedAt !== undefined && state.remaining !== undefined) {
      state.remaining -= Date.now() - state.resumedAt;
    }
    state.resumedAt = undefined;
  };

  const syncTimer = (state: Mounted) => {
    const paused = state.hovered || state.focused;
    state.toast.toggleAttribute('data-paused', paused);
    if (state.remaining === undefined) return;
    if (paused) {
      stopTimer(state);
      return;
    }
    if (state.timer !== undefined) return;
    state.resumedAt = Date.now();
    state.timer = setTimeout(() => dismiss(true), Math.max(0, state.remaining));
  };

  const hideTooltip = (state: Mounted) => {
    clearTimeout(state.tooltipTimer);
    state.tooltipButton = undefined;
    state.tooltip.hidden = true;
  };

  const positionTooltip = ({ host, tooltip }: Mounted, button: HTMLElement) => {
    // Measured from the start edge, where the box is as wide as its text needs.
    tooltip.style.left = '0';
    const { left, top } = placeTooltip(
      button.getBoundingClientRect(),
      host.getBoundingClientRect(),
      tooltip.getBoundingClientRect(),
      TOOLTIP_GAP_PX,
    );
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };

  const showTooltip = (state: Mounted, button: HTMLElement, text: string) => {
    hideTooltip(state);
    state.tooltipButton = button;
    state.tooltip.textContent = text;
    state.tooltip.hidden = false;
    positionTooltip(state, button);
  };

  /** Keeps the tooltip at its button while the list scrolls, until the button scrolls away. */
  const followScroll = (state: Mounted, list: HTMLElement) => {
    const button = state.tooltipButton;
    if (!button) return;
    const { top, bottom } = button.getBoundingClientRect();
    const middle = (top + bottom) / 2;
    const view = list.getBoundingClientRect();
    if (middle < view.top || middle > view.bottom) hideTooltip(state);
    else positionTooltip(state, button);
  };

  /** Gives a folder button its tooltip, and the same text as its description. */
  const addTooltip = (state: Mounted, button: HTMLElement, text: string, delayMs: number) => {
    button.setAttribute('aria-description', text);
    button.addEventListener('pointerenter', () => {
      hideTooltip(state);
      state.tooltipTimer = setTimeout(() => showTooltip(state, button, text), delayMs);
    });
    button.addEventListener('focus', () => {
      if (button.matches(':focus-visible')) showTooltip(state, button, text);
    });
    for (const type of ['pointerleave', 'blur']) {
      button.addEventListener(type, () => hideTooltip(state));
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.isComposing) dismiss(true);
  };

  function dismiss(notify: boolean) {
    const state = mounted;
    if (!state) return;
    mounted = undefined;
    stopTimer(state);
    hideTooltip(state);
    document.removeEventListener('keydown', onKeyDown, true);
    state.host.remove();
    if (notify && state.view)
      void send({ type: QUICK_SAVE_MESSAGE.action, id: state.view.id, action: 'dismiss' }).catch(
        () => undefined,
      );
  }

  const act = async (message: QuickSaveActionMessage, event: Event) => {
    // Only real clicks: a script in the page cannot press these buttons for the user.
    if (!event.isTrusted || !mounted) return;
    const state = mounted;
    hideTooltip(state);
    for (const button of state.toast.querySelectorAll('button')) button.disabled = true;
    try {
      const response = await send(message);
      if (mounted !== state) return;
      if (response?.view) render(response.view);
      else dismiss(false);
    } catch {
      if (mounted === state) {
        for (const button of state.toast.querySelectorAll('button')) button.disabled = false;
      }
    }
  };

  function mount(): Mounted {
    const { host, root } = createOverlayHost(HOST_NAME, HOST_PLACEMENT, STYLES);
    const toast = createOverlayElement('section', 'toast');
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    const tooltip = createOverlayElement('div', 'tooltip');
    // The button's description says the same.
    tooltip.setAttribute('aria-hidden', 'true');
    tooltip.hidden = true;
    root.append(toast, tooltip);
    const state: Mounted = { host, toast, tooltip, hovered: false, focused: false };
    toast.addEventListener('pointerenter', () => {
      state.hovered = true;
      syncTimer(state);
    });
    toast.addEventListener('pointerleave', () => {
      state.hovered = false;
      syncTimer(state);
    });
    toast.addEventListener('focusin', () => {
      state.focused = true;
      syncTimer(state);
    });
    toast.addEventListener('focusout', (event) => {
      state.focused = toast.contains(event.relatedTarget as Node | null);
      syncTimer(state);
    });
    document.addEventListener('keydown', onKeyDown, true);
    // Not in the top layer, it stays a fixed box, and the check in `render` decides.
    showOverlayHost(host);
    return state;
  }

  function render(
    view: QuickSaveToastView,
    binding?: QuickSaveToastBinding,
  ): QuickSaveRenderResult {
    documentToken ??= newDocumentToken(view.documentTokenBytes);
    // The tab moved on to another page since this quick save began: the popup shows the result.
    if (!isBoundPage(binding, { document: documentToken, url: location.href })) {
      return { shown: false, document: documentToken };
    }
    if (binding?.onlyIfShown && mounted?.view?.id !== view.id) {
      return { shown: false, document: documentToken };
    }
    // A new quick save replaces the one on screen; the same one updates in place, so the live
    // region announces the change.
    if (mounted?.view && mounted.view.id !== view.id) dismiss(false);
    const state = mounted ?? mount();
    mounted = state;
    stopTimer(state);
    hideTooltip(state);
    state.view = view;
    const { host, toast, tooltip } = state;
    resetPageZoomAndDirection(host, view.dir);
    toast.dataset.status = view.status;
    toast.dataset.theme = resolveOverlayTheme(view.theme);
    tooltip.dataset.theme = toast.dataset.theme;
    toast.setAttribute('lang', view.lang);
    toast.setAttribute('dir', view.dir);
    toast.setAttribute('aria-label', view.label);
    toast.setAttribute('aria-busy', String(view.status === 'saving'));

    const head = createOverlayElement('div', 'head');
    const iconSlot = createOverlayElement('span', 'icon');
    iconSlot.append(
      createOverlayIcon(ICONS[view.status], view.status === 'saving' ? 'spin' : undefined),
    );
    const text = createOverlayElement('div', 'text');
    text.append(createOverlayElement('p', 'title', view.title));
    if (view.detail) text.append(createOverlayElement('p', 'detail', view.detail));
    if (view.note) text.append(createOverlayElement('p', 'note', view.note));
    const close = createOverlayElement('button', 'close');
    close.type = 'button';
    close.setAttribute('aria-label', view.dismissLabel);
    close.title = view.dismissLabel;
    close.append(createOverlayIcon(ICONS.close));
    close.addEventListener('click', (event) => {
      if (event.isTrusted) dismiss(true);
    });
    head.append(iconSlot, text, close);
    const parts: HTMLElement[] = [head];

    if (view.actions.length > 0) {
      const actions = createOverlayElement('div', 'actions');
      view.actions.forEach((action) => {
        const button = createOverlayElement('button', 'action', action.label);
        button.type = 'button';
        button.dataset.action = action.id;
        if (action.primary) button.toggleAttribute('data-primary', true);
        button.addEventListener('click', (event) =>
          act({ type: QUICK_SAVE_MESSAGE.action, id: view.id, action: action.id }, event),
        );
        actions.append(button);
      });
      parts.push(actions);
    }

    if (view.alternatives.length > 0) {
      const group = createOverlayElement('div', 'alternatives');
      group.setAttribute('role', 'group');
      const label = createOverlayElement('span', 'alternatives-label', view.alternativesLabel);
      label.id = 'alternatives-label';
      group.setAttribute('aria-labelledby', label.id);
      group.append(label);
      group.addEventListener('scroll', () => followScroll(state, group));
      for (const alternative of view.alternatives) {
        const chip = createOverlayElement('button', 'chip', alternative.label);
        chip.type = 'button';
        addTooltip(state, chip, alternative.title, view.tooltipDelayMs);
        chip.dataset.alternative = String(alternative.index);
        chip.addEventListener('click', (event) =>
          act(
            {
              type: QUICK_SAVE_MESSAGE.action,
              id: view.id,
              action: 'move',
              index: alternative.index,
            },
            event,
          ),
        );
        group.append(chip);
      }
      parts.push(group);
    }

    if (view.autoDismissMs !== null) {
      const progress = createOverlayElement('div', 'progress');
      progress.setAttribute('aria-hidden', 'true');
      progress.append(createOverlayElement('span'));
      toast.style.setProperty('--duration', `${view.autoDismissMs}ms`);
      parts.push(progress);
    }
    toast.replaceChildren(...parts);

    if (!isToastOnScreen(measure(host), view.visibleTolerancePx)) {
      dismiss(false);
      return { shown: false, document: documentToken };
    }
    state.remaining = view.autoDismissMs ?? undefined;
    // The pointer may already rest where the notification appears.
    state.hovered = toast.matches(':hover');
    syncTimer(state);
    return { shown: true, document: documentToken };
  }

  return { render, dismiss: () => dismiss(false) };
}

/** The live notification element in `document`, for tests. */
export function findQuickSaveToastHost(doc: Document = document): HTMLElement | null {
  return findOverlayHost(HOST_NAME, doc);
}
