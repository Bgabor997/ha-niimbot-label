const $ = (id) => document.getElementById(id);

// A forrásszöveg magyar, és egyben a <nyelv>.json fordítások kulcsa.
let lang = "hu", dict = {};
const t = (text, args = {}) => (dict[text] || text).replace(/\{(\w+)\}/g, (_, key) => args[key]);

async function loadLanguage() {
  let wanted = navigator.language;
  try { if (parent !== window) wanted = parent.document.documentElement.lang || wanted; } catch { /* idegen oldalba ágyazva nem olvasható */ }
  wanted = wanted.slice(0, 2).toLowerCase();
  if (wanted === "hu") return;
  lang = ["de", "fr", "es"].includes(wanted) ? wanted : "en";
  dict = await (await fetch(`${lang}.json`)).json();
  document.documentElement.lang = lang;
  document.title = t(document.title);
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode.data.trim();
    if (dict[text]) texts.currentNode.data = texts.currentNode.data.replace(text, () => dict[text]);
  }
  for (const attr of ["aria-label", "placeholder"])
    for (const el of document.querySelectorAll(`[${attr}]`)) el.setAttribute(attr, t(el.getAttribute(attr)));
}

const DOTS = 8; // 203 dpi = 8 pont/mm
// A fej a B1-nél a címke szélessége, a D110-nél a magassága mentén áll.
const PRINTERS = {
  B1: { direction: "top", head: 384, maxDensity: 5 },
  D110: { direction: "left", head: 96, maxDensity: 3 },
};
// count: névleges darabszám egy tekercsen. A neveket a config.yaml homebox_items listája is tartalmazza.
// flag: egy zászlófél hossza (kettő van, köztük hajtás), tail: a kábel köré tekeredő szár szélessége (termékfotó alapján becsülve).
const ROLLS = [
  { name: "B1 – 40×60", type: "B1", w: 40, h: 60, count: 125 },
  { name: "B1 – 40×20", type: "B1", w: 40, h: 20, count: 320 },
  { name: "B1 – 50×30", type: "B1", w: 50, h: 30, count: 230 }, // a fej 48 mm: a két szélén összesen 2 mm üres marad
  { name: "D110 – 40×12", type: "D110", w: 40, h: 12, count: 155 },
  { name: "D110 – kábel 74+35×12,5", type: "D110", w: 109, h: 12.5, count: 60, flag: 37, tail: 7.5 },
];
// A "Label" a legelső mentett tervek betűneve, ezért maradt.
const FONTS = [
  { family: "Label", name: "Alap (DejaVu Sans)", file: "dejavu" },
  { family: "Liberation Sans", name: "Klasszikus (Arial jellegű)", file: "arial" },
  { family: "Barlow Condensed", name: "Keskeny (Barlow Condensed)", file: "barlow" },
  { family: "Montserrat", name: "Modern (Montserrat)", file: "montserrat" },
  { family: "Liberation Serif", name: "Talpas (Times jellegű)", file: "serif" },
  { family: "Liberation Mono", name: "Írógép (Courier jellegű)", file: "mono" },
  { family: "Pacifico", name: "Díszes (Pacifico)", file: "pacifico", single: "400" },
  { family: "Lobster", name: "Díszes (Lobster)", file: "lobster", single: "400" },
  { family: "Caveat", name: "Kézírás (Caveat)", file: "caveat", single: "400 700" },
];
// single: egyetlen fájl a megadott vastagságokkal, a hiányzó félkövért és dőltet a böngésző rajzolja.
for (const f of FONTS)
  if (f.single) document.fonts.add(new FontFace(f.family, `url(${f.file}-regular.font)`, { weight: f.single }));
  else for (const weight of ["normal", "bold"])
    for (const style of ["normal", "italic"])
      document.fonts.add(new FontFace(f.family, `url(${f.file}-${(weight === "bold" ? "bold" : "") + (style === "italic" ? "italic" : "") || "regular"}.font)`, { weight, style }));
// A fabric a betöltés előtt mért betűszélességet megjegyzi, ezért rajzolás előtt mindig be kell tölteni.
const loadFont = (o) => document.fonts.load(`${o.fontStyle} ${o.fontWeight} 20px "${o.fontFamily}"`);

const EXTRA = ["qr"]; // saját mező a mentett objektumokon

fabric.FabricObject.ownDefaults.originX = "left";
fabric.FabricObject.ownDefaults.originY = "top";
fabric.FabricObject.ownDefaults.touchCornerSize = 30;
qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];

let stock = { rolls: {}, log: [], low: 0 };
let canvas, id, clip, statusTimer, zoomStep = 0, dirty = false, loading = false, size = { w: 0, h: 0 };

const roll = () => ROLLS[$("roll").value];
const status = (msg, error = false) => {
  clearTimeout(statusTimer);
  $("status").textContent = msg;
  $("status").className = error ? "error" : "";
  if (!msg.endsWith("…")) statusTimer = setTimeout(() => { $("status").textContent = ""; }, error ? 8000 : 3000); // a folyamatjelző kint marad
};

const warn = (message, warning) => status(warning ? t("{message}, de: {warning}", { message, warning }) : message, !!warning);

async function api(method, path, body) {
  const r = await fetch("api/" + path, { method, body: body && JSON.stringify(body), headers: { "Accept-Language": lang } });
  const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(data.error);
  return data;
}

// Gomb eseménykezelő: futás közben tiltva (nincs dupla nyomtatás), a hiba a státuszsorba kerül.
function on(button, fn) {
  $(button).onclick = async () => {
    $(button).disabled = true;
    try { await fn(); } catch (e) { status(e.message, true); } finally { $(button).disabled = false; }
  };
}

