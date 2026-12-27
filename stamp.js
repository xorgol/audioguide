// Browsers keep files for some minutes, and could mix a new page with an old script after an update. So every page asks for
// its scripts and its style with a stamp of their content: `./player.js?v=1a2b3c4d`. Run `npm run stamp` after changing a script.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const SCRIPTS = ['brand.css', 'ui/it.js', 'ui/fr.js', 'ui/de.js', 'ui/es.js', 'i18n.js', 'shelf.js', 'player.js', 'qr.js', 'narration.js', 'recordings.js', 'sound.js', 'media.js', 'crop.js', 'page.js', 'translate.js', 'series.js', 'tour.js', 'sheet.js']; // each after the ones it asks for itself
const PAGES = ['index.html', 'player.html', 'editor.html', 'tour.html'];

// The files whose stamps are out of date, with their right content.
function stale() {
  const stamps = {}, changed = {};
  for (const file of [...SCRIPTS, ...PAGES]) {
    const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
    const right = text.replace(/(['"])\.\/([a-z0-9/]+\.(?:js|css))(\?v=\w+)?\1/g, (all, quote, name) => (stamps[name] ? `${quote}./${name}?v=${stamps[name]}${quote}` : all));
    if (right !== text) changed[file] = right;
    if (SCRIPTS.includes(file)) stamps[file] = crypto.createHash('sha256').update(right).digest('hex').slice(0, 8);
  }
  return changed;
}

module.exports = { stale };
if (require.main === module) {
  const changed = Object.entries(stale());
  changed.forEach(([file, text]) => fs.writeFileSync(path.join(__dirname, file), text));
  console.log(changed.length ? `Stamped ${changed.map(([file]) => file).join(', ')}` : 'All stamps are up to date');
}
