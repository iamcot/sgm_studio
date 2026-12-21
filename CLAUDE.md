# SGM Studio, notes for coding agents

- Rust workspace + npm workspace. Rust core is the source of truth for the document format;
  `apps/web/src/types.ts` mirrors it and must be kept in sync.
- Every document change goes through `sgm_core::Command`. Never mutate documents elsewhere;
  new features add commands (with an inverse) plus tests in `crates/sgm-core/tests`.
- Renders must stay deterministic: only bundled fonts, no system fonts.
- Checks before pushing: `cargo fmt --all`, `cargo clippy --all-targets -- -D warnings`,
  `cargo test`, `npm run build:web`, `node scripts/smoke-wasm.mjs`.
- `apps/desktop/src-tauri` is a workspace member but not a default member (needs WebView libs);
  build it with `cargo build -p sgm-desktop` or `npm run desktop`.
- UI text is Vietnamese.
