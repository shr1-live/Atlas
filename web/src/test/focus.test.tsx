import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./utils";

// Found in the W5 real-browser pass: after a keyboard press the pressed button disappeared and focus fell back to the page top.
describe("focus stays with the person after a keyboard action", () => {
  it("Approvals: Reject moves focus to the reason box, Back returns it to Reject", async () => {
    renderApp({ email: "priya@example.com", route: "/approvals" });
    await screen.findByText("Sam Lee");
    const reject = screen.getAllByRole("button", { name: "Reject" })[0];
    reject.focus();
    await userEvent.keyboard("{Enter}");
    const box = await screen.findByLabelText("Reason for rejecting (required)");
    expect(box).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getAllByRole("button", { name: "Reject" })[0]).toHaveFocus();
  });

  it("Approvals: after Approve the focus is on the confirmation message", async () => {
    renderApp({ email: "priya@example.com", route: "/approvals" });
    await screen.findByText("Sam Lee");
    await userEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    const note = await screen.findByText(/^Approved /);
    expect(note).toHaveFocus();
  });

  it("Request access: after sending, focus moves to the confirmation", async () => {
    renderApp({ email: null, route: "/request-access" });
    await userEvent.type(await screen.findByLabelText("Work email"), "a@example.com");
    await userEvent.type(screen.getByLabelText("Full name"), "Ann");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveFocus();
  });

  it("Users: after approving an access request, focus moves to the one-time token notice", async () => {
    renderApp({ email: "admin@example.com", route: "/admin/users" });
    const list = await screen.findByRole("list", { name: "Access requests" });
    await userEvent.click(within(list).getAllByRole("button", { name: /^Approve request from/ })[0]);
    const notice = await screen.findByRole("status", { name: "New invite token" });
    expect(notice).toHaveFocus();
  });
});
