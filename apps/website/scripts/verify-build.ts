/// <reference types="bun" />
/**
 * Checks the static export in `out/` for the SEO, localization, and privacy
 * guarantees the site depends on. Run after `next build`:
 *
 *   bun run verify
 *
 * Exits non-zero and lists every failure.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { site } from "@bookmark-scout/config";
import { LEGACY_DOCS_REDIRECTS } from "../lib/content/docs-redirects";
import { INDEXABLE_ROUTES } from "../lib/content/routes";
import { hasFullHistory } from "../lib/git-date";
import { IMAGE_BYTE_BUDGET, IMAGE_FORMATS, IMAGE_SOURCE_DIRS, SCREENSHOT_WIDTHS, variantPath } from "../lib/images";

const appRoot = resolve(import.meta.dir, "..");
const outDir = join(appRoot, "out");
const messagesDir = join(appRoot, "messages");

// Raw config values only: expected URLs are spelled out below rather than taken from the
// site model's builders, so a builder bug cannot hide here.
const SITE_URL = site.url.origin;
const DOCS_URL = site.docs.origin;
const LOCALES = site.locales.supported;
const DEFAULT_LOCALE = site.locales.default;

/** Hosts the built pages may load resources from, besides the site itself. */
const allowedResourceHosts = new Set<string>(
    site.analytics.enabled ? [new URL(site.analytics.scriptUrl).host] : [],
);

/** Warn when security.txt expires within this many days. */
const securityTxtWarnDays = site.securityTxt.warnDays;

const failures: string[] = [];
const warnings: string[] = [];
const fail = (message: string) => failures.push(message);

function readOut(relativePath: string): string | undefined {
    const file = join(outDir, relativePath);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** The default language has no prefix (`/privacy/`); the others do (`/ja/privacy/`). */
function pagePath(locale: string, route: string): string {
    return locale === DEFAULT_LOCALE ? `${route}/` : `/${locale}${route}/`;
}

function pageUrl(locale: string, route: string): string {
    return `${SITE_URL}${pagePath(locale, route)}`;
}

function attr(html: string, pattern: RegExp): string[] {
    return [...html.matchAll(pattern)].map((match) => match[1] ?? "");
}

/**
 * Fails unless a list of language tags is the configured order (`[locales] supported`), once or
 * repeated (the header has a desktop menu and a mobile list). Every language list on the site
 * uses that one order.
 */
function checkLanguageOrder(label: string, tags: readonly string[]) {
    const inOrder = tags.length > 0 && tags.length % LOCALES.length === 0 &&
        tags.every((tag, index) => tag === LOCALES[index % LOCALES.length]);
    if (!inOrder) fail(`${label}: languages ${tags.join(", ")} should be in the order ${LOCALES.join(", ")}`);
}

function checkPage(locale: string, route: string) {
    const label = pagePath(locale, route);
    const html = readOut(join(label, "index.html"));
    if (!html) {
        fail(`${label}: page missing from out/`);
        return;
    }

    const htmlTags = attr(html, /<html([^>]*)>/g);
    if (htmlTags.length !== 1) fail(`${label}: expected 1 <html> tag, found ${htmlTags.length}`);
    const lang = /lang="([^"]+)"/.exec(htmlTags[0] ?? "")?.[1];
    if (lang !== locale) fail(`${label}: <html lang="${lang}"> should be "${locale}"`);

    if (html.includes("__next_error__")) fail(`${label}: rendered as a Next.js error page`);
    if (html.includes('http-equiv="refresh"')) fail(`${label}: redirects with a meta refresh instead of rendering`);
    if (html.includes("MISSING_MESSAGE")) fail(`${label}: contains MISSING_MESSAGE`);

    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1]?.trim();
    if (!title) fail(`${label}: empty <title>`);
    if (!/<meta name="description" content="[^"]+"/.test(html)) fail(`${label}: missing meta description`);

    const canonical = attr(html, /<link rel="canonical" href="([^"]+)"/g);
    if (canonical.length !== 1 || canonical[0] !== pageUrl(locale, route)) {
        fail(`${label}: canonical ${JSON.stringify(canonical)} should be ${pageUrl(locale, route)}`);
    }

    const alternates = new Map(
        [...html.matchAll(/<link rel="alternate" hrefLang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]),
    );
    for (const other of LOCALES) {
        if (alternates.get(other) !== pageUrl(other, route)) {
            fail(`${label}: hreflang ${other} should point to ${pageUrl(other, route)}`);
        }
    }
    if (alternates.get("x-default") !== pageUrl(DEFAULT_LOCALE, route)) {
        fail(`${label}: hreflang x-default should point to ${pageUrl(DEFAULT_LOCALE, route)}`);
    }
    checkLanguageOrder(`${label}: hreflang alternates`, [...alternates.keys()].filter((tag) => tag !== "x-default") as string[]);
    const header = /<header[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
    checkLanguageOrder(`${label}: header language links`, attr(header, /<a [^>]*hrefLang="([^"]+)"/g));

    for (const image of attr(html, /<meta property="og:image" content="([^"]+)"/g)) {
        if (!image.startsWith(SITE_URL)) fail(`${label}: og:image ${image} is not on ${SITE_URL}`);
    }

    // Privacy promise: no third-party resources except configured analytics.
    const resources = [
        ...attr(html, /<script[^>]*\ssrc="([^"]+)"/g),
        ...attr(html, /<img[^>]*\ssrc="([^"]+)"/g),
        ...attr(html, /<source[^>]*\ssrcset="([^"]+)"/gi),
        ...attr(html, /<link[^>]*rel="(?:stylesheet|preload|modulepreload)"[^>]*href="([^"]+)"/g),
    ];
    for (const resource of resources) {
        if (!/^https?:\/\//.test(resource)) continue;
        const host = new URL(resource).host;
        if (host !== new URL(SITE_URL).host && !allowedResourceHosts.has(host)) {
            fail(`${label}: loads third-party resource ${resource}`);
        }
    }
}