function resize() {
  const p = PRINTERS[roll().type];
  const px = (input) => Math.max(8, Math.floor(input.valueAsNumber || 5) * DOTS + (input.valueAsNumber % 1 ? DOTS / 2 : 0));
  size = { w: px($("w")), h: px($("h")) };
  const across = p.direction === "top" ? "w" : "h"; // a fej mentén 8-cal osztható és a fejnél nem szélesebb
  size[across] = Math.min(p.head, Math.floor(size[across] / 8) * 8);
  zoomStep = 0;
  fit();
  $("density").max = p.maxDensity;
  $("density").value = Math.min($("density").value, p.maxDensity);
  showPrinters();
}

function fit() {
  const base = Math.min(4, ($("stage").clientWidth - 32) / size.w, Math.max(140, innerHeight * 0.38) / size.h);
  const zoom = base * 1.5 ** zoomStep;
  canvas.setDimensions({ width: Math.round(size.w * zoom), height: Math.round(size.h * zoom) });
  canvas.setZoom(zoom);
  drawShape();
}

const flagRoll = () => roll().flag && $("w").valueAsNumber === roll().w && $("h").valueAsNumber === roll().h;

// A címke kivágott formája a vászon fölötti külön SVG-ben, így nem kerülhet a nyomtatásba.
function drawShape() {
  $("shape").toggleAttribute("hidden", !flagRoll());
  if (!flagRoll()) return;
  const { w, h, flag, tail } = roll(), x = 2 * flag, y = (h - tail) / 2;
  $("shape").setAttribute("viewBox", `0 0 ${w} ${h}`);
  $("cut").setAttribute("d", `M${x} 0H${w}V${y}H${x}zM${x} ${h - y}H${w}V${h}H${x}z`);
  $("outline").setAttribute("d", `M0 0H${x}V${y}H${w}V${h - y}H${x}V${h}H0z`);
  $("fold").setAttribute("d", `M${flag} 0V${h}`);
  $("zones").setAttribute("font-size", 11 / (canvas.getZoom() * DOTS)); // mindig 11 képpont
  [flag / 2, flag * 1.5, (x + w) / 2].forEach((cx, i) => {
    $("zones").children[i].setAttribute("x", cx);
    $("zones").children[i].setAttribute("y", -0.6 / canvas.getZoom());
  });
}

// Az adott ponthoz tartozó rész (zászlófél vagy szár) széle képpontban; sima címkénél a teljes szélesség.
function zone(x) {
  if (!flagRoll()) return [0, size.w];
  const edges = [0, roll().flag, 2 * roll().flag, roll().w].map((mm) => mm * DOTS);
  const i = Math.max(0, Math.min(2, edges.findIndex((e) => e > x) - 1));
  return x >= size.w ? [edges[2], edges[3]] : [edges[i], edges[i + 1]];
}

function pickRoll() {
  $("w").value = roll().w;
  $("h").value = roll().h;
  resize();
  showStockInfo();
}

function add(obj) {
  canvas.add(obj);
  canvas.setActiveObject(obj);
  canvas.requestRenderAll();
}

