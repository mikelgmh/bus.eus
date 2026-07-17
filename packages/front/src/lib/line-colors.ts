// Deterministic hash of a string to a number
function hashStr(s: string): number {
    let h = 0;
    for (let i = 0; i < s.length; i++) {
        h = s.charCodeAt(i) + ((h << 5) - h);
    }
    return h;
}

// Generates a vibrant, readable HSL color from a line code.
// Uses golden angle (~137.5°) to space hues evenly across the spectrum,
// so consecutive codes get visually distinct colors.
export function getLineColor(code: string | null): string {
    if (!code) return "#6B7280";

    const h = Math.abs(hashStr(code));
    // Distribute hue evenly across 360°, offset by a small random seed
    // to avoid always starting at red
    const hue = (h * 137.508 + 37) % 360;
    // High saturation, medium lightness for vibrancy + readability on white
    return `hsl(${hue}, 72%, 42%)`;
}
