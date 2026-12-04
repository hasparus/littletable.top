import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
const out = join(root, "public");
const generated = join(root, "next/generated");
rmSync(out, { force: true, recursive: true });
mkdirSync(join(out, "assets/ocr"), { recursive: true });
mkdirSync(generated, { recursive: true });
cpSync(join(root, "client/public"), out, { recursive: true });
for (const image of ["open-graph.png", "open-graph-board.png"]) {
  cpSync(join(root, "client", image), join(out, image));
}

const hashOf = (...sources: Buffer[]) => {
  const hash = createHash("sha256");
  for (const source of sources) hash.update(source);
  return hash.digest("hex").slice(0, 10);
};

const tldraw = dirname(require.resolve("@tldraw/assets/package.json"));
// WARNING: SAFETY: Every npm package manifest has a version.
const { version } = JSON.parse(readFileSync(join(tldraw, "package.json"), "utf8")) as {
  version: string;
};
const tldrawBase = `/assets/tldraw-${version}`;
for (const folder of ["embed-icons", "fonts", "icons", "translations"]) {
  cpSync(join(tldraw, folder), join(out, tldrawBase, folder), { recursive: true });
}

const ocr = (name: string) => join(root, "client/ocr", name);
const engineFiles = {
  detector: { from: ocr("ppocr-v6-tiny-det.onnx"), name: "ppocr-v6-tiny-det.onnx" },
  recogniser: { from: ocr("ppocr-v6-tiny-rec.onnx"), name: "ppocr-v6-tiny-rec.onnx" },
  tesseractCore: {
    from: require.resolve("tesseract.js-core/tesseract-core-simd-lstm.wasm.js"),
    name: "tesseract-core-simd-lstm.wasm.js",
  },
  tesseractCoreNoSimd: {
    from: require.resolve("tesseract.js-core/tesseract-core-lstm.wasm.js"),
    name: "tesseract-core-lstm.wasm.js",
  },
  tesseractWorker: {
    from: require.resolve("tesseract.js/dist/worker.min.js"),
    name: "tesseract-worker.min.js",
  },
};
const languages = ["eng", "pol"].map((language) => ({
  name: `${language}.traineddata.gz`,
  source: readFileSync(ocr(`tessdata/${language}.traineddata.gz`)),
}));
const folder = `assets/ocr/tessdata-${hashOf(...languages.map(({ source }) => source))}`;
const served = Object.entries(engineFiles).map(([key, { from, name }]) => {
  const source = readFileSync(from);
  const dot = name.indexOf(".");
  const path = `assets/ocr/${name.slice(0, dot)}-${hashOf(source)}${name.slice(dot)}`;
  writeFileSync(join(out, path), source);
  return [key, `/${path}`];
});
const urls = { tessdata: `/${folder}`, ...Object.fromEntries(served) };
mkdirSync(join(out, folder), { recursive: true });
for (const { name, source } of languages) writeFileSync(join(out, folder, name), source);

writeFileSync(
  join(generated, "text-engine-files.ts"),
  `export default ${JSON.stringify(urls, null, 2)};\n`,
);
writeFileSync(
  join(generated, "tldraw-assets.ts"),
  `import { getAssetUrls } from "@tldraw/assets/selfHosted";\n\nexport const getAssetUrlsByImport = () => getAssetUrls({ baseUrl: ${JSON.stringify(tldrawBase)} });\n`,
);
