import { screen, within } from "@testing-library/react";
import type { Api } from "../api";
import { renderApp } from "./utils";

it("the Security tab shows who changed what, and says when it is not kept", async () => {
  renderApp({ email: "admin@example.com", route: "/admin/security" });
  const table = await screen.findByRole("region", { name: "Changes table" });
  expect(within(table).getByText("Document reviewed")).toBeInTheDocument();
  expect(within(table).getByText("leave-policy")).toBeInTheDocument();
  expect(screen.getByText(/a restart empties this list/)).toBeInTheDocument();
});
it("an older AI service without the list still shows the page", async () => {
  renderApp({ email: "admin@example.com", route: "/admin/security", api: (b: Api) => ({ ...b, ai: { ...b.ai, adminActions: async () => Promise.reject(new Error("404")) } }) });
  expect(await screen.findByRole("heading", { name: "What happened" })).toBeInTheDocument();
  expect(screen.queryByText("Who changed what")).toBeNull();
});