function qrPath(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  let d = "";
  for (let y = 0; y < q.getModuleCount(); y++)
    for (let x = 0; x < q.getModuleCount(); x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return new fabric.Path(d, { qr: text, fill: "#000", lockRotation: true });
}

// Egész képpontos modulméret, különben a QR a fekete-fehér nyomtatásban torzul.
function snapQr(o) {
  if (!o.qr) return;
  const s = Math.max(1, Math.round(Math.max(o.scaleX, o.scaleY)));
  o.set({ scaleX: s, scaleY: s, left: Math.round(o.left), top: Math.round(o.top) });
  o.setCoords();
}

// Csak az értelmes méretezőpontok, különben kis elemen ujjal nem marad hely a megfogáshoz.
function limitControls(o) {
  const frame = o instanceof fabric.Rect && !o.fill, line = o instanceof fabric.Rect && !!o.fill;
  o.setControlsVisibility({ mt: frame, mb: frame, ml: frame || line, mr: frame || line, tl: !line, tr: !line, bl: !line, br: !line, mtr: !o.qr });
}

const align = (textAlign) => ({ on: (o) => o.textAlign === textAlign, props: () => ({ textAlign }) });
const TOGGLES = {
  bold: { on: (o) => o.fontWeight === "bold", props: (on) => ({ fontWeight: on ? "normal" : "bold" }) },
  italic: { on: (o) => o.fontStyle === "italic", props: (on) => ({ fontStyle: on ? "normal" : "italic" }) },
  underline: { on: (o) => o.underline, props: (on) => ({ underline: !on }) },
  invert: { on: (o) => o.fill === "#fff", props: (on) => (on ? { fill: "#000", textBackgroundColor: "" } : { fill: "#fff", textBackgroundColor: "#000" }) },
  alignLeft: align("left"), alignCenter: align("center"), alignRight: align("right"),
};

function showProps() {
  const o = canvas.getActiveObject();
  $("props").hidden = !o;
  if (!o) return;
  const text = o instanceof fabric.IText;
  $("contentBox").hidden = !text && !o.qr;
  $("textProps").hidden = !text;
  $("content").value = text ? o.text : o.qr || "";
  if (text) {
    $("size").value = Math.round(o.fontSize * o.scaleY);
    $("font").value = o.fontFamily;
    $("lineHeight").value = Math.round(o.lineHeight * 10) / 10;
    for (const [button, { on }] of Object.entries(TOGGLES)) $(button).setAttribute("aria-pressed", on(o));
  }
}

async function editText(props) {
  const o = canvas.getActiveObject();
  if (!(o instanceof fabric.IText)) return;
  try {
    await loadFont({ fontFamily: o.fontFamily, fontWeight: o.fontWeight, fontStyle: o.fontStyle, ...props });
  } catch { return status(t("A betűtípus nem tölthető be"), true); }
  o.set(props);
  o.setCoords();
  canvas.requestRenderAll();
  dirty = true;
  showProps();
}

async function copy() {
  const o = canvas.getActiveObject();
  if (o) clip = await o.clone(EXTRA);
}

async function paste() {
  if (!clip) return;
  // Kábelcímkén az eleje a hátuljára másolódik, ugyanarra a helyre; egyébként kicsit eltolva.
  const flip = flagRoll() && clip.getCenterPoint().x < roll().flag * DOTS;
  clip.set({ left: clip.left + (flip ? roll().flag * DOTS : 10), top: clip.top + (flip ? 0 : 10) });
  const o = await clip.clone(EXTRA);
  canvas.discardActiveObject();
  if (o instanceof fabric.ActiveSelection) {
    o.canvas = canvas;
    o.forEachObject((child) => canvas.add(child));
    o.setCoords();
    canvas.setActiveObject(o);
    canvas.requestRenderAll();
  } else add(o);
}

const duplicate = async () => { await copy(); await paste(); };

function remove() {
  canvas.remove(...canvas.getActiveObjects());
  canvas.discardActiveObject();
}

function toggleMenu(open) {
  $("side").classList.toggle("open", open);
  $("menu").setAttribute("aria-expanded", $("side").classList.contains("open"));
}

// Üres részt húzva a felnagyított címke görgethető (ujjal is).
function setupPan() {
  let from = null;
  const point = (e) => e.touches?.[0] || e;
  canvas.on("mouse:down", ({ e, target }) => {
    const s = $("stage"), scrolls = s.scrollWidth > s.clientWidth || s.scrollHeight > s.clientHeight;
    canvas.selection = !scrolls;
    if (!target && scrolls) from = { x: point(e).clientX + s.scrollLeft, y: point(e).clientY + s.scrollTop };
  });
  canvas.on("mouse:move", ({ e }) => { if (from) $("stage").scrollTo(from.x - point(e).clientX, from.y - point(e).clientY); });
  canvas.on("mouse:up", () => { from = null; });
}

const currentDoc = () => ({
  name: $("name").value.trim(), roll: roll().name, w: $("w").valueAsNumber, h: $("h").valueAsNumber, canvas: canvas.toObject(EXTRA),
});

// Piszkozat: a nem mentett terv a böngészőben marad, mert a HA-ban elnavigálva a beágyazott oldal kérdés nélkül bezárul.
const DRAFT = "niimbot-draft";
let drafted = false, draftFailed = false;
function saveDraft() {
  if (loading) return;
  if (!dirty) {
    if (drafted) localStorage.removeItem(DRAFT);
    drafted = false;
    return;
  }
  const draft = JSON.stringify({ id, doc: currentDoc() });
  if (draft === localStorage.getItem(DRAFT)) return;
  try {
    localStorage.setItem(DRAFT, draft);
    drafted = true;
  } catch { // nagy képpel betelhet a böngésző tárhelye
    if (!draftFailed) status(t("A terv túl nagy az automatikus piszkozathoz, mentsd el"), true);
    draftFailed = true;
  }
}

async function restoreDraft() {
  const draft = localStorage.getItem(DRAFT);
  if (!draft) return false;
  try {
    const { id: draftId, doc } = JSON.parse(draft);
    await show(doc, draftId);
  } catch (e) {
    status(t("A piszkozat nem tölthető be: {error}", { error: e.message }), true);
    return false;
  }
  dirty = drafted = true;
  status(t("A nem mentett terved visszaállítva"));
  return true;
}

const mayLeave = () => !dirty || confirm(t("A nem mentett módosítások elvesznek. Folytatod?"));

async function show(doc, docId) {
  showView("editor");
  loading = true;
  try {
    await Promise.all(doc.canvas.objects.filter((o) => o.fontFamily).map((o) => loadFont({ fontStyle: "normal", fontWeight: "normal", ...o })));
    await canvas.loadFromJSON(doc.canvas);
    id = docId;
    $("name").value = doc.name;
    const r = ROLLS.find((known) => known.name === doc.roll) || ROLLS[0];
    const printer = known().find((p) => fitsRoll(p, r));
    if (printer && !fitsRoll(active(), r)) activate(printer.address);
    setRoll(r);
    if (doc.w) { $("w").value = doc.w; $("h").value = doc.h; resize(); }
    canvas.backgroundColor = "#fff";
    canvas.requestRenderAll();
  } finally { loading = false; }
  dirty = false;
  showProps();
  await listDesigns();
}

// crypto.randomUUID http-n nem érhető el
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const blank = () => show({ name: "", canvas: { objects: [] }, roll: ($("roll").value && ready() ? roll() : activeRoll()).name }, newId());

// A legnagyobb betűméret, amivel a szöveg szóhatáron tördelve elfér; a legkisebbnél akkor is visszaadja, ha kilóg.
function fitText(text, width, height, { max = 48, ...style } = {}) {
  const ctx = document.createElement("canvas").getContext("2d");
  for (let fontSize = max; ; fontSize -= 2) {
    ctx.font = `${style.fontWeight || "normal"} ${fontSize}px "${style.fontFamily || "Label"}"`;
    const lines = text.split("\n").map((line) => line.split(" ").reduce((all, word) => {
      const longer = `${all.at(-1)} ${word}`.trim();
      return ctx.measureText(longer).width <= width ? [...all.slice(0, -1), longer] : [...all, word];
    }, [""]).filter(Boolean).join("\n"));
    const o = new fabric.IText(lines.join("\n"), { fontFamily: "Label", fontSize, fill: "#000", ...style });
    if (fontSize <= 14 || (o.width <= width && o.height <= height)) return o;
  }
}

let icons;
const loadIcons = async () => { icons ||= await (await fetch("icons.json")).json(); };
function iconPath(name, x, y, w, h, fill) {
  const o = new fabric.Path(icons[name], { fill, fillRule: "evenodd" });
  o.scale(Math.min(w / o.width, h / o.height));
  o.set({ left: Math.round(x + (w - o.getScaledWidth()) / 2), top: Math.round(y + (h - o.getScaledHeight()) / 2) });
  return o;
}

// Díszkeret letört sarkokkal: vastag külső és vékony belső vonal.
function frame(x, w, h) {
  return [[4, 14, 3], [10, 12, 1]].map(([gap, cut, strokeWidth]) => {
    const l = x + gap, r = x + w - gap, b = h - gap;
    return new fabric.Path(`M${l + cut} ${gap}H${r - cut}L${r} ${gap + cut}V${b - cut}L${r - cut} ${b}H${l + cut}L${l} ${b - cut}V${gap + cut}z`, { fill: "", stroke: "#000", strokeWidth });
  });
}

// Egy sablon elemei a címke x-nél kezdődő, w széles részére, bármilyen méretnél: fekvőn egymás mellé, állón egymás alá.
function templateObjects(item, group, x, w, h) {
  const style = item.style || group.style, dark = style === "dark", fill = dark ? "#fff" : "#000", out = [];
  if (style === "frame") out.push(...frame(x, w, h));
  if (dark) out.push(new fabric.Path(`M${x + 4} 4H${x + w - 4}V${h - 4}H${x + 4}z`, { fill: "#000" }));
  const pad = style === "frame" ? 18 : dark ? 12 : 8, wide = w > h, gap = 10;
  let left = x + pad, top = pad, width = w - 2 * pad, height = h - 2 * pad;
  if (style === "line") {
    height -= 8;
    out.push(new fabric.Path(`M${left} ${top + height + 5}h${width}v3h${-width}z`, { fill }));
  }
  const side = wide ? Math.min(height, width * 0.28) : Math.min(width * 0.7, height * (item.icon2 ? 0.28 : 0.5));
  const icon = (name, end) => out.push(wide ? iconPath(name, end ? left + width - side : left, top, side, height, fill) : iconPath(name, left, end ? top + height - side : top, width, side, fill));
  icon(item.icon);
  if (item.icon2) icon(item.icon2, true);
  const taken = (side + gap) * (item.icon2 ? 2 : 1);
  if (wide) { left += side + gap; width -= taken; } else { top += side + gap; height -= taken; }
  const place = (text, y, room, options) => {
    const o = fitText(text, width * 0.94, room, // a kézírásos betűk kilógnak a mért szélességből
      { fill, textAlign: "center", ...options });
    o.set({ left: Math.round(left + (width - o.width) / 2), top: Math.round(y + (room - o.height) / 2) });
    out.push(o);
  };
  const dateRoom = item.date ? Math.min(height * 0.36, 40) : 0;
  place(t(item.name), top, height - dateRoom, { max: 110, fontFamily: item.font || group.font, fontWeight: TEMPLATE_WEIGHT(item.font || group.font) });
  if (item.date) place(new Date().toLocaleDateString(lang), top + height - dateRoom, dateRoom, { fontFamily: "Barlow Condensed" });
  return out;
}
const TEMPLATE_WEIGHT = (family) => FONTS.find((f) => f.family === family).single === "400" ? "normal" : "bold"; // az egyvastagságú díszes betűk eleve vastagok

async function useTemplate(item, group) {
  await show({ ...currentDoc(), name: t(item.name), canvas: { objects: [] } }, newId());
  const width = zone(0)[1];
  for (const start of flagRoll() ? [0, width] : [0]) canvas.add(...templateObjects(item, group, start, width, size.h));
  canvas.requestRenderAll();
}

async function showTemplates(only) {
  await loadIcons();
  await Promise.all(GROUPS.flatMap((g) => [g, ...g.items]).filter((x) => x.font).map((x) => loadFont({ fontStyle: "normal", fontWeight: TEMPLATE_WEIGHT(x.font), fontFamily: x.font })));
  await loadFont({ fontStyle: "normal", fontWeight: "normal", fontFamily: "Barlow Condensed" });
  const chip = (text, group) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.setAttribute("aria-pressed", group === only);
    b.onclick = () => showTemplates(group).catch((e) => status(e.message, true));
    return b;
  };
  $("groups").replaceChildren(chip(t("Mind")), ...GROUPS.map((g) => chip(t(g.name), g)));
  const width = zone(0)[1]; // kábelcímkén elég az egyik zászlófél
  const preview = new fabric.StaticCanvas(null, { width, height: size.h, backgroundColor: "#fff", enableRetinaScaling: false });
  $("cards").replaceChildren(...(only ? [only] : GROUPS).flatMap((group) => group.items.map((item) => {
    const card = document.createElement("button"), img = new Image();
    preview.remove(...preview.getObjects());
    preview.add(...templateObjects(item, group, 0, width, size.h));
    preview.renderAll();
    img.src = preview.toDataURL({ format: "png", multiplier: 1 });
    img.alt = "";
    card.append(img, t(item.name));
    card.onclick = async () => {
      try { if (mayLeave()) await useTemplate(item, group); } catch (e) { status(e.message, true); }
    };
    return card;
  })));
  await preview.dispose();
}

