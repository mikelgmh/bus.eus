// Vibrant palette inspired by the React project's line colors
const PALETTE = [
    "#E63946", // red
    "#F4A261", // orange
    "#2A9D8F", // teal
    "#264653", // dark teal
    "#6A4C93", // purple
    "#0077B6", // blue
    "#00B4D8", // light blue
    "#588157", // green
    "#BC6C25", // olive
    "#9D4EDD", // violet
    "#E07A5F", // coral
    "#EF476F", // pink
    "#FFD166", // yellow
    "#118AB2", // teal blue
    "#06D6A0", // mint
    "#33995F", // bizkaibus green
    "#2A7DB8", // bizkaibus blue
    "#8E44AD", // bizkaibus purple
    "#C6483A", // bizkaibus red
    "#1D8A6E", // bizkaibus teal
];

// DJB2 hash for good distribution
function hashStr(s: string): number {
    let h = 5381;
    for (let i = 0; i < s.length; i++) {
        h = ((h << 5) + h) + s.charCodeAt(i);
    }
    return h >>> 0;
}

export function getLineColor(code: string | null): string {
    if (!code) return "#6B7280";
    const idx = hashStr(code) % PALETTE.length;
    return PALETTE[idx];
}
