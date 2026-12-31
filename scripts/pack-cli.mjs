// Build the npm package of the CLI plugin. The shared module in node/ is not published
// separately, so it goes inside the package. Its dependencies become the plugin's own.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const out = resolve(process.argv[2] ?? ".");
const stage = mkdtempSync(join(tmpdir(), "sf-plugin-wif-"));
const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const write = (path, data) => writeFileSync(join(stage, path), JSON.stringify(data, null, 2) + "\n");
try {
  const { private: _private, scripts: _scripts, ...plugin } = read("cli/package.json");
  const { dependencies, private: _nodePrivate, scripts: _nodeScripts, ...shared } = read("node/package.json");
  write("package.json", {
    ...plugin,
    files: ["src"],
    dependencies: { ...plugin.dependencies, ...dependencies, [shared.name]: shared.version },
    bundleDependencies: [shared.name],
  });
  for (const file of ["src", "README.md"]) cpSync(join(root, "cli", file), join(stage, file), { recursive: true });
  cpSync(join(root, "LICENSE"), join(stage, "LICENSE"));
  const target = join("node_modules", shared.name);
  mkdirSync(join(stage, target), { recursive: true });
  write(join(target, "package.json"), shared);
  for (const file of ["aws.mjs", "google.mjs", "exchange.mjs", "token.mjs", "wif.mjs"])
    cpSync(join(root, "node", file), join(stage, target, file));
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", out], { cwd: stage, stdio: "inherit" });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
