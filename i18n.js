// The language of the menus, buttons and messages of the pages where guides are made. It has nothing to do with the languages of a guide.
// The pages are written in English, and each file in ui/ gives another language as { "English text": "translation" }. In a text,
// {0}, {1}… stand for what changes. A text without a translation stays in English. The tests check that none is missing.

const FILES = {
  it: () => import("./ui/it.js?v=56c95d91"), fr: () => import("./ui/fr.js?v=f7dac468"), de: () => import("./ui/de.js?v=e9bc8628"), es: () => import("./ui/es.js?v=cac30c53"),
};
const NAMES = { en: "English", it: "Italiano", fr: "Français", de: "Deutsch", es: "Español" };
const KEY = "emuse_interface_language", CHANGED = "emuse_interface_changed";

let chosen = null;
try { chosen = localStorage.getItem(KEY); } catch { /* nothing can be kept here: the language of the browser it is */ }
if (!Object.hasOwn(NAMES, chosen || "")) chosen = null;
const ofBrowser = (navigator.languages || [navigator.language || "en"]).map((l) => l.toLowerCase().split("-")[0]).find((l) => Object.hasOwn(NAMES, l)) || "en";
export const uiLanguage = chosen || ofBrowser;

let words = {};
try { if (FILES[uiLanguage]) words = (await FILES[uiLanguage]()).default; } catch (err) { console.warn("The interface stays in English:", err); }

const fill = (key, values) => (Object.hasOwn(words, key) ? words[key] : key).replace(/\{(\d)\}/g, (all, i) => (i in values ? values[i] : all));
// t("Undo"), t("Part {0}", 3) or t`Part ${3}`
export function t(text, ...values) { return fill(typeof text === "string" ? text : text.reduce((all, piece, i) => `${all}{${i - 1}}${piece}`), values); }
// The first text for one, the second for any other number, which is {0}.
export const tn = (n, one, other, ...more) => fill(n === 1 ? one : other, [n, ...more]);

// The texts that are in the page itself.
const flat = (s) => s.replace(/\s+/g, " ").trim();
function translatePage(root) {
  const known = (s) => Object.hasOwn(words, flat(s));
  const visit = (node) => {
    if (/^(SCRIPT|STYLE)$/.test(node.tagName)) return;
    for (const name of ["placeholder", "title", "aria-label", "alt", "content"]) if (node.hasAttribute(name) && known(node.getAttribute(name))) node.setAttribute(name, t(flat(node.getAttribute(name))));
    if (node.children.length && known(node.innerHTML)) { node.innerHTML = t(flat(node.innerHTML)); return; } // a sentence with something in bold
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 1) visit(child);
      else if (child.nodeType === 3 && known(child.data)) child.data = child.data.replace(/\S[^]*\S|\S/, () => t(flat(child.data)));
    }
  };
  visit(root);
}
document.documentElement.lang = uiLanguage;
if (uiLanguage !== "en") translatePage(document.documentElement);

// The settings: a window over the page. `before` saves the work and says whether the page may be loaded again.
export function setUpSettings(button, before = () => true) {
  const dialog = document.createElement("dialog");
  dialog.id = "settings-dialog";
  dialog.setAttribute("aria-labelledby", "settings-title");
  dialog.innerHTML = `<style>
      #settings-dialog { border: 0; border-radius: 0; padding: 20px; width: min(440px, calc(100vw - 24px)); box-sizing: border-box; color: #000; background: #fff; font-family: var(--font); }
      #settings-dialog::backdrop { background: rgba(0,0,0,0.7); }
      #settings-dialog h2 { margin: 0 0 14px; font-size: 1.1rem; }
      #settings-dialog label { display: block; margin: 0 0 6px; font-size: 0.9rem; font-weight: 600; }
      #settings-dialog select { width: 100%; min-height: 44px; margin: 0; padding: 8px; font-size: 1rem; border: 1px solid #000; border-radius: 0; background: #fff; color: #000; }
      #settings-dialog p { margin: 8px 0 18px; font-size: 0.85rem; line-height: 1.5; }
      .settings-row { display: flex; gap: 8px; justify-content: flex-end; }
      #settings-dialog button { min-height: 44px; padding: 8px 18px; font-size: 0.9rem; font-weight: 600; border: 1px solid #000; border-radius: 0; background: #fff; color: #000; cursor: pointer; }
      #settings-dialog #settings-ok { background: #000; color: #fff; }
    </style><form method="dialog"><h2 id="settings-title"></h2><label for="ui-language"></label><select id="ui-language" aria-describedby="ui-language-note"></select>
    <p id="ui-language-note"></p><div class="settings-row"><button type="button" id="settings-cancel"></button><button type="submit" id="settings-ok"></button></div></form>`;
  const find = (id) => dialog.querySelector(`#${id}`), select = find("ui-language");
  find("settings-title").textContent = t("Settings");
  dialog.querySelector("label").textContent = t("Language of the menus");
  find("ui-language-note").textContent = t("This changes the menus, buttons and messages. The languages of your guides stay as they are.");
  find("settings-cancel").textContent = t("Cancel");
  find("settings-ok").textContent = t("Save");
  select.append(new Option(t("As in the browser ({0})", NAMES[ofBrowser]), ""), ...Object.entries(NAMES).map(([code, name]) => Object.assign(new Option(name, code), { lang: code })));
  document.body.append(dialog);
  dialog.onkeydown = (e) => e.stopPropagation(); // not for the player behind it
  button.onclick = () => { select.value = chosen || ""; dialog.showModal(); select.focus(); };
  find("settings-cancel").onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if ((select.value || null) === chosen) return dialog.close();
    if (!await before()) return;
    try {
      if (select.value) localStorage.setItem(KEY, select.value); else localStorage.removeItem(KEY);
      sessionStorage.setItem(CHANGED, "1");
    } catch { /* it cannot be remembered */ }
    location.reload();
  };
  try { if (sessionStorage.getItem(CHANGED)) { sessionStorage.removeItem(CHANGED); button.focus(); } } catch { /* as above */ }
}
