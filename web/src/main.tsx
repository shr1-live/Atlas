import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { createMockApi, createRealApi } from "./api";
import { createMockAuth, createSupabaseAuth, type AuthClient } from "./auth/client";
import { serviceBase } from "./lib/baseUrl";
import { pickUpPairing } from "./lib/localAgent";
import { AppErrorBoundary, initMonitoring } from "./lib/monitoring";
import { createRealCodeClient } from "./code/client";
import { createMockCodeClient } from "./code/mock";

const env = import.meta.env;
const mock = env.VITE_MOCK === "1" || env.MODE === "mock";
// Error tracking: starts only when VITE_SENTRY_DSN is set (never in mock mode). Errors raised before it has
// loaded are queued and sent once it is ready.
if (!mock) void initMonitoring(env);

let auth: AuthClient;
let api;
if (mock) {
  const m = createMockAuth();
  auth = m;
  api = createMockApi(() => m.current()?.email ?? null);
} else {
  const real = createSupabaseAuth(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
  auth = real;
  api = createRealApi(serviceBase(env.VITE_CORE_URL), serviceBase(env.VITE_AI_URL), async () => (await real.getSession())?.accessToken ?? null);
}

// Wake the free servers while the sign-in page is showing (a cold start takes 25-30 s); App also calls it after sign-in.
void api.wake();

// One-click connect to Atlas Fixer: pick up the token it put in the address (see lib/localAgent.ts).
pickUpPairing();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <BrowserRouter>
        <App auth={auth} api={api} mock={mock} code={mock ? createMockCodeClient() : createRealCodeClient(env.VITE_CODE_URL)} />
      </BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>,
);
