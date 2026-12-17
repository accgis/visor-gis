// Modelos IFC (BIM) en la vista 3D. web-ifc (WebAssembly) extrae la geometría y three.js la dibuja.
import { registerLayer } from "./layers.js";
import { showBusy, toast } from "./ui.js";
import { readGeoref, askPlacement, resolvePlacement } from "./ifcPlace.js";

const WEB_IFC = "https://cdn.jsdelivr.net/npm/web-ifc@0.0.81/";

let T, OrbitControls, WebIFC, api;
let scene, camera, renderer, controls, host, ctxRef, loopOn = false, shown = null;
let ext = null;
let ray, highlighted = null, hlMat = null, picking = false;
const viewers = new Map();

/* ---------- Librerías ---------- */
async function importWebIfc() {
  let last;
  for (const url of [WEB_IFC + "web-ifc-api.js", WEB_IFC + "+esm"]) {
    try { const m = await import(url); return m.IfcAPI ? m : m.default; } catch (e) { last = e; }
  }
  try {
    await new Promise((ok, ko) => {
      const s = document.createElement("script");
      s.src = WEB_IFC + "web-ifc-api-iife.js";
      s.onload = ok;
      s.onerror = () => ko(new Error("no se pudo descargar"));
      document.head.append(s);
    });
    if (window.WebIFC) return window.WebIFC;
  } catch (e) { last = e; }
  throw new Error(`No se pudo descargar la librería web-ifc (${last?.message}).`);
}

async function ensureLibs() {
  if (!T) {
    T = await import("three");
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

  let down = null;
  renderer.domElement.addEventListener("pointerdown", e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("pointerup", e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const r = renderer.domElement.getBoundingClientRect();
    const ndc = new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld(true);
    getRay().setFromCamera(ndc, camera);
    const roots = [...viewers.values()].filter(g => g.visible);
    roots.forEach(root => root.updateMatrixWorld(true));
    const hit = roots.length && pickObject(roots);
    if (hit) show(hit, "viewer"); else { closeOverlayPopup(); clearHighlight(); }
  });
  document.addEventListener("viewchange", refresh);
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
    setup(context) {
      this.renderer = new T.WebGLRenderer({
        context: context.gl,
        premultipliedAlpha: false
      });
      this.renderer.setPixelRatio(window.devicePixelRatio);
      this.renderer.autoClear = false;
      const original = this.renderer.setRenderTarget.bind(this.renderer);
      this.renderer.setRenderTarget = target => {
        original(target);
        if (target == null) context.bindRenderTarget();
      };
      this.scene = new T.Scene();
      this.camera = new T.PerspectiveCamera();
      this.scene.add(new T.AmbientLight(0xffffff, 0.9));
      for (const r of this.roots) this.scene.add(r);
      context.resetWebGLState();
    },
    render(context) {
      const cam = context.camera;
      this.renderer.setViewport(0, 0, view.width, view.height);

      // Cámara en coordenadas reales de Esri (cam.eye -> cam.center)
      this.camera.position.set(cam.eye[0], cam.eye[1], cam.eye[2]);
      this.camera.up.set(cam.up[0], cam.up[1], cam.up[2]);
      this.camera.lookAt(new T.Vector3(cam.center[0], cam.center[1], cam.center[2]));
      this.camera.updateMatrixWorld(true);
      this.camera.projectionMatrix.fromArray(cam.projectionMatrix);
      this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();

      this.renderer.resetState ? this.renderer.resetState() : this.renderer.state.reset();
      context.bindRenderTarget();
      this.renderer.render(this.scene, this.camera);
      context.resetWebGLState();
    },
    addRoot(r) {
      this.roots.add(r);
      this.scene?.add(r);
      externalRenderers.requestRender(view);
    },
    removeRoot(r) {
      this.roots.delete(r);
      this.scene?.remove(r);
      externalRenderers.requestRender(view);
    },
    refresh() {
      externalRenderers.requestRender(view);
    }
  };
  externalRenderers.add(view, ext);
  return ext;
}

