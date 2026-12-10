import { createContext, useContext } from "react";
import type { Api, Me } from "./api";
import type { AuthClient } from "./auth/client";

export interface AppContextValue {
  api: Api;
  auth: AuthClient;
  me: Me;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(AppContext);
  if (!v) throw new Error("useApp outside AppContext");
  return v;
}
