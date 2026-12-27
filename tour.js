// A tour: several finished guides as one website, each at a short address of its own.
import { normalizeMediaUrl } from "./player.js?v=ec3f8796";

export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const toJs = (v) => JSON.stringify(v).replace(/</g, "\\u003c");

// The project and files inside a downloaded guide. Null for any other file. `replaceAssets` gives the page with other files.
export function pageParts(html) {
  const start = "window.__EMBEDDED_PROJECT__ = ", middle = ";\nwindow.__EMBEDDED_ASSETS__ = ";
  const a = html.indexOf(start), b = html.indexOf(middle, a), c = html.indexOf(";</script>", b);
  if (a < 0 || b < 0 || c < 0) return null;
  try {
    return {
      project: JSON.parse(html.slice(a + start.length, b)), assets: JSON.parse(html.slice(b + middle.length, c)),
      replaceAssets: (assets) => html.slice(0, b + middle.length) + toJs(assets) + html.slice(c),
    };
  } catch { return null; }
}

// What a downloaded guide says about itself.
export function readGuide(html) {
  const parts = pageParts(html);
  if (!parts) return null;
  try {
    const { project, assets } = parts;
    const meta = project.metadata || {}, main = meta.language || Object.keys(project.languages || {})[0] || "en";
    const titles = { [main]: meta.title || "" }, labels = {};
    for (const [code, L] of Object.entries(project.languages || {})) { titles[code] = (L && L.title) || titles[main]; labels[code] = (L && L.label) || code.toUpperCase(); }
    const picture = (project.mediaCues || []).find((m) => m.type === "image" && m.src);
    return { id: project.id || "", title: titles[main] || "Untitled", main, titles, labels, has3d: (project.mediaCues || []).some((m) => m.type === "model3d"), artist: meta.artist || "", picture: picture ? assets[picture.src] || assets[normalizeMediaUrl(picture.src)] || picture.src : "" };
  } catch { return null; }
}

// Pictures, films and sounds that a guide only links to are copied into it, so that it also opens without a connection.
// `fetchMedia(src, isPicture)` gives a data URL, or null. The page comes back with the links that could not be copied.
export async function copyLinksIn(html, fetchMedia) {
  const { project, assets, replaceAssets } = pageParts(html);
  const links = new Map(); // the player looks pictures up by their direct address, and sounds by what was written
  for (const m of project.mediaCues || []) if (m.src) links.set(normalizeMediaUrl(m.src), m.type === "image");
  for (const t of [project, ...Object.values(project.languages || {})].flatMap((L) => (L && L.audioTracks) || [])) if (t.src) links.set(t.src, false);
  const missing = [];
  for (const [src, isPicture] of links) {
    if (!/^https?:/i.test(src) || Object.hasOwn(assets, src)) continue;
    const data = await fetchMedia(src, isPicture).catch(() => null);
    if (data) assets[src] = data; else missing.push(src);
  }
  return { html: replaceAssets(assets), missing };
}

// The stop that a guide is a version of: the same guide for certain, or one with the same title in some language.
export function findSame(stops, guide) {
  const sure = guide.id && stops.find((s) => s.id === guide.id);
  if (sure) return { stop: sure, sure: true };
  const names = (g) => Object.values(g.titles).filter(Boolean).map((t) => t.trim().toLowerCase());
  const stop = stops.find((s) => names(s).some((t) => names(guide).includes(t)));
  return stop ? { stop, sure: false } : null;
}