function checkSitemap() {
    const sitemap = readOut("sitemap.xml");
    if (!sitemap) {
        fail("sitemap.xml missing");
        return;
    }
    for (const locale of LOCALES) {
        for (const route of INDEXABLE_ROUTES) {
            const loc = pageUrl(locale, route);
            if (!sitemap.includes(`<loc>${loc}</loc>`)) fail(`sitemap.xml: missing ${loc}`);
        }
    }
    for (const [index, entry] of sitemap.split("<url>").slice(1).entries()) {
        checkLanguageOrder(
            `sitemap.xml: entry ${index + 1} alternates`,
            attr(entry, /hreflang="([^"]+)"/g).filter((tag) => tag !== "x-default"),
        );
    }
    if (/<(?:priority|changefreq)>/.test(sitemap)) fail("sitemap.xml: priority and changefreq are ignored; leave them out");
    // A shallow checkout has no dates to give, so only a full one, such as the deploy's, must.
    const dated = sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)?.length ?? 0;
    const expectedDates = hasFullHistory() ? LOCALES.length * INDEXABLE_ROUTES.length : 0;
    if (dated !== expectedDates) fail(`sitemap.xml: ${dated} pages have a lastmod day, expected ${expectedDates}`);
    if (/<lastmod>[^<]*T\d{2}:\d{2}:\d{2}\.\d{3}Z<\/lastmod>/.test(sitemap)) {
        fail("sitemap.xml: lastmod looks like the build time; use a content date or omit it");
    }
}

/** The site name search results show comes from WebSite data on the root home page only. */
function checkSiteName() {
    const expected = `"@type":"WebSite","name":"${site.name}","url":"${SITE_URL}/"`;
    if (!readOut("index.html")?.includes(expected)) fail(`/: missing WebSite structured data for "${site.name}"`);
}

/** The default language is served only without a prefix; `/en/...` exists only as redirects. */
function checkNoDefaultPrefix() {
    if (existsSync(join(outDir, DEFAULT_LOCALE))) fail(`/${DEFAULT_LOCALE}/: exported, but it should only redirect`);
    for (const locale of LOCALES) {
        if (existsSync(join(outDir, locale, "docs"))) fail(`/${locale}/docs/: exported, but it should only redirect`);
    }
}

/**
 * Cloudflare Pages `_redirects`: old `/en/...` URLs and the old website docs pages move
 * permanently, and nothing redirects the home page.
 */
function checkRedirects() {
    const text = readOut("_redirects");
    if (!text) {
        fail("_redirects missing from out/");
        return;
    }
    const rules = new Map(
        text
            .split("\n")
            .map((line) => line.trim().split(/\s+/))
            .filter(([from]) => from && !from.startsWith("#"))
            .map(([from = "", to = "", status = ""]) => [from, `${to} ${status}`]),
    );
    const expect = (from: string, to: string) => {
        if (rules.get(from) !== `${to} 301`) fail(`_redirects: ${from} should be a 301 to ${to}, not ${rules.get(from)}`);
    };
    expect(`/${DEFAULT_LOCALE}`, "/");
    expect(`/${DEFAULT_LOCALE}/*`, "/:splat");
    for (const locale of LOCALES) {
        for (const [path, target] of Object.entries(LEGACY_DOCS_REDIRECTS)) {
            const from = `/${locale}/docs${path ? `/${path}` : ""}`;
            expect(from, `${DOCS_URL}${target}`);
            expect(`${from}/`, `${DOCS_URL}${target}`);
        }
    }
    if (rules.has("/")) fail("_redirects: the home page must not redirect");
}

function checkManifest() {
    const manifest = readOut("manifest.webmanifest");
    if (!manifest) {
        fail("manifest.webmanifest missing from out/");
        return;
    }
    const parsed = JSON.parse(manifest) as { name?: string; theme_color?: string };
    if (parsed.name !== site.name) fail(`manifest.webmanifest: name should be ${site.name}`);
    if (parsed.theme_color !== site.theme.accent) fail(`manifest.webmanifest: theme_color should be ${site.theme.accent}`);
}