/* ---------- Construcción del modelo ---------- */
async function build(bytes) {
  const id = api.OpenModel(new Uint8Array(bytes));
  if (id == null || id < 0) throw new Error("No se pudo abrir el fichero IFC.");
  try {
    const geo = readGeoref(api, WebIFC, id);
    const g = new T.Group(), cache = new Map(), elements = new Map();
    const material = c => {
      const k = `${c.x.toFixed(3)},${c.y.toFixed(3)},${c.z.toFixed(3)},${c.w.toFixed(2)}`;
      if (!cache.has(k)) {
        const m = new T.MeshPhongMaterial({
          color: new T.Color(c.x, c.y, c.z),
          side: T.DoubleSide,
          shininess: 30,
          transparent: c.w < 1,
          opacity: c.w,
          depthWrite: c.w >= 1
        });
        m.userData.base = c.w;
        cache.set(k, m);
      }
      return cache.get(k);
    };
    const lineMat = new T.LineBasicMaterial({ color: 0x9db4d8 });
    const pointMat = new T.PointsMaterial({ color: 0x9db4d8, size: 0.05 });

    api.StreamAllMeshes(id, mesh => {
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const placed = mesh.geometries.get(i);
        const gw = api.GetGeometry(id, placed.geometryExpressID);
        const v = api.GetVertexArray(gw.GetVertexData(), gw.GetVertexDataSize());
        const ix = new Uint32Array(api.GetIndexArray(gw.GetIndexData(), gw.GetIndexDataSize()));
        const stride = v.length % 6 === 0 ? 6 : 3, nv = v.length / stride;
        if (!nv) { gw.delete(); continue; }
        const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
        for (let k = 0; k < nv; k++) {
          pos.set([v[k * stride], v[k * stride + 1], v[k * stride + 2]], k * 3);
          if (stride === 6) nor.set([v[k * stride + 3], v[k * stride + 4], v[k * stride + 5]], k * 3);
          else nor[k * 3 + 1] = 1;
        }
        gw.delete();
        const bg = new T.BufferGeometry();
        bg.setAttribute("position", new T.BufferAttribute(pos, 3));
        bg.setAttribute("normal", new T.BufferAttribute(nor, 3));
        let obj;
        if (placed.geomType === 1) obj = ix.length ? new T.LineSegments(bg, lineMat) : new T.Line(bg, lineMat);
        else if (placed.geomType === 2) obj = new T.Points(bg, pointMat);
        else {
          if (ix.length) bg.setIndex(new T.BufferAttribute(ix, 1));
          obj = new T.Mesh(bg, material(placed.color));
        }
        obj.frustumCulled = false;
        if (placed.flatTransformation?.length === 16) {
          obj.matrix.fromArray(placed.flatTransformation);
          obj.matrixAutoUpdate = false;
        }
        obj.userData.expressID = mesh.expressID;
        (elements.get(mesh.expressID) || elements.set(mesh.expressID, []).get(mesh.expressID)).push(obj);
        g.add(obj);
      }
    });
    if (!g.children.length) throw new Error("El IFC no contiene geometría que mostrar.");

    const box = new T.Box3().setFromObject(g), c = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const k = maxDim > 1e4 ? 0.001 : maxDim < 1e-3 ? 1000 : 1;
    g.userData.modelId = id;
    g.userData.elements = elements;
    g.scale.setScalar(k);
    return { group: g, center: c, min: box.min.clone(), k, size: maxDim * k, geo };
  } catch (e) {
    api.CloseModel(id);
    throw e;
  }
}

const disposeGroup = g => g.traverse(o => o.geometry?.dispose());
const setOpacity = (g, o) => g.traverse(ob => {
  const m = ob.material;
  if (m?.userData && "base" in m.userData) {
    m.opacity = m.userData.base * o;
    m.transparent = m.opacity < 1;
  }
});

/* ---------- Consulta de elementos (clic) ---------- */
const val = v => (v && typeof v === "object" && "value" in v ? v.value : v);
const esc = v => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const getRay = () => (ray ||= new T.Raycaster());
const closeModel = g => { try { api.CloseModel(g.userData.modelId); } catch {} };
const closeOverlayPopup = () => document.querySelector(".ifc-popup")?.remove();

function pickObject(roots) {
  const hits = getRay().intersectObjects(roots, true);
  for (const h of hits) {
    if (h.object.isMesh && h.object.userData.expressID != null) return h.object;
  }
  return null;
}

function clearHighlight() {
  if (!highlighted) return;
  for (const [o, origMat] of highlighted) {
    if (o && origMat) {
      o.material = origMat;
    }
  }
  highlighted = null;
  ext?.refresh();
}

function highlight(group, expressID) {
  clearHighlight();
  if (!hlMat) {
    hlMat = new T.MeshPhongMaterial({
      color: 0xffd400,
      emissive: 0x443300,
      side: T.DoubleSide,
      shininess: 30
    });
  }

  const meshes = group.userData.elements.get(expressID) || [];
  highlighted = [];

  for (const o of meshes) {
    if (o.material && o.material !== hlMat) {
      highlighted.push([o, o.material]);
      o.material = hlMat;
    }
  }
  ext?.refresh();
}

function getElementPropertySets(modelId, expressID) {
  const sets = [];
  try {
    const relIds = api.GetLineIDsWithType(modelId, WebIFC.IFCRELDEFINESBYPROPERTIES);
    for (let i = 0; i < relIds.size(); i++) {
      const rel = api.GetLine(modelId, relIds.get(i));
      const related = rel.RelatedObjects || [];
      if (related.some(r => val(r) === expressID)) {
        const psetId = val(rel.RelatingPropertyDefinition);
        if (psetId != null) {
          const pset = api.GetLine(modelId, psetId, true);
          if (pset) sets.push(pset);
        }
      }
    }
  } catch (e) {
    console.warn("IFC: error leyendo IFCRELDEFINESBYPROPERTIES", e);
  }
  return sets;
}

