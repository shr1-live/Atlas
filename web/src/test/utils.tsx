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
  const custom = opts.api ? opts.api(base) : base;
  // Tests that replace ai.ask (and not askStream) mean "this is the answer": the page asks through askStream,
  // so route it through their ask. No deltas: the page then shows the answer as a non-streamed one.
  const api: Api =
    custom.ai.ask !== base.ai.ask && custom.ai.askStream === base.ai.askStream
      ? { ...custom, ai: { ...custom.ai, askStream: (q, o) => custom.ai.ask(q, o) } }
      : custom;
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
