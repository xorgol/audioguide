// Spreadsheets (.xlsx), so that accents and columns survive Excel, Numbers, LibreOffice and Google Sheets.
import { t } from "./i18n.js?v=84d87caf";
import { cellsOf } from "./series.js?v=f77313c9";
import { zip } from "./tour.js?v=8bf5bbfd";

const xml = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const columnName = (i) => (i > 25 ? columnName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const STYLES = { plain: 0, head: 1, todo: 2, changed: 3, done: 0, none: 4 };

// `rows`: cells as { text, state }. The last column is hidden: it says where each row belongs.
export function writeSheet(name, head, rows, widths) {
  const doc = (body) => new Blob([`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`]);
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
  const lines = [head.map((text) => ({ text, state: "head" })), ...rows].map((row, r) => `<row r="${r + 1}">${row.map(({ text, state }, c) => `<c r="${columnName(c)}${r + 1}" s="${STYLES[state] ?? 0}" t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`).join("")}</row>`);
  const fill = (color) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const style = (font, fillId) => `<xf numFmtId="49" fontId="${font}" fillId="${fillId}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`;
  const files = {
    "[Content_Types].xml": `<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${xml(name.replace(/[[\]:*?/\\']/g, " ").slice(0, 31).trim() || "Texts")}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill("E4E9EE")}${fill("FFF6CC")}${fill("FFDDB8")}${fill("DDDDDD")}</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5">${style(0, 0)}${style(1, 2)}${style(0, 3)}${style(0, 4)}${style(0, 5)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${head.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${widths[i] || 50}" customWidth="1"${i === head.length - 1 ? ' hidden="1"' : ""}/>`).join("")}</cols><sheetData>${lines.join("")}</sheetData></worksheet>`,
  };
  return zip(Object.entries(files).map(([path, body]) => ({ name: path, blob: doc(body) })));
}

// The files in a zip: a function that gives the text of one, or null.
async function unzip(buffer) {
  const view = new DataView(buffer), names = new Map();
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error(t("it is damaged"));
  for (let n = view.getUint16(end + 10, true), at = view.getUint32(end + 16, true); n; n--) {
    const [size, name, extra, note] = [view.getUint32(at + 20, true), ...[28, 30, 32].map((o) => view.getUint16(at + o, true))];
    names.set(new TextDecoder().decode(new Uint8Array(buffer, at + 46, name)), { size, method: view.getUint16(at + 10, true), start: view.getUint32(at + 42, true) });
    at += 46 + name + extra + note;
  }
  return async (path) => {
    const f = names.get(path);
    if (!f) return null;
    const from = f.start + 30 + view.getUint16(f.start + 26, true) + view.getUint16(f.start + 28, true), data = new Blob([new Uint8Array(buffer, from, f.size)]);
    return new Response(f.method ? data.stream().pipeThrough(new DecompressionStream("deflate-raw")) : data).text();
  };
}

// The cells of the first sheet of a spreadsheet, or of a CSV file, as text.
export async function readSheet(file) {
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength < 4 || new DataView(buffer).getUint32(0, true) !== 0x04034b50) {
    if (new Uint8Array(buffer.slice(0, 2)).join() === "208,207") throw new Error(t("it is in the old Excel format: save it as .xlsx"));
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { text = new TextDecoder("windows-1252").decode(buffer); } // as Excel may save it
    text = text.replace(/^\uFEFF/, "");
    const count = (s) => cellsOf(text, s)[0]?.length || 0;
    return cellsOf(text, ["\t", ";", ","].sort((a, b) => count(b) - count(a))[0]);
  }
  const read = await unzip(buffer), parse = async (path) => { const text = await read(path); return text && new DOMParser().parseFromString(text, "text/xml"); };
  const all = (node, name) => [...(node?.getElementsByTagNameNS("*", name) || [])];
  const book = await parse("xl/workbook.xml"), links = await parse("xl/_rels/workbook.xml.rels");
  if (!book) throw new Error(t("it is not a spreadsheet that can be read here: save it as .xlsx or .csv"));
  const id = [...(all(book, "sheet")[0]?.attributes || [])].find((a) => a.localName === "id")?.value, target = all(links, "Relationship").find((r) => r.getAttribute("Id") === id)?.getAttribute("Target") || "worksheets/sheet1.xml";
  const words = (node) => all(node, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join(""); // without the reading aids of Japanese
  const shared = all(await parse("xl/sharedStrings.xml"), "si").map(words), sheet = await parse(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  return all(sheet, "row").map((row) => {
    const cells = [];
    all(row, "c").forEach((c, i) => {
      const letters = (c.getAttribute("r") || "").match(/^[A-Z]+/)?.[0], at = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : i;
      const type = c.getAttribute("t"), value = all(c, "v")[0]?.textContent ?? "";
      cells[at] = type === "s" ? shared[+value] ?? "" : type === "inlineStr" ? words(c) : value;
    });
    return Array.from(cells, (c) => c ?? "");
  });
}
