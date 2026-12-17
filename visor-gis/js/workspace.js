// Guardado y recuperación de la configuración: capas, grupos y ficheros añadidos (CSV, KML/KMZ, GeoJSON, IFC).
import { loadWorkspace, saveWorkspace, clearWorkspace, listLayers } from "./storage.js";
import { createServiceLayer } from "./layers.js";
import { restoreFileLayer } from "./fileLoader.js";
import { loadIfc } from "./ifcLoader.js";
import { loadDtm } from "./dtmLoader.js";
import { createGroup, addToGroup, deleteGroup } from "./groups.js";

export { loadWorkspace, clearWorkspace };

const dataUrl = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });

// Simbología de la capa; los iconos locales (blob:) se incrustan como imagen para poder recuperarlos
async function rendererJson(layer) {
  if (!layer.renderer) return null;
  let s = JSON.stringify(layer.renderer.toJSON());
  for (const url of new Set(s.match(/blob:[^"\\]+/g) || [])) s = s.split(url).join(await dataUrl(await (await fetch(url)).blob()));
  return JSON.parse(s);
}

export async function snapshot(ctx) {
  const layers = [];
  for (const [layer, e] of ctx.entries) {
    const item = { title: layer.title, visible: layer.visible, opacity: layer.opacity, groupId: e.group?.id ?? null };
    if (e.source?.kind === "ifc" || e.source?.kind === "dtm") item.source = e.source;
    else if (layer.type === "geojson" && layer.url?.startsWith("blob:")) item.source = {
      kind: "geojson", data: await (await fetch(layer.url)).json(), renderer: await rendererJson(layer),
      hasZ: layer.elevationInfo?.mode === "absolute-height", csvId: e.meta?.csvId,
      popup: typeof layer.popupTemplate?.title === "function" ? "file" : "auto"
    };
    else if (layer.url) item.source = { kind: "service", id: layer.id, type: layer.type, url: layer.url, secured: e.secured, removable: e.removable };
    else continue;
    layers.push(item);
  }
  const groups = [...ctx.groups.values()].map(({ id, name, is3D, collapsed }) => ({ id, name, is3D, collapsed }));
  return { version: 1, savedAt: Date.now(), groups, layers, basemap: { ...ctx.basemap } };
}

export const saveConfig = async ctx => saveWorkspace(await snapshot(ctx));

export async function restoreWorkspace(ctx, ws) {
  const legacy = new Set((await listLayers().catch(() => [])).map(r => r.id));
  if (ws.basemap) { Object.assign(ctx.basemap, ws.basemap); ctx.setBasemap(ws.basemap.key); } // mapa base, transparencia y visibilidad
  for (const g of ws.groups) createGroup(ctx, g);
  for (const item of ws.layers) {
    try {
      const s = item.source;
      const layer = s.kind === "ifc" ? await loadIfc(new File([s.file], `${item.title}.ifc`), ctx, { silent: true, title: item.title, placement: s.placement })
        : s.kind === "dtm" ? await loadDtm(new File([s.file], `${item.title}.tif`), ctx, { silent: true, epsg: s.epsg, title: item.title })
        : s.kind === "geojson" ? await restoreFileLayer(item, ctx, legacy)
        : await createServiceLayer(ctx, { id: s.id, type: s.type, url: s.url, title: item.title, secured: s.secured, visible: item.visible, removable: s.removable });
      const e = ctx.entries.get(layer);
      layer.visible = item.visible;
      if (item.opacity != null) layer.opacity = item.opacity;
      e.refresh();
      const g = ctx.groups.get(item.groupId);
      if (g) addToGroup(ctx, e, g);
    } catch (err) { console.warn(`No se pudo recuperar la capa "${item.title}"`, err); }
  }
  for (const g of [...ctx.groups.values()]) if (!g.members.size) deleteGroup(ctx, g);
}
