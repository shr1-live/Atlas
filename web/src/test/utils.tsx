import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../App";
import { createMockApi, type Api } from "../api";
import { createMockAuth, type AuthClient } from "../auth/client";

export function renderApp(
  opts: {
    email?: string | null;
    route?: string;
    api?: (base: Api) => Api;
    auth?: AuthClient;
  } = {},
) {
  const email = opts.email === undefined ? "sam@example.com" : opts.email;
  const mockAuth = createMockAuth(email ? { email, accessToken: "t" } : null);
  const base = createMockApi(() => mockAuth.current()?.email ?? null, 0);
  const api = opts.api ? opts.api(base) : base;
  const auth = opts.auth ?? mockAuth;
  const view = render(
    <MemoryRouter initialEntries={[opts.route ?? "/ask"]}>
      <App auth={auth} api={api} />
    </MemoryRouter>,
  );
  return { ...view, api, auth };
}

/** Wrap one core method so a test can see its calls but still run the mock behind it. */
export function spyCore<K extends keyof Api["core"]>(base: Api, name: K, spy: (...a: unknown[]) => void): Api {
  const orig = base.core[name] as (...a: unknown[]) => unknown;
  return {
    ...base,
    core: {
      ...base.core,
      [name]: (...a: unknown[]) => {
        spy(...a);
        return orig(...a);
      },
    },
  };
}