// Fekvő címkén a QR mellé, állón alá kerül a név és az azonosító; kábelcímkén mindkét zászlófélre.
const searchable = (text) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, ""); // ékezet nélkül is találjon

// Az összes ikon egyszer kerül a listába, a keresés csak elrejti a többit.
async function fillIcons() {
  const words = await (await fetch(`icon-words-${lang}.json`)).json();
  await loadIcons();
  $("iconList").replaceChildren(...Object.entries(words).map(([name, text]) => {
    const b = document.createElement("button");
    b.innerHTML = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
    b.title = text.split(", ")[0];
    b.setAttribute("aria-label", b.title);
    b.words = " " + searchable(text);
    b.onclick = () => {
      const [from, to] = zone(0), side = Math.min(to - from, size.h) * 0.7;
      add(iconPath(name, from + (to - from - side) / 2, (size.h - side) / 2, side, side, "#000"));
    };
    return b;
  }));
}

function searchIcons() {
  const wanted = searchable($("iconQuery").value).split(/\s+/).filter(Boolean);
  let found = 0;
  for (const b of $("iconList").children) {
    b.hidden = !wanted.every((word) => b.words.includes(" " + word)); // szó elejére illeszkedik
    found += !b.hidden;
  }
  if (!found) status(t("Nincs ilyen ikon"));
}

