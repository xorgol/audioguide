// Pictures and other files that a guide links to on other websites: copying them, and who made them.
import { normalizeMediaUrl } from "./player.js?v=ec3f8796";

// The wiki and name of a file on Wikipedia or Wikimedia Commons, from any of its addresses. Null for anything else.
export function wikiFile(src) {
  const url = normalizeMediaUrl(src || "");
  const page = url.match(/^https:\/\/([a-z-]+\.(?:wikipedia|wikimedia)\.org)\/wiki\/Special:FilePath\/([^?#]+)/i);
  if (page) return { wiki: page[1], name: decodeURIComponent(page[2]) };
  const file = url.match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?\w\/\w\w\/([^/?#]+)/i);
  return file ? { wiki: "commons.wikimedia.org", name: decodeURIComponent(file[1]) } : null;
}
async function wikiInfo({ wiki, name }, iiprop, more = {}) {
  const query = new URLSearchParams({ action: "query", titles: `File:${name}`, prop: "imageinfo", iiprop, format: "json", formatversion: 2, origin: "*", ...more });
  const res = await fetch(`https://${wiki}/w/api.php?${query}`, { signal: AbortSignal.timeout(8000) });
  return (await res.json()).query.pages[0].imageinfo[0];
}

// Wikipedia's links to files do not let other pages copy them, but it tells the direct address, which does.
async function directAddress(src) {
  const file = /\/wiki\/Special:FilePath\//.test(src) && wikiFile(src);
  if (!file) return src;
  const info = await wikiInfo(file, "url", { iiurlwidth: 3840 });
  return info.thumburl || info.url;
}
const asDataUrl = (blob) => new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(r.result); r.onerror = no; r.readAsDataURL(blob); });

// A copy of a file as a data URL, or null.
export async function fetchMedia(src, isPicture) {
  const res = await fetch(await directAddress(src), { signal: AbortSignal.timeout(60000) });
  if (!res.ok) return null;
  let blob = await res.blob();
  if (isPicture && blob.size > 4e6 && !/svg|gif/.test(blob.type)) { // enough to zoom in, without filling the visitor's phone
    const img = await createImageBitmap(blob), scale = Math.min(1, 3000 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const smaller = await new Promise((done) => c.toBlob(done, "image/jpeg", 0.85));
    if (smaller && smaller.size < blob.size) blob = smaller;
  }
  return asDataUrl(blob);
}

// What Wikipedia says about one of its pictures: whom to name for it, the artist if it is a work of art, the page that says so with the licence, a description, and
// the address of a small copy. Null when it is not known.
export async function aboutPicture(src, language = "en") {
  const file = wikiFile(src);
  if (!file) return null;
  const info = await wikiInfo(file, "url|extmetadata", { iiurlwidth: 250, iiextmetadatalanguage: language }), about = info.extmetadata || {};
  const plain = (key, most = 120) => (new DOMParser().parseFromString(String(about[key]?.value ?? ""), "text/html").body.textContent || "").replace(/\s+/g, " ").trim().slice(0, most);
  const licence = plain("LicenseShortName"), free = /^(public domain|cc0|pd)/i.test(licence);
  const who = plain("Attribution") || (free ? "" : plain("Artist")); // for old works the "artist" is not the photographer
  const names = [...new Set([who, licence, "Wikimedia Commons"])].filter((t, i, all) => t && !all.slice(0, i).some((before) => before.includes(t)));
  // Of a work of art it links to the artist; of a photo to the user who took it.
  const html = String(about.Artist?.value ?? ""), artist = /(wikipedia|wikidata)\.org\/wiki\//.test(html) && !/User:/i.test(html) ? plain("Artist") : "";
  return { artist, credit: who || licence ? names.join(", ") : "", creditUrl: info.descriptionurl || "", description: plain("ImageDescription", 600), small: info.thumburl || "" };
}

// The pictures of a category on Wikimedia Commons, as links to their pages. Null if the link is not one of a category.
export async function categoryPictures(link) {
  const name = link.match(/^https?:\/\/commons\.(?:m\.)?wikimedia\.org\/wiki\/(Category:[^?#]+)/i);
  if (!name) return null;
  const query = new URLSearchParams({ action: "query", list: "categorymembers", cmtitle: decodeURIComponent(name[1]), cmtype: "file", cmlimit: 100, format: "json", formatversion: 2, origin: "*" });
  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${query}`, { signal: AbortSignal.timeout(8000) });
  return (await res.json()).query.categorymembers.map((m) => m.title).filter((t) => /\.(jpe?g|png|gif|webp|svg)$/i.test(t))
    .map((t) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(t.replace(/^File:/, "").replace(/ /g, "_"))}`);
}
