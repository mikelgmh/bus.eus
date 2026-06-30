export const prerender = false;

const API_URL = import.meta.env.PUBLIC_API_URL || "http://localhost:3000";

export async function GET({ params }: { params: { code: string } }) {
    const { code } = params;
    try {
        const res = await fetch(`${API_URL}/api/stops-times/${code}`, {
            signal: AbortSignal.timeout(15000),
        });
        const text = await res.text();
        return new Response(text, {
            headers: { "content-type": "application/json" },
        });
    } catch {
        return new Response(JSON.stringify([]), {
            headers: { "content-type": "application/json" },
        });
    }
}
