# SGM Studio

App thiết kế ảnh và dựng video có AI, chạy trên **Windows, macOS** và một **bản web nhẹ**.
Một app, hai chế độ: **Hình** (thiết kế ảnh) và **Video** (dựng video ngắn, bản đầu).

Ý tưởng cốt lõi: AI là "người dùng thứ hai". Mọi thay đổi trên thiết kế, dù do người bấm
hay do AI, đều là một **lệnh JSON** đi qua cùng một hệ lệnh, nên mọi thứ AI làm đều xem lại,
sửa tay và undo được.

| Banner mẫu | Sau khi áp dụng `examples/ai-edit.json` |
| --- | --- |
| ![Banner mẫu](docs/images/banner-sale.png) | ![Sau lệnh AI](docs/images/banner-after-ai-edit.png) |

![Khung hình dạng và bộ lọc](docs/images/frames.png)

![Kho sticker](docs/images/stickers.png)

![Chữ viền, bóng đổ, chữ cong](docs/images/text-effects.png)

![16 mẫu: 8 mẫu theo dịp và 8 mẫu theo phong cách mới](docs/images/templates.png)

Các ảnh trên do chính lõi Rust của SGM Studio vẽ ra từ file JSON trong `examples/`.

![Chế độ Video: hai đoạn có chuyển cảnh, dòng nhạc nền và phụ đề](docs/images/video.png)

## Trạng thái (22/12/2026)

