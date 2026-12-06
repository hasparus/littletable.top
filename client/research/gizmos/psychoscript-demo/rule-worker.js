import { Host, Runtime } from "psychoscript";

globalThis.addEventListener("message", async ({ data: { source, round } }) => {
  const vm = Runtime.make({
    globals: () => ({ read: Host.fn(() => ({ round })) }),
    limits: { timeoutMs: 400, maxOutputBytes: 1024 },
  });
  const result = await vm.execute(source);
  globalThis.postMessage(
    result.ok
      ? { ok: true, round: result.value?.round }
      : { ok: false, error: result.error.message },
  );
});
