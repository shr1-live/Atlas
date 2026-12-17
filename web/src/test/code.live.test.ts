import { describe, expect, it } from "vitest";
import { createRealCodeClient } from "../code/client";
import type { CodeEvent } from "../code/types";

/**
 * Wiring check against a running Atlas Code server. Skipped unless ATLAS_CODE_LIVE_URL and
 * ATLAS_CODE_LIVE_TOKEN are set (see docs/ATLAS-CODE.md, "Checks").
 */
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const url = env.ATLAS_CODE_LIVE_URL;
const token = env.ATLAS_CODE_LIVE_TOKEN;

describe.skipIf(!url || !token)("Atlas Code live server", () => {
  it("creates a session, streams a run and answers permission prompts", async () => {
    const c = createRealCodeClient(url);
    c.setToken(token!, url);
    const info = await c.info();
    expect(info.workspace).toBeTruthy();
    const s = await c.createSession({ mode: "default" });
    const events: CodeEvent[] = [];
    await c.send(s.id, "fix add", (e) => {
      events.push(e);
      if (e.type === "permission_request") void c.answer(s.id, String(e.data.request_id), "allow");
    });
    const kinds = events.map((e) => e.type);
    expect(kinds[0]).toBe("session");
    expect(kinds).toContain("tool_result");
    expect(kinds.at(-1)).toBe("done");
    const verify = events.find((e) => e.type === "verify");
    expect(verify?.data.ok).toBe(true);
    const projects = await c.projects();
    expect(projects.projects.some((p) => p.id === projects.default)).toBe(true);
    const after = await c.getSession(s.id);
    expect(after.checkpoints?.[0]?.files).toContain("calc.py");
    const undone = await c.rewind(s.id, { turns: 1, conversation: false });
    expect(undone.rewound.files).toEqual(["calc.py"]);
    const files = await c.files();
    expect(files.entries.some((f) => f.name === "calc.py")).toBe(true);
  });
});
