import { createServer } from "http";
import { createProxyMiddleware } from "http-proxy-middleware";
import { handler as astroHandler } from "./dist/server/entry.mjs";

const API_TARGET = process.env.API_TARGET || "http://localhost:3000";
const PORT = parseInt(process.env.PORT || "4321", 10);

const apiProxy = createProxyMiddleware({
    target: API_TARGET,
    changeOrigin: true,
    ws: true,
    on: {
        proxyReq: (proxyReq) => {
            proxyReq.setHeader("host", new URL(API_TARGET).host);
        },
    },
});

const server = createServer((req, res) => {
    if (req.url?.startsWith("/api") || req.url?.startsWith("/ws")) {
        apiProxy(req, res, (err) => {
            if (err) {
                res.statusCode = 502;
                res.end("Proxy error");
            }
        });
    } else {
        astroHandler(req, res);
    }
});

server.on("upgrade", (req, socket, head) => {
    if (req.url?.startsWith("/ws") || req.url?.startsWith("/api")) {
        apiProxy.upgrade(req, socket, head);
    } else {
        socket.destroy();
    }
});

server.listen(PORT);
console.log(`Frontend server running on http://localhost:${PORT}`);
console.log(`API proxy target: ${API_TARGET}`);
