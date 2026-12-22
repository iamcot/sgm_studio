// "Picture from ChatGPT": the user says in a few words what they want, Claude Code (or a plain
// template without it) writes the detailed prompt, the user pastes it into ChatGPT themselves,
// and the images they download there come straight into the design.
import { useState } from "react";
import { Copy, ExternalLink, Sparkles } from "lucide-react";
import { basicImagePrompt, helpersAvailable, imagePromptWithClaude, openChatGPT, type ImageBrief } from "./helpers";

export function ChatGPTImagePanel(props: { width: number; height: number; colors: string[]; onNotice: (s: string) => void; onError: (s: string) => void }) {
  const [request, setRequest] = useState("");
  const [prompt, setPrompt] = useState("");
  const [writing, setWriting] = useState(false);
  const [room, setRoom] = useState("ở phần trên");
  const desktop = helpersAvailable();

  const brief = (): ImageBrief => ({ request, width: props.width, height: props.height, colors: props.colors, textArea: room });

  const write = async () => {
    if (!request.trim()) return;
    if (!desktop) {
      setPrompt(basicImagePrompt(brief()));
      return;
    }
    setWriting(true);
    try {
      setPrompt(await imagePromptWithClaude(brief()));
    } catch (e) {
      // Without Claude Code the plain prompt still works.
      setPrompt(basicImagePrompt(brief()));
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setWriting(false);
    }
  };

  const copyAndOpen = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      props.onError("Máy chưa cho chép vào bộ nhớ tạm; anh chọn chữ trong ô rồi chép tay nhé");
    }
    await openChatGPT();
    props.onNotice(
      desktop
        ? "Đã chép prompt. Dán vào ChatGPT (Ctrl+V hoặc ⌘V), bấm gửi; tải ảnh về là ảnh tự vào thiết kế."
        : "Đã chép prompt và mở ChatGPT ở tab mới. Tải ảnh về rồi kéo vào đây hoặc bấm Tải ảnh lên.",
    );
  };

  return (
    <div className="gpt-panel">
      <h4 className="subhead">
        <Sparkles size={14} /> Tạo ảnh bằng ChatGPT
      </h4>
      <textarea
        rows={2}
        value={request}
        placeholder="Ví dụ: xe điều khiển màu đỏ chạy trên cát, nắng chiều"
        onChange={(e) => setRequest(e.target.value)}
      />
      <label className="gpt-room">
        Chừa chỗ cho chữ
        <select value={room} onChange={(e) => setRoom(e.target.value)}>
          <option value="ở phần trên">Phía trên</option>
          <option value="ở phần dưới">Phía dưới</option>
          <option value="ở bên trái">Bên trái</option>
          <option value="ở bên phải">Bên phải</option>
          <option value="không cần chừa">Không cần</option>
        </select>
      </label>
      <button className="wide" onClick={write} disabled={!request.trim() || writing}>
        <Sparkles size={14} /> {writing ? "Claude đang viết prompt…" : desktop ? "Viết prompt bằng Claude" : "Viết prompt"}
      </button>
      {prompt && (
        <>
          <textarea rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <div className="row">
            <button className="primary" onClick={copyAndOpen}>
              <ExternalLink size={14} /> Chép và mở ChatGPT
            </button>
            <button
              className="icon"
              title="Chỉ chép prompt"
              onClick={() => void navigator.clipboard.writeText(prompt).then(() => props.onNotice("Đã chép prompt"))}
            >
              <Copy size={14} />
            </button>
          </div>
        </>
      )}
      <p className="hint">
        Anh tự đăng nhập, dán và bấm gửi trong ChatGPT; app không tự gõ hay tự lấy ảnh vì OpenAI không cho phép.
        {desktop ? " Ảnh anh tải về trong cửa sổ ChatGPT tự vào thiết kế (lưu ở thư mục Tải về / SGM Studio)." : ""}
      </p>
    </div>
  );
}