// A short address made from a title, different from the ones in use.
export function slugFor(title, taken = []) {
  const words = title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // Long titles end at a whole word, and not at "to-the".
  const base = words.length <= 30 ? words || "guide" : words.slice(0, 31).replace(/-[^-]*$/, "").replace(/(-[a-z]{1,3})+$/, "").slice(0, 30);
  let slug = base;
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`;
  return slug;
}

// The address of the site as typed, made complete. Null if it cannot be one.
export function siteAddress(text) {
  let t = text.trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  try {
    const url = new URL(t);
    if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
    url.search = url.hash = "";
    url.pathname = url.pathname.replace(/index\.html?$/i, "").replace(/\/*$/, "/");
    return url.href;
  } catch { return null; }
}

// Runs in every page of the tour: the visitor's language, kept from one stop to the next, and the way to the others.
function tourPage(tour, at) {
  const KEY = "audioguide-tour-language";
  let chosen = null;
  try { chosen = localStorage.getItem(KEY); } catch { /* private window */ }
  const best = (codes) => [chosen, ...(navigator.languages || [])].filter(Boolean)
    .map((l) => codes.find((c) => c.toLowerCase() === l.toLowerCase()) || codes.find((c) => c.split("-")[0].toLowerCase() === l.split("-")[0].toLowerCase())).find(Boolean);
  const choose = (code) => { chosen = code; try { localStorage.setItem(KEY, code); } catch { /* only on this page */ } };
  const titleIn = (stop, code) => stop.titles[code] || stop.titles[stop.main];

  if (at < 0) { // the welcome page
    const select = document.getElementById("language");
    const show = (code) => document.querySelectorAll("[data-stop]").forEach((el) => {
      const stop = tour.stops[+el.dataset.stop];
      el.textContent = titleIn(stop, code);
      el.lang = stop.titles[code] ? code : stop.main;
    });
    const folder = new URL("./", location.href), prefix = `tour:${folder.pathname}:`, wanted = prefix + tour.version;
    const button = document.getElementById("save"), note = document.getElementById("saved");
    let words = null, state = "";
    const say = (now, extra = "") => {
      state = now;
      const size = `${Math.max(1, Math.round(tour.bytes / 1e6))} MB`;
      button.hidden = now === "saved" || now === "saving";
      button.textContent = `${words[now === "old" ? "update" : "save"]} (${size})`;
      note.textContent = { saved: `✓ ${words.saved}`, saving: `${words.saving} ${extra}`, failed: words.failed }[now] || "";
    };
    const wordsFor = (code) => { document.documentElement.lang = code; words = tour.words[code] || tour.words[tour.stops[0].main]; if (state) say(state); };
    // Saving puts every page in this browser. Offline, sw.js gives them back at the same addresses.
    if (window.isSecureContext && "serviceWorker" in navigator && window.caches) (async () => {
      const mine = () => caches.keys().then((all) => all.filter((k) => k.startsWith(prefix)));
      button.onclick = async () => {
        const files = ["index.html", ...tour.stops.map((s) => `${s.slug}/index.html`)], extra = tour.extra;
        say("saving", `0/${files.length}`);
        note.focus();
        try {
          if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
          await caches.delete(wanted);
          const cache = await caches.open(wanted);
          for (const [i, name] of [...files, ...extra].entries()) {
            const url = new URL(name, folder), res = await fetch(url, { cache: "no-cache" });
            if (!res.ok) throw new Error(name);
            await cache.put(url, new Response(await res.blob(), { headers: { "Content-Type": res.headers.get("Content-Type") || "text/html" } }));
            say("saving", `${Math.min(i + 1, files.length)}/${files.length}`);
          }
          await navigator.serviceWorker.register(new URL("sw.js", folder), { scope: folder.pathname });
          await navigator.serviceWorker.ready;
          await Promise.all((await mine()).filter((k) => k !== wanted).map((k) => caches.delete(k)));
          say("saved");
        } catch { // what was saved before stays
          await caches.delete(wanted).catch(() => {});
          say("failed");
        }
      };
      const have = await mine(), registered = await navigator.serviceWorker.getRegistration(folder.href);
      say(!have.length || !registered ? "none" : have.includes(wanted) ? "saved" : "old");
    })().catch(() => {});
    const first = best([...select.options].map((o) => o.value)) || select.value;
    select.value = first;
    wordsFor(first);
    show(first);
    select.onchange = () => { choose(select.value); wordsFor(select.value); show(select.value); };
    return;
  }
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", tour.title);
  nav.style.cssText = "flex:0 0 auto;display:flex;align-items:center;background:#000;font-size:0.85rem;font-weight:bold;position:relative;z-index:1001";
  const link = (href, text, name, css) => {
    const a = document.createElement(href ? "a" : "span");
    if (href) { a.href = href; a.setAttribute("aria-label", name); }
    a.textContent = text;
    a.style.cssText = `color:#fff;text-decoration:none;padding:12px 16px;min-width:44px;box-sizing:border-box;white-space:nowrap;${css}`;
    nav.append(a);
    return a;
  };
  const to = (i) => (tour.stops[i] ? `../${tour.stops[i].slug}/index.html` : "");
  const before = link(to(at - 1), tour.stops[at - 1] ? `‹ ${at}` : "", "", "");
  link("../index.html", `${at + 1}/${tour.stops.length} · ${tour.title}`, tour.title, "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:center");
  const after = link(to(at + 1), tour.stops[at + 1] ? `${at + 2} ›` : "", "", "text-align:right");
  const name = (code) => [[before, at - 1], [after, at + 1]].forEach(([a, i]) => { if (tour.stops[i]) a.setAttribute("aria-label", `${i + 1}: ${titleIn(tour.stops[i], code)}`); });
  name(tour.stops[at].main);
  document.body.prepend(nav);

  // The guide fills its list of languages once it has started.
  const select = document.getElementById("lang-select");
  if (!select) return;
  // A language made by the visitor's browser comes later, and only if it was chosen before.
  const goOn = () => {
    const made = [...select.querySelectorAll("[data-automatic]")].find((o) => o.value === chosen);
    if (made && select.value !== chosen) { select.value = chosen; select.dispatchEvent(new Event("change")); }
  };
  let tries = 0;
  const wait = setInterval(() => {
    if (++tries > 100) return clearInterval(wait);
    if (!select.onchange) return;
    clearInterval(wait);
    const code = best([...select.options].filter((o) => !("automatic" in o.dataset)).map((o) => o.value));
    if (code && code !== select.value) { select.value = code; select.dispatchEvent(new Event("change")); }
    name(select.value);
    const wish = chosen;
    select.addEventListener("change", () => { choose(select.value); name(select.value); });
    if (wish) { select.addEventListener("automatic", goOn); goOn(); }
  }, 50);
}
const script = (tour, at) => `<script>(${tourPage})(${toJs(tour)}, ${at});</` + "script>";

