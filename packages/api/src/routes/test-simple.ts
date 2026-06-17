import { Elysia } from "elysia";
export const simpleRoutes = new Elysia({ prefix: "/api" })
    .get("/simple-stops-times/:code", async ({ params: { code } }) => {
        try {
            const r = await fetch(`https://apli.bizkaia.net/apps/danok/tqws/tq.asmx/GetPasoParadaMobile_JSON?callback=jsonCallbackParadas&strLinea=*&strParada=${code}`, { signal: AbortSignal.timeout(10000) });
            const txt = await r.text();
            const j = txt.match(/\{.*\}/);
            if (!j) return [];
            const p = JSON.parse(j[0].replace(/'/g, '"'));
            if (p.STATUS !== "OK") return [];
            const bs = (p.Resultado as string).match(/<PasoParada>([\s\S]*?)<\/PasoParada>/g);
            if (!bs) return [];
            return bs.map((b: string) => ({
                minutes: [b.match(/<e1><minutos>(\d+)<\/minutos><\/e1>/), b.match(/<e2><minutos>(\d+)<\/minutos><\/e2>/)].map(x => x ? parseInt(x[1]) : 0),
                destiny: (b.match(/<ruta>([^<]*)<\/ruta>/)||[, ''])[1],
                line: (b.match(/<linea>([^<]*)<\/linea>/)||[, ''])[1],
            }));
        } catch { return []; }
    });
