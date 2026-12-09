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

const env = import.meta.env;
const mock = env.VITE_MOCK === "1" || env.MODE === "mock";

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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App auth={auth} api={api} mock={mock} />
    </BrowserRouter>
  </StrictMode>,
);
