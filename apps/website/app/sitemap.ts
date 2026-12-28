import type { MetadataRoute } from "next";
import { site } from "@bookmark-scout/config";
import { INDEXABLE_ROUTES, routeMessageFile } from "@/lib/content/routes";
import { lastCommitDate } from "@/lib/git-date";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
    // Docs live on their own site with their own sitemap.
    return INDEXABLE_ROUTES.flatMap((route) =>
        site.locales.supported.map((locale) => ({
            url: site.url.page(locale, route),
            lastModified: lastCommitDate(routeMessageFile(route, locale)),
            alternates: { languages: site.url.alternates(route) },
        })),
    );
}
