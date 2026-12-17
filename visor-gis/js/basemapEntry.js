// Entrada "Mapa base" en la lista de capas: visibilidad, transparencia y propiedades del mapa base actual.
import { showMenu, showDialog, showOpacityPanel } from "./ui.js";

const NAMES = { vector: "Mapa vectorial", imagery: "Imágenes" };

// Aplica al mapa base actual la transparencia y visibilidad elegidas (también tras cambiar de mapa base)
export function applyBasemap(ctx) {
  const bm = ctx.map.basemap;
  if (!bm) return;
  bm.load().then(() => {
    const { opacity, visible } = ctx.basemap;
    bm.baseLayers.forEach(l => { l.opacity = opacity; l.visible = visible; });
    bm.referenceLayers.forEach(l => (l.visible = visible));
  }).catch(() => {});
}

export function initBasemapEntry(ctx) {
  const li = document.createElement("li");
  li.className = "item";
  li.innerHTML = '<label><input type="checkbox" checked> <span class="name"></span></label><span class="icons"><span class="slot"></span><span class="slot"></span><span class="slot"></span><span class="slot"><button class="more" title="Más opciones">⋮</button></span></span>';
  ctx.lists.base.append(li);
  const input = li.querySelector("input"), name = li.querySelector(".name"), more = li.querySelector(".more");

  ctx.refreshBasemapEntry = () => { name.textContent = NAMES[ctx.basemap.key] || "Mapa base"; input.checked = ctx.basemap.visible; };
  input.onchange = () => { ctx.basemap.visible = input.checked; applyBasemap(ctx); };

  const properties = () => {
    const bm = ctx.map.basemap, b = ctx.basemap;
    const rows = [["Nombre", NAMES[b.key]], ["Tipo", "Mapa base"], ["Identificador", ctx.config.basemaps[b.key]], ["Capas base", bm?.baseLayers?.length], ["Capas de referencia (etiquetas)", bm?.referenceLayers?.length], ["Visible", b.visible ? "Sí" : "No"], ["Transparencia", Math.round((1 - b.opacity) * 100) + "%"]];
    const box = document.createElement("div");
    box.className = "preview";
    box.innerHTML = `<table><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v ?? ""}</td></tr>`).join("")}</tbody></table>`;
    showDialog("Propiedades: Mapa base", box);
  };
  more.onclick = () => showMenu(more, [
    { label: "Transparencia", run: () => showOpacityPanel(NAMES[ctx.basemap.key], ctx.basemap.opacity, o => { ctx.basemap.opacity = o; applyBasemap(ctx); }) },
    { label: "Mostrar propiedades", run: properties }
  ]);
  ctx.refreshBasemapEntry();
}
