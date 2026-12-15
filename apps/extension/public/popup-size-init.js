/**
 * Apply the cached popup size before the first paint. Kept as a classic script in <head> so it
 * runs synchronously, and as a separate file so the extension CSP (`script-src 'self'`) allows it.
 * `use-popup-size.ts` writes the cache after applying the real settings.
 */
try {
  const saved = JSON.parse(localStorage.getItem('popup-size') ?? 'null');
  if (Number.isInteger(saved?.width) && Number.isInteger(saved?.height)) {
    document.documentElement.style.setProperty('--popup-width', saved.width + 'px');
    document.documentElement.style.setProperty('--popup-height', saved.height + 'px');
  }
} catch {}
