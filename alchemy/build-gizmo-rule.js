// @ts-check
import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

export async function buildGizmoRule() {
  const entry = fileURLToPath(new URL("../src/gizmo-rule-worker.ts", import.meta.url));
  const result = await build({
    configFile: false,
    logLevel: "warn",
    build: {
      lib: { entry, formats: ["es"] },
      minify: true,
      target: "es2022",
      write: false,
    },
  });
  const files = (Array.isArray(result) ? result : [result]).flatMap((output) =>
    "output" in output ? output.output : [],
  );
  if (files.length !== 1 || files[0]?.type !== "chunk")
    throw new Error("Expected a self-contained Gizmo evaluator");
  const directory = new URL("../src/generated/", import.meta.url);
  await mkdir(directory, { recursive: true });
  const temp = new URL(randomUUID() + ".tmp", directory);
  await writeFile(temp, "export default " + JSON.stringify(files[0].code) + ";\n");
  await rename(temp, new URL("gizmo-rule-worker.mjs", directory));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await buildGizmoRule();
