// Cutting a picture: choosing what to keep of it, and moving what was pointed at along. A crop is { x, y, w, h } in percent of the picture.
import { t } from "./i18n.js?v=84d87caf";
const SIDES = ["left", "right", "top", "bottom"];
const LEAST = 5; // percent that always stays

// Ask what to keep, in a dialog of the page. By mouse or finger on the picture, or with the four sliders. Null for nothing.
export function askCrop(dialog, src) {
  const find = (s) => dialog.querySelector(s), frame = find(".crop-frame"), box = find(".crop-box");
  const cut = { left: 0, right: 0, top: 0, bottom: 0 }, facing = { left: "right", right: "left", top: "bottom", bottom: "top" };
  const show = () => {
    SIDES.forEach((s) => { box.style[s] = `${cut[s]}%`; const slider = find(`[data-side="${s}"]`); slider.value = cut[s]; slider.setAttribute("aria-valuetext", t("{0} percent", Math.round(cut[s]))); });
    find(".crop-ok").disabled = !SIDES.some((s) => cut[s] > 0);
  };
  const set = (side, value) => { cut[side] = Math.round(Math.max(0, Math.min(100 - LEAST - cut[facing[side]], value)) * 10) / 10; };
  SIDES.forEach((s) => { find(`[data-side="${s}"]`).oninput = (e) => { set(s, +e.target.value); show(); }; });

  let held = null; // the sides that follow the pointer, or the whole box
  const at = (e) => { const r = frame.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100, r }; };
  frame.onpointerdown = (e) => {
    const { x, y, r } = at(e), near = { left: Math.abs(x - cut.left) * r.width, right: Math.abs(100 - cut.right - x) * r.width, top: Math.abs(y - cut.top) * r.height, bottom: Math.abs(100 - cut.bottom - y) * r.height };
    const across = near.left <= near.right ? "left" : "right", down = near.top <= near.bottom ? "top" : "bottom", close = (s) => near[s] < 2800; // 28 pixels
    const outside = { [across]: x < cut.left || x > 100 - cut.right, [down]: y < cut.top || y > 100 - cut.bottom };
    held = { sides: [across, down].filter((s) => close(s) || outside[s]), x, y, was: { ...cut } };
    frame.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  frame.onpointermove = (e) => {
    if (!held) return;
    const { x, y } = at(e), dx = x - held.x, dy = y - held.y, was = held.was;
    if (held.sides.length) held.sides.forEach((s) => set(s, { left: x, right: 100 - x, top: y, bottom: 100 - y }[s]));
    else {
      const mx = Math.max(-was.left, Math.min(was.right, dx)), my = Math.max(-was.top, Math.min(was.bottom, dy));
      Object.assign(cut, { left: was.left + mx, right: was.right - mx, top: was.top + my, bottom: was.bottom - my });
    }
    show();
  };
  frame.onpointerup = frame.onpointercancel = () => { held = null; };
  dialog.onkeydown = (e) => e.stopPropagation(); // not for the player behind it

  const img = Object.assign(new Image(), { src, alt: "", draggable: false });
  frame.prepend(img);
  show();
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((done) => {
    find(".crop-ok").onclick = () => dialog.close("ok");
    find(".crop-cancel").onclick = () => dialog.close("");
    dialog.onclose = () => { img.remove(); done(dialog.returnValue === "ok" ? { x: cut.left, y: cut.top, w: 100 - cut.left - cut.right, h: 100 - cut.top - cut.bottom } : null); };
  });
}

// The part of a picture as a file of its own. Phones cannot draw more than about 4096 pixels across.
export async function cutPicture(blob, { x, y, w, h }) {
  const url = URL.createObjectURL(blob), img = new Image();
  try {
    img.src = url;
    await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight, wide = (W * w) / 100, high = (H * h) / 100, scale = Math.min(1, 4096 / Math.max(wide, high)), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(wide * scale)); c.height = Math.max(1, Math.round(high * scale));
    c.getContext("2d").drawImage(img, (W * x) / 100, (H * y) / 100, wide, high, 0, 0, c.width, c.height);
    return await new Promise((done, no) => c.toBlob((out) => (out ? done(out) : no(new Error(t("the picture is too large")))), /png|svg|gif/.test(blob.type) ? "image/png" : "image/jpeg", 0.92));
  } finally { URL.revokeObjectURL(url); }
}

// Keep a keyframe on what it shows once the picture is cut. False when that was cut off.
export function moveIntoCrop(k, { x, y, w, h }) {
  if (k.type === "none" && !(k.zoom > 1.01)) return true; // the whole picture
  const left = Math.sqrt((w * h) / 1e4), clamp = (v) => Math.round(Math.max(0, Math.min(100, v)) * 100) / 100, X = (v) => ((v - x) / w) * 100, Y = (v) => ((v - y) / h) * 100;
  const there = (s) => X(s.x) >= 0 && X(s.x) <= 100 && Y(s.y) >= 0 && Y(s.y) <= 100, kept = there(k) && (!k.also || there(k.also));
  for (const s of [k, k.also].filter(Boolean)) {
    s.x = clamp(X(s.x)); s.y = clamp(Y(s.y));
    if (typeof s.radius === "number") s.radius = Math.round(Math.min(50, s.radius / left) * 100) / 100; // a share of the picture's size
    if (s.points) s.points = s.points.map((p) => ({ ...p, x: clamp(X(p.x)), y: clamp(Y(p.y)) }));
  }
  if (k.zoom > 1) k.zoom = Math.round(Math.max(1, k.zoom * left) * 100) / 100; // as close as before
  return kept;
}
