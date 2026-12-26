/**
 * What the extension's own pieces drawn inside web pages share: the quick save notification
 * (`entrypoints/quick-save-toast/`) and the bookmark bar in web pages (`entrypoints/page-bar/`).
 * Plain DOM in a closed shadow root, so the page's styles and scripts cannot reach it and no
 * framework is added to the page. Strings are set as text, never as HTML.
 *
 * The host hangs off `<html>`, not `<body>`, and goes in the top layer (a manual popover) where the
 * browser has one, so a `filter` or `transform` on the page's elements cannot move it (nor, in
 * Chromium, recolor it; Firefox applies a filter on `<html>` to the top layer too); its inline
 * `!important` styles reset what the page could still pass down, direction included, and cancel
 * a `zoom` on `<html>`. No dependencies, so the scripts injected into pages stay small.
 */

/** Names the extension's elements in a page; its value says which one. */
export const PAGE_OVERLAY_ATTRIBUTE = 'data-bookmark-scout';

/**
 * The host's own box, set inline with `!important` so no page rule wins over it. `all` resets
 * everything but `direction` and `unicode-bidi`, which `resetPageZoomAndDirection` sets; the rest
 * repeats, by name, what a page most often uses to move, scale, or hide its content.
 */
const HOST_STYLES: Readonly<Record<string, string>> = {
  all: 'initial',
  display: 'block',
  position: 'fixed',
  inset: 'auto',
  height: 'auto',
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

/**
 * The colors and shadow. The page has none of the extension's CSS, so each is a copy
 * of a token in src/styles/theme.css (`token`, light value in `:root`, dark in `.dark`), named as
 * in DESIGN.md; tests/unit/page-overlay.test.ts fails when a copy drifts from theme.css.
 */
export const PAGE_OVERLAY_THEME = {
  surface: { token: 'card', light: '#ffffff', dark: '#132638' },
  sunken: { token: 'muted', light: '#e9eef5', dark: '#0a1622' },
  ink: { token: 'foreground', light: '#0f2135', dark: '#e8eff6' },
  'ink-soft': { token: 'muted-foreground', light: '#4a5b70', dark: '#9fb2c6' },
  line: { token: 'border', light: '#d6dfea', dark: '#23394f' },
  teal: { token: 'primary', light: '#0b7a80', dark: '#3cc4c9' },
  'teal-ink': { token: 'primary-foreground', light: '#ffffff', dark: '#04252a' },
  'teal-wash': { token: 'accent', light: '#e1eff1', dark: '#143347' },
  violet: { token: 'ai', light: '#5b3fd6', dark: '#a08bff' },
  success: { token: 'success', light: '#1d7a4a', dark: '#5fd49a' },
  danger: { token: 'destructive-text', light: '#b42318', dark: '#ff8f85' },
  warning: { token: 'warning', light: '#8a5a00', dark: '#f0b44c' },
  shadow: {
    token: 'floating-shadow',
    light: '0 8px 24px rgb(15 33 53 / 0.18)',
    dark: '0 8px 24px rgb(0 0 0 / 0.45)',
  },
} as const;

/**
 * theme.css's `--font-sans` as a page can use it: the bundled faces only by the name an installed
 * copy has (without "Variable"), and the system UI fonts before the generic family, since a page
 * cannot load the extension's fonts. tests/unit/page-overlay.test.ts checks the order.
 */
export const PAGE_OVERLAY_FONT_FAMILIES = [
  'Instrument Sans',
  'Hiragino Sans',
  'Apple SD Gothic Neo',
  'Noto Sans JP',
  'Noto Sans KR',
  'system-ui',
  '-apple-system',
  'Segoe UI',
  'sans-serif',
] as const;

/** A family name as CSS writes it: generic families and keywords bare, others quoted. */
const cssFamily = (family: string) => (/^[a-z-]+$/.test(family) ? family : `"${family}"`);

/** `PAGE_OVERLAY_FONT_FAMILIES` as a `font-family` value. */
export const PAGE_OVERLAY_FONT_STACK = PAGE_OVERLAY_FONT_FAMILIES.map(cssFamily).join(', ');

/** The CSS custom properties of one theme, `--surface: #ffffff; ...`. */
export function pageOverlayThemeProperties(theme: 'light' | 'dark'): string {
  return Object.entries(PAGE_OVERLAY_THEME)
    .map(([name, values]) => `--${name}: ${values[theme]};`)
    .join(' ');
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A one-color outline icon from path data (Lucide, ISC license). */
export function createOverlayIcon(paths: readonly string[], className?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export function createOverlayElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The theme to draw in: the setting's, or on System the one the page's browser window has. */
export function resolveOverlayTheme(theme: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyStyles(root: ShadowRoot, css: string): void {
  try {
    // A constructed sheet is not blocked by the page's Content-Security-Policy for inline styles.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
  }
}

/**
 * An element for the page to hold what `root` draws, named `name`, its box placed by `placement`
 * over the reset above. `showOverlayHost` puts it in the page.
 */
export function createOverlayHost(
  name: string,
  placement: Readonly<Record<string, string>>,
  css: string,
): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('div');
  host.setAttribute(PAGE_OVERLAY_ATTRIBUTE, name);
  // A manual popover: no light dismiss, and the page's own popovers do not close it.
  if (typeof host.showPopover === 'function') host.setAttribute('popover', 'manual');
  for (const [property, value] of Object.entries({ ...HOST_STYLES, ...placement })) {
    host.style.setProperty(property, value, 'important');
  }
  const root = host.attachShadow({ mode: 'closed' });
  applyStyles(root, css);
  return { host, root };
}

/** Puts the host in the page and, where the browser has one, in the top layer. */
export function showOverlayHost(host: HTMLElement): void {
  // Under <html>, not <body>: a body with a transform or filter would hold a fixed box in place.
  document.documentElement.append(host);
  if (!host.hasAttribute('popover')) return;
  try {
    host.showPopover();
  } catch {
    // Not shown as a popover; it stays a fixed box.
  }
}

/**
 * The `zoom` that cancels a `zoom` on `<html>` (0.5 under `html { zoom: 2 }`), so what is drawn
 * keeps its size. The browser's own page zoom is not CSS zoom and is left alone.
 */
export function counterZoom(rootZoom: string): string {
  const zoom = Number.parseFloat(rootZoom);
  return Number.isFinite(zoom) && zoom > 0 && zoom !== 1 ? String(1 / zoom) : '1';
}

/** Gives the host its own language's direction and undoes the page's zoom (`counterZoom`). */
export function resetPageZoomAndDirection(host: HTMLElement, dir: 'ltr' | 'rtl'): void {
  host.style.setProperty('direction', dir, 'important');
  host.style.setProperty(
    'zoom',
    counterZoom(getComputedStyle(document.documentElement).zoom),
    'important',
  );
}

/** The live element named `name` in `document`. */
export function findOverlayHost(name: string, doc: Document = document): HTMLElement | null {
  return doc.querySelector(`[${PAGE_OVERLAY_ATTRIBUTE}="${name}"]`);
}
