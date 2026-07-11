const BIZKAIBUS_COLOR = "#33995F";
const KBUS_COLOR = "#DC2626";

const bizkaibusSpecific: Record<string, string> = {};

export function getLineColor(code: string | null): string {
    if (!code) return "#6B7280";

    if (code.startsWith("A")) {
        return bizkaibusSpecific[code] || BIZKAIBUS_COLOR;
    }

    return KBUS_COLOR;
}
