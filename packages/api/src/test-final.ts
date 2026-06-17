import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";

const testRoutes = new Elysia()
    .get("/api/hello", () => "hello!");

const app = new Elysia()
    .use(cors())
    .get("/", () => "root")
    .get("/simple", () => "simple!")
    .use(testRoutes)
    .get("/after-route", () => "after!")
    .listen(3003);
console.log("Test on 3003");