// stops: [{ slug, main, titles, labels, thumb }]
const publicTour = ({ title, stops }) => ({ title, stops: stops.map(({ slug, main, titles }) => ({ slug, main, titles })) });

export function stopPage(html, tour, at) {
  const end = html.lastIndexOf("</body>"), code = script(publicTour(tour), at);
  return end < 0 ? html + code : `${html.slice(0, end)}${code}\n${html.slice(end)}`;
}

// What visitors read about downloading the tour.
const WORDS = {
  en: ["Download the whole tour", "Downloading…", "Downloaded: the tour works without a connection.", "Download the new version", "The download did not work. Try again where the connection is better."],
  it: ["Scarica tutta la visita", "Download in corso…", "Scaricata: la visita funziona senza connessione.", "Scarica la nuova versione", "Il download non è riuscito. Riprova dove la connessione è migliore."],
  fr: ["Télécharger toute la visite", "Téléchargement…", "Téléchargée : la visite fonctionne sans connexion.", "Télécharger la nouvelle version", "Le téléchargement a échoué. Réessayez avec une meilleure connexion."],
  de: ["Ganzen Rundgang herunterladen", "Wird heruntergeladen…", "Heruntergeladen: Der Rundgang funktioniert ohne Verbindung.", "Neue Version herunterladen", "Der Download hat nicht geklappt. Versuchen Sie es mit besserer Verbindung erneut."],
  es: ["Descargar toda la visita", "Descargando…", "Descargada: la visita funciona sin conexión.", "Descargar la nueva versión", "La descarga ha fallado. Inténtelo de nuevo con mejor conexión."],
  pt: ["Baixar toda a visita", "Baixando…", "Visita baixada: funciona sem conexão.", "Baixar a nova versão", "O download falhou. Tente de novo com uma conexão melhor."],
  ru: ["Скачать всю экскурсию", "Загрузка…", "Загружено: экскурсия работает без интернета.", "Скачать новую версию", "Не удалось загрузить. Попробуйте ещё раз при лучшей связи."],
  zh: ["下载整个导览", "正在下载…", "已下载：导览可离线使用。", "下载新版本", "下载失败。请在网络较好时重试。"],
  ja: ["ツアー全体をダウンロード", "ダウンロード中…", "ダウンロード済み：オフラインで利用できます。", "新しい版をダウンロード", "ダウンロードできませんでした。接続のよい場所でもう一度お試しください。"],
  ko: ["전체 투어 다운로드", "다운로드 중…", "다운로드 완료: 인터넷 없이 이용할 수 있습니다.", "새 버전 다운로드", "다운로드하지 못했습니다. 연결이 더 좋은 곳에서 다시 시도하세요."],
  nl: ["Hele rondleiding downloaden", "Bezig met downloaden…", "Gedownload: de rondleiding werkt zonder verbinding.", "Nieuwe versie downloaden", "Downloaden is niet gelukt. Probeer het opnieuw met een betere verbinding."],
  pl: ["Pobierz całą trasę", "Pobieranie…", "Pobrano: trasa działa bez połączenia.", "Pobierz nową wersję", "Pobieranie nie powiodło się. Spróbuj ponownie przy lepszym połączeniu."],
  uk: ["Завантажити всю екскурсію", "Завантаження…", "Завантажено: екскурсія працює без інтернету.", "Завантажити нову версію", "Не вдалося завантажити. Спробуйте ще раз за кращого зв’язку."],
  ro: ["Descarcă tot turul", "Se descarcă…", "Descărcat: turul funcționează fără conexiune.", "Descarcă versiunea nouă", "Descărcarea nu a reușit. Încearcă din nou cu o conexiune mai bună."],
  cs: ["Stáhnout celou prohlídku", "Stahování…", "Staženo: prohlídka funguje bez připojení.", "Stáhnout novou verzi", "Stažení se nezdařilo. Zkuste to znovu s lepším připojením."],
  el: ["Λήψη ολόκληρης της ξενάγησης", "Γίνεται λήψη…", "Η λήψη ολοκληρώθηκε: η ξενάγηση λειτουργεί χωρίς σύνδεση.", "Λήψη της νέας έκδοσης", "Η λήψη απέτυχε. Δοκιμάστε ξανά με καλύτερη σύνδεση."],
  sv: ["Ladda ner hela visningen", "Laddar ner…", "Nedladdad: visningen fungerar utan anslutning.", "Ladda ner den nya versionen", "Nedladdningen misslyckades. Försök igen med bättre anslutning."],
  da: ["Download hele rundvisningen", "Downloader…", "Downloadet: rundvisningen virker uden forbindelse.", "Download den nye version", "Download mislykkedes. Prøv igen med en bedre forbindelse."],
  fi: ["Lataa koko kierros", "Ladataan…", "Ladattu: kierros toimii ilman yhteyttä.", "Lataa uusi versio", "Lataus ei onnistunut. Yritä uudelleen paremmalla yhteydellä."],
  hu: ["A teljes séta letöltése", "Letöltés…", "Letöltve: a séta kapcsolat nélkül is működik.", "Új verzió letöltése", "A letöltés nem sikerült. Próbálja újra jobb kapcsolattal."],
  tr: ["Tüm turu indir", "İndiriliyor…", "İndirildi: tur bağlantı olmadan çalışır.", "Yeni sürümü indir", "İndirme başarısız oldu. Daha iyi bir bağlantıyla yeniden deneyin."],
};
const wordsFor = (code) => {
  const base = code.toLowerCase().split("-")[0], w = Object.hasOwn(WORDS, base) ? WORDS[base] : WORDS.en;
  return { save: w[0], saving: w[1], saved: w[2], update: w[3], failed: w[4] };
};
const MODEL_VIEWER = "https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js"; // what player.html loads for 3D models

