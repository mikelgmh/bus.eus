import { describe, it, expect } from "bun:test";
import { logger } from "../../lib/logger";

describe("logger", () => {
    it("exports a logger object", () => {
        expect(logger).toBeDefined();
        expect(typeof logger.info).toBe("function");
        expect(typeof logger.warn).toBe("function");
        expect(typeof logger.error).toBe("function");
    });

    it("logs info without throwing", () => {
        expect(() => logger.info("test")).not.toThrow();
    });

    it("logs warn without throwing", () => {
        expect(() => logger.warn("test")).not.toThrow();
    });

    it("logs error without throwing", () => {
        expect(() => logger.error("test")).not.toThrow();
    });

    it("logs structured data without throwing", () => {
        expect(() => logger.info({ count: 5 }, "message")).not.toThrow();
    });

    it("logs errors with stack traces without throwing", () => {
        expect(() => logger.error(new Error("boom"), "something failed")).not.toThrow();
    });
});
