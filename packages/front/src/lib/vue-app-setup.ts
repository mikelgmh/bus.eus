import type { App } from "vue";
import { createI18n } from "vue-i18n";
import "../bones/registry";

const i18n = createI18n({
    locale: "es",
    fallbackLocale: "es",
    messages: {},
});

export default (app: App) => {
    app.use(i18n);
};