async function describe(modelId, expressID) {
  let line;
  try { line = api.GetLine(modelId, expressID); } catch {}
  const cls = line ? (api.GetNameFromTypeCode?.(line.type) ?? "") : "";
  const skip = new Set(["type", "expressID", "GlobalId", "Name", "OwnerHistory", "ObjectPlacement", "Representation"]);
  const rows = [
    ["Clase IFC", cls],
    ["Nombre", val(line?.Name)],
    ["GlobalId", val(line?.GlobalId)],
    ["ExpressID", expressID]
  ];
  for (const [k, v] of Object.entries(line || {})) {
    if (skip.has(k) || v?.type === 5) continue;
    const x = val(v);
    if (x !== null && x !== undefined && x !== "" && typeof x !== "object") rows.push([k, x]);
  }

  const table = r => `<table class="ifc-tbl">${r.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;
  const pval = p => {
    for (const k of ["NominalValue", "LengthValue", "AreaValue", "VolumeValue", "WeightValue", "CountValue", "TimeValue"]) {
      if (p[k] != null) return val(p[k]);
    }
    return Array.isArray(p.EnumerationValues) ? p.EnumerationValues.map(val).join(", ") : "";
  };

  let html = table(rows);
  let sets = [];
  if (api.properties?.getPropertySets) {
    try { sets = await api.properties.getPropertySets(modelId, expressID, true); } catch {}
  }
  if (!sets || !sets.length) {
    sets = getElementPropertySets(modelId, expressID);
  }

  for (const ps of sets || []) {
    const items = (ps.HasProperties || ps.Quantities || []).map(p => [val(p.Name), pval(p)]);
    if (items.length) {
      html += `<p style="margin:8px 0 3px;color:#1f3a5f"><b>${esc(val(ps.Name) || "Propiedades")}</b></p>${table(items)}`;
    }
  }
  return { title: val(line?.Name) || cls || `Elemento ${expressID}`, html };
}

async function show(obj, where, mapPoint) {
  let g = obj;
  while (g && g.userData.modelId == null) g = g.parent;
  const id = obj.userData.expressID;
  highlight(g, id);
  const { title, html } = await describe(g.userData.modelId, id);

  if (where === "map") {
    return ctxRef.sceneView.openPopup({
      title,
      content: html,
      location: mapPoint
    });
  }
  closeOverlayPopup();
  const box = document.createElement("div");
  box.className = "ifc-popup";
  box.innerHTML = '<div class="ifc-popup-head"><b></b><button type="button" title="Cerrar">✕</button></div><div class="ifc-popup-body"></div>';
  box.querySelector("b").textContent = title;
  box.querySelector(".ifc-popup-body").innerHTML = html;
  box.querySelector("button").onclick = () => { closeOverlayPopup(); clearHighlight(); };
  document.getElementById("mapArea").append(box);
}

// Clic sobre los modelos colocados en el mapa 3D
function initPicking(ctx, reactiveUtils) {
  if (picking) return;
  picking = true;
  ctx.sceneView.on("click", e => {
    if (!ext?.camera || ctx.view().type !== "3d") return;
    const roots = [...ext.roots].filter(r => r.visible);
    if (!roots.length) return;

    roots.forEach(r => r.updateMatrixWorld(true));

    const ndc = new T.Vector2(
      (e.x / ctx.sceneView.width) * 2 - 1,
      -(e.y / ctx.sceneView.height) * 2 + 1
    );
    getRay().setFromCamera(ndc, ext.camera);

    const hit = pickObject(roots);
    if (!hit) {
      clearHighlight();
      return;
    }
    e.stopPropagation();
    show(hit, "map", e.mapPoint);
  });
  reactiveUtils.watch(() => ctx.sceneView.popup?.visible, v => {
    if (v === false) clearHighlight();
  });
}

/* ---------- API ---------- */
export async function loadIfc(file, ctx, opts = {}) {
  let step = "preparando", done = () => {};
  try {
    ctxRef = ctx;
    if (!opts.silent) await ctx.setMode("3D");
    done = showBusy(`Procesando "${file.name}"…`);
    await new Promise(r => setTimeout(r, 30));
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
    if (!placement) {
      done(); done = () => {};
      placement = await askPlacement(geo, ctx, tools, { c: center, k });
      if (!placement) { closeModel(group); disposeGroup(group); return; }
      done = showBusy("Colocando el modelo…");
    }

    step = "colocando el modelo";
    const sc = placement.scale > 0 ? placement.scale : k;
    group.scale.setScalar(sc);
    const span = (size / k) * sc;
    const mapMode = placement.where === "map";
    let root, target, sr;
    if (mapMode) {
      const r = await resolvePlacement(placement, ctx, tools);
      sr = new SpatialReference({ wkid: placement.outEpsg });
      target = new Point({ x: r.x, y: r.y, z: r.z, spatialReference: sr });
      if (placement.anchor === "center") {
        group.position.set(-center.x * sc, placement.snap ? -min.y * sc : -center.y * sc, -center.z * sc);
      }
      const pivot = new T.Group(); pivot.rotation.x = Math.PI / 2; pivot.add(group);
      const rot = new T.Group(); rot.rotation.z = (placement.angle || 0) * Math.PI / 180; rot.add(pivot);
      root = new T.Group(); root.add(rot);
      const sun = new T.DirectionalLight(0xffffff, 1.2);
      sun.position.set(300, -200, 800); root.add(sun, sun.target);

      new T.Matrix4()
        .fromArray(externalRenderers.renderCoordinateTransformAt(ctx.sceneView, [r.x, r.y, r.z], sr, new Array(16)))
        .decompose(root.position, root.quaternion, root.scale);

      ensureExternal(ctx, externalRenderers).addRoot(root);
    } else {
      initScene();
      group.position.copy(center).multiplyScalar(-sc);
      scene.add(group);
    }

    step = "añadiendo la capa";
    const layer = new GraphicsLayer({ title: opts.title || file.name.replace(/\.ifc$/i, "") });
    ctx.map.add(layer);
    ctx.layers.push(layer);
    if (mapMode) initPicking(ctx, reactiveUtils);
    const stops = [
      reactiveUtils.watch(() => layer.opacity, o => {
        setOpacity(group, o);
        if (mapMode) externalRenderers.requestRender(ctx.sceneView);
      }),
      reactiveUtils.watch(() => layer.visible, v => {
        if (mapMode) { root.visible = v; externalRenderers.requestRender(ctx.sceneView); }
        else if (v) setShown(layer); else if (shown === layer) { shown = null; refresh(); }
      })
    ];
    if (!mapMode) viewers.set(layer, group);
    const goTo = () => ctx.sceneView.goTo({ target, tilt: 60, scale: Math.max(150, span * 7) }).catch(() => {});
    layer.zoomHook = async () => {
      if (ctx.view().type !== "3d") await ctx.setMode("3D");
      layer.visible = true;
      ctx.entries.get(layer)?.refresh();
      if (mapMode) { root.visible = true; goTo(); } else { setShown(layer); fit(group); }
    };
    const entry = registerLayer(layer, {
      ctx, removable: true, is3D: true, source: { kind: "ifc", file, placement },
      onDuplicate: () => loadIfc(file, ctx, { title: `${layer.title} (copia)` }),
      onRemove: () => {
        stops.forEach(s => s.remove());
        if (mapMode) ext.removeRoot(root);
        else { scene.remove(group); viewers.delete(layer); if (shown === layer) shown = null; refresh(); }
        clearHighlight();
        closeModel(group);
        disposeGroup(group);
      }
    });

    if (mapMode) {
      entry.adjust = async () => {
        const nuevaPos = await askPlacement(geo, ctx, tools, { c: center, k });
        if (!nuevaPos || nuevaPos.where !== "map") return;
        Object.assign(placement, nuevaPos);
        const sc2 = placement.scale > 0 ? placement.scale : k;
        group.scale.setScalar(sc2);
        const r2 = await resolvePlacement(placement, ctx, tools);
        sr = new SpatialReference({ wkid: placement.outEpsg });
        target = new Point({ x: r2.x, y: r2.y, z: r2.z, spatialReference: sr });
        group.position.set(
          placement.anchor === "center" ? -center.x * sc2 : 0,
          placement.anchor === "center" ? (placement.snap ? -min.y * sc2 : -center.y * sc2) : 0,
          placement.anchor === "center" ? -center.z * sc2 : 0
        );
        new T.Matrix4()
          .fromArray(externalRenderers.renderCoordinateTransformAt(ctx.sceneView, [r2.x, r2.y, r2.z], sr, new Array(16)))
          .decompose(root.position, root.quaternion, root.scale);
        ext.refresh();
        goTo();
      };
    }

    if (mapMode) { if (!opts.silent) goTo(); }
    else { setShown(layer); fit(group); }
    if (!opts.silent) toast(mapMode ? `IFC colocado en el mapa` : `IFC cargado: ${group.children.length} elementos`);
    return layer;
  } catch (e) {
    console.error(e);
    if (opts.silent) throw e;
    alert(`No se pudo cargar el IFC "${file.name}".\nPaso: ${step}\n${e.message || e}`);
  } finally {
    done();
  }
}