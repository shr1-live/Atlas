import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, createRealApi } from "../api";
import { renderApp } from "./utils";

const admin = { email: "admin@example.com", route: "/admin/audit" };

const readBlob = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsText(b);
  });

describe("Audit log CSV export (A-097)", () => {
  let create: ReturnType<typeof vi.fn>;
  let revoke: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    create = vi.fn(() => "blob:atlas-test-1");
    revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("downloads through a temporary object URL that is revoked, and says so", async () => {
    renderApp(admin);
    await screen.findByRole("list", { name: "Audit entries" });
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText("The CSV file was downloaded.")).toBeInTheDocument();
    expect(screen.getByText("The CSV file was downloaded.")).toHaveAttribute("role", "status");
    expect(create).toHaveBeenCalledTimes(1);
    const blob = create.mock.calls[0][0] as Blob;
    expect(await readBlob(blob)).toMatch(/^time_utc,actor,action,object_type,object_id,request_id\r\n/);
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:atlas-test-1"), { timeout: 3000 });
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
  });

  it("is disabled while it runs", async () => {
    let release: (v: { blob: Blob; filename: string; truncated: boolean }) => void = () => undefined;
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: { ...b.core, exportAuditCsv: () => new Promise((res) => (release = res)) },
      }),
    });
    await screen.findByRole("list", { name: "Audit entries" });
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(screen.getByRole("button", { name: "Exporting" })).toBeDisabled();
    release({ blob: new Blob(["x"]), filename: "a.csv", truncated: false });
    await waitFor(() => expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled());
  });

  it("warns when the server cut the file", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: { ...b.core, exportAuditCsv: async () => ({ blob: new Blob(["x"]), filename: "a.csv", truncated: true }) },
      }),
    });
    await screen.findByRole("list", { name: "Audit entries" });
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText(/newest 10,000/)).toHaveAttribute("role", "status");
  });

  it("shows a clear error and downloads nothing when the export fails", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          exportAuditCsv: async () => {
            throw new ApiError({ status: 500, code: "server_error", message: "Boom", requestId: "req-9" });
          },
        },
      }),
    });
    await screen.findByRole("list", { name: "Audit entries" });
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Reference: req-9");
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByText("The CSV file was downloaded.")).toBeNull();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
  });

  it("the real client sends the token in a header, never in the URL, and reads the file name", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response("time_utc\r\n", {
          status: 200,
          headers: { "Content-Disposition": 'attachment; filename="atlas-audit-2026-12-14.csv"', "X-Row-Limit-Reached": "true" },
        }),
    );
    const api = createRealApi("https://core.example.com", "https://ai.example.com", async () => "tok-synthetic-123", fetchImpl as unknown as typeof fetch);
    const file = await api.core.exportAuditCsv({ entity_type: "invite" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://core.example.com/api/v1/audit/export?entity_type=invite");
    expect(url).not.toContain("tok-synthetic-123");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-synthetic-123");
    expect(file.filename).toBe("atlas-audit-2026-12-14.csv");
    expect(file.truncated).toBe(true);
  });

  it("the real client turns a 403 into an ApiError", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { code: "forbidden", message: "No", request_id: "r1" } }), { status: 403 }));
    const api = createRealApi("https://core.example.com", "https://ai.example.com", async () => "t", fetchImpl as unknown as typeof fetch);
    await expect(api.core.exportAuditCsv()).rejects.toMatchObject({ status: 403 });
  });
});
