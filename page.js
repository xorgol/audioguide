// The published page of a guide: the player with the guide and its files inside.

// Copy of a project with every media/audio src passed through fn.
export function mapSources(project, fn) {
  const mapList = (items) => Array.isArray(items) ? items.map((x) => x && x.src ? { ...x, src: fn(x.src, x) } : x) : items;
  const out = { ...project, mediaCues: mapList(project.mediaCues), audioTracks: mapList(project.audioTracks) };
  if (project.languages && typeof project.languages === "object") {
    out.languages = Object.fromEntries(Object.entries(project.languages).map(([code, L]) => [code, L && Array.isArray(L.audioTracks) ? { ...L, audioTracks: mapList(L.audioTracks) } : L]));
  }
  return out;
}
export function collectSources(project, wanted) {
  const found = [], names = {};
  mapSources(project, (src, item) => {
    if (wanted(src)) { found.push(src); names[src] = item.label || item.name || src; }
    return src;
  });
  return { found, names };
}

// `readSources(list)` gives { data: { src: data URL }, failed }. The page comes back with the files that could not be read.
export async function guidePage(guide, isLocal, readSources) {
  const { script, ...project } = guide; // the script for the studio is only of use while making the guide
  const fetchText = async (path) => {
    const res = await fetch(path, { cache: "no-cache" }); // a guide is kept for long: never build it from an old copy
    if (!res.ok) throw new Error(`could not fetch ${path}`);
    return res.text();
  };
  let html = await fetchText("player.html");
  const brand = await fetchText("brand.css");
  const playerSource = (await fetchText("player.js")).replace(/^export /gm, "");
  // Embed uploads and files served next to the editor. Those on other sites are copied in afterwards, where the site allows it.
  const isBundled = (src) => {
    if (isLocal(src)) return true;
    try { return new URL(src, document.baseURI).origin === window.location.origin; } catch { return false; }
  };
  const { found, names } = collectSources(project, isBundled), mainSrc = project.audioTracks[0]?.src;
  if (!mainSrc) found.push("demo.mp3");
  const { data, failed } = await readSources(found);
  // Without imported captions the player uses timing.json, which transcribes demo.mp3.
  if (!project.timing && (!mainSrc || mainSrc === "demo.mp3")) project.timing = await fetchText("timing.json").then(JSON.parse).catch(() => null);
  const toJs = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  const inject = `<script>window.__EMBEDDED_PROJECT__ = ${toJs(project)};\nwindow.__EMBEDDED_ASSETS__ = ${toJs(data)};<\/script>`;
  const importLine = /import \{[^}]*\} from "\.\/player\.js(\?v=\w+)?";/;
  if (!importLine.test(html)) throw new Error("player.html has an unexpected player import");
  const styleLink = /<link rel="stylesheet" href="\.\/brand\.css(\?v=\w+)?">/;
  if (!styleLink.test(html)) throw new Error("player.html has an unexpected style link");
  html = html.replace(styleLink, () => `<style>\n${brand}</style>`).replace(/<link rel="icon"[^>]*>\s*/, "");
  html = html.replace("<head>", () => `<head>\n${inject}`).replace(importLine, () => playerSource);
  return { html, failed, names };
}
