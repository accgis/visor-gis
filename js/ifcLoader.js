// Modelos IFC (BIM) en la vista 3D. web-ifc (WebAssembly) extrae la geometría y three.js la dibuja.
// Al cargar un IFC se muestra el sistema de referencia que declara (si lo tiene) y se elige cómo verlo:
//  - "Colocar en el mapa": se reproyecta su posición (sistema de entrada -> sistema de salida) y se dibuja sobre el globo de la
//    vista 3D con un renderizador externo de Esri que comparte la escena con three.js.
//  - "Solo ver el modelo": visor 3D propio superpuesto al mapa (sin georreferenciar).
// Cada IFC aparece en la lista de capas (Vista 3D).
import { registerLayer } from "./layers.js";
import { showBusy, toast } from "./ui.js";
import { readGeoref, askPlacement, resolvePlacement } from "./ifcPlace.js";

const WEB_IFC = "https://cdn.jsdelivr.net/npm/web-ifc@0.0.81/";

let T, OrbitControls, WebIFC, api; // librerías (se cargan al usarlas)
let scene, camera, renderer, controls, host, ctxRef, loopOn = false, shown = null; // visor propio
let ext = null; // renderizador externo sobre el globo
const viewers = new Map(); // capa -> grupo (modo "solo ver")

/* ---------- Librerías ---------- */
async function importWebIfc() {
  let last;
  for (const url of [WEB_IFC + "web-ifc-api.js", WEB_IFC + "+esm"]) {
    try { const m = await import(url); return m.IfcAPI ? m : m.default; } catch (e) { last = e; }
  }
  try { // último recurso: versión IIFE con <script> (define window.WebIFC, sin chocar con el cargador de Esri)
    await new Promise((ok, ko) => { const s = document.createElement("script"); s.src = WEB_IFC + "web-ifc-api-iife.js"; s.onload = ok; s.onerror = () => ko(new Error("no se pudo descargar")); document.head.append(s); });
    if (window.WebIFC) return window.WebIFC;
  } catch (e) { last = e; }
  throw new Error(`No se pudo descargar la librería web-ifc (${last?.message}). Comprueba la conexión y que no se bloquee cdn.jsdelivr.net.`);
}

async function ensureLibs() {
  if (!T) {
    T = await import("three"); // resuelto con el importmap de index.html
    ({ OrbitControls } = await import("three/addons/controls/OrbitControls.js"));
  }
  if (!api) {
    WebIFC = await importWebIfc();
    api = new WebIFC.IfcAPI();
    api.SetWasmPath(WEB_IFC, true);
    await api.Init();
  }
}

/* ---------- Visor propio (modo "solo ver el modelo") ---------- */
function initScene() {
  if (scene) return;
  host = document.getElementById("ifcView");
  scene = new T.Scene();
  scene.background = new T.Color(0x0b1220);
  camera = new T.PerspectiveCamera(50, 1, 0.01, 100000);
  camera.position.set(30, 25, 40);
  renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  scene.add(new T.AmbientLight(0xffffff, 0.6));
  const sol = new T.DirectionalLight(0xffffff, 1.1); sol.position.set(1, 2, 0.6); scene.add(sol);
  const relleno = new T.DirectionalLight(0x8899ff, 0.3); relleno.position.set(-1, 1, -1); scene.add(relleno);
  const grid = new T.GridHelper(100, 20, 0x334155, 0x1e293b); grid.name = "grid"; scene.add(grid);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  new ResizeObserver(resize).observe(host);
  document.addEventListener("viewchange", refresh); // al pasar de 2D a 3D y al revés
}

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  if (!renderer || !w || !h) return;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function loop() {
  if (!loopOn) return;
  requestAnimationFrame(loop);
  controls.update();
  renderer.render(scene, camera);
}

// El visor propio se ve solo si estás en 3D y hay un IFC (modo "solo ver") visible; en 2D se ve el mapa normal
function refresh() {
  if (!scene) return;
  const on = !!shown && ctxRef.view().type === "3d";
  host.style.display = on ? "block" : "none";
  for (const [layer, g] of viewers) g.visible = layer === shown;
  if (on && !loopOn) { loopOn = true; resize(); loop(); }
  if (!on) loopOn = false;
}

