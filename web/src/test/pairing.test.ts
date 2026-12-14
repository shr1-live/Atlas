import { beforeEach, describe, expect, it } from "vitest";
import { pairUrl, pickUpPairing, readLocalConfig } from "../lib/localAgent";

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
