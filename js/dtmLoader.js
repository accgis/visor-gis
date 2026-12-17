// Modelos digitales del terreno (GeoTIFF) en la vista 3D.
// geotiff.js lee el raster en el navegador; con él se crean:
//  - una capa de elevación personalizada (relieve real: el terreno de la vista 3D usa los valores del MDT donde hay datos), y
//  - una imagen coloreada por altura con sombreado, sobre el terreno, para ver dónde está el MDT.
// Ambas forman una única capa en la lista (Vista 3D): visibilidad, transparencia (de la imagen), zoom, duplicar y eliminar.
import { registerLayer } from "./layers.js";
import { showBusy, toast } from "./ui.js";

const MAX_SAMPLER = 4096, MAX_IMAGE = 2048;
const WORLD_ELEVATION = "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer";
const STOPS = [[0, [56, 128, 69]], [0.25, [140, 181, 84]], [0.5, [237, 224, 130]], [0.75, [181, 130, 86]], [1, [245, 245, 245]]];
const ramp = t => {
  for (let i = 1; i < STOPS.length; i++) if (t <= STOPS[i][0]) { const [t0, c0] = STOPS[i - 1], [t1, c1] = STOPS[i], f = (t - t0) / (t1 - t0); return c0.map((v, k) => v + (c1[k] - v) * f); }
  return STOPS.at(-1)[1];
};

/* ---- Terreno combinado ----
   Una única capa de elevación recoge el terreno mundial de Esri y, encima, los MDT cargados (solo donde tienen datos).
   (Una capa de elevación solo con el MDT no sirve: fuera de él habría que devolver "sin datos", y el SDK lo trata como un
   valor real, de modo que todo el entorno se hundía y el MDT quedaba como una columna.) */
let mosaic = null; // { layer, items: [] }

function overlay(values, w, h, b, it) { // pinta en la tesela (w×h) los valores del MDT; b = [xmin, ymin, xmax, ymax] en Web Mercator
  let tl, tr, bl, br;
  try { [tl, tr, bl, br] = [[b[0], b[3]], [b[2], b[3]], [b[0], b[1]], [b[2], b[1]]].map(([x, y]) => it.toRaster(x, y)); } catch { return; }
  const xs = [tl[0], tr[0], bl[0], br[0]], ys = [tl[1], tr[1], bl[1], br[1]];
  if (Math.max(...xs) < it.minx || Math.min(...xs) > it.maxx || Math.max(...ys) < it.miny || Math.min(...ys) > it.maxy) return; // tesela fuera del MDT
  for (let j = 0; j < h; j++) {
    const t = j / (h - 1), lx = tl[0] + (bl[0] - tl[0]) * t, ly = tl[1] + (bl[1] - tl[1]) * t, rx = tr[0] + (br[0] - tr[0]) * t, ry = tr[1] + (br[1] - tr[1]) * t;
    for (let i = 0; i < w; i++) {
      const q = i / (w - 1), v = it.sample(lx + (rx - lx) * q, ly + (ry - ly) * q);
      if (!isNaN(v)) values[j * w + i] = v;
    }
  }
}

const refreshGround = ctx => { // obliga al terreno a pedir de nuevo las teselas
  if (!mosaic) return;
  ctx.map.ground.layers.remove(mosaic.layer);
  ctx.map.ground.layers.add(mosaic.layer);
};

function addItem(ctx, item, { BaseElevationLayer, ElevationLayer }) {
  if (!mosaic) {
    const base = new ElevationLayer({ url: WORLD_ELEVATION });
    const Mosaic = BaseElevationLayer.createSubclass({
      load() { this.addResolvingPromise(base.load()); },
      fetchTile(level, row, col, options) {
        return base.fetchTile(level, row, col, options).then(data => {
          const values = Float32Array.from(data.values);
          try {
            const half = 20037508.342789244, size = 40075016.68557849 / 2 ** level;
            const b = this.getTileBounds ? this.getTileBounds(level, row, col) : [-half + col * size, half - (row + 1) * size, -half + (col + 1) * size, half - row * size];
            for (const it of mosaic?.items || []) if (it.visible) overlay(values, data.width, data.height, b, it);
          } catch (e) { console.warn("MDT: error al combinar una tesela", e); }
          return { values, width: data.width, height: data.height, noDataValue: data.noDataValue, maxZError: data.maxZError };
        });
      }
    });
    mosaic = { items: [item], layer: new Mosaic({ title: "MDT cargados (elevación)" }) };
    ctx.map.ground.layers.add(mosaic.layer);
  } else { mosaic.items.push(item); refreshGround(ctx); }
}

