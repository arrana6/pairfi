import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = process.cwd();
const resolve = createRequire(path.join(root, "package.json"));
const esbuild = createRequire(resolve.resolve("tsx"))("esbuild");
const out = path.join(root, ".local/agents");
fs.mkdirSync(out, { recursive: true });
await esbuild.build({
  entryPoints: ["scripts/agents/server.ts", "scripts/agents/worker.ts"],
  outdir: out,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  minify: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external: ["pg-native"],
  banner: {
    js: 'import {createRequire} from "node:module"; import {fileURLToPath} from "node:url"; import {dirname} from "node:path"; const require=createRequire(import.meta.url); const __filename=fileURLToPath(import.meta.url); const __dirname=dirname(__filename);',
  },
});
fs.copyFileSync("scripts/agents/runtime.mjs", path.join(out, "runtime.mjs"));
console.log("Built agents server and worker");