async function homeboxLabel(item) {
  await blank();
  $("name").value = item.name;
  const width = zone(0)[1], wide = width > size.h, side = wide ? size.h : Math.min(width, size.h * 0.6);
  for (const start of flagRoll() ? [0, width] : [0]) {
    const q = qrPath(item.link);
    q.scale(Math.max(1, Math.floor((side - 16) / q.width)));
    const qr = Math.round(q.getScaledWidth()), x = wide ? qr + 20 : 8, y = wide ? 8 : qr + 20;
    q.set({ left: start + (wide ? 8 : Math.round((width - qr) / 2)), top: wide ? Math.round((size.h - qr) / 2) : 8 });
    const text = fitText(`${item.name}\n${item.asset}`.trim(), width - x - 8, size.h - y - 8);
    text.set({ left: start + x, top: wide ? Math.max(0, Math.round((size.h - text.height) / 2)) : y });
    canvas.add(q, text);
  }
  canvas.requestRenderAll();
}

async function searchHomebox() {
  const query = $("homeboxQuery").value.trim();
  const items = query ? await api("GET", "homebox?q=" + encodeURIComponent(query)) : [];
  if (query !== $("homeboxQuery").value.trim()) return; // közben tovább gépelt
  showItems(items);
  if (query && !items.length) status(t("Nincs találat a Homeboxban"));
}

const picks = (only = "") => [...$("homeboxItems").querySelectorAll("input" + only)];
function showPicks() {
  const count = picks(":checked").length;
  $("batch").hidden = !picks().length;
  $("pickAll").checked = count > 0 && count === picks().length;
  $("printBatch").textContent = t("Kijelöltek nyomtatása ({count})", { count });
}

function showItems(items) {
  $("homeboxItems").replaceChildren(...items.map((item) => {
    const li = document.createElement("li"), open = document.createElement("button"), place = document.createElement("small"), pick = document.createElement("input");
    pick.type = "checkbox";
    pick.item = item;
    pick.setAttribute("aria-label", t("{name} kijelölése", item));
    pick.onchange = showPicks;
    open.className = "open";
    place.textContent = [item.asset, item.place].filter(Boolean).join(" · ");
    open.append(item.name, place);
    open.onclick = async () => {
      try { if (mayLeave()) { await homeboxLabel(item); toggleMenu(false); } } catch (e) { status(e.message, true); }
    };
    li.append(pick, open);
    if (item.location) {
      const inside = document.createElement("button");
      inside.textContent = t("Tartalma");
      inside.onclick = async () => {
        try {
          const content = await api("GET", "homebox?place=" + item.id);
          if (content.length) showItems(content);
          else status(t("Ez a hely üres"));
        } catch (e) { status(e.message, true); }
      };
      li.append(inside);
    }
    return li;
  }));
  showPicks();
}

// A kijelölt tételek címkéi egymás után, egyesével; hiba után a még ki nem nyomtatottak maradnak kijelölve.
async function printBatch() {
  const boxes = picks(":checked"), count = boxes.length;
  if (!count) return status(t("Előbb jelölj ki tételeket"), true);
  if (!ready()) return status(printerHint(), true);
  if (!$("density").reportValidity() || !mayLeave()) return;
  if (!confirm(t("{count} címke nyomtatása erre: {type}. Mehet?", { count, type: t(roll().name) }))) return;
  toggleMenu(false);
  document.body.inert = true; // nyomtatás közben a vászon nem szerkeszthető
  let done = 0, warning;
  try {
    for (const box of boxes) {
      status(t("Nyomtatás: {n}/{count}…", { n: done + 1, count }));
      await homeboxLabel(box.item);
      warning = (await printLabel(1)).warning || warning;
      box.checked = false;
      done++;
    }
    await blank();
  } catch (e) {
    throw new Error(t("{done}/{count} címke kész, utána hiba: {error}", { done, count, error: e.message }));
  } finally {
    document.body.inert = false;
    showPicks();
    await loadStock().catch(() => {});
  }
  warn(t("{count} címke kinyomtatva", { count }), warning);
}

