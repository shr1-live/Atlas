import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { MAX_DOCUMENT_BYTES, type Api } from "../api";
import { renderApp } from "./utils";

function spyAi<K extends keyof Api["ai"]>(base: Api, name: K, spy: (...args: unknown[]) => void): Api {
  const orig = base.ai[name] as (...args: unknown[]) => unknown;
  return {
    ...base,
    ai: {
      ...base.ai,
      [name]: (...args: unknown[]) => {
        spy(...args);
        return orig(...args);
      },
    } as Api["ai"],
  };
}

function file(name = "policy.txt", text = "Clean policy text"): File {
  return new File([text], name, { type: "text/plain" });
}

function bigFile(): File {
  const f = file("huge.txt");
  Object.defineProperty(f, "size", { value: MAX_DOCUMENT_BYTES + 1 });
  return f;
}

afterEach(() => vi.restoreAllMocks());

describe("Documents", () => {
  it("shows the nav link to an admin", async () => {
    renderApp({ email: "admin@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Documents" })).toHaveAttribute("href", "/documents");
  });

  it("hides the nav link from an employee", async () => {
    renderApp({ email: "sam@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Documents" })).not.toBeInTheDocument();
  });

  it("lists title, department, status and size", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(within(list).getByText("Leave policy 2026")).toBeInTheDocument();
    expect(within(list).getByText("people")).toBeInTheDocument();
    expect(within(list).getAllByText("Status: Ready")).toHaveLength(2);
    expect(within(list).getByText("8.0 KB")).toBeInTheDocument();
    expect(within(list).getByText("Status: Flagged")).toBeInTheDocument();
    expect(within(list).getByText("Review reasons: instruction_override")).toBeInTheDocument();
  });

  it("blocks a non-admin who opens the route directly", async () => {
    renderApp({ email: "sam@example.com", route: "/documents" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Documents are for admins");
    expect(screen.queryByRole("list", { name: "Documents" })).not.toBeInTheDocument();
  });

  it("uploads a valid file through the document client", async () => {
    const upload = vi.fn();
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "uploadDocument", upload) });
    await screen.findByRole("list", { name: "Documents" });
    await userEvent.upload(await screen.findByLabelText("File"), file("rules.txt", "Holiday rules."));
    await userEvent.selectOptions(screen.getByLabelText("Department"), "legal");
    await userEvent.type(screen.getByLabelText("Title (optional)"), "Holiday rules");
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByText(/Uploaded Holiday rules/)).toBeInTheDocument();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toMatchObject({
      department: "legal",
      title: "Holiday rules",
    });
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(within(list).getByText("Holiday rules")).toBeInTheDocument();
  });

  it("refuses a file with the wrong extension before calling the client", async () => {
    const upload = vi.fn();
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "uploadDocument", upload) });
    await userEvent.upload(await screen.findByLabelText("File"), file("notes.exe"), { applyAccept: false });
    await userEvent.selectOptions(screen.getByLabelText("Department"), "engineering");
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a .txt, .md, .pdf or .docx file.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("refuses a file over 2 MB before calling the client", async () => {
    const upload = vi.fn();
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "uploadDocument", upload) });
    await userEvent.upload(await screen.findByLabelText("File"), bigFile());
    await userEvent.selectOptions(screen.getByLabelText("Department"), "engineering");
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The file must be 2 MB or smaller.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("requires a department before calling the client", async () => {
    const upload = vi.fn();
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "uploadDocument", upload) });
    await userEvent.upload(await screen.findByLabelText("File"), file());
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a department.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("asks for confirmation and removes a document", async () => {
    const remove = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "deleteDocument", remove) });
    await screen.findByRole("list", { name: "Documents" });
    await userEvent.click(screen.getByRole("button", { name: "Remove Leave policy 2026" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Leave policy 2026"));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("doc-1"));
    await waitFor(() =>
      expect(within(screen.getByRole("list", { name: "Documents" })).queryByText("Leave policy 2026")).not.toBeInTheDocument(),
    );
  });

  it("keeps the document when confirmation is cancelled", async () => {
    const remove = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "deleteDocument", remove) });
    const list = await screen.findByRole("list", { name: "Documents" });
    await userEvent.click(within(list).getByRole("button", { name: "Remove Leave policy 2026" }));
    expect(remove).not.toHaveBeenCalled();
    expect(within(list).getByText("Leave policy 2026")).toBeInTheDocument();
  });
});
