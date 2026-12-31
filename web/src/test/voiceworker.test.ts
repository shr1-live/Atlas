import { vi } from "vitest";

// The voice thread without its model: only where the downloaded file is kept is tested here
vi.mock("onnxruntime-web/wasm", () => ({ env: { wasm: {} }, InferenceSession: { create: async () => ({}) }, Tensor: class {} }));
vi.mock("misaki-js", () => ({ createEnglishG2P: () => async () => (t: string) => t }));

it("uses a voice model downloaded under the old cache name, moves it, and does not download again", async () => {
  const stores = new Map<string, Map<string, Response>>([["atlas-jarvis-voice-1", new Map([["/voice/kokoro-q8.onnx", new Response(new Uint8Array([1, 2, 3]))]])]]);
  vi.stubGlobal("caches", {
    open: async (name: string) => {
      const s = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, s);
      return { match: async (k: string) => s.get(k)?.clone(), put: async (k: string, r: Response) => void s.set(k, r) };
    },
    match: async (k: string, o: { cacheName: string }) => stores.get(o.cacheName)?.get(k)?.clone(),
    delete: async (name: string) => stores.delete(name),
  });
  const fetched = vi.fn();
  vi.stubGlobal("fetch", fetched);
  const posted = vi.spyOn(self, "postMessage").mockImplementation(() => {});
  await import("../voice/kokoro/worker");
  self.onmessage!({ data: { do: "load", download: false } } as MessageEvent);
  await vi.waitFor(() => expect(posted).toHaveBeenCalledWith({ is: "ready" }, []));
  expect([...stores.keys()]).toEqual(["atlas-voice-model-1"]);
  expect(stores.get("atlas-voice-model-1")!.has("/voice/kokoro-q8.onnx")).toBe(true);
  expect(fetched).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
