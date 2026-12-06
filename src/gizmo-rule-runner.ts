import evaluatorSource from "./generated/gizmo-rule-worker.mjs";
import { roundNumber } from "./gizmo-packages";

export async function evaluateRule(loader: WorkerLoader, source: string, round: number) {
  const evaluator = loader.get("psychoscript-0.3.0-round-v1", () => ({
    compatibilityDate: "2026-08-06",
    globalOutbound: null,
    limits: { cpuMs: 100, subRequests: 0 },
    mainModule: "rule.js",
    modules: { "rule.js": evaluatorSource },
  }));
  try {
    const result = await evaluator.getEntrypoint().fetch("https://rule.invalid/", {
      method: "POST",
      body: JSON.stringify({ source, round }),
      signal: AbortSignal.timeout(2000),
    });
    const next = result.ok ? await result.json() : null;
    return roundNumber.isValid(next) ? next : null;
  } catch {
    return null;
  }
}
