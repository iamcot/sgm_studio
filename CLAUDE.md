# SGM Studio, notes for coding agents

- Rust workspace + npm workspace. Rust core is the source of truth for the document format;
  `apps/web/src/types.ts` mirrors it and must be kept in sync.
- Every document change goes through `sgm_core::Command`. Never mutate documents elsewhere;
  new features add commands (with an inverse) plus tests in `crates/sgm-core/tests`.
- Renders must stay deterministic: only bundled fonts, no system fonts, and trigonometry via
  `libm` (the `sin`/`cos`/`rotate_at` helpers in `sgm-render`), never `f32::sin`/`cos` or
  tiny-skia's `post_rotate`: platform maths libraries differ in the last digit and CI
  compares renders pixel for pixel across Linux, Windows and macOS.
- Checks before pushing: `cargo fmt --all`, `cargo clippy --all-targets -- -D warnings`,
  `cargo test`, `npm run wasm`, `node scripts/smoke-wasm.mjs`, `node scripts/smoke-wasm-ai.mjs`,
  `node scripts/test-crop.mjs`, `node scripts/test-collage.mjs`, `node scripts/test-align.mjs`, `node scripts/test-captions.mjs`, `node scripts/test-logo-colors.mjs`, `npm run typecheck -w apps/web`.
- CI runs a newer clippy than some local toolchains: iterate pixels with `as_chunks::<4>()`,
  never `chunks_exact(4)`: CI's clippy rejects `chunks_exact` with a constant chunk size.
- AI runs on the device in `sgm-ai` (tract, pure Rust). Its WebAssembly module `sgm-ai-wasm`
  is large, so the web app loads it lazily in a worker (`apps/web/src/ai.ts`); never import it
  from the main bundle.
- `apps/desktop/src-tauri` is a workspace member but not a default member (needs WebView libs);
  build it with `cargo build -p sgm-desktop` or `npm run desktop`.
- UI text is Vietnamese.
- CI only runs by hand (workflow_dispatch), because the owner found the run mails too noisy. Run
  fmt, clippy, tests and the web scripts locally before pushing; start CI by hand only when a
  build for every OS is needed.
- The two modes are called **Hình** (image design) and **Video** in the UI and docs, never Cọ/Cuộn.
  The left-rail shapes tool is "Hình khối".
- Video mode: the timeline lives in `sgm-core/src/timeline.rs` (clips on one main track, `Layer.time`
  for when a layer shows). Decoding, preview and MP4 export run in the browser with Mediabunny
  (`apps/web/src/video.ts`, MPL-2.0, WebCodecs); the core only renders the overlay per moment
  (`renderOverlayRgba`). Clip ids and layer ids share one namespace.
- Transitions sit centred on a cut and keep the timeline length (the old clip runs past its out
  point, the new one starts early). Core rule: `Document::transition_at_cut`; `video.ts` mirrors it
  (`transitionAtCut`) for preview and export, and both draw with `drawTransitionFrame`. Layer
  animations (`anim_in`/`anim_out`) are drawn by the Rust renderer from `Layer::motion_at`; the app
  redraws the overlay when `overlayKey(t)` changes. Video projects keep the source files under
  `media/` in the `.sgm` zip (`project::save_with_media`).
- Music lives in `Document.audio` (played by <audio> elements in preview, decoded and mixed in
  `mixSound` for export); `AudioItem::level_at` and `audioLevel` in `video.ts` must agree.
  Subtitles are `Document.captions` + `caption_style`, drawn by the Rust renderer at a moment;
  `.srt` read/write is `sgm_core::srt`. Layer, clip, sound and caption ids share one namespace
  (`Document::id_in_use`).
- Automatic subtitles: `apps/web/src/asr.worker.ts` runs Whisper through transformers.js in a
  worker, loaded only when the button is pressed. The ONNX runtime files are bundled (wasmPaths),
  never fetched from a CDN; the model downloads from Hugging Face, which the desktop CSP allows
  in connect-src. `autoCaptions.ts` turns chunks into lines (tested by scripts/test-captions.mjs).
