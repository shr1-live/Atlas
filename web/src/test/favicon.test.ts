import { describe, expect, it } from "vitest";
import html from "../../index.html?raw";

// A missing favicon is a 404 in the browser console on every first load (found in the browser pass).
const icons = import.meta.glob("../../public/*.svg", { query: "?raw", eager: true });

describe("favicon", () => {
  it("index.html links a favicon that exists in public/", () => {
    const m = /<link rel="icon"[^>]*href="\/([^"]+)"/.exec(html);
    expect(m).not.toBeNull();
    expect(Object.keys(icons)).toContain("../../public/" + m![1]);
  });
});
