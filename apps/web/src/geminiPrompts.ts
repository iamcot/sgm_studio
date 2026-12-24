// How Claude writes prompts for Gemini, kept in one place so every prompt the app asks for
// follows the same rules. The owner asked for these to live in the app (24/12/2026), from what
// his first tries with Gemini showed:
//
// - A square photo cut down to a vertical clip pushed the stroller off the right edge and lost
//   half the doll's face by the end.
// - Omni added things that were not in the photo (a green plate) and dropped real ones (the ice
//   creams); the child, the stroller and its strawberry print stayed close to the photo.
// - The first second had nothing to hold people.
//
// So a photo becomes a clip in two steps: Gemini first redraws the photo as a clean 9:16 frame
// with the whole product inside it, then Omni moves that frame. Accessories that must be exactly
// right get their own scene from a real photo, not a generated one.
//
// Prices are in apps/desktop/src-tauri/src/gemini.rs. Each picture and each clip is paid, so a
// prompt should be right the first time: one main movement, few steps, and what must not change
// spelled out.

/**
 * The first rule, above every other one, in every picture and clip prompt. The owner's words
 * (24/12/2026): "quan trọng ko đổi chi tiết sản phẩm vì như thế dễ sai sp, khách hàng kiện".
 * A picture that shows a product differently from what the buyer receives is a false
 * advertisement: wrong colour, a missing or extra part, a changed print, a different number of
 * wheels or accessories. When a scene can't be made without changing the product, the scene
 * changes, never the product.
 */
export const PRODUCT_FIDELITY = `MOST IMPORTANT, above every other instruction: the product must stay exactly as in the attached real photo, in every frame. Do not change its shape, size or proportions, colours, material, pattern or print, printed text or labels, number of wheels, parts or accessories, or any doll or character's face and hair. Do not add parts, accessories or features it does not have, and do not remove any. If anything in the scene would need the product to look different, change the scene instead. A product that looks different from what the buyer receives is false advertising.`;

/**
 * Several photos of one product: the owner often has a few shots from different sides, some not
 * cropped, with a hand, a cable or the room in them (24/12/2026). All attached photos are one
 * product, used together to get every detail right, and whatever is plainly not the product is
 * listed on its own last line so the owner can check the list before anything is drawn: leaving
 * out a real accessory would be a wrong product too.
 */
export const MANY_ANGLES = `When several product photos are attached, they all show the same single product from different angles or states (front, back, side, folded, close-up). Use all of them together to get every detail right, and show only one product unless asked otherwise.`;

/** The last line of a prompt: what is in the photos but is not the product. */
export const LEAVE_OUT_LABEL = "Not part of the product, leave out:";

export const LEAVE_OUT_RULE = `End the prompt with one last line that starts exactly with "${LEAVE_OUT_LABEL}" and lists, comma separated and in short English words, the things in the photos that are plainly not the product: hands, fingers, cables, chargers, packaging or boxes, price tags, other toys, furniture or room clutter, another shop's text or watermark. Write "nothing" when there is none. Never list anything that could be part of the product or come with it in the box (a doll that comes with the stroller, a remote, batteries, stickers, a strap): when unsure, leave it off the list and keep it.`;

/** Splits a prompt into its body and the list on its last "leave out" line. */
export function splitLeaveOut(prompt: string): { body: string; leaveOut: string[] } {
  const i = prompt.lastIndexOf(LEAVE_OUT_LABEL);
  if (i < 0) return { body: prompt.trim(), leaveOut: [] };
  const list = prompt
    .slice(i + LEAVE_OUT_LABEL.length)
    .split(/\n/)[0]
    // Only the list itself, not the sentence after it ("Remove these completely...").
    .split(/\.(?:\s|$)/)[0]
    .split(/[,;]/)
    .map((x) => x.trim().replace(/\.$/, ""))
    .filter((x) => x && !/^(nothing|none|n\/a)$/i.test(x));
  const rest = prompt.slice(i).split(/\n/).slice(1).join("\n");
  return { body: `${prompt.slice(0, i)}${rest}`.trim(), leaveOut: list };
}

/** Puts the (checked) list back as the prompt's last line. */
export const joinLeaveOut = (body: string, leaveOut: string[]) =>
  `${body.trim()}\n${LEAVE_OUT_LABEL} ${leaveOut.length ? `${leaveOut.join(", ")}. Remove these completely; do not replace them with anything.` : "nothing."}`;

/** Rules for every picture prompt (gemini-draw, model gemini-nano-banana-3). */
export const GEMINI_IMAGE_RULES = `Rules for the picture prompt (English):
- Put this paragraph first in the prompt, word for word: "${PRODUCT_FIDELITY}"
- When real product photos are attached, open with: the attached photos show the real product; use them as an exact reference and keep the product identical (shape, colours, material, pattern, printed text, parts, accessories, proportions); do not redraw, recolour, add or remove parts. Then describe the product as seen, then the scene.
- ${MANY_ANGLES}
- Say the frame's shape. For a vertical video frame: 9:16, the whole product (every wheel, every edge) inside the frame with clear margin on both sides, placed around the middle.
- Keep the floor and background clean: no small loose objects unless they are the product's own accessories, shown as in the photo.
- No text, no logo, no watermark, no price, no sale badge. Do not invent a brand.
- People: hands and bodies are fine; no clear face of a child.
- Light and mood that suit the product; one clear idea per picture.
- ${LEAVE_OUT_RULE}`;