async function listDesigns() {
  const items = (await api("GET", "designs")).map((d) => {
    const li = document.createElement("li"), open = document.createElement("button"), del = document.createElement("button");
    open.className = "open";
    open.textContent = d.name;
    if (d.id === id) open.setAttribute("aria-current", "true");
    open.onclick = async () => {
      try { if (mayLeave()) { await show(await api("GET", "designs/" + d.id), d.id); toggleMenu(false); } } catch (e) { status(e.message, true); }
    };
    del.textContent = "✕";
    del.setAttribute("aria-label", t("{name} törlése", d));
    del.onclick = async () => {
      if (!confirm(t("Törlöd: {name}?", d))) return;
      try { await api("DELETE", "designs/" + d.id); await listDesigns(); } catch (e) { status(e.message, true); }
    };
    li.append(open, del);
    return li;
  });
  $("designs").replaceChildren(...items);
}

// Nyomtatók: böngészőnként megmaradnak, hogy ne kelljen mindig keresni. Az első az aktív, a roll a hozzá utoljára használt típus.
const known = () => JSON.parse(localStorage.getItem("niimbot-printers") || "[]");
const savePrinters = (list) => localStorage.setItem("niimbot-printers", JSON.stringify(list));
const active = () => known()[0];
const activate = (address) => savePrinters(known().sort((a, b) => (b.address === address) - (a.address === address)));
const fitsRoll = (p, r = roll()) => p.name.toUpperCase().startsWith(r.type);
const printerHint = () => active() ? t("Ehhez a címketípushoz {type} nyomtató kell. Válassz másik típust, vagy keress újra.", roll()) : t("Előbb keress nyomtatót");
const ready = () => active() && fitsRoll(active());
const activeRoll = () => {
  const fits = ROLLS.filter((r) => !active() || fitsRoll(active(), r));
  return fits.find((r) => r.name === active()?.roll) || fits[0];
};

function rememberRoll(name) {
  const [first, ...rest] = known();
  if (first && ROLLS.some((r) => r.name === name && fitsRoll(first, r))) savePrinters([{ ...first, roll: name }, ...rest]);
}

function showPrinters() {
  const list = known();
  $("printer").replaceChildren(...list.map((p) => new Option(`${p.name} (${p.address})`, p.address)));
  if (!list.length) $("printer").append(new Option(t("Nincs nyomtató"), ""));
  showRolls(roll());
}

// Csak az aktív nyomtatóhoz illő típusok; a megnyitott terv idegen típusa is látszik, amíg mást nem választanak.
function showRolls(current) {
  $("roll").replaceChildren(...ROLLS.filter((r) => r === current || !active() || fitsRoll(active(), r)).map((r) => new Option(t(r.name), ROLLS.indexOf(r))));
  $("roll").value = ROLLS.indexOf(current);
}

function setRoll(r) {
  showRolls(r);
  pickRoll();
}

// Az RFID alapján azonosított tekercs típusa lesz a kiválasztott.
function useIdentified(name) {
  rememberRoll(name);
  if (roll().name === name || activeRoll().name !== name) return;
  setRoll(activeRoll());
  if (canvas.getObjects().length) dirty = true;
}

const summary = (type) => {
  const rolls = Object.values(stock.rolls).filter((r) => r.type === type && r.left > 0), left = rolls.reduce((n, r) => n + r.left, 0);
  return { left, text: t(left < stock.low ? "{left} címke, {rolls} tekercs – fogy!" : "{left} címke, {rolls} tekercs", { left, rolls: rolls.length }) };
};

function showStockInfo() {
  const known = Object.values(stock.rolls).some((r) => r.type === roll().name), { left, text } = summary(roll().name);
  $("stockInfo").textContent = known ? t("Készleten: {text}", { text }) : t("Ebből a típusból még nincs tekercs a készletben.");
  $("stockInfo").classList.toggle("danger", known && left < stock.low);
}

const cell = (...content) => { const td = document.createElement("td"); td.append(...content); return td; };
const row = (...cells) => { const tr = document.createElement("tr"); tr.append(...cells); return tr; };

function numberInput(value, max, label) {
  const i = document.createElement("input");
  Object.assign(i, { type: "number", inputMode: "numeric", min: 0, max, value });
  i.setAttribute("aria-label", label);
  return i;
}

function showStock() {
  showStockInfo();
  const rolls = Object.entries(stock.rolls).sort(([, a], [, b]) => a.type.localeCompare(b.type) || a.left - b.left);
  $("totals").replaceChildren(...[...new Set(rolls.map(([, r]) => r.type))].map((type) => {
    const li = document.createElement("li"), { left, text } = summary(type);
    li.textContent = `${t(type)}: ${text}`;
    li.classList.toggle("danger", left < stock.low);
    return li;
  }));
  $("rolls").replaceChildren(...rolls.map(([rollId, r]) => {
    const type = document.createElement("select"), left = numberInput(r.left, r.total, t("Maradék")), total = numberInput(r.total, 10000, t("Összes")), del = document.createElement("button");
    type.setAttribute("aria-label", t("Típus"));
    type.append(...[...new Set([...ROLLS.map((known) => known.name), r.type])].map((name) => new Option(t(name), name)));
    type.value = r.type;
    const save = (key, value) => changeStock("PUT", rollId, { [key]: value });
    type.onchange = () => save("type", type.value);
    left.onchange = () => save("left", left.valueAsNumber);
    total.onchange = () => save("total", total.valueAsNumber);
    del.textContent = "✕";
    del.className = "icon";
    del.setAttribute("aria-label", t("Tekercs törlése"));
    del.onclick = () => { if (confirm(t("Törlöd ezt a tekercset: {type}, {left} db?", { type: t(r.type), left: r.left }))) changeStock("DELETE", rollId); };
    return row(cell(type), cell(left), cell(total), cell(r.uuid ? t("azonosítva") : t("még nem volt a nyomtatóban")), cell(del));
  }));
  $("log").replaceChildren(...stock.log.map((l) => row(cell(new Date(l.time).toLocaleString(lang)), cell(l.design || t("(névtelen)")), cell(l.copies), cell(t(l.type)))));
}