function removeItem(ctx, item) {
  if (!mosaic) return;
  mosaic.items.splice(mosaic.items.indexOf(item), 1);
  if (mosaic.items.length) refreshGround(ctx);
  else { ctx.map.ground.layers.remove(mosaic.layer); mosaic = null; }
}

// Imagen coloreada por altura (rampa hipsométrica) con sombreado de relieve; sin datos = transparente
function colorize(dem) {
  const { W, H, z, resX, resY, geographic, lat0 } = dem;
  const cw = Math.min(W, MAX_IMAGE), ch = Math.max(1, Math.round(H * cw / W)), stx = W / cw, sty = H / ch;
  const step = Math.max(1, Math.floor(z.length / 20000)), sample = [];
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < z.length; i += step) if (!isNaN(z[i])) sample.push(z[i]);
  for (let i = 0; i < z.length; i++) { const v = z[i]; if (v < min) min = v; if (v > max) max = v; }
  sample.sort((a, b) => a - b);
  const lo = sample[Math.floor(sample.length * 0.02)] ?? 0, hi = sample[Math.floor(sample.length * 0.98)] ?? 1;
  const dx = geographic ? resX * 111320 * Math.cos(lat0 * Math.PI / 180) : resX, dy = geographic ? resY * 110540 : resY;
  const cv = document.createElement("canvas");
  cv.width = cw; cv.height = ch;
  const g = cv.getContext("2d"), img = g.createImageData(cw, ch);
  const at = (x, y) => z[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
  const s = Math.max(1, Math.round(stx));
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const sx = Math.min(W - 1, Math.floor((i + 0.5) * stx)), sy = Math.min(H - 1, Math.floor((j + 0.5) * sty)), v = z[sy * W + sx];
    if (isNaN(v)) continue;
    const nz = q => (isNaN(q) ? v : q);
    const dzdx = (nz(at(sx + s, sy)) - nz(at(sx - s, sy))) / (2 * s * dx) * 2, dzdy = (nz(at(sx, sy - s)) - nz(at(sx, sy + s))) / (2 * s * dy) * 2; // ×2: relieve algo exagerado
    const shade = Math.max(0, (0.5 * dzdx - 0.5 * dzdy + 0.7071) / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1)) / 0.7071; // luz desde el noroeste
    const m = Math.min(1.4, Math.max(0.35, shade)), c = ramp(Math.min(1, Math.max(0, (v - lo) / ((hi - lo) || 1)))), o = (j * cw + i) * 4;
    img.data[o] = Math.min(255, c[0] * m); img.data[o + 1] = Math.min(255, c[1] * m); img.data[o + 2] = Math.min(255, c[2] * m); img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return { canvas: cv, min, max };
}

