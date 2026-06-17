import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { simpleRoutes } from "./routes/test-simple";

const app = new Elysia()
    .use(cors())
    .get("/", () => "ok")
    .use(simpleRoutes)
    .listen(3005);
console.log("Only simple test on 3005");
