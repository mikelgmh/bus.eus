import { Elysia } from "elysia";

const prefixed = new Elysia({ prefix: "/api" })
    .get("/hello", () => "hello from prefix!");

const app = new Elysia()
    .get("/", () => "root")
    .get("/before", () => "before!")
    .use(prefixed)
    .get("/after", () => "after!")
    .listen(3004);
console.log("Prefix test on 3004");