- [x] Lõi tài liệu (`sgm-core`): mô hình layer chữ, hình, ảnh; hệ lệnh `add/remove/update/move/set_canvas/batch`; undo, redo; test ngẫu nhiên xác nhận undo luôn trả về đúng trạng thái cũ.
- [x] Bộ vẽ (`sgm-render`): tiny-skia + cosmic-text, font Be Vietnam Pro đóng gói sẵn, dấu tiếng Việt chuẩn, xoay, độ mờ, bo góc, viền.
- [x] Bản WebAssembly (`sgm-wasm`): ảnh render trong trình duyệt **giống từng byte** với bản chạy native.
- [x] Editor web (`apps/web`): thêm chữ, hình, ảnh; kéo thả; sửa thuộc tính; layer; undo; xuất PNG; ô "Lệnh" để thử đúng lệnh mà AI sẽ gửi.
- [x] Vỏ desktop Tauri 2 (`apps/desktop`): chạy chung editor web; CI đóng bộ cài cho Windows và macOS.
- [x] Cắt ảnh (crop): khung cắt kéo góc, cạnh, dời vị trí, chọn tỉ lệ 1:1, 4:5, 3:4, 16:9, 9:16; một bước undo.
- [x] Tách nền ngay trên máy (`sgm-ai`): model u2netp 4,6 MB chạy bằng tract (Rust thuần), không gửi ảnh đi đâu; một bước undo.
- [x] Chỉnh màu (sáng, tương phản, độ rực, ấm lạnh) và 6 bộ lọc: Gốc, Tươi, Ấm, Lạnh, Đen trắng, Cổ điển. Kéo thanh trượt chỉ tính một bước undo.
- [x] Khung cho ảnh: vuông bo góc, tròn, tim, sao, lục giác, có viền tùy màu và độ dày.
- [x] Ghép ảnh: chọn 2 đến 9 ảnh, bố cục 2 ngang, 2 dọc, 3, 4, 6, 9; chỉnh khoảng cách và bo góc.
- [x] Lưu và mở dự án dạng file `.sgm` (gói cả ảnh bên trong). Xuất PNG và lưu dự án trên app desktop qua hộp thoại Lưu của máy.
- [x] Cọ sửa mép sau khi tách nền: cọ Tẩy và cọ Khôi phục (vẽ lại từ ảnh gốc), chỉnh cỡ và độ cứng; mỗi nét một bước undo.
- [x] Sticker: 18 sticker vector tự vẽ (đổi màu, phóng to không vỡ), và biến ảnh đã tách nền thành sticker có viền trắng theo hình.
- [x] Chữ: viền chữ, chữ cong lên hoặc xuống, giãn chữ, 6 kiểu chữ có sẵn (Giá sốc, Khuyến mãi, Chữ nổi…). Bóng đổ cho mọi layer.
- [x] Sắp xếp: chọn nhiều layer bằng Shift, căn trái, phải, giữa, dàn đều, gom nhóm, lật ngang và dọc; kéo có bắt dính và đường gióng.
- [x] Cỡ khung có sẵn (vuông, dọc 4:5, story 9:16, ngang, ảnh bìa, A4) và cỡ tự nhập; đổi cỡ có co giãn nội dung cho vừa.
- [x] Xuất PNG, JPG, PDF (để in), gấp đôi độ nét; xuất nhiều cỡ một lần thành một tệp ZIP.
- [x] Bộ nhận diện: tên shop, 4 màu, phông tiêu đề và nội dung, logo; màu shop hiện sẵn cạnh mọi ô chọn màu. Chọn logo là app tự lấy 4 màu từ logo (sửa tay lại được, có nút Lấy màu từ logo).
- [x] 16 mẫu. 8 mẫu theo dịp: Siêu sale, Flash sale, Hàng mới về, Freeship, Tết, 8/3, 20/10, Cảm ơn khách. 8 mẫu theo phong cách mới: Bản vẽ kỹ thuật, Camera săn deal, Vẽ tay ngây ngô, Cắt dán, Chữ khổng lồ, Tín hiệu 90s, Trưng bày, Giá hời viền đậm. Mẫu tự lấy màu, phông, logo của shop.
- [x] Đường cong màu (Curves) cho ảnh: kênh chung và từng kênh đỏ, lục, lam; kéo điểm để uốn, 5 kiểu có sẵn; cả lần kéo là một bước undo.
- [x] Thêm 3 phông chữ có đủ dấu tiếng Việt: Nunito, Playfair Display, Dancing Script (giấy phép SIL OFL).
- [x] Giao diện mới: dải công cụ bên trái mở từng ngăn, khung ở giữa, cột chỉnh chi tiết bên phải; kéo góc đổi cỡ, nút xoay, sửa chữ ngay trên khung, thanh nổi trên layer, bảng Layer kéo đổi thứ tự, phóng to thu nhỏ. Biểu tượng từ Lucide (giấy phép ISC).
- [x] Chế độ **Video** (bản đầu): thêm nhiều video nối nhau, khung dọc 9:16, vuông hoặc ngang; dòng thời gian có ảnh xem trước, kéo mép để cắt đầu đuôi, kéo để đổi thứ tự, tách đoạn tại đầu phát (phím S), chỉnh âm lượng từng đoạn. Chữ, ảnh, sticker, hình khối đặt lên video và chọn được giây bắt đầu, kết thúc. Xuất MP4 có tiếng, ngay trên máy. Mọi thao tác undo được. Đọc và ghi video bằng thư viện Mediabunny (giấy phép MPL-2.0).
- [x] Video đợt 2: lưu và mở dự án video (file `.sgm` gói luôn các tệp video), 5 kiểu chuyển cảnh giữa các đoạn (Mờ dần, Qua màu nền, Đẩy sang, Quét, Phóng to) có cả chuyển tiếng, và hiệu ứng hiện, tắt cho chữ, sticker, ảnh (Hiện dần, Bay lên, Trượt vào, Nảy ra, Thu về, Gõ chữ từng chữ cái). Xem trước và file xuất ra giống nhau.
- [x] Video đợt 3: dòng nhạc nền riêng (thêm nhiều bài, kéo dời, cắt hai đầu, âm lượng, to dần, nhỏ dần, một nút tắt tiếng gốc của mọi đoạn), từng đoạn chọn Vừa khung hay Kín khung, phụ đề (thêm từng dòng ở vạch xem, sửa chữ, kéo đổi lúc hiện, nhập và lưu file .srt, chỉnh cỡ, vị trí, phông, màu, viền, nền mờ).
- [x] Nút **Tự tạo phụ đề**: nghe tiếng các đoạn video bằng Whisper chạy ngay trên máy (transformers.js, giấy phép Apache-2.0; model Whisper giấy phép MIT), rồi điền các dòng phụ đề có giờ. Lần đầu dùng tải model từ Hugging Face (Nhanh khoảng 80 MB, Chuẩn khoảng 250 MB), lần sau lấy từ bộ nhớ trình duyệt. Dùng card đồ họa nếu máy có WebGPU. *Chưa thử được với model thật trên máy chủ dựng app, xem Giới hạn.*
- [x] Video đợt 4: cắt theo lời nói (nút kéo cắt cạnh mỗi dòng phụ đề bỏ luôn đoạn video của câu đó, chọn nhiều câu rồi **Cắt cả video**, nút **Cắt khoảng lặng** bỏ mọi chỗ im quá 0,6 giây), tốc độ từng đoạn 0,25× đến 4× (phụ đề co giãn theo), zoom chậm Tiến vào hoặc Lùi ra, thêm ảnh tĩnh vào dòng video (mặc định 3 giây có zoom), dòng thời gian hiện hình thật theo từng giây.
- [x] Dòng thời gian mượt hơn (vạch xem đi theo từng khung hình, tự lật trang khi phát), phím tắt kiểu các app dựng video quen thuộc ghi ngay trên nút: Space, S hoặc Ctrl+B, Q, W, Delete, ← →, Shift+← →, ↑ ↓ tới chỗ nối, Home, End, = và - hoặc Ctrl + lăn chuột để phóng dòng thời gian, Ctrl+D nhân đôi đoạn, phím ? mở bảng phím tắt.
- [x] Video đợt 5: mỗi đoạn và ảnh có màu riêng (6 bộ lọc giống chế độ Hình, độ sáng, tương phản, độ rực màu, ấm lạnh), xoay 90°, lật ngang, cắt khung 9:16, 1:1, 4:5, 16:9 và chọn phần giữ lại; thu giọng đọc bằng micro ngay trong app (video phát theo, bản thu đặt đúng chỗ bắt đầu, nằm lớp riêng nếu chồng lên nhạc).
- [x] Video đợt 6: nút **Theo người trong hình** cắt đoạn theo khung của video và cho khung trượt theo người (hay vật chính) suốt đoạn, dùng luôn model tách nền chạy trên máy; tìm nhịp nhạc của bài (hiện chấm xanh trên dòng nhạc), kéo chữ và phụ đề tự bám vào nhịp, nút **Chữ mỗi 1, 2, 4 nhịp** cho các chữ hiện lần lượt theo nhịp, nút **Khớp chỗ nối video với nhịp**.
- [x] 4 mẫu video dựng sẵn cho shop (Ra mắt sản phẩm 15 giây, Lướt nhanh 10 giây, Đập hộp 20 giây, Kể chuyện 3 cảnh 12 giây): chọn mẫu, thêm video hay ảnh là chúng lần lượt vào các cảnh trống, chữ, chuyển cảnh, nhịp đã sẵn; bấm cảnh trống để chọn tệp riêng cho cảnh đó.
- [x] 3 giao diện để chọn ở nút **Giao diện** trên thanh trên cùng: **Đêm** (tối, thiết kế phát sáng ở giữa), **Kem** (sáng ấm, chữ kiểu tạp chí, bảng nổi), **Pop** (màu rực, viền đậm, bóng cứng), hoặc **Như cũ**. App nhớ lựa chọn cho lần mở sau.
- [x] **Ảnh sản phẩm thành video** (ngăn Video): chọn 1 đến 8 ảnh, nhập tên, điểm nổi bật và dịch vụ của shop (ví dụ tư vấn nhiệt tình, gói quà), chọn kiểu video và phong cách Năng động, Sang trọng hoặc Dễ thương. App viết lời đọc (sửa được từng câu), đọc bằng giọng ElevenLabs (hoặc FPT.AI, Google) và dựng video dọc 9:16. Khóa API dán trong bảng đó, chỉ lưu trên máy.
- [x] **Video bán hàng làm lại theo thị trường** (23/12): video không bao giờ có giá, giảm giá hay freeship, cả chữ lẫn lời đọc, vì một video đăng nhiều sàn nhiều lúc. 5 kiểu kể chuyện: Vấn đề → Giải pháp, Kết quả trước, Khoe chi tiết, Mở hộp, Trước – Sau. Câu mở tối đa 9 chữ hiện to ngay khung đầu; mỗi câu lời đọc là một cảnh 2 đến 4 giây; ảnh phủ kín khung (ảnh dọc) hoặc hết bề ngang trên nền mờ; phụ đề chữ trắng viền đen, từng cụm 3 đến 6 chữ, nằm trong vùng an toàn (tránh 288 px trên, phần dưới và cột nút bên phải); cuối video là "Bấm giỏ hàng bên dưới" và dịch vụ của shop. Ảnh chọn vào tự nhận: ảnh chụp trên nền trơn thì tách nền đặt lên nền sạch theo phong cách, ảnh có bối cảnh thì giữ nguyên cảnh (nút trên từng ảnh vẫn đổi được). Phụ đề ngắt theo dấu phẩy và trước các từ nối, không cắt giữa từ như "búp bê". Bảng có ô chấm: khoảng bao nhiêu giây (21 đến 34 giây là tốt), câu mở dài quá, ít ảnh, và chặn hẳn khi thấy giá hay khuyến mãi ở bất kỳ ô nào. Lúc xuất cũng quét lại chữ và phụ đề. Xuất được bản bỏ nhạc nền, giữ giọng, để gắn nhạc của sàn khi đăng.
- [x] Dòng thời gian có nút ẩn hiện và tắt tiếng ở đầu mỗi dòng (hình video, tiếng video, nhạc và giọng, phụ đề, từng layer), tính cả khi xuất. Giọng đọc và nhạc phát liền mạch khi xem trước.
- [x] Bảng **Ảnh sản phẩm thành video** giữ nguyên ảnh, chữ, lời đọc sau khi tạo để sửa và tạo lại; câu nào không đổi thì dùng lại giọng cũ. Nút **Làm sản phẩm mới** xóa hết.
- [x] Dùng **Claude Code** đã đăng nhập trên máy (chỉ app máy tính): nút **Viết lời bằng Claude** trong bảng video sản phẩm, **Viết prompt bằng Claude** trong ngăn Ảnh. Claude Code chạy không có công cụ, trong thư mục trống, chỉ trả lời chữ.
- [x] **Vẽ ảnh bằng Gemini** (ngăn Ảnh, app máy tính): gõ ý muốn hoặc bật Claude tự nghĩ, Claude viết prompt, app gọi lệnh `gemini-draw` trên máy anh rồi hiện ảnh ngay trong ngăn kèm số tiền và số lượt còn lại hôm nay. Bấm Thêm vào thiết kế hoặc Vẽ lại. Kèm tối đa 4 ảnh. Bật **Ảnh sản phẩm** thì prompt luôn mở đầu bằng luật giữ nguyên sản phẩm (không đổi màu, hình, chữ in, phụ kiện), chỉ đổi nền, ánh sáng, góc chụp; tắt thì ảnh chỉ là mẫu phong cách. Cần cài gemini-draw và có key trả phí.
- [x] **AI viết từ ảnh** (bảng video sản phẩm, app máy tính): Claude Code xem ảnh, chọn 2 kiểu video hợp nhất và viết mỗi kiểu một bài, kèm vài câu mở khác để chọn; tự điền tên và điểm nổi bật còn trống, chữ anh đã gõ giữ nguyên; không bao giờ nói giá hay khuyến mãi, không bịa điều ảnh không thấy.
- [x] **Giọng đọc AI** ở ngăn Nhạc: gõ chữ là ra giọng ElevenLabs (hoặc FPT.AI, Google) đặt ở vạch xem, hoặc đọc toàn bộ phụ đề thành giọng đúng thời điểm từng dòng.
- [x] **Tách nền hay giữ cảnh, từng ảnh** (video sản phẩm): mỗi ảnh có nút Tách nền / Giữ cảnh. Ảnh Gemini vẽ hoặc dán vào mặc định Giữ cảnh: cả bức ảnh hiện to giữa khung, nền là chính ảnh đó làm mờ, không bị cắt hay đặt lên nền màu. Ảnh sản phẩm chụp trơn thì tách nền như cũ.
- [x] **Gợi ý cảnh còn thiếu** (video sản phẩm): ít hơn 6 ảnh thì "AI viết từ ảnh" so ảnh đang có với danh sách cảnh mà kiểu video cần, đề xuất tối đa 3 cảnh mỗi cảnh một ý. Bấm **Vẽ bằng Gemini** là Gemini vẽ cảnh đó với ảnh gốc đính kèm, ảnh tự vào mục ảnh sản phẩm; **Vẽ lại** thì ảnh mới thay ảnh cũ.
- [x] **Cảnh động bằng Gemini** (video sản phẩm, app máy tính): mỗi ảnh có nút Cảnh động. Claude xem ảnh và viết prompt theo quy tắc trong `apps/web/src/geminiPrompts.ts`; ảnh không dọc thì Gemini vẽ lại thành khung 9:16 trước, rồi Gemini Omni làm clip 5 giây 720p (khoảng 0,36 USD mỗi clip ở lần thử). Clip thay ảnh đó trong video, không tiếng. **Làm lại** chỉ làm lại clip, giữ khung và prompt. Cần lệnh `gemini-api`.
- [x] **Ảnh gốc nhiều góc, chưa cắt** (ngăn Ảnh và video sản phẩm): mỗi ảnh gốc có nút Cắt để bỏ tay, dây, hộp hay đồ xung quanh, chỉ phần đã cắt được gửi đi, bấm lại là về ảnh gốc. Claude hiểu các ảnh là cùng một sản phẩm chụp nhiều góc và liệt kê những thứ không phải sản phẩm; anh xem danh sách đó trước khi Gemini vẽ, bấm X để giữ lại món nào là phụ kiện thật.
- [x] **Phân cảnh trước khi ráp** (video sản phẩm, app máy tính): bấm Tạo video thì Claude xem từng ảnh, từng clip và từng câu, chọn hình khớp với câu (cả giây bắt đầu của clip), chỗ đặt chữ không che sản phẩm, và sửa câu nào không có hình khớp. Anh xem bảng phân cảnh, bấm hình để đổi, đổi chữ trên hay dưới, rồi bấm Ráp video. Câu dài không còn nhảy sang ảnh khác giữa chừng, tên sản phẩm không hiện hai lần, lời mời mua không có phụ đề trùng.
- [x] **Clip đã có và yêu cầu riêng** (video sản phẩm): nút Clip đã có lấy clip Gemini cũ trong thư mục Video của thư viện hoặc trên máy, không tốn tiền làm lại. Ô Yêu cầu thêm cho AI để anh gõ ý riêng, Claude dùng ở mọi bước.
- [x] **Lời kể chuyện liền mạch** (video sản phẩm): Claude viết thành một câu chuyện có góc kể, các câu nối nhau, điểm nổi bật lồng vào hành động. Giọng đọc làm một lần cho cả bài để ngữ điệu trôi, app tự tìm chỗ ngắt hơi để chia câu, hình chuyển ngay sau khi câu mới bắt đầu. Chọn được nhạc nền (thư viện hoặc máy), nhạc nhỏ dưới giọng và to lên lúc hết lời.
- [x] **Thẻ cảm xúc cho giọng đọc** (video sản phẩm): Claude gắn cho mỗi câu một thẻ như excited, happy, playful, warm, laughs; ElevenLabs Eleven v4 hoặc v3 đọc nhấn nhá theo thẻ. Thẻ sửa được cạnh từng câu, không hiện trên video.
- [x] **Tự lưu**: dự án Hình, Video, các tệp video và hộp thoại video bán hàng lưu trên máy vài giây một lần; tắt hay cập nhật app, mở lại là có ngay. Lịch sử Ctrl+Z bắt đầu lại từ lúc mở.
- [x] **Nam châm trên dòng thời gian** (Video): kéo layer, nhạc hay dòng phụ đề tới gần mép một đoạn khác (chỗ nối cảnh, layer, nhạc, phụ đề, vạch xem, nhịp nhạc) là hít khít vào, có vạch vàng báo. Nút nam châm hoặc phím N để bật, tắt.
- [x] **Dán ảnh** bằng ⌘V/Ctrl+V vào thiết kế hoặc video.
- [x] **Ảnh tĩnh có chuyển động** (mức 1, chạy trên máy): mỗi cảnh ảnh có Tiến vào, Lùi ra, Lia trái, phải, lên, xuống. Video sản phẩm có tách nền thì sản phẩm thành lớp riêng lơ lửng nhẹ phía trước nền và đi nhanh hơn nền khi máy lia, nhìn có chiều sâu.
- [x] **Claude tự nghĩ ý tưởng** (Vẽ ảnh bằng Gemini): bật lên thì chỉ cần thêm ảnh, Claude tự nghĩ cảnh và viết prompt đầy đủ; chữ gõ thêm chỉ là gợi ý.
- [x] **ElevenLabs qua Claude Code** (app máy tính): bật "Qua Claude Code (không cần khóa API)" trong Cài đặt giọng đọc thì app nhờ Claude Code trên máy tạo giọng bằng ElevenLabs đã kết nối ở đó, không cần dán khóa. Kết nối một lần: `claude mcp add --transport http elevenlabs https://api.elevenlabs.io/v1/mcp-creative`, rồi gõ `/mcp` trong claude để đăng nhập. Credit trừ như dùng trong ElevenLabs; cả video sản phẩm tạo giọng trong một lần chạy, mất vài phút.
- [x] **Thư viện** (thanh bên, cả Hình và Video): chọn một thư mục một lần, app tạo sẵn Ảnh, Video, Nhạc, Giọng đọc và nhớ thư mục đó. Mọi ảnh, video, nhạc trong thư mục hiện sẵn, bấm hoặc kéo vào khung là dùng; tệp chép vào bằng tay tự hiện sau vài giây. Ảnh và video xuất ra, ảnh và clip Gemini, giọng đọc AI tự lưu vào đó. App máy tính dùng được đầy đủ; bản web chỉ Chrome, Edge, và mỗi lần mở cần bấm cho phép lại.
- [ ] Tiếp theo: AI dựng bố cục ảnh theo yêu cầu (ô ảnh trống để kéo ảnh vào, kèm prompt cho Gemini), MCP; xem lộ trình trong tài liệu plan.
- [ ] AI sinh bố cục, MCP server: xem lộ trình trong tài liệu plan.
- [ ] Mẫu thêm dần, chọn lọc chứ không chạy theo số lượng.

