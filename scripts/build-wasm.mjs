// Builds the Rust code to WebAssembly and generates JS bindings for the web app:
//   sgm-wasm     editor core and renderer (loaded at start)
//   sgm-ai-wasm  on-device AI (loaded only when an AI feature is first used)
// Works on Windows, macOS and Linux. Needs: rustup target add wasm32-unknown-unknown,
// and `cargo install wasm-bindgen-cli --version <same as Cargo.lock>`.
//
//   node scripts/build-wasm.mjs           fast build for development
//   node scripts/build-wasm.mjs --small   smallest files, for releases (slower to build)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const profile = process.argv.includes("--small") ? "wasm-release" : "release";
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });

const lock = readFileSync(join(root, "Cargo.lock"), "utf8");
const want = lock.match(/name = "wasm-bindgen"\r?\nversion = "([^"]+)"/)?.[1];
let have = "";
try {
  have = execFileSync("wasm-bindgen", ["--version"], { encoding: "utf8" }).trim().split(" ")[1];
} catch {
  // not installed
}
if (have !== want) {
  console.error(
    `wasm-bindgen ${want} is needed (found ${have || "none"}). Install it with:\n` +
      `  cargo install wasm-bindgen-cli --version ${want} --locked`,
  );
  process.exit(1);
}

for (const [crate, lib, out] of [
  ["sgm-wasm", "sgm_wasm", "wasm"],
  ["sgm-ai-wasm", "sgm_ai_wasm", "wasm-ai"],
]) {
  run("cargo", ["build", "-p", crate, "--target", "wasm32-unknown-unknown", "--profile", profile]);
  const wasm = join(root, "target", "wasm32-unknown-unknown", profile, `${lib}.wasm`);
  run("wasm-bindgen", ["--target", "web", "--out-dir", join(root, "apps", "web", "src", out), wasm]);
}
console.log(`wasm ready in apps/web/src/wasm and apps/web/src/wasm-ai (${profile})`);
