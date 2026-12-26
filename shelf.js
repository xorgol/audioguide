// What the pages keep in this browser: every guide by its identity, and the files (pictures, voices) that guides use.

export const LANGUAGE_NAMES = { en: 'English', it: 'Italiano', fr: 'Français', de: 'Deutsch', es: 'Español', pt: 'Português', ru: 'Русский', zh: '中文', ja: '日本語', ko: '한국어',
  nl: 'Nederlands', pl: 'Polski', uk: 'Українська', ro: 'Română', cs: 'Čeština', el: 'Ελληνικά', sv: 'Svenska', da: 'Dansk', fi: 'Suomi', hu: 'Magyar', tr: 'Türkçe' };
export const browserLanguage = () => { const code = (navigator.language || "en").toLowerCase().split("-")[0]; return LANGUAGE_NAMES[code] ? code : "en"; };
export const newGuideId = () => `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const newFileId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
export const STORED_PREFIX = "stored-file:"; // a guide names a file kept here with this and the file's identity

function store(database, name, options) {
  let opened = null;
  return (mode, action) => {
    opened ||= new Promise((resolve, reject) => {
      const req = indexedDB.open(database, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(name, options);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return opened.then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(name, mode), req = action(tx.objectStore(name));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    }));
  };
}
export const fileDbRun = store("emuse_audioguide_files", "files"); // identity -> { blob, savedAt }
export const shelfRun = store("emuse_audioguide_guides", "guides", { keyPath: "id" }); // { id, snap, title, langs, savedAt }