## Cấu trúc

```
crates/
  sgm-core     mô hình tài liệu, hệ lệnh, undo (không phụ thuộc nền tảng)
  sgm-render   vẽ tài liệu ra pixel / PNG
  sgm-ai       AI chạy trên máy (tách nền), Rust thuần, chạy cả native lẫn WebAssembly
  sgm-cli      lệnh `sgm render`, `sgm apply`, `sgm remove-bg`
  sgm-wasm     cầu nối WebAssembly cho giao diện (tải ngay khi mở app)
  sgm-ai-wasm  cầu nối WebAssembly cho AI (chỉ tải khi bấm Tách nền)
apps/
  web          editor React + Vite, chạy lõi qua WebAssembly
  desktop      vỏ Tauri 2 cho Windows và macOS, dùng lại apps/web
examples/      banner mẫu, lệnh mẫu kiểu AI, mẫu khung và bộ lọc, bảng sticker, hiệu ứng chữ, mẫu Tết, logo Σ tạm
assets/fonts/  Be Vietnam Pro, Nunito, Playfair Display, Dancing Script (SIL Open Font License)
assets/models/ u2netp.onnx cho tách nền (Apache-2.0), xem assets/models/README.md
```

## Tải bản dựng sẵn

CI không tự chạy khi đẩy code. Muốn có bộ cài mới: vào tab [Actions](https://github.com/iamcot/sgm_studio/actions),
chọn **CI**, bấm **Run workflow**. Chạy xong, bộ cài nằm ở mục **Artifacts** của lần chạy đó (cần đăng nhập GitHub):

- **Windows:** tải `installer-Windows`, giải nén, chạy file `setup.exe` (hoặc `.msi`).
- **macOS:** tải `installer-macOS`, mở file `.dmg`. Bản này chỉ chạy trên Mac chip Apple (M1 trở lên).
  App chưa ký nên lần đầu phải chuột phải vào app, chọn **Open**.

## Build từ code

### Cài một lần

- Rust: <https://rustup.rs>
- Node 22
- **macOS:** Xcode Command Line Tools (`xcode-select --install`)
- **Windows:** Visual Studio Build Tools có phần "Desktop development with C++". WebView2 có sẵn trên Windows 10 và 11.
- **Linux:** các gói WebKit của Tauri, xem <https://v2.tauri.app/start/prerequisites/>

Rồi chạy:

```
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

Lệnh `cargo install` lần đầu mất vài phút. Phiên bản phải khớp với `wasm-bindgen` trong `Cargo.lock`;
nếu lệch, `npm run wasm` sẽ báo đúng lệnh cần chạy.

### Build và chạy

```
git clone https://github.com/iamcot/sgm_studio
cd sgm_studio
npm install
npm run desktop          # mở app desktop ở chế độ dev, sửa code là app tự cập nhật
```

Sau mỗi lần `git pull`, cứ chạy lại `npm run desktop` (hoặc `npm run tauri dev` trong `apps/desktop`): app tự build lại phần lõi Rust (WebAssembly) trước khi mở, nên không bị lỗi kiểu "unknown variant" do lõi cũ.

| Lệnh | Làm gì |
| --- | --- |
| `npm run desktop` | Chạy app desktop (Windows, macOS) ở chế độ dev |
| `npm run build:desktop` | Đóng bộ cài, file nằm trong `target/release/bundle` (.dmg trên Mac, .exe và .msi trên Windows) |
| `npm run dev` | Chạy bản web ở <http://localhost:5173> |
| `npm run build:web` | Build bản web tĩnh vào `apps/web/dist` |
| `cargo test` | Chạy test của lõi và bộ vẽ |
| `node scripts/smoke-wasm.mjs` | Thử nhanh bản WebAssembly (cần chạy `npm run wasm` trước) |
| `node scripts/smoke-wasm-ai.mjs` | Thử tách nền trong bản WebAssembly |
| `node scripts/test-crop.mjs` | Test phần tính toán khung cắt của giao diện |
| `node scripts/test-collage.mjs` | Test bố cục ghép ảnh và bộ lọc |
| `node scripts/test-align.mjs` | Test căn chỉnh, dàn đều, bắt dính |
| `node scripts/test-captions.mjs` | Test chia lời nhận được thành dòng phụ đề |
| `node scripts/test-logo-colors.mjs` | Test lấy màu thương hiệu từ logo |

Lần build Rust đầu tiên hơi lâu, các lần sau nhanh. App tự build trên máy mình thì không bị cảnh báo
"chưa ký" như bản tải từ CI.

Dùng lõi từ dòng lệnh (đuôi file ra quyết định định dạng: .png, .jpg hoặc .pdf):

```
cargo run -p sgm-cli -- render examples/banner-sale.json -o banner.png --asset product=examples/product-car.png
cargo run -p sgm-cli -- apply examples/banner-sale.json examples/ai-edit.json -o edited.json
cargo run -p sgm-cli -- render examples/frames.json -o khung.png --asset product=examples/product-car.png
cargo run -p sgm-cli -- render examples/text-effects.json -o chu.pdf --scale 2 --asset product=examples/product-car.png
cargo run --release -p sgm-cli -- remove-bg anh-san-pham.png -o da-tach-nen.png
```

## Thử gì trong bản này

Trên cùng bên trái có hai chế độ **Hình** và **Video**. Các bước 1 đến 22 ở chế độ Hình, các bước sau ở chế độ Video.

1. Mở app là có sẵn banner "Siêu sale 12.12". Dải công cụ tối bên trái mở từng ngăn: **Mẫu**, **Chữ**, **Ảnh**,
   **Sticker**, **Hình khối**, **Ghép ảnh**, **Thương hiệu**, **Layer**, **Lệnh AI**. Bấm lại hoặc bấm X để đóng ngăn.
2. Bấm vào chữ hoặc hình để chọn, kéo để di chuyển. Kéo các nút ở góc để đổi cỡ (ảnh giữ đúng tỉ lệ), kéo nút
   tròn bên dưới để xoay (tự bắt vào 0°, 45°, 90°…, giữ Shift để xoay từng 15°). Thanh nhỏ nổi phía trên layer có
   Nhân đôi (Ctrl+D), Đưa lên, Đưa xuống, Khóa, Xóa. Cột phải để chỉnh chi tiết: màu, cỡ chữ, phông, độ mờ…
3. Nhấp đúp vào một chữ để sửa ngay trên khung, bấm ra ngoài là xong, Esc để hủy. Ctrl + con lăn chuột,
   hoặc các nút ở góc dưới bên phải, để phóng to thu nhỏ; Ctrl+0 để vừa khung.
4. Ngăn **Chữ**: thêm tiêu đề, tiêu đề phụ, đoạn chữ, hoặc bấm một kiểu chữ có sẵn. Ngăn **Hình khối**: chữ nhật,
   bo góc, tròn, đường kẻ. Ngăn **Ảnh**: tải ảnh từ máy.
5. Ngăn **Layer**: kéo để đổi thứ tự, bấm ổ khóa để khóa, bấm con mắt để ẩn hiện.
6. Ngăn **Lệnh AI** có sẵn đoạn JSON giống lệnh AI sẽ gửi. Bấm **Áp dụng**: banner đổi thành "Sale cuối năm",
   giá 149k. Bấm Ctrl+Z (Mac: Cmd+Z) một lần là quay về như cũ.
7. Ở ngăn **Ảnh**, bấm **Tải ảnh lên**, chọn một ảnh sản phẩm. Bấm **Cắt ảnh** (hoặc nhấp đúp vào ảnh), kéo góc,
   thử các tỉ lệ, Enter để xong. Ctrl+Z (Cmd+Z) để quay lại ảnh chưa cắt.
8. Với ảnh đó, bấm **Tách nền**. Lần đầu app tải model khoảng 5 MB, sau đó mỗi ảnh mất vài giây.
   Ctrl+Z (Cmd+Z) để lấy lại ảnh gốc.
9. Chọn một ảnh, ở cột phải bấm các **Bộ lọc** (Tươi, Ấm, Đen trắng…), kéo các thanh **Độ sáng**,
   **Tương phản**, **Độ rực màu**, **Ấm lạnh**. Nhấp đúp vào thanh trượt để về 0. Kéo xong một lần,
   Ctrl+Z một lần là quay lại.
10. Mục **Khung**: bấm Tròn, Tim, Sao, Lục giác; với khung Vuông thì kéo **Bo góc**. Tích **Viền**,
   đổi màu và độ dày viền.
11. Mở ngăn **Ghép ảnh**, chọn 2 đến 9 ảnh cùng lúc. App tự xếp, cột phải cho đổi
   bố cục, khoảng cách, bo góc. Khe hở lấy màu nền khung. Bấm **Xong**, rồi bấm từng ảnh để thêm bộ lọc, khung.
12. Bấm **Lưu**: ra file `.sgm` có cả ảnh bên trong. Bấm **Mở** để mở lại, mọi thứ y như lúc lưu.
13. Bấm **Xuất file**, chọn PNG, JPG hoặc PDF rồi bấm **Xuất**. Trên app desktop sẽ hiện hộp thoại
    Lưu của Windows hoặc macOS. Tích vài cỡ ở mục **Xuất nhiều cỡ một lần** để ra một tệp ZIP.
14. Với ảnh đã tách nền, bấm **Sửa mép**. Chọn **Tẩy** rồi tô lên chỗ nền còn sót, chọn **Khôi phục**
    rồi tô lên chỗ bị mất (ví dụ mép tóc). Phím [ và ] đổi cỡ cọ, Ctrl+Z bỏ từng nét, Enter hoặc **Xong** để thoát.
15. Vẫn ảnh đó, tích **Làm sticker**: ảnh có viền trắng chạy theo hình, chỉnh màu và độ dày viền.
16. Mở ngăn **Sticker**, chọn một cái. Sticker là hình vector nên phóng to không vỡ;
    ô **Tô một màu** đổi màu cả sticker.
17. Chọn một layer chữ, bấm các **Kiểu chữ** (Giá sốc, Khuyến mãi, Tiêu đề cong…), kéo **Chữ cong**,
    **Giãn chữ**, tích **Viền chữ**. Mọi layer đều có **Bóng đổ**, **Lật ngang**, **Lật dọc**, **Giữa ngang**, **Giữa dọc**.
18. Bấm ra chỗ trống (hoặc bấm ô cỡ khung trên cùng) để bỏ chọn: cột phải có **Cỡ khung**. Bấm **Story 9:16**: cả thiết kế co lại vừa khung
    dọc. Ctrl+Z để quay lại.
19. Giữ Shift và bấm vài layer: cột phải hiện các nút căn, **Dàn đều**, **Gom nhóm**. Kéo layer thấy
    đường gióng màu hồng khi bắt dính vào giữa khung hoặc mép layer khác; giữ Alt khi kéo để tắt bắt dính.
20. Mở ngăn **Thương hiệu**: đặt tên shop, 4 màu, phông, chọn logo. Màu shop hiện thành ô nhỏ cạnh mọi
    ô chọn màu. Bấm **Thêm logo vào thiết kế**.
21. Mở ngăn **Mẫu**: các mẫu đã mang sẵn màu và logo của shop. Chọn một mẫu, bấm vào chữ để sửa, chọn ảnh rồi
    bấm **Thay ảnh** để đặt ảnh sản phẩm của mình. Ctrl+Z để quay lại thiết kế cũ.
22. Chọn một ảnh, ở cột phải kéo xuống **Đường cong màu**: bấm **Tương phản** hay **Phim cũ**, hoặc bấm lên
    đường để thêm điểm rồi kéo. Chọn **Đỏ**, **Lục**, **Lam** để chỉnh riêng từng màu. Nhấp đúp vào điểm để bỏ.
23. Bấm **Video** ở trên cùng, rồi **Thêm video**, chọn hai ba video ngắn (MP4 hoặc WebM) cùng lúc: chúng nối
    nhau trên dòng thời gian bên dưới. Bấm nút phát hoặc phím cách để xem; bấm lên thước để nhảy tới giây đó,
    phím ← → đi từng khung hình (giữ Shift để đi từng giây).
24. Kéo mép trái hoặc phải của một đoạn để cắt bớt, kéo cả đoạn sang chỗ khác để đổi thứ tự. Đưa đầu phát tới
    giữa một đoạn, bấm **Tách** (phím S hoặc Ctrl+B) để cắt làm đôi; Q bỏ phần của đoạn trước vạch xem, W bỏ phần sau;
    chọn một đoạn rồi bấm Delete để xóa. Ctrl+Z để quay lại. Bấm nút bàn phím (hoặc phím ?) để xem mọi phím tắt.
25. Mở ngăn **Chữ**, thêm tiêu đề: chữ hiện 3 giây kể từ chỗ đầu phát. Dưới các đoạn video có thanh của chữ đó,
    kéo hai mép để đổi lúc hiện và lúc tắt. Sticker, ảnh, hình khối cũng làm được như vậy.
26. Bấm một đoạn: cột phải có **Âm lượng** (0 đến 200%). Bấm ra chỗ trống: chọn khung Dọc 9:16, Vuông 1:1,
    Ngang 16:9 và màu nền.
27. Trên dòng thời gian, bấm nút tròn nhỏ ở chỗ nối hai đoạn: có ngay chuyển cảnh Mờ dần. Cột phải đổi được
    sang Qua màu nền, Đẩy sang, Quét, Phóng to và chỉnh độ dài. Bấm **Không** để về cắt thẳng.
28. Chọn một chữ trên khung: cột phải có **Hiện và tắt**. Chọn **Gõ chữ** ở Lúc hiện và **Mờ dần** ở Lúc tắt rồi
    bấm phát để xem chữ hiện từng chữ cái.
29. Bấm **Lưu**: ra file `.sgm` có cả video bên trong. Tải lại trang, bấm **Mở** chọn file đó: app tự sang chế độ
    Video với đủ đoạn, chữ và chuyển cảnh.
30. Mở ngăn **Nhạc**, bấm **Thêm nhạc** và chọn một bài mp3: bài nhạc nằm trên dòng xanh lá dưới các đoạn video, tự
    nhỏ dần ở cuối. Bấm vào nó để chỉnh âm lượng, to dần, nhỏ dần; kéo để dời, kéo mép để cắt.
31. Bấm một đoạn video quay ngang, chọn **Kín khung**: hình phóng lên kín khung dọc, không còn viền đen.
32. Mở ngăn **Phụ đề**: bấm **Thêm dòng ở vạch xem** rồi gõ chữ, hoặc **Nhập file .srt**. Chỉnh cỡ, vị trí, tích
    **Nền mờ sau chữ**. Phụ đề nằm trên dòng vàng, kéo để đổi lúc hiện. **Lưu file .srt** để đăng kèm lên YouTube.
33. Thêm một video có người nói, mở ngăn **Phụ đề**, để **Ngôn ngữ đang nói** là Tự nhận (hoặc chọn Tiếng Việt,
    Tiếng Anh), bấm **Tự tạo phụ đề**. Lần đầu sẽ thấy thanh tải model,
    sau đó là "Đang nghe và chép lời". Xong thì danh sách phụ đề hiện ra, sửa chữ sai rồi xem lại trên khung.
34. Trên dòng phụ đề vàng, kéo chuột qua nhiều dòng để chọn (giữ Shift để chọn thêm), rồi bấm Delete để xóa một lần.
35. Bấm **Cắt khoảng lặng** trên dòng thời gian: các chỗ không ai nói bị bỏ, phụ đề dời theo. Ctrl+Z để lấy lại.
    Trong ngăn **Phụ đề**, nút kéo cắt cạnh một dòng bỏ luôn đoạn video của câu đó.
36. Bấm một đoạn, chọn **Tốc độ** 2× và **Zoom chậm** Tiến vào. Bấm **Thêm video hoặc ảnh** và chọn một ảnh: ảnh nối
    vào cuối, hiện 3 giây, kéo mép để dài hơn.
37. Chọn một đoạn, bấm bộ lọc **Đen trắng**, **Xoay 90°**, rồi **Cắt khung** 1:1 và kéo **Giữ phần nào**.
38. Mở ngăn **Nhạc**, bấm **Thu giọng đọc** (lần đầu máy hỏi quyền dùng micro), đọc theo video rồi bấm Space để dừng.
39. Thêm một video quay ngang có người đi lại, chọn đoạn, bấm **Theo người trong hình**: khung dọc trượt theo người.
40. Thêm một bài nhạc có nhịp, thêm vài chữ, bấm vào bài trên dòng nhạc rồi **Chữ mỗi 2 nhịp**.
41. Trong ngăn **Video**, bấm mẫu **Ra mắt sản phẩm**, rồi **Thêm video hoặc ảnh** chọn 4 tệp: chúng vào 4 cảnh.
    Bấm vào chữ trên khung để sửa tên và dịch vụ.
42. Bấm **Xuất file**, rồi **Xuất video MP4**. Video 7 giây mất khoảng 40 giây trên máy chủ thử không có card đồ họa,
    máy thường có tăng tốc phần cứng sẽ nhanh hơn. Có thể bấm **Hủy** giữa chừng.
43. Trong ngăn **Video**, bấm **Ảnh sản phẩm thành video**. Chọn 4 đến 6 ảnh sản phẩm, gõ **Dịch vụ của shop**
    (Tư vấn nhiệt tình, gói quà), bấm **AI viết từ ảnh**. Claude chọn 2 kiểu video, gắn nhãn "Claude gợi ý"; bấm
    qua lại hai kiểu, bấm các **Câu mở khác**. Thử gõ "199k" vào một câu: ô chấm báo đỏ và nút Tạo video tắt; xóa
    đi là bật lại. Ở **Giọng đọc** chọn giọng, rồi **Tạo video**. Xem 3 giây đầu có câu mở to ngay khung đầu, phụ
    đề nằm giữa dưới, cuối có "Bấm giỏ hàng bên dưới". Thêm nhạc rồi vào **Xuất file**: tích **Bỏ nhạc nền** để
    xuất bản chỉ có giọng.

Giới hạn đã biết:

- Giọng đọc gọi dịch vụ ngoài bằng khóa của anh. Trong app máy tính, lời gọi đi từ phần Rust nên không vướng
  chặn của trình duyệt; bản web gọi thẳng, Google và ElevenLabs cho phép, FPT.AI có thể bị trình duyệt chặn.
  Dùng giọng cho video bán hàng cần gói trả phí của dịch vụ đó.

- Tách nền dùng model nhỏ u2netp: hợp ảnh sản phẩm một vật rõ ràng, mép tóc hay vật mảnh chưa đẹp;
  sửa bằng cọ Sửa mép. Model lớn hơn để sau.
- Mở lại file `.sgm` thì lịch sử undo bắt đầu lại từ đầu.
- PDF chứa thiết kế dưới dạng ảnh độ phân giải cao (vẽ gấp đôi), chưa phải chữ và hình vector.
- Đổi cỡ khung chỉ co giãn cả thiết kế cho vừa, chưa tự sắp lại bố cục theo cỡ mới (việc này để AI làm).
- Kéo thanh màu trên ảnh rất lớn (trên 12 MP) có thể hơi giật.
- Khi đang sửa mép, chưa xem được ảnh gốc mờ bên dưới để biết chỗ nào khôi phục được.
- Mỗi nét cọ lưu một bản ảnh mới trong bộ nhớ, sửa rất nhiều nét trên ảnh lớn sẽ tốn RAM (lưu file chỉ giữ bản đang dùng).
- Dự án video gói nguyên tệp video gốc nên file `.sgm` nặng bằng tổng các video; mỗi video tối đa khoảng 1,5 GB.
  Đổi qua lại Hình và Video thì mỗi bên giữ nguyên việc đang làm.
- Chuyển cảnh lấy thêm hình ở sau điểm cắt của đoạn trước và trước điểm cắt của đoạn sau; nếu đoạn đã sát đầu hay
  cuối tệp gốc thì phần thiếu đứng hình ở khung đầu hoặc cuối.
- Kín khung luôn lấy phần giữa hình, chưa kéo chọn phần nào của hình được giữ lại.
- Nhạc dài hơn video thì phần thừa bị cắt khi xuất. Cắt bỏ một đoạn không dời nhạc nền.
- Đổi tốc độ thì giọng cao lên hoặc trầm xuống theo, cả lúc xem và trong file xuất.
- Xoay hay lật một đoạn thì khung cắt của đoạn đó đặt lại từ đầu.
- Theo người trong hình dò mỗi giây một lần bằng model tách nền nhỏ, nên đoạn dài mất một lúc (Esc để dừng); nhiều người
  trong hình thì khung theo giữa đám đông. Dời chỗ nối theo nhịp không dời phụ đề theo.
- Tìm nhịp hợp nhạc có trống, nhịp đều; nhạc không nhịp rõ thì không có chấm.
- Màu từng đoạn tính trên máy cho từng khung hình, nên xuất video có chỉnh màu chậm hơn một chút.
- Cắt khoảng lặng đo độ to của tiếng, nên video có nhạc nền to trong tiếng gốc sẽ ít chỗ được cắt.
- Tự tạo phụ đề tự nhận ngôn ngữ từ 30 giây có nhiều tiếng nhất; video nói hai thứ tiếng xen kẽ thì nên chọn tay.
  Câu lặp và dòng trùng chỗ hai đoạn nghe nối nhau được gộp lại. Model Nhanh nghe tiếng Việt kém, nên dùng Chuẩn. Model có thể nghe ra
  câu không có thật lúc video im lặng (kiểu "hãy đăng ký kênh"); app tự bỏ vài câu hay gặp, còn lại cần sửa tay.
- Video xuất ra 30 khung một giây, H.264 nếu trình duyệt hay máy hỗ trợ. Tiếng là AAC trên Windows và macOS;
  một số bản Chromium trên Linux không có AAC nên tiếng là Opus.
- Video chạy bằng tính năng có sẵn của trình duyệt (WebCodecs): cần Chrome, Edge hoặc Safari mới; Firefox cũ chưa chạy.
- Video đã thử trên Chromium. App desktop Windows dùng WebView2 (Chromium) nên chạy như bản web; app desktop macOS
  dùng WebView của Safari, máy macOS đời cũ có thể xuất được hình nhưng không có tiếng (app sẽ báo).
- Chưa có AI sinh bố cục, MCP server.
- Logo Σ là bản tạm, ráp bằng hình khối.
- Bộ nhận diện lưu trên từng máy (bản web lưu trong trình duyệt), chưa đồng bộ giữa các máy.
- Chưa thêm được phông chữ riêng của shop, chỉ chọn trong 4 phông có sẵn.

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

Video dùng cùng hệ lệnh: `add_clip`, `remove_clip`, `update_clip` (cắt đầu đuôi, âm lượng, `transition`),
`move_clip`, `split_clip`, `set_duration`; mỗi layer có thêm `time` (`start_ms`, `end_ms`) để chọn lúc hiện, và
`anim_in`, `anim_out` (`kind`: `fade`, `rise`, `slide`, `pop`, `zoom`, `type`) để chọn cách hiện và tắt.
Nhạc: `add_audio`, `remove_audio`, `update_audio` (dời, cắt, âm lượng, `fade_in_ms`, `fade_out_ms`). Phụ đề:
`set_captions`, `update_caption`, `set_caption_style`. `update_clip` nhận thêm `fit` (`contain` hoặc `cover`),
`speed` (0.25 đến 4), `zoom` (`in`, `out` hoặc `null`) và `asset` (đổi tệp của đoạn, dùng khi điền cảnh trống của mẫu), `look` (`adjust`, `crop`, `rotate` 0/90/180/270, `flip`, `follow`: các điểm `t`, `x`, `y` cho khung trượt theo). `cut_range` (`start_ms`, `end_ms`) bỏ một khúc của dòng
thời gian, dời phụ đề và layer phía sau lên.

```json
[
  { "op": "split_clip", "id": "clip-1", "at_ms": 2000, "new_id": "clip-3" },
  { "op": "update_layer", "id": "title", "patch": { "time": { "start_ms": 2000, "end_ms": 5000 },
    "anim_in": { "kind": "type", "duration_ms": 1200 } } },
  { "op": "update_clip", "id": "clip-2", "transition": { "kind": "fade", "duration_ms": 600 } }
]
```
