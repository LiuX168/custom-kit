import { cp } from "node:fs/promises";
import { build } from "esbuild";

await build({
  entryPoints: ["src/content.ts", "src/popup.ts"],
  bundle: true,
  format: "iife",
  target: "chrome110",
  outdir: "dist",
  logLevel: "info",
});
await cp("public", "dist", { recursive: true });