// opts: silent (al recuperar la configuración), title, epsg
export async function loadDtm(file, ctx, opts = {}) {
  let step = "preparando", done = () => {};
  try {
    if (!opts.silent) await ctx.setMode("3D"); // los MDT se cargan en la vista 3D
    done = showBusy(`Procesando "${file.name}"…`);
    await new Promise(r => setTimeout(r, 30));
    step = "descargando las librerías";
    const GeoTIFF = await import("https://cdn.jsdelivr.net/npm/geotiff@2.1.3/+esm");
    const [BaseElevationLayer, ElevationLayer, MediaLayer, ImageElement, CornersGeoreference, Point, SpatialReference, Extent, projection, reactiveUtils] = await $arcgis.import([
      "@arcgis/core/layers/BaseElevationLayer.js", "@arcgis/core/layers/ElevationLayer.js", "@arcgis/core/layers/MediaLayer.js", "@arcgis/core/layers/support/ImageElement.js",
      "@arcgis/core/layers/support/CornersGeoreference.js", "@arcgis/core/geometry/Point.js", "@arcgis/core/geometry/SpatialReference.js",
      "@arcgis/core/geometry/Extent.js", "@arcgis/core/geometry/projection.js", "@arcgis/core/core/reactiveUtils.js"
    ]);
    await projection.load();

    step = "leyendo el GeoTIFF";
    const image = await (await GeoTIFF.fromBlob(file)).getImage();
    let bbox;
    try { bbox = image.getBoundingBox(); } catch { throw new Error("El TIFF no está georreferenciado (no trae coordenadas de ubicación)."); }
    const keys = image.getGeoKeys() || {};
    const valid = k => (keys[k] && keys[k] < 32767 ? keys[k] : null);
    let epsg = opts.epsg ?? valid("ProjectedCSTypeGeoKey") ?? valid("GeographicTypeGeoKey");
    if (!epsg) {
      epsg = parseInt(prompt("El TIFF no indica su sistema de coordenadas. Escribe el código EPSG (p. ej. 25830):", "25830"), 10);
      if (!epsg) throw new Error("Falta el sistema de coordenadas del TIFF.");
    }
    const [minx, miny, maxx, maxy] = bbox;
    const w0 = image.getWidth(), h0 = image.getHeight(), f = Math.min(1, MAX_SAMPLER / Math.max(w0, h0));
    const W = Math.max(2, Math.round(w0 * f)), H = Math.max(2, Math.round(h0 * f));
    const read = await image.readRasters({ samples: [0], ...(f < 1 && { width: W, height: H, resampleMethod: "nearest" }) });
    const nd = image.getGDALNoData();
    const z = Float32Array.from(read[0], v => (v === nd || !isFinite(v) || Math.abs(v) > 1e30 ? NaN : v));
    const geographic = epsg === 4326 || epsg === 4258 || epsg === 4269;
    const dem = { W, H, z, resX: (maxx - minx) / W, resY: (maxy - miny) / H, geographic, lat0: (miny + maxy) / 2 };

    step = "preparando la proyección";
    const rasterSR = new SpatialReference({ wkid: epsg }), mercSR = new SpatialReference({ wkid: 3857 });
    const proj = (x, y, from, to) => {
      if (from.wkid === to.wkid) return [x, y];
      const p = projection.project(new Point({ x, y, spatialReference: from }), to);
      if (!p || !isFinite(p.x)) throw new Error("No se puede reproyectar (revisa el sistema de coordenadas del TIFF).");
      return [p.x, p.y];
    };
    const corners = [[minx, maxy], [maxx, maxy], [maxx, miny], [minx, miny]].map(([x, y]) => proj(x, y, rasterSR, mercSR));
    const extent = new Extent({ xmin: Math.min(...corners.map(c => c[0])), xmax: Math.max(...corners.map(c => c[0])), ymin: Math.min(...corners.map(c => c[1])), ymax: Math.max(...corners.map(c => c[1])), spatialReference: mercSR });

    // Muestreo bilineal del MDT en coordenadas del raster
    const sample = (x, y) => {
      const u = (x - minx) / dem.resX - 0.5, v = (maxy - y) / dem.resY - 0.5;
      if (u < -0.5 || v < -0.5 || u > W - 0.5 || v > H - 0.5) return NaN;
      const i = Math.max(0, Math.min(W - 2, Math.floor(u))), j = Math.max(0, Math.min(H - 2, Math.floor(v)));
      const fu = Math.min(1, Math.max(0, u - i)), fv = Math.min(1, Math.max(0, v - j));
      const a = z[j * W + i], b = z[j * W + i + 1], c = z[(j + 1) * W + i], d = z[(j + 1) * W + i + 1];
      if (isNaN(a) || isNaN(b) || isNaN(c) || isNaN(d)) return NaN;
      return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
    };

    step = "preparando el relieve";
    const title = opts.title || file.name.replace(/\.tiff?$/i, "");
    const item = { visible: true, minx, miny, maxx, maxy, sample, toRaster: (x, y) => proj(x, y, mercSR, rasterSR) };
    addItem(ctx, item, { BaseElevationLayer, ElevationLayer });

    step = "creando la imagen coloreada";
    const { canvas, min, max } = colorize(dem);
    const pt = ([x, y]) => new Point({ x, y, spatialReference: mercSR });
    const media = new MediaLayer({
      title, spatialReference: mercSR, opacity: 0.8,
      source: [new ImageElement({ image: canvas, georeference: new CornersGeoreference({ topLeft: pt(corners[0]), topRight: pt(corners[1]), bottomRight: pt(corners[2]), bottomLeft: pt(corners[3]) }) })]
    });
    ctx.map.add(media);
    ctx.layers.push(media);
    const stop = reactiveUtils.watch(() => media.visible, v => { item.visible = v; refreshGround(ctx); }); // un solo interruptor para relieve e imagen
    const goTo = () => ctx.sceneView.goTo({ target: extent, tilt: 55 }).catch(() => {});
    media.zoomHook = async () => { // "Acercar a la capa"
      if (ctx.view().type !== "3d") await ctx.setMode("3D");
      goTo();
    };
    registerLayer(media, {
      ctx, removable: true, is3D: true, source: { kind: "dtm", file, epsg },
      onDuplicate: () => loadDtm(file, ctx, { title: `${media.title} (copia)`, epsg }),
      onRemove: () => { stop.remove(); removeItem(ctx, item); }
    });
    if (!opts.silent) {
      goTo();
      toast(`MDT cargado: ${w0}×${h0} px, altura ${min.toFixed(1)}–${max.toFixed(1)} m, EPSG:${epsg}`);
    }
    return media;
  } catch (e) {
    console.error(e);
    if (opts.silent) throw e;
    alert(`No se pudo cargar el MDT "${file.name}".\nPaso: ${step}\n${e.message || e}`);
  } finally {
    done();
  }
}
