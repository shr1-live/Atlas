import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { MAX_DOCUMENT_BYTES, MAX_PDF_BYTES, type Api } from "../api";
import { validateUpload } from "../lib/upload";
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

  it("shows the nav link to an employee too (everyone can add documents)", async () => {
    renderApp({ email: "sam@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Documents" })).toHaveAttribute("href", "/documents");
  });

  it("lists title, department, status and size", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(within(list).getByText("Travel and expenses policy 2026")).toBeInTheDocument();
    expect(within(list).getByText("people")).toBeInTheDocument();
    expect(within(list).getAllByText("Status: Ready")).toHaveLength(2);
    expect(within(list).getByText("8.0 KB")).toBeInTheDocument();
    expect(within(list).getByText("Status: Flagged")).toBeInTheDocument();
    expect(within(list).getByText("Review reasons: instruction_override")).toBeInTheDocument();
  });

  it("lets an employee open the page and see only documents they can read, without Remove on others' documents", async () => {
    renderApp({ email: "sam@example.com", route: "/documents" });
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(screen.getByRole("heading", { name: "Documents you can read" })).toBeInTheDocument();
    expect(within(list).getByText("Travel and expenses policy 2026")).toBeInTheDocument(); // company-wide
    expect(within(list).getByText("Expenses guide")).toBeInTheDocument(); // own department
    expect(within(list).getByText("Contractor handbook")).toBeInTheDocument(); // company-wide
    expect(within(list).queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Share with the whole company" })).not.toBeInTheDocument();
  });

  it("limits an employee to their own departments and lets them remove what they uploaded", async () => {
    const upload = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderApp({ email: "sam@example.com", route: "/documents", api: (b) => spyAi(b, "uploadDocument", upload) });
    await screen.findByRole("list", { name: "Documents" });
    const dept = screen.getByLabelText("Department") as HTMLSelectElement;
    expect(Array.from(dept.options).map((o) => o.value)).toEqual(["", "engineering"]);
    expect(dept.value).toBe("engineering");
    await userEvent.upload(screen.getByLabelText("File"), file("team.txt", "Team rules."));
    await userEvent.type(screen.getByLabelText("Title (optional)"), "Team rules");
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByText(/Uploaded Team rules/)).toBeInTheDocument();
    expect(upload.mock.calls[0][0]).toMatchObject({ department: "engineering", visibility: "department" });
    const list = screen.getByRole("list", { name: "Documents" });
    await userEvent.click(await within(list).findByRole("button", { name: "Remove Team rules" }));
    await waitFor(() => expect(within(list).queryByText("Team rules")).not.toBeInTheDocument());
  });

  it("the mock refuses an employee upload to another department or to the whole company (as the API does)", async () => {
    const { api } = renderApp({ email: "sam@example.com", route: "/documents" });
    await screen.findByRole("list", { name: "Documents" });
    await expect(api.ai.uploadDocument({ file: file(), department: "legal" })).rejects.toMatchObject({ status: 403 });
    await expect(
      api.ai.uploadDocument({ file: file(), department: "engineering", visibility: "org" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("gives an admin the company-wide option", async () => {
    const upload = vi.fn();
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "uploadDocument", upload) });
    await screen.findByRole("list", { name: "Documents" });
    await userEvent.upload(screen.getByLabelText("File"), file("all.txt", "For everyone."));
    await userEvent.selectOptions(screen.getByLabelText("Department"), "people");
    await userEvent.click(screen.getByRole("checkbox", { name: "Share with the whole company" }));
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    await screen.findByText(/Uploaded all/);
    expect(upload.mock.calls[0][0]).toMatchObject({ department: "people", visibility: "org" });
  });

  it("uploads a valid file through the document client", async () => {
    const upload = vi.fn();
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "uploadDocument", upload) });
    await screen.findByRole("list", { name: "Documents" });
    await userEvent.upload(await screen.findByLabelText("File"), file("rules.txt", "Parking rules."));
    await userEvent.selectOptions(screen.getByLabelText("Department"), "legal");
    await userEvent.type(screen.getByLabelText("Title (optional)"), "Parking rules");
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByText(/Uploaded Parking rules/)).toBeInTheDocument();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toMatchObject({
      department: "legal",
      title: "Parking rules",
    });
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(within(list).getByText("Parking rules")).toBeInTheDocument();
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
    await userEvent.click(screen.getByRole("button", { name: "Remove Travel and expenses policy 2026" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Travel and expenses policy 2026"));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("doc-1"));
    await waitFor(() =>
      expect(within(screen.getByRole("list", { name: "Documents" })).queryByText("Travel and expenses policy 2026")).not.toBeInTheDocument(),
    );
  });

  it("keeps the document when confirmation is cancelled", async () => {
    const remove = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderApp({ email: "admin@example.com", route: "/documents", api: (b) => spyAi(b, "deleteDocument", remove) });
    const list = await screen.findByRole("list", { name: "Documents" });
    await userEvent.click(within(list).getByRole("button", { name: "Remove Travel and expenses policy 2026" }));
    expect(remove).not.toHaveBeenCalled();
    expect(within(list).getByText("Travel and expenses policy 2026")).toBeInTheDocument();
  });

  it("shows help text built from the allowed types and size", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    expect(await screen.findByText("Allowed: .txt, .md, .pdf, .docx. Up to 2 MB, PDF up to 10 MB")).toBeInTheDocument();
  });

  it("shows the chosen file name and size, and a clear error for a bad file at once", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    const input = await screen.findByLabelText("File");
    await userEvent.upload(input, file("rules.txt", "Parking rules."));
    expect(screen.getByText(/Chosen file: rules\.txt \(14 B\)/)).toBeInTheDocument();
    await userEvent.upload(input, file("notes.exe"), { applyAccept: false });
    expect(screen.getByText("Choose a .txt, .md, .pdf or .docx file.")).toBeInTheDocument();
  });

  it("accepts a dropped file and highlights the drop zone", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    const input = await screen.findByLabelText("File");
    const zone = input.closest(".dropzone") as HTMLElement;
    fireEvent.dragOver(zone);
    expect(zone).toHaveClass("is-over");
    fireEvent.drop(zone, { dataTransfer: { files: [file("dropped.md", "# Hi")] } });
    expect(zone).not.toHaveClass("is-over");
    expect(screen.getByText(/Chosen file: dropped\.md/)).toBeInTheDocument();
  });

  it("filters the list by title or department and shows the count", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    await screen.findByRole("list", { name: "Documents" });
    expect(screen.getByText("Showing 3 of 3")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Search documents"), "legal");
    expect(screen.getByText("Showing 1 of 3")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Documents" });
    expect(within(list).getByText("Contractor handbook")).toBeInTheDocument();
    expect(within(list).queryByText("Travel and expenses policy 2026")).not.toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Search documents"));
    await userEvent.type(screen.getByLabelText("Search documents"), "zzz");
    expect(screen.getByText("Showing 0 of 3")).toBeInTheDocument();
    expect(screen.getByText(/No documents match your search/)).toBeInTheDocument();
  });
});

describe("upload size limits", () => {
  function sized(name: string, size: number): File {
    const f = new File(["x"], name);
    Object.defineProperty(f, "size", { value: size });
    return f;
  }
  it("lets a PDF be up to 10 MB while other files stay at 2 MB", () => {
    expect(validateUpload(sized("a.pdf", MAX_DOCUMENT_BYTES + 1), "it").file).toBeUndefined();
    expect(validateUpload(sized("a.pdf", MAX_PDF_BYTES), "it").file).toBeUndefined();
    expect(validateUpload(sized("a.pdf", MAX_PDF_BYTES + 1), "it").file).toBe("A PDF must be 10 MB or smaller.");
    expect(validateUpload(sized("a.docx", MAX_DOCUMENT_BYTES + 1), "it").file).toBe("The file must be 2 MB or smaller.");
  });
});