// The service worker of a tour, only there once a visitor has downloaded it. Online it first asks whether the tour has
// changed: the downloaded pages are for when it has not, or when there is no answer.
export const TOUR_WORKER = `const folder = new URL("./", self.location.href), prefix = "tour:" + folder.pathname + ":";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
async function changed(version) {
  if (!navigator.onLine) return false;
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 2500);
  try {
    const res = await fetch(new URL("version.txt", folder), { cache: "no-store", signal: stop.signal });
    return res.ok && (await res.text()).trim() !== version;
  } catch { return false; } finally { clearTimeout(timer); }
}
async function answer(request, url) {
  const name = (await caches.keys()).find((k) => k.startsWith(prefix));
  const saved = name && await (await caches.open(name)).match(url, { ignoreSearch: true });
  if (!saved) return fetch(request);
  if (url.startsWith(folder.href) && await changed(name.slice(prefix.length))) return fetch(request).catch(() => saved);
  return saved;
}
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url), inside = url.href.startsWith(folder.href);
  if (inside && e.request.mode !== "navigate") return;
  url.search = url.hash = "";
  if (inside && !/\\/$|\\.html$/.test(url.pathname)) return e.respondWith(fetch(e.request).catch(() => Response.redirect(url.href + "/")));
  if (inside && url.pathname.endsWith("/")) url.pathname += "index.html";
  if (inside || url.pathname.endsWith("model-viewer.min.js")) e.respondWith(answer(e.request, url.href));
});
`;