async function loadStock() {
  stock = await api("GET", "stock");
  $("homebox").hidden = !stock.homebox;
  showStock();
}

async function changeStock(method, rollId, body) {
  try {
    stock = await api(method, "stock/" + rollId, body);
    warn(t("Elmentve"), stock.warning);
  } catch (e) { status(e.message, true); }
  showStock(); // hibánál a mentett értékek kerülnek vissza
}

function showView(view) {
  for (const name of ["editor", "stock", "templates"]) $(name).hidden = name !== view;
  for (const name of ["stock", "templates"]) $(name + "Button").setAttribute("aria-pressed", name === view);
  if (view === "editor" && size.w) fit(); // rejtve nem volt mérhető szélessége
}

const rollArgs = () => ({ address: $("printer").value, roll: roll().name, count: roll().count });

function png() {
  canvas.setDimensions({ width: size.w, height: size.h }); // 1:1-ben, hogy a kép mérete pontosan a nyomtatási méret legyen
  canvas.setZoom(1);
  try {
    return canvas.toDataURL({ format: "png", multiplier: 1, enableRetinaScaling: false }).split(",")[1];
  } finally { fit(); }
}

async function printLabel(copies) {
  const r = await api("POST", "print", {
    ...rollArgs(), design: $("name").value.trim(), image: png(), copies,
    density: $("density").valueAsNumber, direction: PRINTERS[roll().type].direction,
  });
  if (r.roll) useIdentified(r.roll.type);
  return r;
}

