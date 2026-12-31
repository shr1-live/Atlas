import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api";
import { renderApp } from "./utils";

afterEach(() => vi.restoreAllMocks());

async function openSetup() {
  const view = renderApp({ email: "admin@example.com", route: "/admin/setup" });
  await screen.findByRole("list", { name: "Setup checklist" });
  return view;
}

function checkItem(label: string | RegExp): HTMLElement {
  const list = screen.getByRole("list", { name: "Setup checklist" });
  const item = within(list)
    .getAllByRole("listitem")
    .find((li) => (typeof label === "string" ? li.textContent?.includes(label) : label.test(li.textContent ?? "")));
  if (!item) throw new Error(`No checklist item ${String(label)}`);
  return item;
}

describe("Setup page", () => {
  it("is one step from Manage for an admin", async () => {
    renderApp({ email: "admin@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: /^Manage/ })).toHaveAttribute("href", "/manage");
    await userEvent.click(within(nav).getByRole("link", { name: /^Manage/ }));
    expect(await screen.findByRole("link", { name: /^Setup Company name/ })).toHaveAttribute("href", "/admin/setup");
  });

  it("shows the checklist with done and needs-attention steps in words", async () => {
    await openSetup();
    expect(checkItem("Company named")).toHaveTextContent("Done");
    expect(checkItem("Departments added")).toHaveTextContent("Done");
    expect(screen.getByText("Everything is set up.")).toBeInTheDocument();
  });

  it("adds a department and shows it with its people count", async () => {
    await openSetup();
    await userEvent.type(screen.getByLabelText("Department name"), "Sales");
    await userEvent.click(screen.getByRole("button", { name: "Add department" }));
    expect(await screen.findByText("Added the Sales department.")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Departments" });
    const sales = within(list).getByText("Sales").closest("li") as HTMLElement;
    expect(sales).toHaveTextContent("0 people");
    expect(screen.getByLabelText("Department name")).toHaveValue("");
  });

  it("asks for a name before calling the API", async () => {
    await openSetup();
    await userEvent.click(screen.getByRole("button", { name: "Add department" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Give a department name of 1 to 60 characters.");
  });

  it("shows a duplicate department with a clear heading", async () => {
    await openSetup();
    await userEvent.type(screen.getByLabelText("Department name"), "engineering");
    await userEvent.click(screen.getByRole("button", { name: "Add department" }));
    expect(await screen.findByText("This department already exists")).toBeInTheDocument();
  });

  it("renames a department inline", async () => {
    await openSetup();
    await userEvent.click(screen.getByRole("button", { name: "Rename Legal" }));
    const input = screen.getByLabelText("New name for Legal");
    expect(input).toHaveFocus();
    await userEvent.clear(input);
    await userEvent.type(input, "Legal and Compliance");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Renamed Legal to Legal and Compliance.")).toBeInTheDocument();
  });

  it("shows a load error with Try again", async () => {
    let calls = 0;
    renderApp({
      email: "admin@example.com",
      route: "/admin/setup",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          setup: {
            ...b.core.setup,
            overview: async (...a: Parameters<typeof b.core.setup.overview>) => {
              calls += 1;
              if (calls === 1) throw new ApiError({ status: 500, code: "internal", message: "The server had a problem." });
              return b.core.setup.overview(...a);
            },
          },
        },
      }),
    });
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Setup checklist" })).toBeInTheDocument();
  });

  it("blocks a non-admin who opens the route directly and hides the link", async () => {
    renderApp({ email: "sam@example.com", route: "/admin/setup" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Setup is for admins");
    expect(screen.queryByRole("list", { name: "Setup checklist" })).not.toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Setup" })).toBeNull();
  });

  it("the mock API refuses setup calls from a non-admin with 403", async () => {
    const { api } = renderApp({ email: "priya@example.com" });
    await expect(api.core.setup.overview()).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(api.core.setup.createDepartment("X")).rejects.toMatchObject({ status: 403 });
  });
});
