import { createContext, useContext } from "react";
import type { CodeClient } from "./types";

export const CodeContext = createContext<CodeClient | null>(null);

export function useCode(): CodeClient {
  const c = useContext(CodeContext);
  if (!c) throw new Error("useCode outside CodeContext");
  return c;
}
