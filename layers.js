// Crea capas desde config y gestiona el panel lateral (secciones Vista 2D / Vista 3D, grupos y menú ⋮).
import { showMenu, showOpacityPanel } from "./ui.js";
import { showProperties, showAttributes } from "./layerInfo.js";
import { createGroup, addToGroup, removeFromGroup, syncGroup } from "./groups.js";

const modules = {
  feature: "@arcgis/core/layers/FeatureLayer.js",
  "map-image": "@arcgis/core/layers/MapImageLayer.js",
  tile: "@arcgis/core/layers/TileLayer.js",
  "vector-tile": "@arcgis/core/layers/VectorTileLayer.js",
  scene: "@arcgis/core/layers/SceneLayer.js",
  imagery: "@arcgis/core/layers/ImageryLayer.js",
  wms: "@arcgis/core/layers/WMSLayer.js",
  wmts: "@arcgis/core/layers/WMTSLayer.js",
  kml: "@arcgis/core/layers/KMLLayer.js",
  geojson: "@arcgis/core/layers/GeoJSONLayer.js",
  csv: "@arcgis/core/layers/CSVLayer.js"
};

export const is3DLayer = layer => ["scene", "building-scene", "integrated-mesh", "point-cloud"].includes(layer.type);

// Añade una capa (ya creada) al panel y devuelve su "entrada" (layer, li, is3D, group, source, meta, refresh).
// opts: ctx (obligatorio), secured, removable, is3D, source (para guardar la configuración), meta,
//       saved/onSave/onRemove/onRename/onDuplicate (ganchos de las capas CSV guardables)
export function registerLayer(layer, opts = {}) {
  const { ctx, secured = false, removable = false, saved = false, onSave, onRemove, onRename, onDuplicate, source, meta } = opts;
  const is3D = opts.is3D ?? is3DLayer(layer);
  const li = document.createElement("li");
  li.className = "item";
  const slot = html => `<span class="slot">${html}</span>`;
  const saveTitle = on => (on ? "Guardada en este navegador (clic para quitarla)" : "Guardar en este navegador");
  li.innerHTML = `<label><input type="checkbox" ${layer.visible ? "checked" : ""}> <span class="name"></span></label><span class="icons">${slot(onSave ? `<button class="save${saved ? " on" : ""}" title="${saveTitle(saved)}">💾</button>` : "")}${slot(secured ? '<span class="lock" title="Protegida">🔒</span>' : "")}${slot(removable ? '<button class="remove" title="Quitar capa">✕</button>' : "")}${slot('<button class="more" title="Más opciones">⋮</button>')}</span>`;
  const nameEl = li.querySelector(".name"), input = li.querySelector("input"), more = li.querySelector(".more");
  nameEl.textContent = layer.title; // textContent: evita inyectar HTML desde nombres de fichero
  const entry = { layer, li, is3D, group: null, secured, removable, source, meta, refresh: () => (input.checked = layer.visible) };
  ctx.entries.set(layer, entry);
  input.addEventListener("change", () => { layer.visible = input.checked; if (entry.group) syncGroup(entry.group); });

  const saveBtn = li.querySelector(".save");
  if (saveBtn) saveBtn.addEventListener("click", async () => {
    const now = await onSave(saveBtn.classList.contains("on"));
    saveBtn.classList.toggle("on", now);
    saveBtn.title = saveTitle(now);
  });

  const remove = () => {
    removeFromGroup(ctx, entry, false);
    ctx.entries.delete(layer);
    ctx.map.remove(layer);
    const i = ctx.layers.indexOf(layer);
    if (i > -1) ctx.layers.splice(i, 1);
    if (layer.url?.startsWith("blob:")) URL.revokeObjectURL(layer.url);
    li.remove();
    onRemove?.();
  };
  if (removable) li.querySelector(".remove").addEventListener("click", remove);
  entry.remove = remove;

  const rename = () => {
    const t = prompt("Nuevo nombre de la capa", layer.title)?.trim();
    if (!t) return;
    layer.title = t;
    nameEl.textContent = t;
    onRename?.(t);
  };

  const duplicate = async () => {
    if (onDuplicate) return onDuplicate();
    const copy = layer.clone();
    copy.id = `${layer.id}-copia-${Date.now()}`;
    copy.title = `${layer.title} (copia)`;
    if (layer.url?.startsWith("blob:")) { // capa de fichero: copiamos también los datos
      const data = await (await fetch(layer.url)).text();
      copy.url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    }
    ctx.map.add(copy);
    ctx.layers.push(copy);
    const e2 = registerLayer(copy, { ctx, secured, removable: true, is3D, source });
    if (entry.group) addToGroup(ctx, e2, entry.group);
    copy.when(() => { if (!copy.popupTemplate && copy.createPopupTemplate) copy.popupTemplate = copy.createPopupTemplate(); }).catch(() => {});
  };

  const groupsHere = () => [...ctx.groups.values()].filter(g => g.is3D === is3D && g !== entry.group);
  more.addEventListener("click", () => showMenu(more, [
    { label: "Acercar a la capa", run: () => ctx.zoomToLayer(layer) },
    { label: "Mostrar propiedades", run: () => showProperties(layer) },
    { label: "Mostrar tabla de atributos", run: () => showAttributes(layer, ctx) },
    { label: "Cambiar nombre", run: rename },
    { label: "Transparencia", run: () => showOpacityPanel(layer.title, layer.opacity, o => (layer.opacity = o)) },
    { label: saveBtn?.classList.contains("on") ? "Quitar guardado" : "Guardar", disabled: !saveBtn, title: saveBtn ? "" : "Solo disponible para capas de CSV", run: () => saveBtn.click() },
    ...(entry.adjust ? [{ label: "Ajustar posición del IFC", run: () => entry.adjust() }] : []),
    { label: "Duplicar capa", run: duplicate },
    { label: "Crear grupo", run: () => { const name = prompt("Nombre del grupo", "Grupo nuevo")?.trim(); if (!name) return; const g = createGroup(ctx, { name, is3D }); if (!entry.group) entry.li.before(g.li); addToGroup(ctx, entry, g); } },
    { label: "Unir a grupo", disabled: !groupsHere().length, title: groupsHere().length ? "" : "No hay grupos", run: () => showMenu(more, groupsHere().map(g => ({ label: g.name, run: () => addToGroup(ctx, entry, g) }))) },
    ...(entry.group ? [{ label: "Quitar del grupo", run: () => removeFromGroup(ctx, entry) }] : []),
    { label: "Eliminar capa", danger: true, run: () => { if (confirm(`¿Eliminar la capa "${layer.title}"?`)) remove(); } }
  ]));

  ctx.lists[is3D ? "3d" : "2d"].appendChild(li);
  return entry;
}

// Crea una capa de servicio (ArcGIS u otro) y la añade al mapa y al panel
export async function createServiceLayer(ctx, { id, type, url, title, secured = false, visible = true, removable = false }) {
  const [Cls] = await $arcgis.import([modules[type]]);
  const layer = new Cls({ id, title, url, visible });
  ctx.map.add(layer);
  ctx.layers.push(layer);
  registerLayer(layer, { ctx, secured, removable });
  layer.when(() => { if (!layer.popupTemplate && layer.createPopupTemplate) layer.popupTemplate = layer.createPopupTemplate(); }).catch(() => {});
  // Las capas protegidas se cargan al activarlas (así no sale el login nada más abrir el visor)
  if (!secured) layer.load().catch(err => console.warn(`No se pudo cargar "${title}"`, err));
  return layer;
}

export async function addLayers(ctx, defs) {
  for (const d of defs) await createServiceLayer(ctx, d);
}
