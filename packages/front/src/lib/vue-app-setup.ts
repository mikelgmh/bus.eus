import type { App } from "vue";
import { createI18n } from "vue-i18n";

const modules = import.meta.glob("../locales/*/*.json", { eager: true });

function loadMessages(): Record<string, any> {
    const messages: Record<string, any> = {};
    for (const path in modules) {
        const matched = path.match(/locales\/([a-z]+)\/(.*)\.json$/i);
        if (matched) {
            const locale = matched[1];
            const fileContent = (modules[path] as any).default;
            if (!messages[locale]) messages[locale] = {};
            Object.assign(messages[locale], fileContent);
        }
    }
    return messages;
}

const i18n = createI18n({
    locale: "es",
    fallbackLocale: "es",
    messages: loadMessages(),
});

export default (app: App) => {
    app.use(i18n);
};
