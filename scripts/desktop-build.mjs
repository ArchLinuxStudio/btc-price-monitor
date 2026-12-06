import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { resolve } from "node:path";

// Rust's panic locations otherwise include absolute developer paths in release binaries.
const separator = "\x1f";
const flags = process.env.CARGO_ENCODED_RUSTFLAGS !== undefined
  ? process.env.CARGO_ENCODED_RUSTFLAGS.split(separator).filter(Boolean)
  : (process.env.RUSTFLAGS ?? "").split(/\s+/).filter(Boolean);
const directories = [
  [homedir(), "/build/home"],
  [process.env.CARGO_HOME, "/build/cargo"],
  [process.cwd(), "/build/project"],
];
for (const [directory, replacement] of directories) {
  if (!directory) continue;
  const path = resolve(directory);
  for (const spelling of new Set([path, path.replaceAll("\\", "/")])) {
    flags.push(`--remap-path-prefix=${spelling}=${replacement}`);
  }
}
const require = createRequire(import.meta.url);
const cli = require.resolve("@tauri-apps/cli/tauri.js");
const child = spawnSync(process.execPath, [cli, "build", ...process.argv.slice(2)], {
  stdio: "inherit", env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join(separator) },
});
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
