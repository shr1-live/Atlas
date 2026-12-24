import { beforeEach, describe, expect, it } from "vitest";
import { connectAgain, pairUrl, pickUpPairing, readLocalConfig } from "../lib/localAgent";

const TOKEN = "abcdefghijklmnopqrstuvwxyz0123456789_-ABCD";

describe("one-click connect to Atlas Fixer", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("builds the pair link with this site as the return address", () => {
    expect(pairUrl("http://127.0.0.1:8787", "https://atlas.example")).toBe(
      "http://127.0.0.1:8787/pair?return=https%3A%2F%2Fatlas.example",
    );
  });

  it("saves the token from the fragment and clears the address bar", () => {
    window.history.replaceState(null, "", "/#atlas-pair=" + TOKEN);
    expect(pickUpPairing()).toBe(true);
    expect(readLocalConfig()).toEqual({ url: "http://127.0.0.1:8787", token: TOKEN });
    expect(window.location.hash).toBe("");
  });

  it("ignores a malformed token but still clears it", () => {
    window.history.replaceState(null, "", "/#atlas-pair=short%20bad");
    expect(pickUpPairing()).toBe(false);
    expect(readLocalConfig()).toBeNull();
    expect(window.location.hash).toBe("");
  });

  it("leaves other fragments (the sign-in link) alone", () => {
    window.history.replaceState(null, "", "/#access_token=x&type=magiclink");
    expect(pickUpPairing()).toBe(false);
    expect(window.location.hash).toContain("access_token");
  });
});

describe("a new tab connects by itself", () => {
  const up = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    up.mockClear();
  });
  it("when it was connected before and Atlas Fixer answers, and only once", async () => {
    localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
    const go = vi.fn();
    expect(await connectAgain(go, up as never)).toBe(true);
    expect(go).toHaveBeenCalledWith(pairUrl("http://127.0.0.1:8787"));
    expect(await connectAgain(go, up as never)).toBe(false);
    expect(go).toHaveBeenCalledTimes(1);
  });
  it("not when never connected, already connected, on another page, or during sign-in", async () => {
    const go = vi.fn();
    expect(await connectAgain(go, up as never)).toBe(false);
    localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
    window.history.replaceState(null, "", "/#access_token=x");
    expect(await connectAgain(go, up as never)).toBe(false);
    window.history.replaceState(null, "", "/documents");
    expect(await connectAgain(go, up as never)).toBe(false);
    window.history.replaceState(null, "", "/");
    sessionStorage.setItem("atlas.local.token", "t".repeat(20));
    expect(await connectAgain(go, up as never)).toBe(false);
    expect(up).not.toHaveBeenCalled();
  });
  it("does not interrupt somebody who began to type, or who went to another page", async () => {
    const go = vi.fn();
    for (const act of [() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })), () => window.history.replaceState(null, "", "/documents")]) {
      sessionStorage.clear();
      window.history.replaceState(null, "", "/ask");
      localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
      expect(await connectAgain(go, (async () => (act(), new Response(JSON.stringify({ ok: true })))) as never)).toBe(false);
    }
    expect(go).not.toHaveBeenCalled();
  });
  it("stays on the page when Atlas Fixer is off", async () => {
    localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
    const go = vi.fn();
    expect(await connectAgain(go, (async () => Promise.reject(new Error("x"))) as never)).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });
});