- Clip speed and slow zoom: `Clip::duration_ms` is the source length over `speed`, `Clip::source_at`
  maps timeline to source; `clipLen`, `sourceAt`, `zoomAt` in `video.ts` must agree with them.
  `CutRange` removes a stretch of the timeline (clips split, captions and timed layers move up,
  music stays); its undo is a `SetTimeline` snapshot. Photos on the main track are media of kind
  `image` (an ImageBitmap): the player runs them on the wall clock, export draws the same canvas.
- `Clip.look` (`ClipLook`: adjust, crop in source fractions, rotate, flip) is drawn by
  `drawPicture` in `video.ts` through `lookCanvas`; `adjustPixels` must match `adjust_colors` in
  sgm-render. Export reads frames sized by `readSize` so the kept part fills its box at 1:1.
- Voice-over: MediaRecorder in `App.tsx` (`startRecording`), saved as a sound media `voice-n`
  on the audio track; overlapping sounds get lanes in the timeline. macOS needs the
  NSMicrophoneUsageDescription in `apps/desktop/src-tauri/Info.plist`.
- Following crop: `ClipLook.follow` points (source ms, centre fractions); `ClipLook::crop_at` and
  `lookAt` in `video.ts` must agree. `findSubject` samples frames and centres on the u2netp cut-out.
- Beats: `apps/web/src/beats.ts` (`findBeats`, tested in scripts/test-captions.mjs) runs on songs in
  `loadAudio`; beats are not saved, they are found again when a project opens.
- Video templates: `apps/web/src/videoTemplates.ts`. An empty scene is a clip whose asset is
  `scene-…` with no media yet; `update_clip` with `asset` fills it. scripts/smoke-wasm.mjs applies
  every template through the core.
- Themes: colours, radii, fonts and shadows are CSS variables in `apps/web/src/styles.css` (`:root`);
  `apps/web/src/themes.css` overrides them per theme on `:root[data-theme="dem"|"kem"|"pop"]`. The
  default look has no `data-theme`. The choice is kept in localStorage `sgm-theme`. New colours go in
  as variables, never hard-coded, so every theme picks them up.
- The renderer refuses a scale that is not a number above 0 (`RenderError::BadScale`): a squeezed
  window used to ask for scale 0, which panicked in wasm and left the `Studio` object unusable.
- Sales video from product photos: `apps/web/src/productVideo.ts` (five kinds of story in
  `VIDEO_KINDS`, `writeScript` without AI, `planScenes` one scene per line, `productVideoCommands`
  as one batch, `framePhoto` for cut-outs, `frameScene` for whole photos, `checkVideo` and
  `findMoney`), Claude prompts in `helpers.ts` (`draftFromPhotos` picks two kinds),
  dialog in `productVideoPanel.tsx`, built in App `makeProductVideo`. Tested in
  scripts/smoke-wasm.mjs.
