import { config } from "./config.js";
import { addLayers } from "./layers.js";
import { loadFiles, restoreSavedLayers } from "./fileLoader.js";
import { initAuth, toggleLogin } from "./auth.js";
import { tools } from "./tools/index.js";
import { initEditTool } from "./tools/edit.js";
import { initCarbonTool } from "./tools/carbon.js";
import { initRoutesTool } from "./tools/routes.js";
import { loadWorkspace, restoreWorkspace, saveConfig, clearWorkspace } from "./workspace.js";
import { showMenu, toast } from "./ui.js";
import { initBasemapEntry, applyBasemap } from "./basemapEntry.js";
let step = "inicio";
try {

const $ = id => document.getElementById(id);
document.title = $("title").textContent = config.title;

step = "cargando módulos del SDK";
const [EsriMap, MapView, SceneView, Zoom, Home, Compass, Locate, NavigationToggle] = await $arcgis.import([
  "@arcgis/core/Map.js", "@arcgis/core/views/MapView.js", "@arcgis/core/views/SceneView.js",
  "@arcgis/core/widgets/Zoom.js", "@arcgis/core/widgets/Home.js", "@arcgis/core/widgets/Compass.js",
  "@arcgis/core/widgets/Locate.js", "@arcgis/core/widgets/NavigationToggle.js"
]);

step = "creando el mapa y las vistas";
const map = new EsriMap({ basemap: config.basemaps.vector, ground: "world-elevation" });
const mapView = new MapView({ container: "viewDiv", map, ...config.initialView });
const sceneView = new SceneView({ map, ...config.initialView });
let current = mapView;

// Diagnóstico: muestra en pantalla qué capa (o mapa base) no se puede cargar y por qué
for (const v of [mapView, sceneView]) {
  v.on("layerview-create-error", e => showErr(`No se pudo cargar "${e.layer.title || e.layer.id || e.layer.type}": ${e.error?.message}`));
}
mapView.when().catch(e => showErr("La vista del mapa no arranca: " + e.message));

step = "añadiendo botones de navegación";
// Botones de navegación (zoom, inicio, brújula, ubicación; en 3D también rotar/inclinar)
function addWidgets(view, is3D) {
  view.ui.components = [];
  view.ui.add(new Zoom({ view }), "top-left");
  view.ui.add(new Home({ view }), "top-left");
  view.ui.add(new Compass({ view }), "top-left");
  view.ui.add(new Locate({ view }), "top-left");
  if (is3D) view.ui.add(new NavigationToggle({ view }), "top-left");
}
addWidgets(mapView, false);
addWidgets(sceneView, true);

step = "añadiendo capas";
// Zoom a una capa (si es protegida y aún no está cargada, pedirá el login)
const zoomToLayer = async layer => {
  if (layer.zoomHook) return layer.zoomHook();
  try {
    await layer.load();
    const ext = layer.fullExtent || (await layer.queryExtent()).extent;
    if (!ext) return;
    await current.goTo(ext.width === 0 && ext.height === 0 ? { target: ext.center, zoom: 15 } : ext.expand(1.2));
  } catch (e) { console.warn(`No se pudo hacer zoom a "${layer.title}"`, e); }
};
// Capas
const ctx = { map, layers: [], config, lists: { "2d": $("list2d"), "3d": $("list3d"), base: $("listBase") }, basemap: { key: "vector", opacity: 1, visible: true }, setBasemap: k => setBasemap(k), entries: new Map(), groups: new Map(), zoomToLayer, setMode: m => setMode(m), sceneView, view: () => current, openFilePicker: () => fileInput.click() };
initBasemapEntry(ctx);
const ws = await loadWorkspace().catch(() => null); // configuración guardada con el botón de disco
if (ws) await restoreWorkspace(ctx, ws); else await addLayers(ctx, config.layers);

step = "configurando botones";
// Panel lateral
$("btnSidebar").onclick = () => $("sidebar").classList.toggle("hidden");

// Mapas base
function setBasemap(key) {
  map.basemap = config.basemaps[key];
  ctx.basemap.key = key;
  applyBasemap(ctx);
  ctx.refreshBasemapEntry?.();
  $("btnVector").classList.toggle("active", key === "vector");
  $("btnImagery").classList.toggle("active", key === "imagery");
}
$("btnVector").onclick = () => setBasemap("vector");
$("btnImagery").onclick = () => setBasemap("imagery");

// 2D / 3D conservando la posición
async function setMode(mode) {
  const next = mode === "3D" ? sceneView : mapView;
  if (next === current) return;
  const vp = current.viewpoint.clone();
  current.container = null;
  next.container = "viewDiv";
  next.viewpoint = vp;
  current = next;
  $("btn2D").classList.toggle("active", mode === "2D");
  $("btn3D").classList.toggle("active", mode === "3D");
  document.dispatchEvent(new Event("viewchange"));
}
$("btn2D").onclick = () => setMode("2D");
$("btn3D").onclick = () => setMode("3D");

step = "herramientas personalizadas";
// Herramientas personalizadas
// Carga de ficheros externos (botón "Cargar archivo" o arrastrar al mapa)
const fileInput = Object.assign(document.createElement("input"), { type: "file", multiple: true, accept: ".csv,.txt,.kml,.kmz,.geojson,.json,.gpx,.tif,.tiff" });
fileInput.onchange = () => { loadFiles([...fileInput.files], ctx); fileInput.value = ""; };
$("viewDiv").addEventListener("dragover", e => e.preventDefault());
$("viewDiv").addEventListener("drop", e => { e.preventDefault(); loadFiles([...e.dataTransfer.files], ctx); });

step = "recuperando capas guardadas";
await restoreSavedLayers(ctx);
initEditTool(ctx);
initCarbonTool(ctx);
initRoutesTool(ctx);

// Botones laterales 4 a 5 preparados para futuras herramientas
for (const n of [4, 5]) {
  $(`btnTool${n}`).onclick = () => toast(`Herramienta ${n} pendiente de configurar`);
}

$("btnSaveCfg").onclick = e => showMenu(e.currentTarget, [
  { label: "Guardar configuración", run: async () => { await saveConfig(ctx); toast("Configuración guardada"); } },
  { label: "Borrar configuración guardada", run: async () => { if (confirm("¿Borrar la configuración guardada? Al recargar volverán las capas de config.js.")) { await clearWorkspace(); toast("Configuración borrada"); } } }
]);

for (const t of tools) {
  const b = document.createElement("button");
  b.textContent = t.label;
  b.onclick = () => t.run(ctx);
  $("tools").appendChild(b);
}

step = "login";
// Login
const refreshLogin = s => ($("btnLogin").textContent = s ? "Cerrar sesión" : "Iniciar sesión");
await initAuth(refreshLogin);
$("btnLogin").onclick = () => toggleLogin().catch(e => console.warn("Login cancelado", e));
} catch (e) {
  showErr("FALLO en el paso \"" + step + "\":\n" + (e && (e.stack || e.message) || e));
  throw e;
}