function setShown(layer) {
  shown = layer;
  for (const [other] of viewers) if (other !== layer && other.visible) { other.visible = false; ctxRef.entries.get(other)?.refresh(); }
  refresh();
}

function fit(group) {
  const box = new T.Box3().setFromObject(group);
  if (box.isEmpty()) return;
  const size = box.getSize(new T.Vector3()), center = box.getCenter(new T.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const grid = scene.getObjectByName("grid");
  grid.scale.setScalar((maxDim * 2.5) / 100);
  grid.position.y = box.min.y;
  const dist = (maxDim / 2) / Math.tan((camera.fov * Math.PI) / 360) * 1.6;
  camera.position.set(center.x + dist * 0.7, center.y + dist * 0.6, center.z + dist * 1.1);
  camera.near = maxDim / 1000;
  camera.far = maxDim * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
}

/* ---------- Renderizador externo (modo "colocar en el mapa") ---------- */
function ensureExternal(ctx, externalRenderers) {
  if (ext) return ext;
  const view = ctx.sceneView;
  ext = {
    roots: new Set(),
    setup(context) { // se vuelve a llamar si la vista se recrea, por eso se reconstruye todo aquí
      this.renderer = new T.WebGLRenderer({ context: context.gl, premultipliedAlpha: false });
      this.renderer.setPixelRatio(window.devicePixelRatio);
      this.renderer.autoClear = false;
      const original = this.renderer.setRenderTarget.bind(this.renderer);
      this.renderer.setRenderTarget = target => { original(target); if (target == null) context.bindRenderTarget(); };
      this.scene = new T.Scene();
      this.camera = new T.PerspectiveCamera();
      this.scene.add(new T.AmbientLight(0xffffff, 0.9));
      for (const r of this.roots) this.scene.add(r);
      context.resetWebGLState();
    },
    render(context) {
      const cam = context.camera;
      this.renderer.setViewport(0, 0, view.width, view.height);
      this.camera.position.set(cam.eye[0], cam.eye[1], cam.eye[2]);
      this.camera.up.set(cam.up[0], cam.up[1], cam.up[2]);
      this.camera.lookAt(new T.Vector3(cam.center[0], cam.center[1], cam.center[2]));
      this.camera.projectionMatrix.fromArray(cam.projectionMatrix);
      this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
      this.renderer.resetState ? this.renderer.resetState() : this.renderer.state.reset();
      context.bindRenderTarget();
      this.renderer.render(this.scene, this.camera);
      context.resetWebGLState();
    },
    addRoot(r) { this.roots.add(r); this.scene?.add(r); externalRenderers.requestRender(view); },
    removeRoot(r) { this.roots.delete(r); this.scene?.remove(r); externalRenderers.requestRender(view); }
  };
  externalRenderers.add(view, ext);
  return ext;
}

/* ---------- Construcción del modelo ---------- */
async function build(bytes) {
  const id = api.OpenModel(new Uint8Array(bytes));
  if (id == null || id < 0) throw new Error("No se pudo abrir el fichero (¿está dañado o es una versión de IFC no soportada?).");
  try {
    const geo = readGeoref(api, WebIFC, id);
    const g = new T.Group(), cache = new Map();
    const material = c => {
      const k = `${c.x.toFixed(3)},${c.y.toFixed(3)},${c.z.toFixed(3)},${c.w.toFixed(2)}`;
      if (!cache.has(k)) {
        const m = new T.MeshPhongMaterial({ color: new T.Color(c.x, c.y, c.z), side: T.DoubleSide, shininess: 30, transparent: c.w < 1, opacity: c.w, depthWrite: c.w >= 1 });
        m.userData.base = c.w;
        cache.set(k, m);
      }
      return cache.get(k);
    };
    const lineMat = new T.LineBasicMaterial({ color: 0x9db4d8 }), pointMat = new T.PointsMaterial({ color: 0x9db4d8, size: 0.05 });

    api.StreamAllMeshes(id, mesh => {
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const placed = mesh.geometries.get(i);
        const gw = api.GetGeometry(id, placed.geometryExpressID);
        const v = api.GetVertexArray(gw.GetVertexData(), gw.GetVertexDataSize());
        const ix = new Uint32Array(api.GetIndexArray(gw.GetIndexData(), gw.GetIndexDataSize())); // copia fuera de la memoria wasm
        const stride = v.length % 6 === 0 ? 6 : 3, nv = v.length / stride;
        if (!nv) { gw.delete(); continue; }
        const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
        for (let k = 0; k < nv; k++) {
          pos.set([v[k * stride], v[k * stride + 1], v[k * stride + 2]], k * 3);
          if (stride === 6) nor.set([v[k * stride + 3], v[k * stride + 4], v[k * stride + 5]], k * 3); else nor[k * 3 + 1] = 1;
        }
        gw.delete();
        const bg = new T.BufferGeometry();
        bg.setAttribute("position", new T.BufferAttribute(pos, 3));
        bg.setAttribute("normal", new T.BufferAttribute(nor, 3));
        let obj;
        if (placed.geomType === 1) obj = ix.length ? new T.LineSegments(bg, lineMat) : new T.Line(bg, lineMat);
        else if (placed.geomType === 2) obj = new T.Points(bg, pointMat);
        else { if (ix.length) bg.setIndex(new T.BufferAttribute(ix, 1)); obj = new T.Mesh(bg, material(placed.color)); }
        if (placed.flatTransformation?.length === 16) { obj.matrix.fromArray(placed.flatTransformation); obj.matrixAutoUpdate = false; }
        g.add(obj);
      }
    });
    if (!g.children.length) throw new Error("El IFC no contiene geometría que mostrar.");

    // Unidades (mm -> m) y centro del modelo; la colocación la decide el modo elegido
    const box = new T.Box3().setFromObject(g), c = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const k = maxDim > 1e4 ? 0.001 : maxDim < 1e-3 ? 1000 : 1;
    g.scale.setScalar(k);
    return { group: g, center: c, min: box.min.clone(), k, size: maxDim * k, geo };
  } finally {
    api.CloseModel(id);
  }
}