export function welcomePage(tour, brand = "") {
  const labels = {};
  tour.stops.forEach((s) => Object.keys(s.titles).forEach((c) => { labels[c] = s.labels[c] || labels[c] || c.toUpperCase(); }));
  const codes = Object.keys(labels);
  return `<!DOCTYPE html>
<html lang="${escapeHtml(tour.stops[0].main)}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(tour.title)}</title>
<style>
${brand}* { box-sizing: border-box; }
body { margin: 0; font-family: var(--font, system-ui, sans-serif); color: #111; background: #fff; }
main { max-width: 640px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { margin: 0 0 8px; font-size: 2rem; font-weight: 400; line-height: 1.2; }
#about { line-height: 1.5; white-space: pre-line; margin: 0 0 16px; }
select { font-size: 16px; min-height: 44px; padding: 8px 10px; border: 1px solid #000; border-radius: 0; background: #fff; color: #000; margin-bottom: 16px; }
#offline { margin-bottom: 16px; }
#save { min-height: 44px; padding: 10px 16px; border: 1px solid #000; border-radius: 0; background: #000; color: #fff; font: inherit; font-weight: bold; cursor: pointer; }
#saved { margin: 0; font-size: 0.95rem; }
#saved:empty { display: none; }
[hidden] { display: none !important; }
ol { list-style: none; margin: 0; padding: 0; }
li { border-top: 1px solid #000; }
li:last-child { border-bottom: 1px solid #000; }
:focus-visible { outline: 3px solid #1d6fd6; outline-offset: 2px; }
a { display: flex; align-items: center; gap: 14px; padding: 12px 4px; color: inherit; text-decoration: none; }
a:hover .name { text-decoration: underline; }
img, .none { width: 84px; height: 84px; object-fit: cover; background: #ddd; flex: none; }
.number { font-size: 1.5rem; font-weight: 400; min-width: 1.4em; text-align: center; }
.name { font-weight: bold; line-height: 1.3; }
.artist { display: block; font-size: 0.85rem; color: #555; margin-top: 2px; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(tour.title)}</h1>
${tour.about ? `<p id="about">${escapeHtml(tour.about)}</p>` : ""}
<select id="language" aria-label="Language"${codes.length < 2 ? " hidden" : ""}>${codes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(labels[c])}</option>`).join("")}</select>
<div id="offline"><button id="save" type="button" hidden></button><p id="saved" role="status" tabindex="-1"></p></div>
<ol>
${tour.stops.map((s, i) => `<li><a href="${s.slug}/index.html"><span class="number">${i + 1}</span>${s.thumb ? `<img src="${escapeHtml(s.thumb)}" alt="">` : '<span class="none"></span>'}<span><span class="name" data-stop="${i}">${escapeHtml(s.title)}</span>${s.artist ? `<span class="artist">${escapeHtml(s.artist)}</span>` : ""}</span></a></li>`).join("\n")}
</ol>
</main>
${script({ ...publicTour(tour), version: tour.version, bytes: tour.bytes, extra: tour.stops.some((s) => s.has3d) ? [MODEL_VIEWER] : [], words: Object.fromEntries([...codes, ...tour.stops.map((s) => s.main)].map((c) => [c, wordsFor(c)])) }, -1)}
</body>
</html>
`;
}

// A zip file, without compression: what is inside is mostly sound and pictures, which are compressed already.
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
export async function zip(files) { // [{ name, blob }]
  const parts = [], index = [], now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let offset = 0;
  const bytes = (...fields) => { // [size, value]
    const out = new DataView(new ArrayBuffer(fields.reduce((n, f) => n + f[0], 0)));
    let at = 0;
    for (const [size, value] of fields) { if (size === 2) out.setUint16(at, value, true); else out.setUint32(at, value, true); at += size; }
    return out.buffer;
  };
  for (const { name, blob } of files) {
    const path = new TextEncoder().encode(name), data = new Uint8Array(await blob.arrayBuffer());
    let crc = 0xffffffff;
    for (const b of data) crc = CRC[(crc ^ b) & 255] ^ (crc >>> 8);
    const common = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, date], [4, (crc ^ 0xffffffff) >>> 0], [4, data.length], [4, data.length], [2, path.length], [2, 0]];
    const head = bytes([4, 0x04034b50], ...common);
    parts.push(head, path, blob);
    index.push(bytes([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]), path);
    offset += head.byteLength + path.length + data.length;
  }
  const size = index.reduce((n, p) => n + p.byteLength, 0);
  return new Blob([...parts, ...index, bytes([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0])], { type: "application/zip" });
}

// The tour is kept in this browser: "info" holds its texts and the order of the stops, "guide:<slug>" the page of each.
// The editor leaves a guide to add under "incoming".
let db = null;
const open = () => (db ||= new Promise((resolve, reject) => {
  const req = indexedDB.open("emuse_tour", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("tour");
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
}));
async function run(mode, action) {
  const tx = (await open()).transaction("tour", mode), req = action(tx.objectStore("tour"));
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(req && req.result); tx.onerror = tx.onabort = () => reject(tx.error); });
}
export const stored = {
  get: (key) => run("readonly", (s) => s.get(key)),
  put: (key, value) => run("readwrite", (s) => s.put(value, key)),
  remove: (key) => run("readwrite", (s) => s.delete(key)),
};
