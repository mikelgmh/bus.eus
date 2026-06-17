import { Elysia } from "elysia";

export const timesRoutes = new Elysia({ prefix: "/api" })
    .get("/stops-times/:code", async ({ params: { code } }) => {
        const url = `https://apli.bizkaia.net/apps/danok/tqws/tq.asmx/GetPasoParadaMobile_JSON?callback=jsonCallbackParadas&strLinea=*&strParada=${code}`;
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
            const text = await res.text();
            const jsonMatch = text.match(/\{.*\}/);
            if (!jsonMatch) return [];
            const parsed = JSON.parse(jsonMatch[0]);
            if (parsed.STATUS !== "OK") return [];
            const xml = parsed.Resultado as string;
            const pasoMatch = xml.match(/<PasoParada>([\s\S]*?)<\/PasoParada>/g);
            if (!pasoMatch) return [];
            const result: Array<{ minutes: number[]; destiny: string; line: string }> = [];
            for (const block of pasoMatch) {
                const e1 = block.match(/<e1><minutos>(\d+)<\/minutos><\/e1>/);
                const e2 = block.match(/<e2><minutos>(\d+)<\/minutos><\/e2>/);
                const ruta = block.match(/<ruta>([^<]*)<\/ruta>/);
                const linea = block.match(/<linea>([^<]*)<\/linea>/);
                if (e1 || e2) {
                    result.push({
                        minutes: [e1 ? parseInt(e1[1]) : 0, e2 ? parseInt(e2[1]) : 0],
                        destiny: ruta ? ruta[1] : "",
                        line: linea ? linea[1] : "",
                    });
                }
            }
            return result;
        } catch { return []; }
    });