const disposeGroup = g => g.traverse(o => o.geometry?.dispose());
const setOpacity = (g, o) => g.traverse(ob => { const m = ob.material; if (m?.userData && "base" in m.userData) { m.opacity = m.userData.base * o; m.transparent = m.opacity < 1; } });

/* ---------- API ---------- */
// opts: silent (al recuperar la configuración), title, placement (posición guardada)
export async function loadIfc(file, ctx, opts = {}) {
  let step = "preparando", done = () => {};
  try {
    ctxRef = ctx;
    if (!opts.silent) await ctx.setMode("3D"); // los IFC solo se muestran en 3D
    done = showBusy(`Procesando "${file.name}"…`);
    await new Promise(r => setTimeout(r, 30)); // deja pintar el aviso antes del trabajo pesado
    step = "descargando las librerías (three.js y web-ifc)";
    await ensureLibs();
    const [GraphicsLayer, reactiveUtils, projection, Point, SpatialReference, externalRenderers] = await $arcgis.import([
      "@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/core/reactiveUtils.js", "@arcgis/core/geometry/projection.js",
      "@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/SpatialReference.js", "@arcgis/core/views/3d/externalRenderers.js"
    ]);
    await projection.load();
    const tools = { projection, Point, SpatialReference, externalRenderers };
    step = "leyendo el fichero IFC";
    const bytes = await file.arrayBuffer();
    step = "procesando la geometría";
    const { group, center, min, k, size, geo } = await build(bytes);

    let placement = opts.placement || (opts.silent ? { where: "viewer" } : null);
    if (!placement) { // ventana de sistema de referencia y reproyección
      done(); done = () => {};
      placement = await askPlacement(geo, ctx, tools, { c: center, k });
      if (!placement) { disposeGroup(group); return; }
      done = showBusy("Colocando el modelo…");
    }

    step = "colocando el modelo";
    const sc = placement.scale > 0 ? placement.scale : k; // escala de unidades elegida (por defecto, la detectada)
    group.scale.setScalar(sc);
    const span = (size / k) * sc;
    const mapMode = placement.where === "map";
    let root, target, sr;
    if (mapMode) {
      const r = await resolvePlacement(placement, ctx, tools);
      sr = new SpatialReference({ wkid: placement.outEpsg });
      target = new Point({ x: r.x, y: r.y, z: r.z, spatialReference: sr });
      if (placement.anchor === "center") group.position.set(-center.x * sc, placement.snap ? -min.y * sc : -center.y * sc, -center.z * sc); // con "apoyar en el terreno", la base del modelo queda a ras
      // IFC (three.js, Y arriba) -> sistema local del mapa (este, norte, arriba), giro y colocación sobre el globo
      const pivot = new T.Group(); pivot.rotation.x = Math.PI / 2; pivot.add(group);
      const rot = new T.Group(); rot.rotation.z = (placement.angle || 0) * Math.PI / 180; rot.add(pivot);
      root = new T.Group(); root.add(rot);
      const sun = new T.DirectionalLight(0xffffff, 1.2); // luz cenital con inclinación, en el sistema local del modelo
      sun.position.set(300, -200, 800); root.add(sun, sun.target);
      new T.Matrix4().fromArray(externalRenderers.renderCoordinateTransformAt(ctx.sceneView, [r.x, r.y, r.z], sr, new Array(16)))
        .decompose(root.position, root.quaternion, root.scale);
      ensureExternal(ctx, externalRenderers).addRoot(root);
    } else {
      initScene();
      group.position.copy(center).multiplyScalar(-sc);
      scene.add(group);
    }

    step = "añadiendo la capa";
    const layer = new GraphicsLayer({ title: opts.title || file.name.replace(/\.ifc$/i, "") }); // capa "proxy" para la lista de capas
    ctx.map.add(layer);
    ctx.layers.push(layer);
    const stops = [
      reactiveUtils.watch(() => layer.opacity, o => { setOpacity(group, o); if (mapMode) externalRenderers.requestRender(ctx.sceneView); }),
      reactiveUtils.watch(() => layer.visible, v => {
        if (mapMode) { root.visible = v; externalRenderers.requestRender(ctx.sceneView); }
        else if (v) setShown(layer); else if (shown === layer) { shown = null; refresh(); }
      })
    ];
    if (!mapMode) viewers.set(layer, group);
    const goTo = () => ctx.sceneView.goTo({ target, tilt: 60, scale: Math.max(150, span * 7) }).catch(() => {});
    layer.zoomHook = async () => { // "Acercar a la capa"
      if (ctx.view().type !== "3d") await ctx.setMode("3D");
      layer.visible = true;
      ctx.entries.get(layer)?.refresh();
      if (mapMode) { root.visible = true; goTo(); } else { setShown(layer); fit(group); }
    };
    registerLayer(layer, {
      ctx, removable: true, is3D: true, source: { kind: "ifc", file, placement },
      onDuplicate: () => loadIfc(file, ctx, { title: `${layer.title} (copia)` }),
      onRemove: () => {
        stops.forEach(s => s.remove());
        if (mapMode) ext.removeRoot(root); else { scene.remove(group); viewers.delete(layer); if (shown === layer) shown = null; refresh(); }
        disposeGroup(group);
      }
    });
    if (mapMode) { if (!opts.silent) goTo(); }
    else { setShown(layer); fit(group); }
    if (!opts.silent) toast(mapMode ? `IFC colocado en el mapa (EPSG:${placement.outEpsg}: ${target.x.toFixed(placement.outEpsg === 4326 ? 6 : 1)}, ${target.y.toFixed(placement.outEpsg === 4326 ? 6 : 1)})` : `IFC cargado: ${group.children.length} elementos`);
    return layer;
  } catch (e) {
    console.error(e);
    if (opts.silent) throw e;
    alert(`No se pudo cargar el IFC "${file.name}".\nPaso: ${step}\n${e.message || e}`);
  } finally {
    done();
  }
}
