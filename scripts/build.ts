#!/usr/bin/env bun
/**
 * Build the node-targeted CLI: src/cli.ts -> dist/cli.js (#!/usr/bin/env node, mode 0755).
 * Runtime dependencies (domainsweep, double-metaphone) stay external; npm installs them.
 */
import { rm, readFile, writeFile, chmod } from "node:fs/promises";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const outdir = join(root, "dist");
await rm(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [join(root, "src/cli.ts")],
  outdir,
  target: "node",
  format: "esm",
  packages: "external",
  minify: false,
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("Bun.build failed");
}

const cliPath = join(outdir, "cli.js");
const cli = (await readFile(cliPath, "utf8")).replace(/^#![^\n]*\n/, "");
await writeFile(cliPath, `#!/usr/bin/env node\n${cli}`);
await chmod(cliPath, 0o755);
console.log(`built ${cliPath}`);
