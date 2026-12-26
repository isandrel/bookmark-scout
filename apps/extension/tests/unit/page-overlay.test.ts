import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { counterZoom, PAGE_OVERLAY_FONT_FAMILIES, PAGE_OVERLAY_THEME } from '@/lib/page-overlay';
import { appRoot } from '../config-files';

describe('counterZoom', () => {
  it('cancels a zoom on the root element and leaves none alone', () => {
    expect(counterZoom('2')).toBe('0.5');
    expect(counterZoom('0.5')).toBe('2');
    expect(counterZoom('1')).toBe('1');
    // Browsers without CSS zoom report nothing.
    expect(counterZoom('')).toBe('1');
    expect(counterZoom('normal')).toBe('1');
  });
});

/**
 * What the extension draws in web pages copies the theme's colors, shadow, and fonts because the page has none of the
 * extension's CSS; these fail when a copy drifts from src/styles/theme.css.
 */
describe('the page overlay theme matches theme.css', () => {
  const css = readFileSync(path.join(appRoot, 'src/styles/theme.css'), 'utf8');
  /** The custom properties of the first rule with exactly this selector. */
  const tokens = (selector: string) => {
    const start = css.indexOf(`\n${selector} {`);
    const body = css.slice(start, css.indexOf('}', start));
    return Object.fromEntries(
      [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]),
    );
  };
  /** `H S% L%` channels as a lowercase hex color. */
  const hex = (channels: string) => {
    const [h, s, l] = channels.split(/\s+/).map((part) => Number.parseFloat(part));
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
    const channel = (n: number) => {
      const k = (n + h / 30) % 12;
      const value = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(value * 255)
        .toString(16)
        .padStart(2, '0');
    };
    return `#${channel(0)}${channel(8)}${channel(4)}`;
  };
  const resolve = (value: string) => (/^[\d.]+ [\d.]+% [\d.]+%$/.test(value) ? hex(value) : value);

  it.each([
    ['light', ':root'],
    ['dark', '.dark'],
  ] as const)('in %s', (theme, selector) => {
    const themed = tokens(selector);
    for (const [name, entry] of Object.entries(PAGE_OVERLAY_THEME)) {
      expect(themed[entry.token], `--${entry.token}`).toBeDefined();
      expect(entry[theme], `${name} (--${entry.token})`).toBe(resolve(themed[entry.token]));
    }
  });

  it('lists the theme fonts a page can use, in their order', () => {
    const stack = /\n\s*--font-sans:\s*([^;]+);/.exec(css)?.[1] ?? '';
    const bundled = new Set(
      [...css.matchAll(/@font-face\s*\{[^}]*font-family:\s*'([^']+)'/g)].map(
        ([, family]) => family,
      ),
    );
    const families = stack.split(',').map((family) => family.trim().replace(/^'|'$/g, ''));
    // A bundled face is usable only as an installed copy, named without "Variable".
    const usable = families.flatMap((family) => {
      if (!bundled.has(family)) return [family];
      return family.endsWith(' Variable') ? [family.slice(0, -' Variable'.length)] : [];
    });
    expect(usable.length).toBeGreaterThan(1);
    expect(PAGE_OVERLAY_FONT_FAMILIES.filter((family) => usable.includes(family))).toEqual(usable);
  });
});