- Sales videos NEVER show or say a price, a discount or a shipping deal: the owner posts one video
  on several marketplaces at different times, and prices differ. `findMoney` blocks the dialog and
  the export; Claude's prompts forbid them. The shop's lasting service ("tư vấn nhiệt tình, gói
  quà") is fine. Text stays inside `SAFE` (top 300, bottom 1248, right 940 on 1080×1920).
- Content work needs analysis first: the owner wants current state and market comparison written
  up and approved before building content features (see the plan doc's sales-video analysis).
- Voices: `apps/web/src/voice.ts` (ElevenLabs first, FPT.AI, Google). Keys live only in
  localStorage `sgm-voice`; never log or send them anywhere else. The desktop app sends voice
  requests from Rust (`voice_request` in apps/desktop, hosts allow-listed) because webviews hit
  CORS. Free on-device Vietnamese voices (MMS, Valtec) are non-commercial, so don't add them for
  sales videos.
- Hidden rows: `Document.hidden` (core `Track`: video, video_sound, audio, captions) via the
  `set_track_hidden` command; the renderer skips hidden captions, `video.ts` skips hidden picture
  and sound in the preview and export. Layers use their own `visible`.
- Preview music and voice play through Web Audio (`Player.syncSounds`), scheduled once per
  play or seek. Don't go back to seeking <audio> elements to chase drift: mp3s stutter.
- The user's AI tools (desktop only), `apps/desktop/src-tauri/src/helpers.rs` and
  `apps/web/src/helpers.ts`: `claude_ask` runs `claude -p --output-format json --tools ""` through
  the login shell (macOS PATH) or cmd (Windows), in an empty temp folder.
- `claude_ask_images` puts photos as anh-N.jpg in a fresh temp folder, runs claude with only the
  Read tool there, then removes the folder; `draftFromPhotos` (helpers.ts) fills only empty fields.
- Pictures and clips come from Google Gemini (ChatGPT was dropped on 24/12/2026), desktop only,
  through the owner's own commands (`apps/desktop/src-tauri/src/gemini.rs`): `gemini_draw` runs
  `gemini-draw` (or ~/www/gemini-draw/gemini_draw.py) and returns the picture with its cost;
  `gemini_video` runs `gemini-api video` (Omni, 9:16, 720p, 3 to 15 s), then reads the token use
  with `gemini-api agent status <id>` and prices it (input 1.50, thought 9.00, video 12.00 USD per
  million). Both save into the library. Every call is paid: one call per press, never retry.
  Clips are not counted in gemini-draw's daily limit or usage.jsonl.
- Claude writes every Gemini prompt, never the user. The rules live in
  `apps/web/src/geminiPrompts.ts` (`GEMINI_IMAGE_RULES`, `GEMINI_VIDEO_RULES`, the two worked
  examples, `motionPromptRequest`). Change prompts there, not inline.
- The owner's first rule (24/12): "quan trọng ko đổi chi tiết sản phẩm vì như thế dễ sai sp,
  khách hàng kiện". `PRODUCT_FIDELITY` opens every picture and clip prompt made from real product
  photos; `withFidelity` adds it in code even when Claude leaves it out. Never weaken or drop it.
  With "Ảnh sản phẩm" off, attached photos are style examples and the request decides the content.
- Original photos (24/12): several shots of one product from different angles, often uncropped
  with a hand, a cable or room clutter. `MANY_ANGLES` tells Gemini they are one product; every
  prompt from real photos ends with a `LEAVE_OUT_LABEL` line (`LEAVE_OUT_RULE`), split and joined
  by `splitLeaveOut` / `joinLeaveOut`. The owner checks that list (`LeaveOutCheck`, leaveOut.tsx)
  before anything is drawn: in the Ảnh panel and before a Cảnh động frame it stops for a press,
  on a missing shot the list sits on its card. When unsure whether something comes with the
  product, keep it. `CropDialog` (cropDialog.tsx) crops a photo before it is sent; the original is
  kept for undo.
- `draftFromPhotos` with fewer than 5 photos also asks for `shots` (title, refs = photos to attach,
  prompt keeping the product). "Vẽ bằng Gemini" draws one with the refs attached and puts it in the
  photos as a whole scene; "Vẽ lại" replaces it. Pasted pictures reach the dialog (`bindAddPhoto`).
- "Cảnh động" on a photo: `motionPrompts` (Claude looks at it, writes a 9:16 frame prompt if the
  photo isn't vertical, and a motion prompt), `geminiDraw` for the frame, `geminiVideo` for 5 s.
  "Làm lại" keeps the frame and prompt and makes only the clip again. `ProductVideoRequest.clips`
  carries them; `productVideoCommands({ videos })` shows a clip silent (volume 0, no zoom) in its
  photo's scenes, each reuse starting a little further in.
- Storyboard (24/12, the owner's first auto video showed the accessories while the voice talked
  about the canopy, and changed photo mid-sentence): `storyboard.ts` shows Claude each photo as a
  9:16 still and each clip as a strip of frames with their seconds (one image per picture, at
  most 8, the limit of `claude_ask_images`), next to every line. It answers per line the pictures
  (1 or 2), a clip's `from_ms`, a text `spot` (top 0.22 or low 0.6, `SPOT_Y`), a rewritten line
  when no picture shows it, or a note on the missing scene. The dialog shows the board for the
  owner to change before "Ráp video"; on the desktop, making a video always goes through it.
  `planBoard` keeps a line on its own pictures; `Caption.position` (core) places each subtitle.
  The name layer is dropped when a line says the name, and the call to buy has no subtitle.
- Story, not captions (25/12, the owner: lines read like narration over clips): `SCRIPT_RULES`
  asks for one flowing story with a point of view, each line joined to the one before, selling
  points woven into actions, no "Đây là..." openers. The voice is one take of the whole story
  (`storyText`), split back into lines at its pauses (`alignLines` in storyVoice.ts, tested by
  scripts/test-story-voice.mjs), so it works for every voice service. Pictures change `CUT_LAG`
  ms after a line starts (`cutAt`, a J-cut); a soft fade only inside a line. An optional song
  (`music`) sits at 0.14 under the voice and comes up after it.
- Voice moods: each `ScriptLine` has an optional `tag` (ElevenLabs audio tag from `VOICE_TAGS`,
  checked by `cleanTag`). It goes to the voice only, as "[tag] " before the line, when `readsTags`
  (Eleven v3, v4, v4 Turbo); never on screen.
- Timeline magnet (timeline.tsx `points`, `snapMove`, `snapEdge`): within 8 px, a dragged edge of
  a layer, sound or subtitle lands on any other edge (scene cuts, layers, sounds, subtitles,
  playhead, beats), whichever edge of the block is nearer; a dashed guide shows it. N or the
  magnet button toggles it (saved in localStorage); off, only beats snap, as before.
- Autosave (autosave.ts, IndexedDB "sgm-autosave"): both projects (saveProject without media),
  each media file once under its id, and the sales video draft, a few seconds after each change;
  `reopenWork` in App brings them back at start. Undo history is not kept.
- `ProductInfo.wish`: the owner's own ask, passed to every Claude step in the dialog (`wishLine`,
  `motionPromptRequest`, `boardRequest`); it never overrides the no-price and product rules.
- Clips made before come back in through "Clip đã có" (library Video folder or the computer): a
  still of the clip becomes the photo and the clip its `PhotoClip`, with no cost.
- Clip camera moves: `ClipZoom` (in, out, pan_left/right/up/down; `scale_at`, `offset_at`) and
  `Clip.float` (`ClipFloat::box_at`: a cut-out over the picture that bobs and moves 1.5x the
  camera). The web player and export mirror these in video.ts `motionAt`; keep them in step.
  Saving keeps float assets (project.rs and App `saveProject`).
- ElevenLabs through Claude Code (`apps/desktop/src-tauri/src/eleven.rs`): finds the ElevenLabs
  server in `claude mcp list`, runs claude with no built-in tools and only the speech tools of that
  server allowed, gets signed links back and downloads them itself, only from ElevenLabs hosts.
  Web side: voice.ts `viaClaude`, `speakViaClaude`; App `prefetchVoices` batches a video's lines.
- Brand colours from a logo: `apps/web/src/logoColors.ts` (`colorsFromPixels` is pure, tested by
  scripts/test-logo-colors.mjs); picking a logo fills the 4 colours, the user can still edit them.
- Voice settings UI is shared (`voicePanel.tsx`): `VoiceSettingsBox` and the Music drawer's
  `VoiceOverPanel`; App `voiceFor` caches each line by text and voice settings (no keys).
- Library: one user-picked folder. Desktop keeps it in app config `library.json`
  (apps/desktop/src-tauri/src/library.rs: list, read, write only inside it; paths from the UI
  are relative and checked); browsers use the File System Access API with the handle in
  IndexedDB (`apps/web/src/library.ts`). Drawer in `libraryPanel.tsx`, used by both modes.
  Exports, Gemini pictures and clips and AI voices are copied in (`keepInLibrary`), never required.
