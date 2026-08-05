import { defineMiddleware } from "astro:middleware";
import { localeStorage } from "./utils/locale-store";
import { detectLocale } from "./utils/i18n-ssr";

export const onRequest = defineMiddleware(async (context, next) => {
    const locale = detectLocale(context.request);

    // @ts-ignore
    context.locals.locale = locale;

    return localeStorage.run(locale, async () => {
        const response = await next();
        const contentType = response.headers.get("content-type") ?? "";

        // Evitar HTML obsoleto en despliegues con assets hasheados de Astro.
        if (contentType.includes("text/html") || (response.status >= 300 && response.status < 400)) {
            response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
            response.headers.set("Pragma", "no-cache");
            response.headers.set("Expires", "0");
        }

        return response;
    });
});
