import { describe, expect, it } from "vitest";
import { serviceBase } from "../lib/baseUrl";

describe("serviceBase", () => {
  it("keeps a plain host", () => expect(serviceBase("https://core.example.com")).toBe("https://core.example.com"));
  it("drops a trailing slash", () => expect(serviceBase("https://core.example.com/")).toBe("https://core.example.com"));
  it("drops a trailing /api/v1 so the path is not doubled", () => {
    expect(serviceBase("https://core.example.com/api/v1")).toBe("https://core.example.com");
    expect(serviceBase("https://core.example.com/api/v1/")).toBe("https://core.example.com");
  });
  it("handles an empty or missing value", () => {
    expect(serviceBase(undefined)).toBe("");
    expect(serviceBase("  ")).toBe("");
  });
});
