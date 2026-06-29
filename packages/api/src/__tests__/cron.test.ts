import { describe, it, expect, afterEach } from "bun:test";
import { startCronJobs, stopCronJobs } from "../cron/index";

describe("cron", () => {
    afterEach(() => {
        stopCronJobs();
    });

    it("startCronJobs runs without error", () => {
        expect(() => startCronJobs()).not.toThrow();
    });

    it("stopCronJobs runs without error when not started", () => {
        expect(() => stopCronJobs()).not.toThrow();
    });

    it("startCronJobs can be called multiple times safely", () => {
        startCronJobs();
        expect(() => startCronJobs()).not.toThrow();
        stopCronJobs();
    });
});
