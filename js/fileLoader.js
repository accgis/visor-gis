// Carga de ficheros locales: CSV, GeoJSON, KML, KMZ y GPX. Todo se procesa en el navegador.
// KML/KMZ/GPX se convierten a GeoJSON con toGeoJSON y JSZip, cargados como módulos ES solo al usarlos
// (no se pueden cargar con <script> normal: chocan con el cargador AMD del SDK de Esri).
// De los KML/KMZ se leen además los estilos (colores, grosores, iconos) para dibujarlos igual que en origen.
import { registerLayer } from "./layers.js";
import { askCsv } from "./csvDialog.js";
import { saveLayer, deleteLayer, listLayers } from "./storage.js";

const GROUPS = {
  points: { types: ["Point", "MultiPoint"], label: "puntos" },
  lines: { types: ["LineString", "MultiLineString"], label: "líneas" },
  polygons: { types: ["Polygon", "MultiPolygon"], label: "polígonos" }
};
const getToGeoJSON = () => import("https://cdn.jsdelivr.net/npm/@tmcw/togeojson@5.8.1/+esm");
const getJSZip = async () => (await import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm")).default;
const parseXml = text => new DOMParser().parseFromString(text, "text/xml");
const blobUrl = (data, type) => URL.createObjectURL(new Blob([data], { type }));
const esc = v => String(v).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function loadFiles(files, ctx) {
  for (const file of files) {
    try { await loadFile(file, ctx); }
    catch (e) { console.error(e); alert(`No se pudo cargar "${file.name}": ${e.message}`); }
  }
}

async function loadFile(file, ctx) {
  const ext = file.name.split(".").pop().toLowerCase();
  const name = file.name.replace(/\.[^.]+$/, "");
  let geojson, styles = null;
  if (ext === "tif" || ext === "tiff") return (await import("./dtmLoader.js")).loadDtm(file, ctx); // modelo digital del terreno (GeoTIFF)
  if (ext === "csv" || ext === "txt") return addCsv(await file.text(), name, ctx);
  if (ext === "geojson" || ext === "json") geojson = JSON.parse(await file.text());
  else if (ext === "gpx") geojson = (await getToGeoJSON()).gpx(parseXml(await file.text()));
  else if (ext === "kml") ({ geojson, styles } = await convertKml(await file.text(), {}));
  else if (ext === "kmz") {
    const zip = await (await getJSZip()).loadAsync(file);
    const entry = Object.values(zip.files).find(f => f.name.toLowerCase().endsWith(".kml"));
    if (!entry) throw new Error("El KMZ no contiene ningún KML");
    ({ geojson, styles } = await convertKml(await entry.async("string"), await zipImages(zip)));
  } else throw new Error(`Formato .${ext} no soportado`);
  await addGeoJSON(geojson, name, ctx, styles);
}

/* ---------- KML: lectura de estilos ---------- */
const child = (el, tag) => [...el.children].find(c => c.localName === tag);
const text = (el, tag) => el && child(el, tag)?.textContent.trim();

// KML guarda el color como aabbggrr -> [r, g, b, a]
function kmlColor(c) {
  if (!c || c.length !== 8) return undefined;
  const n = h => parseInt(h, 16);
  return [n(c.slice(6, 8)), n(c.slice(4, 6)), n(c.slice(2, 4)), +(n(c.slice(0, 2)) / 255).toFixed(2)];
}

function resolveHref(href, images) {
  if (!href) return undefined;
  if (/^data:/.test(href)) return href;
  if (/^https?:\/\//.test(href)) return href.replace(/^http:\/\//, "https://");
  const key = decodeURIComponent(href).replace(/^\.\//, "");
  return images[key] || images[key.split("/").pop()]; // icono dentro del KMZ
}

function parseStyle(el, images) {
  const s = {};
  const ls = child(el, "LineStyle"), ps = child(el, "PolyStyle"), is = child(el, "IconStyle");
  if (ls) s.line = { color: kmlColor(text(ls, "color")), width: parseFloat(text(ls, "width")) || 1 };
  if (ps) s.poly = { color: kmlColor(text(ps, "color")), fill: text(ps, "fill") !== "0", outline: text(ps, "outline") !== "0" };
  if (is) {
    const href = text(child(is, "Icon"), "href");
    s.icon = { href: resolveHref(href, images), scale: parseFloat(text(is, "scale")) || 1, color: kmlColor(text(is, "color")) };
  }
  return s;
}

async function convertKml(kmlText, images) {
  const doc = parseXml(kmlText);
  // estilos compartidos (<Style id>) y <StyleMap> (se usa el estado "normal")
  const shared = {}, maps = {};
  for (const el of doc.getElementsByTagName("Style")) {
    const id = el.getAttribute("id");
    if (id && el.parentNode.localName !== "Placemark") shared[id] = parseStyle(el, images);
  }
  for (const sm of doc.getElementsByTagName("StyleMap")) {
    const pair = [...sm.children].find(p => p.localName === "Pair" && text(p, "key") === "normal");
    const url = text(pair, "styleUrl");
    if (sm.getAttribute("id") && url) maps[sm.getAttribute("id")] = url.replace(/^.*#/, "");
  }
  for (const id in maps) shared[id] = shared[maps[id]];

  // Etiquetamos cada Placemark con su estilo (campo __style) para recuperarlo tras la conversión
  const table = {}, ids = {};
  for (const pm of doc.getElementsByTagName("Placemark")) {
    const inline = child(pm, "Style");
    const url = text(pm, "styleUrl");
    const style = inline ? parseStyle(inline, images) : url && shared[url.replace(/^.*#/, "")];
    let id = "none";
    if (style && Object.keys(style).length) {
      const key = JSON.stringify(style);
      id = ids[key] ||= "s" + Object.keys(ids).length;
      table[id] = style;
    }
    let ed = child(pm, "ExtendedData");
    if (!ed) { ed = doc.createElementNS(pm.namespaceURI, "ExtendedData"); pm.appendChild(ed); }
    const d = doc.createElementNS(pm.namespaceURI, "Data");
    d.setAttribute("name", "__style");
    const v = doc.createElementNS(pm.namespaceURI, "value");
    v.textContent = id;
    d.appendChild(v); ed.appendChild(d);
  }
  return { geojson: (await getToGeoJSON()).kml(doc), styles: table };
}

async function zipImages(zip) {
  const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp" };
  const out = {};
  for (const entry of Object.values(zip.files)) {
    const type = !entry.dir && mime[entry.name.split(".").pop().toLowerCase()];
    if (!type) continue;
    const url = blobUrl(await entry.async("arraybuffer"), type);
    out[entry.name] = url;
    out[entry.name.split("/").pop()] = url;
  }
  return out;
}

/* ---------- Símbolos ---------- */
function symbolFor(group, s = {}) {
  const blue = [51, 136, 255, 1];
  if (group === "points") {
    if (s.icon?.href) { const size = Math.round(24 * (s.icon.scale || 1)); return { type: "picture-marker", url: s.icon.href, width: size, height: size }; }
    return { type: "simple-marker", color: s.icon?.color || blue, size: 8, outline: { color: [255, 255, 255, 1], width: 1 } };
  }
  const lineColor = s.line?.color || blue;
  const width = s.line ? Math.max(1, s.line.width) : 2;
  if (group === "lines") return { type: "simple-line", color: lineColor, width };
  const fill = s.poly ? (s.poly.fill ? s.poly.color || [51, 136, 255, 0.4] : [0, 0, 0, 0]) : [51, 136, 255, 0.4];
  const outline = s.poly?.outline === false ? { color: [0, 0, 0, 0], width: 0 } : { color: lineColor, width };
  return { type: "simple-fill", color: fill, outline };
}

function rendererFor(group, styles) {
  return {
    type: "unique-value", field: "__style",
    defaultSymbol: symbolFor(group),
    uniqueValueInfos: Object.entries(styles).map(([value, s]) => ({ value, symbol: symbolFor(group, s) }))
  };
}

// Ventana emergente: nombre como título, descripción (HTML) y resto de atributos en tabla
const HIDDEN = /^(__.*|OBJECTID|FID|name|description|styleUrl|styleHash|styleMapHash|coordinateProperties|visibility|open|stroke.*|fill.*|icon.*|marker.*|label.*)$/i;
const popupFor = title => ({
  title: f => f.graphic.attributes.name || title,
  content: f => {
    const a = f.graphic.attributes;
    const rows = Object.entries(a).filter(([k, v]) => v !== null && v !== "" && !HIDDEN.test(k))
      .map(([k, v]) => `<tr><th style="text-align:left;padding-right:8px">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");
    return (a.description ? `<div>${a.description}</div>` : "") + (rows ? `<table>${rows}</table>` : "");
  }
});

/* ---------- Añadir capas ---------- */
async function addGeoJSON(geojson, name, ctx, styles) {
  const [GeoJSONLayer] = await $arcgis.import(["@arcgis/core/layers/GeoJSONLayer.js"]);
  const all = geojson.type === "FeatureCollection" ? geojson.features
    : geojson.type === "Feature" ? [geojson] : [{ type: "Feature", properties: {}, geometry: geojson }];
  // Una capa solo admite un tipo de geometría: separamos puntos, líneas y polígonos
  const groups = {};
  for (const f of all) {
    const key = Object.keys(GROUPS).find(k => GROUPS[k].types.includes(f.geometry?.type));
    if (!key) continue;
    for (const p in f.properties ||= {}) if (f.properties[p] && typeof f.properties[p] === "object") f.properties[p] = JSON.stringify(f.properties[p]);
    f.properties.__style ||= "none";
    (groups[key] ||= []).push(f);
  }
  const keys = Object.keys(groups);
  if (!keys.length) throw new Error("No contiene geometrías compatibles");
  for (const k of keys) {
    const url = blobUrl(JSON.stringify({ type: "FeatureCollection", features: groups[k] }), "application/json");
    const title = keys.length > 1 ? `${name} (${GROUPS[k].label})` : name;
    const layer = new GeoJSONLayer({ url, title, popupTemplate: popupFor(title) });
    if (styles && Object.keys(styles).length) layer.renderer = rendererFor(k, styles);
    addToViewer(layer, ctx);
  }
}

async function addCsv(csvText, name, ctx) {
  const opts = await askCsv(csvText.replace(/^\uFEFF/, ""), name);
  if (!opts) return; // cancelado
  const { header, rows, xi, yi, zi, wkid } = opts;
  const [GeoJSONLayer, projection, Point, SpatialReference] = await $arcgis.import([
    "@arcgis/core/layers/GeoJSONLayer.js", "@arcgis/core/geometry/projection.js",
    "@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/SpatialReference.js"
  ]);
  const num = v => {
    const t = String(v ?? "").trim().replace(/\s/g, "");
    return t === "" ? NaN : Number(t.includes(",") && !t.includes(".") ? t.replace(",", ".") : t); // acepta coma decimal
  };
  const value = v => { const t = String(v ?? "").trim(); return t === "" ? null : /^-?(0|[1-9]\d*)(\.\d+)?$/.test(t) ? Number(t) : t; };

  let pts = [], skipped = 0;
  for (const r of rows.slice(1)) {
    const x = num(r[xi]), y = num(r[yi]), z = zi >= 0 ? num(r[zi]) : NaN;
    if (!isFinite(x) || !isFinite(y)) { skipped++; continue; }
    pts.push({ x, y, z: isFinite(z) ? z : undefined, row: r });
  }
  if (wkid !== 4326) { // reproyección a WGS84 en el navegador
    await projection.load();
    const out = projection.project(pts.map(p => new Point({ x: p.x, y: p.y, z: p.z, spatialReference: { wkid } })), new SpatialReference({ wkid: 4326 }));
    pts = pts.map((p, i) => (out[i] ? { ...p, x: out[i].x, y: out[i].y } : null)).filter(Boolean);
  }
  const features = [];
  for (const p of pts) {
    if (Math.abs(p.x) > 180 || Math.abs(p.y) > 90) { skipped++; continue; }
    const props = {};
    header.forEach((h, i) => (props[h] = value(p.row[i])));
    features.push({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: p.z === undefined ? [p.x, p.y] : [p.x, p.y, p.z] } });
  }
  if (!features.length) throw new Error("Ninguna fila tiene coordenadas válidas. Revisa las columnas elegidas y el sistema de coordenadas.");
  if (skipped) alert(`Se han ignorado ${skipped} fila(s) sin coordenadas válidas.`);

  const geojson = { type: "FeatureCollection", features };
  const hasZ = features.some(f => f.geometry.coordinates.length === 3);
  const id = `csv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await addCsvLayer({ id, title: name, geojson, hasZ }, ctx);
}

// Crea la capa de un CSV ya convertido (también se usa al recuperar capas guardadas)
async function addCsvLayer(record, ctx, options) {
  const [GeoJSONLayer] = await $arcgis.import(["@arcgis/core/layers/GeoJSONLayer.js"]);
  const url = blobUrl(JSON.stringify(record.geojson), "application/json");
  const layer = new GeoJSONLayer({ url, title: record.title, ...(record.hasZ && { elevationInfo: { mode: "absolute-height" } }) });
  return addToViewer(layer, ctx, { record, ...options });
}

// Recupera al arrancar las capas que el usuario guardó en este navegador
export async function restoreSavedLayers(ctx) {
  try {
    const present = new Set([...ctx.entries.values()].map(e => e.meta?.csvId)); // ya recuperadas con la configuración
    for (const rec of await listLayers()) if (!present.has(rec.id)) await addCsvLayer(rec, ctx, { saved: true, zoom: false });
  } catch (e) { console.warn("No se pudo leer el almacenamiento local", e); }
}

function addToViewer(layer, ctx, { record, saved = false, zoom = true } = {}) {
  let isSaved = saved;
  ctx.map.add(layer);
  ctx.layers.push(layer);
  const entry = registerLayer(layer, {
    ctx, removable: true, meta: record && { csvId: record.id },
    // al quitar la capa, se borra también la copia guardada
    onRemove: () => { if (record) deleteLayer(record.id).catch(() => {}); },
    ...(record && {
      saved,
      onSave: async wasSaved => {
        try {
          if (wasSaved) { await deleteLayer(record.id); isSaved = false; return false; }
          await saveLayer({ ...record, savedAt: Date.now() });
          isSaved = true;
          return true;
        } catch (e) { alert("No se pudo guardar en este navegador: " + e.message); return wasSaved; }
      },
      onRename: t => { record.title = t; if (isSaved) saveLayer({ ...record, savedAt: Date.now() }).catch(() => {}); },
      onDuplicate: () => addCsvLayer({ ...structuredClone(record), id: `csv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, title: `${record.title} (copia)` }, ctx, { zoom: false })
    })
  });
  layer.when(() => {
    if (!layer.popupTemplate) layer.popupTemplate = layer.createPopupTemplate();
    if (zoom) ctx.view().goTo(layer.fullExtent).catch(() => {});
  }).catch(e => {
    alert(`No se pudo leer "${layer.title}": ${e.message}`);
    entry.li.querySelector(".remove").click();
  });
  return layer;
}

// Recupera una capa de fichero guardada en la configuración (CSV, KML/KMZ o GeoJSON)
export async function restoreFileLayer(item, ctx, legacyIds = new Set()) {
  const s = item.source;
  if (s.csvId) return addCsvLayer({ id: s.csvId, title: item.title, geojson: s.data, hasZ: s.hasZ }, ctx, { saved: legacyIds.has(s.csvId), zoom: false });
  const [GeoJSONLayer, rendererUtils] = await $arcgis.import(["@arcgis/core/layers/GeoJSONLayer.js", "@arcgis/core/renderers/support/jsonUtils.js"]);
  const layer = new GeoJSONLayer({ url: blobUrl(JSON.stringify(s.data), "application/json"), title: item.title, ...(s.popup === "file" && { popupTemplate: popupFor(item.title) }), ...(s.hasZ && { elevationInfo: { mode: "absolute-height" } }) });
  if (s.renderer) layer.renderer = rendererUtils.fromJSON(s.renderer);
  return addToViewer(layer, ctx, { zoom: false });
}
