# SGM Studio

App thiết kế ảnh và dựng video có AI, chạy trên **Windows, macOS** và một **bản web nhẹ**.
Một app, hai chế độ: **Cọ** (thiết kế ảnh) và **Cuộn** (dựng video, chưa làm).

Ý tưởng cốt lõi: AI là "người dùng thứ hai". Mọi thay đổi trên thiết kế, dù do người bấm
hay do AI, đều là một **lệnh JSON** đi qua cùng một hệ lệnh, nên mọi thứ AI làm đều xem lại,
sửa tay và undo được.

| Banner mẫu | Sau khi áp dụng `examples/ai-edit.json` |
| --- | --- |
| ![Banner mẫu](docs/images/banner-sale.png) | ![Sau lệnh AI](docs/images/banner-after-ai-edit.png) |

Cả hai ảnh do chính lõi Rust của SGM Studio vẽ ra từ file JSON trong `examples/`.

## Trạng thái: spike 1 (21/12/2026)

- [x] Lõi tài liệu (`sgm-core`): mô hình layer chữ, hình, ảnh; hệ lệnh `add/remove/update/move/set_canvas/batch`; undo, redo; test ngẫu nhiên xác nhận undo luôn trả về đúng trạng thái cũ.
- [x] Bộ vẽ (`sgm-render`): tiny-skia + cosmic-text, font Be Vietnam Pro đóng gói sẵn, dấu tiếng Việt chuẩn, xoay, độ mờ, bo góc, viền.
- [x] Bản WebAssembly (`sgm-wasm`): ảnh render trong trình duyệt **giống từng byte** với bản chạy native.
- [x] Editor web (`apps/web`): thêm chữ, hình, ảnh; kéo thả; sửa thuộc tính; layer; undo; xuất PNG; ô "Lệnh" để thử đúng lệnh mà AI sẽ gửi.
- [x] Vỏ desktop Tauri 2 (`apps/desktop`): chạy chung editor web; CI đóng bộ cài cho Windows và macOS.
- [ ] Chế độ Cuộn (video), AI sinh bố cục, tách nền, MCP server: xem lộ trình trong tài liệu plan.

## Cấu trúc

```
crates/
  sgm-core     mô hình tài liệu, hệ lệnh, undo (không phụ thuộc nền tảng)
  sgm-render   vẽ tài liệu ra pixel / PNG
  sgm-cli      lệnh `sgm render` và `sgm apply`
  sgm-wasm     cầu nối WebAssembly cho giao diện
apps/
  web          editor React + Vite, chạy lõi qua WebAssembly
  desktop      vỏ Tauri 2 cho Windows và macOS, dùng lại apps/web
examples/      banner mẫu, lệnh mẫu kiểu AI, logo Σ tạm
assets/fonts/  Be Vietnam Pro (SIL Open Font License)
```

## Chạy thử

Cần: Rust stable, Node 22, và một lần cài đặt:

```
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm install
```

```
cargo test                      # test lõi và bộ vẽ
npm run dev                     # editor web ở http://localhost:5173
npm run desktop                 # app desktop (Windows, macOS)
npm run build:desktop           # đóng bộ cài
```

Dùng lõi từ dòng lệnh:

```
cargo run -p sgm-cli -- render examples/banner-sale.json -o banner.png --asset product=examples/product-car.png
cargo run -p sgm-cli -- apply examples/banner-sale.json examples/ai-edit.json -o edited.json
```

## Định dạng lệnh

Một lệnh, hoặc một mảng lệnh (áp dụng và undo như một bước):

```json
[
  { "op": "update_layer", "id": "title", "patch": { "text": "SALE CUỐI\nNĂM", "color": "#7C3AED" } },
  { "op": "add_layer", "layer": { "id": "tag", "type": "text", "text": "Mới",
    "frame": { "x": 60, "y": 40, "w": 200, "h": 60 }, "font_size": 40, "color": "#E11D48" } }
]
```

Lệnh lỗi không làm thay đổi gì: cả mảng lệnh bị hủy, tài liệu giữ nguyên.
