// Carga de servicios web por URL: ArcGIS REST (Feature/Map/VectorTile/Image/Scene Server), WMS, WMTS,
// y ficheros remotos GeoJSON, KML/KMZ y CSV. La capa se añade al panel igual que las de config.js.
import { createServiceLayer } from "./layers.js";

const KINDS = [
  ["wmts", /service=wmts|wmtscapabilities/i],
  ["wms", /service=wms|\/wms(\/|\?|$)|request=getcapabilities/i],
  ["arcgis", /\/(feature|map|vectortile|image|scene)server(\/|\?|#|$)/i],
  ["geojson", /\.(geo)?json(\?|#|$)/i],
  ["kml", /\.km[lz](\?|#|$)/i],
  ["csv", /\.csv(\?|#|$)/i]
];

function askUrl() {
  return new Promise(resolve => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" style="width:min(640px,94vw)">
      <h3>Cargar servicio web</h3>
      <div class="modal-row"><label style="flex:1">URL del servicio<input id="uUrl" type="url" style="min-width:0;width:100%" placeholder="https://…/FeatureServer, /MapServer, WMS, WMTS, .geojson, .kml, .csv"></label></div>
      <div class="modal-row">
        <label>Tipo<select id="uKind"><option value="auto">Detectar automáticamente</option><option value="arcgis">ArcGIS REST</option><option value="wms">WMS</option><option value="wmts">WMTS</option><option value="geojson">GeoJSON</option><option value="kml">KML / KMZ</option><option value="csv">CSV con coordenadas</option></select></label>
        <label>Nombre (opcional)<input id="uTitle" type="text"></label>
      </div>
      <p class="hint">Si el servicio es privado, se pedirá el usuario y la contraseña de ArcGIS. Los servicios de otros dominios deben permitir su uso desde el navegador (CORS).</p>
      <div class="modal-actions"><button id="uCancel" type="button">Cancelar</button><button id="uOk" type="button" class="primary">Añadir</button></div></div>`;
    document.body.append(overlay);
    const $ = s => overlay.querySelector(s);
    const close = r => { document.removeEventListener("keydown", onKey); overlay.remove(); resolve(r); };
    const ok = () => { const url = $("#uUrl").value.trim(); if (!url) return $("#uUrl").focus(); close({ url, kind: $("#uKind").value, title: $("#uTitle").value.trim() }); };
    const onKey = e => { if (e.key === "Escape") close(null); if (e.key === "Enter") ok(); };
    document.addEventListener("keydown", onKey);
    $("#uCancel").onclick = () => close(null);
    $("#uOk").onclick = ok;
    overlay.addEventListener("mousedown", e => { if (e.target === overlay) close(null); });
    $("#uUrl").focus();
  });
}

const dropParams = (url, names) => {
  const x = new URL(url);
  for (const k of [...x.searchParams.keys()]) if (names.includes(k.toLowerCase())) x.searchParams.delete(k);
  return x.toString().replace(/\?$/, "");
};

// Servicios ArcGIS REST: consulta el JSON del servicio para saber qué capas crear
async function arcgisItems(base, userTitle) {
  const [esriRequest] = await $arcgis.import(["@arcgis/core/request.js"]);
  const m = base.match(/^(.*\/(FeatureServer|MapServer|VectorTileServer|ImageServer|SceneServer))(\/(\d+|layers\/\d+))?$/i);
  if (!m) throw new Error("La URL no corresponde a un servicio ArcGIS REST válido.");
  const [, root, kind, , sub] = m;
  const data = (await esriRequest(base, { query: { f: "json" }, responseType: "json" })).data;
  if (data.error) throw new Error(data.error.message || "El servicio devolvió un error");
  const name = userTitle || data.name || data.mapName || root.split("/").slice(-2)[0];
  switch (kind.toLowerCase()) {
    case "featureserver": {
      if (sub) return [{ type: "feature", url: base, title: name }];
      if (!data.layers?.length) throw new Error("El servicio no tiene capas de mapa.");
      return data.layers.map(l => ({ type: "feature", url: `${root}/${l.id}`, title: userTitle ? `${userTitle} – ${l.name}` : l.name }));
    }
    case "mapserver": return [sub ? { type: "feature", url: base, title: name } : { type: data.singleFusedMapCache ? "tile" : "map-image", url: root, title: name }];
    case "vectortileserver": return [{ type: "vector-tile", url: root, title: name }];
    case "imageserver": return [{ type: "imagery", url: root, title: name }];
    default: return [{ type: "scene", url: sub ? base : `${root}/layers/0`, title: name }];
  }
}

async function resolveItems({ url, kind, title }) {
  new URL(url); // lanza error si no es una URL válida
  const base = url.split(/[?#]/)[0].replace(/\/+$/, "");
  const k = kind !== "auto" ? kind : KINDS.find(([, re]) => re.test(url))?.[0];
  if (!k) throw new Error("No reconozco el tipo de servicio. Elígelo en la lista «Tipo».");
  const name = title || decodeURIComponent(base.split("/").filter(Boolean).pop() || new URL(url).hostname);
  if (k === "arcgis") return arcgisItems(base, title);
  if (k === "wms" || k === "wmts") return [{ type: k, url: dropParams(url, ["service", "request", "version"]), title: title || `${k.toUpperCase()} ${new URL(url).hostname}` }];
  return [{ type: k, url, title: name }]; // geojson, kml, csv
}

export async function loadUrl(ctx) {
  const opts = await askUrl();
  if (!opts) return;
  document.body.style.cursor = "progress";
  try {
    const items = await resolveItems(opts);
    const [IdentityManager] = await $arcgis.import(["@arcgis/core/identity/IdentityManager.js"]);
    let first;
    for (const it of items) {
      const secured = !!IdentityManager.findCredential(it.url); // si pidió login, se marca como protegida
      const layer = await createServiceLayer(ctx, { ...it, id: `url-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, secured, removable: true });
      first ||= layer;
      layer.load().catch(e => { alert(`No se pudo cargar "${it.title}": ${e.message}`); ctx.entries.get(layer)?.remove(); });
    }
    first?.when(() => first.fullExtent && ctx.view().goTo(first.fullExtent)).catch(() => {});
  } catch (e) {
    console.error(e);
    alert(`No se pudo cargar el servicio: ${e.message || e}`);
  } finally {
    document.body.style.cursor = "";
  }
}