/** Rules for every clip prompt (gemini-api video, model gemini-omni-1.2-flash). */
export const GEMINI_VIDEO_RULES = `Rules for the video prompt (English):
- Put this paragraph first in the prompt, word for word: "${PRODUCT_FIDELITY}"
- Keep the movement small enough that the product never has to bend, open, light up or change in a way the photo does not show. Show only movements the real product can really do.
- State: vertical 9:16, the length in seconds, one continuous shot, no cuts.
- Movement from the very first frame (no slow start): the first second must already show the product in use.
- One main movement, at most two small beats after it (for example at second 2 a small reaction).
- The camera tracks the product at the same speed so the whole product stays centred and fully visible all the time; it never drifts out of the frame.
- Name exactly what must stay identical to the image: the product's shape, colours, pattern or print, number of wheels or parts, and any doll or character face (which does not move or change).
- Physical details that make it real: wheels roll on the floor, fabric moves a little, hair bounces gently.
- Clean scene: no new objects, no text, no logo, no price; nothing appears or disappears.
- One line on light and mood.`;

/** The first step for a photo that is not already a clean 9:16 frame: redraw it as one. */
export const FRAME_EXAMPLE = `Extend this photo to a vertical 9:16 frame. Show the whole stroller, all wheels and the child fully inside the frame, with clear margin on both sides. Remove all small toys from the floor. Keep the child, doll, stroller shape, colors and strawberry pattern exactly the same.`;

/** The second step: the clip, from the 9:16 frame. Written for the doll stroller; a pattern for others. */
export const MOTION_EXAMPLE = `Vertical 9:16, 5 seconds, one continuous shot. From the very first frame the girl is already pushing the stroller with quick, happy little steps. At second 2 she leans in and giggles at the doll. The doll's curls bounce gently. The low camera tracks alongside at the same speed, so the whole stroller stays centered and fully visible. Wheels roll naturally on the floor. Keep the stroller, strawberry pattern, wheel count and doll identical to the image. The doll's face does not move. Clean floor, no new objects, no text, no cuts. Warm morning light.`;

/** Makes sure a prompt opens with the product rule, whatever Claude wrote. */
export const withFidelity = (prompt: string) => (prompt.includes("MOST IMPORTANT, above every other instruction") ? prompt : `${PRODUCT_FIDELITY}\n\n${prompt.trim()}`);

/** The prompt without the product rule, to show on screen where space is short. */
export const sceneOnly = (prompt: string) => prompt.replace(PRODUCT_FIDELITY, "").trim();

/** A photo close enough to 9:16 needs no redraw before it moves. */
export const isVertical = (width: number, height: number) => width / height <= 0.6;

/**
 * What Claude is asked, to turn one product photo into the two prompts: the 9:16 frame (only
 * when the photo is not vertical already) and the clip. It looks at the photo first.
 */
export function motionPromptRequest(opts: { product: string; points: string[]; seconds: number; needsFrame: boolean; wish?: string }): string {
  const facts = [opts.product.trim() ? `Product: ${opts.product.trim()}` : "", ...opts.points.filter(Boolean).map((p) => `Selling point: ${p}`)].filter(Boolean);
  return `There is a product photo of an online toy shop in the current folder: anh-1.jpg. Use the Read tool to look at it carefully first.

It will become one scene of a short vertical sales video (Shopee Video, TikTok Shop), made with Google Gemini.
${facts.length ? `${facts.join("\n")}\n` : ""}${opts.wish?.trim() ? `The seller's own ask for this video (follow it unless it breaks a rule below): "${opts.wish.trim()}"\n` : ""}
Step 1, a picture prompt: Gemini redraws the photo as a clean vertical 9:16 frame. ${
    opts.needsFrame
      ? "The photo is not vertical, so this step is needed."
      : 'The photo is already vertical: write this step only if the photo shows things that are not the product (a hand, a cable, a box, room clutter); otherwise give "frame" as an empty string.'
  } Follow these rules:
${GEMINI_IMAGE_RULES}
Example for a doll stroller:
${FRAME_EXAMPLE}

Step 2, a video prompt: Gemini Omni moves the frame from step 1 (or the photo itself when there is no frame) for ${opts.seconds} seconds. Pick the one movement that best sells this product (in use, folding, opening, a child playing with it), as seen or clearly implied by the photo. Follow these rules:
${GEMINI_VIDEO_RULES}
Example for a doll stroller:
${MOTION_EXAMPLE}

Describe what is really in the photo; do not invent parts, accessories or features. Never let a prompt change any detail of the product: a wrong product in an ad can get the shop sued. Write both prompts in English.
Return only one JSON object, no explanation:
{"frame": "...", "motion": "..."}`;
}
