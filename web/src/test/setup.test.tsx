import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api";
import { renderApp } from "./utils";

const YEAR = new Date().getUTCFullYear();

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
  it("is the first Admin link for an admin", async () => {
    renderApp({ email: "admin@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const admin = within(nav).getByRole("list", { name: "Admin" });
    const links = within(admin).getAllByRole("link");
    expect(links[0]).toHaveTextContent("Setup");
    expect(links[0]).toHaveAttribute("href", "/admin/setup");
  });

  it("shows the checklist with done and needs-attention steps in words", async () => {
    await openSetup();
    expect(checkItem("Company named")).toHaveTextContent("Done");
    expect(checkItem("Departments added")).toHaveTextContent("Done");
    expect(checkItem("Leave types added")).toHaveTextContent("Done");
    expect(checkItem(`Holidays added for ${YEAR}`)).toHaveTextContent("Done");
    // The admin has no balance yet, and two people have no manager in the demo data.
    expect(checkItem(`Yearly allowance given to everyone for ${YEAR}`)).toHaveTextContent("Needs attention");
    expect(checkItem("People have a manager")).toHaveTextContent("Needs attention");
    expect(checkItem("People have a manager")).toHaveTextContent("2 people have no manager");
    expect(screen.getByText("2 steps need attention.")).toBeInTheDocument();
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

  it("adds a leave type and shows a duplicate code with its heading", async () => {
    await openSetup();
    const form = screen.getByRole("form", { name: "Add a leave type" });
    await userEvent.type(within(form).getByLabelText("Name"), "Parental leave");
    await userEvent.click(within(form).getByRole("button", { name: "Add leave type" }));
    expect(await screen.findByText("Added the Parental leave leave type.")).toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText("Name"), "Annual");
    await userEvent.click(within(form).getByRole("button", { name: "Add leave type" }));
    expect(await screen.findByText("This leave type already exists")).toBeInTheDocument();
  });

  it("gives the yearly allowance and says how many were created and skipped", async () => {
    await openSetup();
    await userEvent.click(screen.getByRole("button", { name: "Give to everyone without one: Annual leave" }));
    expect(
      await screen.findByText(
        `1 person got 25 days of Annual leave for ${YEAR}. 3 people already had a balance and were not changed.`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/It never changes a balance someone already has/)).toBeInTheDocument();
  });

  it("adds a holiday and removes one after confirming", async () => {
    await openSetup();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: `${YEAR}-06-01` } });
    await userEvent.type(screen.getByLabelText("Holiday name"), "Founders Day");
    await userEvent.click(screen.getByRole("button", { name: "Add holiday" }));
    expect(await screen.findByText(`Added Founders Day on 1 Jun ${YEAR}.`)).toBeInTheDocument();
    const list = screen.getByRole("list", { name: `Holidays in ${YEAR}` });
    expect(within(list).getByText("Founders Day")).toBeInTheDocument();

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(screen.getByRole("button", { name: `Remove Christmas Day on 25 Dec ${YEAR}` }));
    expect(confirm).toHaveBeenCalled();
    expect(await screen.findByText(`Removed Christmas Day on 25 Dec ${YEAR}.`)).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: `Holidays in ${YEAR}` })).queryByText("Christmas Day")).toBeNull();
  });

  it("keeps a holiday when the confirm is cancelled", async () => {
    await openSetup();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    await userEvent.click(screen.getByRole("button", { name: `Remove Christmas Day on 25 Dec ${YEAR}` }));
    expect(within(screen.getByRole("list", { name: `Holidays in ${YEAR}` })).getByText("Christmas Day")).toBeInTheDocument();
  });

  it("shows a duplicate holiday with its heading", async () => {
    await openSetup();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: `${YEAR}-12-25` } });
    await userEvent.type(screen.getByLabelText("Holiday name"), "Second Christmas");
    await userEvent.click(screen.getByRole("button", { name: "Add holiday" }));
    expect(await screen.findByText("There is already a holiday on this date")).toBeInTheDocument();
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
