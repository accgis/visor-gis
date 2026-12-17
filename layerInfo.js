// Información de capa: propiedades (ventana) y tabla de atributos (panel inferior con filtro, exportación y zoom).
import { showDialog } from "./ui.js";

const LIMIT = 5000, MAX_ROWS = 500;
const esc = v => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const scroll = html => {
  const d = document.createElement("div");
  d.className = "preview";
  d.style.maxHeight = "60vh";
  d.innerHTML = html;
  return d;
};

export async function showProperties(layer) {
  try { await layer.load(); } catch (e) { return alert(`No se pudo cargar la capa: ${e.message}`); }
  let count;
  try { count = await layer.queryFeatureCount(); } catch {}
  const ext = layer.fullExtent, sr = layer.spatialReference || ext?.spatialReference;
  const edit = layer.capabilities?.operations?.supportsEditing;
  const rows = [
    ["Nombre", layer.title], ["Tipo", layer.type], ["Identificador", layer.id],
    ["Origen", layer.url && (layer.url.startsWith("blob:") ? "Fichero local" : layer.url)],
    ["Visible", layer.visible ? "Sí" : "No"], ["Opacidad", Math.round(layer.opacity * 100) + "%"],
    ["Geometría", layer.geometryType], ["Entidades", count],
    ["Sistema de coordenadas", sr && (sr.wkid ? `EPSG:${sr.wkid}` : "personalizado")],
    ["Extensión", ext && [ext.xmin, ext.ymin, ext.xmax, ext.ymax].map(n => +n.toFixed(5)).join(", ")],
    ["Edición permitida", edit === undefined ? undefined : edit ? "Sí" : "No"]
  ].filter(([, v]) => v !== undefined && v !== null && v !== "");
  const fields = (layer.fields || []).filter(f => !f.name.startsWith("__"));
  const html = `<table><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table>` +
    (fields.length ? `<table><thead><tr><th>Campo</th><th>Alias</th><th>Tipo</th></tr></thead><tbody>${fields.map(f => `<tr><td>${esc(f.name)}</td><td>${esc(f.alias)}</td><td>${esc(f.type)}</td></tr>`).join("")}</tbody></table>` : "");
  showDialog(`Propiedades: ${layer.title}`, scroll(html));
}

let panel = null, highlight = null;
const closePanel = () => { highlight?.remove(); highlight = null; panel?.remove(); panel = null; };

export async function showAttributes(layer, ctx) {
  if (!layer.createQuery) return alert("Este tipo de capa no tiene tabla de atributos.");
  try {
    await layer.load();
    const q = layer.createQuery();
    q.where = "1=1"; q.outFields = ["*"]; q.returnGeometry = true; q.num = LIMIT; q.outSpatialReference = { wkid: 4326 };
    const [res, total] = await Promise.all([layer.queryFeatures(q), layer.queryFeatureCount().catch(() => null)]);
    let cols = (layer.fields || []).filter(f => !f.name.startsWith("__") && f.type !== "geometry");
    if (!cols.length) cols = Object.keys(res.features[0]?.attributes || {}).filter(k => !k.startsWith("__")).map(name => ({ name, alias: name }));
    const isPoint = layer.geometryType === "point";
    const show = (v, f) => (v == null ? "" : f.type === "date" ? new Date(v).toLocaleString() : v);
    const data = res.features.map(ft => ({ ft, cells: cols.map(f => show(ft.attributes[f.name], f)) }));

    closePanel();
    panel = document.createElement("div");
    panel.className = "attr-panel";
    panel.innerHTML = `<div class="ap-head"><b></b><span class="grow"></span><button class="ap-close" title="Cerrar">✕</button></div>
      <div class="ap-tools"><select><option value="-1">Todas las columnas</option>${cols.map((f, i) => `<option value="${i}">${esc(f.alias || f.name)}</option>`).join("")}</select><input type="search" placeholder="Filtrar…"><span class="ap-count"></span><button class="ap-export">Exportar CSV</button></div>
      <div class="ap-table"></div>`;
    panel.querySelector("b").textContent = `Tabla de atributos: ${layer.title}`;
    document.getElementById("mapArea").append(panel);
    const $ = s => panel.querySelector(s), sel = $("select"), inp = $("input"), box = $(".ap-table");
    let rows = [];

    const render = () => {
      const t = inp.value.trim().toLowerCase(), c = +sel.value;
      rows = data.filter(r => !t || (c < 0 ? r.cells.some(v => String(v).toLowerCase().includes(t)) : String(r.cells[c]).toLowerCase().includes(t)));
      box.innerHTML = `<table><thead><tr>${cols.map(f => `<th>${esc(f.alias || f.name)}</th>`).join("")}</tr></thead><tbody>${rows.slice(0, MAX_ROWS).map((r, i) => `<tr data-i="${i}">${r.cells.map(v => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      $(".ap-count").textContent = `${rows.length} de ${data.length} entidades` + (total && total > data.length ? ` (la capa tiene ${total}; se cargan las primeras ${data.length})` : "") + (rows.length > MAX_ROWS ? ` · se muestran ${MAX_ROWS}, la exportación incluye todas` : "");
    };

    const zoomTo = async ft => {
      if (!ft.geometry) return;
      const view = ctx.view();
      await view.goTo(ft.geometry.type === "point" ? { target: ft.geometry, scale: Math.min(view.scale, 1500) } : { target: ft.geometry }).catch(() => {});
      highlight?.remove(); highlight = null;
      try { highlight = (await view.whenLayerView(layer)).highlight(ft); } catch {}
    };
    box.onclick = e => {
      const tr = e.target.closest("tr[data-i]");
      if (!tr) return;
      box.querySelector("tr.sel")?.classList.remove("sel");
      tr.classList.add("sel");
      zoomTo(rows[+tr.dataset.i].ft);
    };

    $(".ap-export").onclick = () => { // CSV con ";" y BOM para que Excel lo abra bien
      const cell = v => { v = String(v ?? ""); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
      const head = [...cols.map(f => f.alias || f.name), ...(isPoint ? ["longitud", "latitud"] : [])];
      const lines = [head, ...rows.map(r => [...r.cells, ...(isPoint ? [r.ft.geometry?.longitude, r.ft.geometry?.latitude] : [])])].map(r => r.map(cell).join(";"));
      const a = Object.assign(document.createElement("a"), { download: `${layer.title}.csv`, href: URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" })) });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    $(".ap-close").onclick = closePanel;
    sel.onchange = render;
    inp.oninput = render;
    render();
  } catch (e) { alert(`No se pudo leer la tabla de atributos: ${e.message}`); }
}
