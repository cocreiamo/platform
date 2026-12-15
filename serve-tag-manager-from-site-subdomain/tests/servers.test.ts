import { describe, expect, it } from "vitest";
import { environmentOf, serverFor } from "../src/servers";

describe("serverFor", () => {
    it("sends the preview hostname to the preview server, in any case", () => {
        expect(serverFor("Metrics-Preview.example.com", "metrics-preview.example.com")).toBe("preview");
    });
    it("sends every other hostname to the tagging server", () => {
        expect(serverFor("metrics.example.com", "metrics-preview.example.com")).toBe("tagging");
        expect(serverFor("worker.example.workers.dev", "metrics-preview.example.com")).toBe("tagging");
    });
});

describe("environmentOf", () => {
    it("starts the preview server as a preview server, without a preview address", () => {
        expect(environmentOf("preview", "abc", "p.example.com")).toEqual({ CONTAINER_CONFIG: "abc", RUN_AS_PREVIEW_SERVER: "true" });
    });
    it("points the tagging server at the preview server over HTTPS", () => {
        expect(environmentOf("tagging", "abc", "p.example.com")).toEqual({ CONTAINER_CONFIG: "abc", PREVIEW_SERVER_URL: "https://p.example.com" });
    });
    it("says where to find the configuration when it is missing", () => {
        expect(() => environmentOf("tagging", "", "p.example.com")).toThrow(/Manually provision tagging server/);
    });
});