/** Every PNG source must ship AVIF and WebP variants within the byte budget. */
function checkOptimizedImages() {
    for (const dir of IMAGE_SOURCE_DIRS) {
        const sourceDir = join(outDir, dir);
        if (!existsSync(sourceDir)) continue;
        for (const file of readdirSync(sourceDir).filter((name) => name.endsWith(".png"))) {
            for (const width of SCREENSHOT_WIDTHS) {
                for (const format of IMAGE_FORMATS) {
                    const variant = variantPath(`/${dir}/${file}`, width, format);
                    const path = join(outDir, variant);
                    if (!existsSync(path)) fail(`${variant}: missing optimized image`);
                    else if (statSync(path).size > IMAGE_BYTE_BUDGET) {
                        fail(`${variant}: ${statSync(path).size} bytes exceeds ${IMAGE_BYTE_BUDGET}`);
                    }
                }
            }
        }
    }
}

/** Cloudflare Pages reads these from the output root. */
function checkHostingFiles() {
    if (!readOut("_headers")?.includes("X-Content-Type-Options")) fail("_headers: missing security headers");
}

function checkSecurityTxt() {
    const text = readOut(join(".well-known", "security.txt"));
    if (!text) {
        fail(".well-known/security.txt missing from out/");
        return;
    }
    if (!/^Contact: \S+/m.test(text)) fail("security.txt: missing Contact");
    const securityContact = `Contact: mailto:${site.contact.address("security")}`;
    if (!text.includes(securityContact)) fail(`security.txt: missing "${securityContact}"`);
    const canonical = `Canonical: ${SITE_URL}/.well-known/security.txt`;
    if (!text.includes(canonical)) fail(`security.txt: missing "${canonical}"`);
    const expires = /^Expires: (\S+)/m.exec(text)?.[1];
    const expiry = expires ? Date.parse(expires) : Number.NaN;
    if (Number.isNaN(expiry)) {
        fail("security.txt: missing or invalid Expires");
    } else if (expiry < Date.now()) {
        fail(`security.txt: expired on ${expires}`);
    } else if (expiry - Date.now() < securityTxtWarnDays * 86_400_000) {
        warnings.push(`security.txt: expires on ${expires}; renew it`);
    }
}

function flattenKeys(value: unknown, prefix = ""): string[] {
    if (Array.isArray(value)) {
        return value.flatMap((item, index) => flattenKeys(item, `${prefix}[${index}]`));
    }
    if (value && typeof value === "object") {
        return Object.entries(value).flatMap(([key, child]) =>
            flattenKeys(child, prefix ? `${prefix}.${key}` : key),
        );
    }
    return [prefix];
}

/** Every locale file must have the same keys as the default locale, including array lengths. */
function checkMessageParity(dir: string) {
    const load = (locale: string) => {
        const file = join(dir, `${locale}.json`);
        return existsSync(file) ? new Set(flattenKeys(JSON.parse(readFileSync(file, "utf8")))) : undefined;
    };
    const reference = load(DEFAULT_LOCALE);
    if (!reference) {
        fail(`${dir}: missing ${DEFAULT_LOCALE}.json`);
        return;
    }
    for (const locale of LOCALES) {
        if (locale === DEFAULT_LOCALE) continue;
        const keys = load(locale);
        if (!keys) {
            fail(`${dir}: missing ${locale}.json`);
            continue;
        }
        const missing = [...reference].filter((key) => !keys.has(key));
        const extra = [...keys].filter((key) => !reference.has(key));
        if (missing.length) fail(`${dir}/${locale}.json: missing ${missing.slice(0, 10).join(", ")}`);
        if (extra.length) fail(`${dir}/${locale}.json: extra ${extra.slice(0, 10).join(", ")}`);
    }
}

if (!existsSync(outDir)) {
    console.error("out/ not found. Run the website build first.");
    process.exit(1);
}

for (const locale of LOCALES) {
    for (const route of INDEXABLE_ROUTES) checkPage(locale, route);
}
checkSitemap();
checkSiteName();
checkNoDefaultPrefix();
checkRedirects();
checkManifest();
checkHostingFiles();
checkOptimizedImages();
checkSecurityTxt();
checkMessageParity(messagesDir);
for (const entry of readdirSync(messagesDir)) {
    const dir = join(messagesDir, entry);
    if (statSync(dir).isDirectory()) checkMessageParity(dir);
}

for (const warning of warnings) console.warn(`warn: ${warning}`);
if (failures.length) {
    for (const failure of failures) console.error(`fail: ${failure}`);
    console.error(`\n${failures.length} check(s) failed.`);
    process.exit(1);
}
console.log(
    `Website build verified: ${LOCALES.length} locales x ${INDEXABLE_ROUTES.length} routes, sitemap, redirects, security.txt, message parity.`,
);
