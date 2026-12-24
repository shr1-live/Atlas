/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Atlas Code local server (default http://127.0.0.1:8765). Local addresses only. */
  readonly VITE_CODE_URL?: string;
}

declare module "misaki-js" {
  export function createEnglishG2P(files: { json: (name: string) => Promise<unknown>; binary: (name: string) => Promise<ArrayBuffer> }): (accent: "us" | "gb") => Promise<(text: string) => string>;
}
