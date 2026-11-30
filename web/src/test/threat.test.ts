import { safeHttpsUrl } from "../lib/format";

describe("threat: open redirect and unsafe links", () => {
  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "  javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://example.com/x",
    "http://example.com/plain",
    "//evil.example/path",
    "/\evil.example",
    "evil.example/path",
    "",
  ])("refuses %j as a link", (u) => {
    expect(safeHttpsUrl(u)).toBeNull();
  });

  it("keeps a normal https link and drops nothing else", () => {
    expect(safeHttpsUrl("https://example.com/policy?a=1#x")).toBe("https://example.com/policy?a=1#x");
    expect(safeHttpsUrl("HTTPS://EXAMPLE.COM/")).toBe("https://example.com/");
  });
});
