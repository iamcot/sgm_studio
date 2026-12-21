// Builds the Rust core to WebAssembly and generates JS bindings for the web app.
// Works on Windows, macOS and Linux. Needs: rustup target add wasm32-unknown-unknown,
// and `cargo install wasm-bindgen-cli --version <same as Cargo.lock>`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const release = !process.argv.includes("--dev");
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

run("cargo", [
  "build", "-p", "sgm-wasm", "--target", "wasm32-unknown-unknown",
  ...(release ? ["--release"] : []),
]);
const wasm = join(root, "target", "wasm32-unknown-unknown", release ? "release" : "debug", "sgm_wasm.wasm");
run("wasm-bindgen", ["--target", "web", "--out-dir", join(root, "apps", "web", "src", "wasm"), wasm]);
console.log("wasm ready in apps/web/src/wasm");
