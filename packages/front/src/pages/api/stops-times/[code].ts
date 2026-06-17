export const prerender = false;

export async function GET({ params }: { params: { code: string } }) {
    const { code } = params;
    const url = `https://apli.bizkaia.net/apps/danok/tqws/tq.asmx/GetPasoParadaMobile_JSON?callback=jsonCallbackParadas&strLinea=*&strParada=${code}`;
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
        const text = await res.text();
        const j = text.match(/\{.*\}/);
        if (!j) return new Response(JSON.stringify([]), { headers: { "content-type": "application/json" } });
        const p = JSON.parse(j[0].replace(/'/g, '"'));
        if (p.STATUS !== "OK") return new Response(JSON.stringify([]), { headers: { "content-type": "application/json" } });
        const bs = (p.Resultado as string).match(/<PasoParada>([\s\S]*?)<\/PasoParada>/g);
        if (!bs) return new Response(JSON.stringify([]), { headers: { "content-type": "application/json" } });
        const result = bs.map((b: string) => ({
            minutes: [b.match(/<e1><minutos>(\d+)<\/minutos>.*?<\/e1>/), b.match(/<e2><minutos>(\d+)<\/minutos>.*?<\/e2>/)].map(x => x ? parseInt(x[1]) : 0),
            destiny: (b.match(/<ruta>([^<]*)<\/ruta>/)||[, ''])[1],
            line: (b.match(/<linea>([^<]*)<\/linea>/)||[, ''])[1],
        }));
        return new Response(JSON.stringify(result), { headers: { "content-type": "application/json" } });
    } catch {
        return new Response(JSON.stringify([]), { headers: { "content-type": "application/json" } });
    }
}