async function init() {
  await loadLanguage();
  await document.fonts.load("20px Label");
  canvas = new fabric.Canvas("canvas", { backgroundColor: "#fff" });
  canvas.wrapperEl.append($("shape"));
  $("font").append(...FONTS.map((f) => new Option(t(f.name), f.family)));
  $("newType").append(...ROLLS.map((r) => new Option(t(r.name), r.name)));

  for (const e of ["selection:created", "selection:updated", "selection:cleared", "text:changed"]) canvas.on(e, showProps);
  for (const e of ["object:added", "object:removed", "object:modified", "text:changed"]) canvas.on(e, () => { if (!loading) dirty = true; });
  canvas.on("object:added", ({ target }) => limitControls(target));
  canvas.on("object:modified", ({ target }) => { snapQr(target); showProps(); });

  $("roll").onchange = () => { rememberRoll(roll().name); pickRoll(); dirty = true; };
  $("printer").onchange = () => {
    activate($("printer").value);
    if (ready()) return showPrinters();
    setRoll(activeRoll());
    if (canvas.getObjects().length) dirty = true;
  };
  $("w").onchange = $("h").onchange = () => { resize(); dirty = true; };
  $("name").oninput = () => { dirty = true; };
  $("size").onchange = () => { if ($("size").valueAsNumber >= 8) editText({ fontSize: $("size").valueAsNumber, scaleX: 1, scaleY: 1 }); };
  $("lineHeight").onchange = () => { if ($("lineHeight").valueAsNumber >= 0.7) editText({ lineHeight: $("lineHeight").valueAsNumber }); };
  $("font").onchange = () => editText({ fontFamily: $("font").value });
  for (const [button, { on: isOn, props }] of Object.entries(TOGGLES)) on(button, () => editText(props(isOn(canvas.getActiveObject()))));
  $("content").oninput = () => editText({ text: $("content").value });
  $("content").onchange = () => {
    const o = canvas.getActiveObject();
    if (!o?.qr || !$("content").value) return;
    try {
      const q = qrPath($("content").value);
      q.set({ left: o.left, top: o.top, scaleX: o.scaleX, scaleY: o.scaleY });
      canvas.remove(o);
      add(q);
    } catch (e) { status(t("QR-kód hiba: {error}", { error: e.message || e }), true); }
  };

  on("new", async () => { if (mayLeave()) { await blank(); toggleMenu(false); } });
  $("pickAll").onchange = () => { for (const box of picks()) box.checked = $("pickAll").checked; showPicks(); };
  on("printBatch", printBatch);
  let typing;
  $("homeboxQuery").oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => searchHomebox().catch((e) => status(e.message, true)), 400);
  };
  $("menu").onclick = () => toggleMenu();
  $("zoomIn").onclick = () => { zoomStep = Math.min(5, zoomStep + 1); fit(); };
  $("zoomOut").onclick = () => { zoomStep = Math.max(0, zoomStep - 1); fit(); };
  let width = innerWidth; // csak szélességváltásra: a mobil billentyűzet a magasságot változtatja
  addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; if (!$("editor").hidden) fit(); } });
  setupPan();
  on("text", () => add(new fabric.IText(t("Szöveg"), { left: 8, top: 8, fontFamily: "Label", fontSize: 32, fill: "#000" })));
  on("qr", () => {
    const q = qrPath("https://");
    q.scale(Math.max(1, Math.floor((Math.min(size.w, size.h) - 16) / q.width)));
    q.set({ left: 8, top: 8 });
    add(q);
    $("content").focus();
  });
  on("rect", () => add(new fabric.Rect({ left: 4, top: 4, width: zone(0)[1] - 12, height: size.h - 12, fill: "", stroke: "#000", strokeWidth: 3, strokeUniform: true })));
  on("line", () => add(new fabric.Rect({ left: 8, top: Math.round(size.h / 2), width: zone(0)[1] - 16, height: 3, fill: "#000" })));
  on("image", () => $("file").click());
  on("icon", async () => {
    if (!$("iconList").children.length) await fillIcons();
    $("icons").hidden = !$("icons").hidden;
    $("icon").setAttribute("aria-pressed", !$("icons").hidden);
  });
  $("iconQuery").oninput = searchIcons;
  $("file").onchange = () => {
    const file = $("file").files[0];
    $("file").value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const img = await fabric.FabricImage.fromURL(reader.result);
        img.scale(Math.min(1, size.w / img.width, size.h / img.height));
        add(img);
      } catch { status(t("A kép nem olvasható"), true); }
    };
    reader.readAsDataURL(file);
  };
  on("center", () => {
    const o = canvas.getActiveObject(), [from, to] = zone(o.getCenterPoint().x), c = new fabric.Point((from + to) / 2, size.h / 2);
    o.setPositionByOrigin(c, "center", "center");
    snapQr(o);
    o.setCoords();
    canvas.requestRenderAll();
    dirty = true;
  });
  on("duplicate", duplicate);
  on("front", () => { canvas.bringObjectToFront(canvas.getActiveObject()); dirty = true; });
  on("remove", remove);
  addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select") || canvas.getActiveObject()?.isEditing) return;
    if (["Delete", "Backspace"].includes(e.key)) return remove();
    const action = (e.ctrlKey || e.metaKey) && { c: copy, v: paste, d: duplicate }[e.key.toLowerCase()];
    if (!action || (action !== paste && !canvas.getActiveObject())) return;
    e.preventDefault();
    action().catch((err) => status(err.message, true));
  });
  addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });

  on("save", async () => {
    if (!$("name").value.trim()) return status(t("Adj nevet a címkének"), true);
    canvas.discardActiveObject(); // csoportos kijelölésben az objektumok koordinátái relatívak
    await api("PUT", "designs/" + id, currentDoc());
    dirty = false;
    await listDesigns();
    status(t("Elmentve"));
  });
  on("scan", async () => {
    status(t("Keresés (kb. 6 mp)…"));
    const { devices } = await api("POST", "scan");
    // A név néha nem érkezik meg ("unknown"); a már ismert nyomtató a címéről is felismerhető.
    const found = devices.map((d) => /^(B1|D110)/i.test(d.name || "") ? d : known().find((k) => k.address === d.address)).filter(Boolean);
    const isFound = (p) => found.some((f) => f.address === p.address);
    const all = [...known(), ...found.filter((f) => !known().some((k) => k.address === f.address))];
    savePrinters([...all.filter(isFound), ...all.filter((p) => !isFound(p))]); // az aktív csak akkor változik, ha most nem látszik
    if (active() && !ready() && !canvas.getObjects().length) setRoll(activeRoll());
    else showPrinters();
    if (!found.length) return status(t("Nem találtam B1 vagy D110 nyomtatót. Be van kapcsolva?"), true);
    const names = t("Talált nyomtatók: {names}", { names: found.map((f) => f.name).join(", ") });
    status(ready() ? names : `${names}. ${printerHint()}`, !ready());
  });
  on("stockButton", async () => {
    toggleMenu(false);
    showView($("stock").hidden ? "stock" : "editor");
    await loadStock();
  });
  on("templatesButton", async () => {
    toggleMenu(false);
    showView($("templates").hidden ? "templates" : "editor");
    if (!$("templates").hidden) await showTemplates();
  });
  on("addRoll", () => {
    const { count } = ROLLS.find((r) => r.name === $("newType").value);
    return changeStock("PUT", newId(), { type: $("newType").value, total: count, left: count });
  });
  on("readRoll", async () => {
    if (!ready()) return status(printerHint(), true);
    status(t("Tekercs beolvasása…"));
    const r = await api("POST", "stock/read", rollArgs());
    useIdentified(r.roll.type);
    await loadStock();
    warn(t("{type}: {left} címke maradt", { type: t(r.roll.type), left: r.roll.left }), r.warning);
  });
  on("print", async () => {
    if (!ready()) return status(printerHint(), true);
    if (!$("copies").reportValidity() || !$("density").reportValidity()) return;
    status(t("Nyomtatás…"));
    const r = await printLabel($("copies").valueAsNumber);
    await loadStock().catch(() => {}); // a címke kész, a készletnézet hibája ne látsszon nyomtatási hibának
    warn(r.roll ? t("Kinyomtatva, a tekercsen {left} címke maradt", { left: r.roll.left }) : t("Kinyomtatva"), r.warning);
  });

  if (!(await restoreDraft())) await blank();
  setInterval(saveDraft, 2000);
  addEventListener("pagehide", saveDraft);
  document.addEventListener("visibilitychange", saveDraft);
  await loadStock();
}
init().catch((e) => status(e.message, true));
