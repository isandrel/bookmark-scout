// No `@bookmark-scout/config` import here: the browser tests load this file as CommonJS.

/** Every indexable page, rendered once per locale. `""` is the locale home. No trailing slash. */
export const INDEXABLE_ROUTES = ["", "/privacy", "/support"] as const;

export type IndexableRoute = (typeof INDEXABLE_ROUTES)[number];

/** The message file with a page's copy, relative to the app folder. Its last commit dates the page. */
export const routeMessageFile = (route: IndexableRoute, locale: string) => `messages${route}/${locale}.json`;
