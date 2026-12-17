// Georreferenciación de modelos IFC: lectura del sistema de referencia del fichero (IfcProjectedCRS / IfcMapConversion / IfcSite),
// ventana para elegir sistema de entrada y de salida, y cálculo de la posición reproyectada al vuelo.

const CRS = [
  [4326, "WGS84 (lon/lat) – EPSG:4326"],
  [25830, "ETRS89 UTM 30N – EPSG:25830"], [25829, "ETRS89 UTM 29N – EPSG:25829"], [25831, "ETRS89 UTM 31N – EPSG:25831"], [25828, "ETRS89 UTM 28N – EPSG:25828"],
  [3857, "Web Mercator – EPSG:3857"]
];
const val = v => (v && typeof v === "object" && "value" in v ? v.value : v);
const dms = a => (Array.isArray(a) && a.length >= 3 ? Math.sign(a[0]) * (Math.abs(a[0]) + (a[1] || 0) / 60 + (a[2] || 0) / 3600 + (a[3] || 0) / 3.6e9) : null);
const esc = v => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const crsInfo = c => {
  const name = String(val(c.Name) ?? "");
  const m = name.match(/EPSG\D{0,3}(\d{4,6})/i) || name.match(/^\s*(\d{4,6})\s*$/);
  return { name, description: val(c.Description), datum: val(c.GeodeticDatum), projection: val(c.MapProjection), zone: val(c.MapZone), epsg: m ? +m[1] : null };
};

// Lee lo que el IFC declara: { crs, map: {E, N, H, xa, xo, scale}, site: {lat, lon, elev} }
export function readGeoref(api, WebIFC, id) {
  const ids = type => { try { const l = api.GetLineIDsWithType(id, type); return Array.from({ length: l.size() }, (_, i) => l.get(i)); } catch { return []; } };
  const geo = {};
  try {
    const mc = ids(WebIFC.IFCMAPCONVERSION)[0];
    if (mc != null) {
      const m = api.GetLine(id, mc);
      const map = { E: +val(m.Eastings), N: +val(m.Northings), H: +(val(m.OrthogonalHeight) ?? 0), xa: +(val(m.XAxisAbscissa) ?? 1), xo: +(val(m.XAxisOrdinate) ?? 0), scale: +(val(m.Scale) ?? 1) };
      if (isFinite(map.E) && isFinite(map.N)) geo.map = map;
      const t = val(m.TargetCRS);
      if (t != null) geo.crs = crsInfo(api.GetLine(id, t));
    }
  } catch {}
  if (!geo.crs) try { const c = ids(WebIFC.IFCPROJECTEDCRS)[0]; if (c != null) geo.crs = crsInfo(api.GetLine(id, c)); } catch {}
  try {
    const st = api.GetLine(id, ids(WebIFC.IFCSITE)[0]);
    const lat = dms(st.RefLatitude?.map?.(v => v.value)), lon = dms(st.RefLongitude?.map?.(v => v.value));
    if (lat != null && lon != null && (lat || lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) geo.site = { lat, lon, elev: +(val(st.RefElevation) ?? 0) };
  } catch {}
  return geo;
}

// Reproyecta un punto entre sistemas (por código EPSG) con el motor de proyección del SDK
export function reproject({ projection, Point, SpatialReference }, x, y, from, to) {
  if (from === to) return { x, y };
  const p = projection.project(new Point({ x, y, spatialReference: { wkid: from } }), new SpatialReference({ wkid: to }));
  if (!p || !isFinite(p.x) || !isFinite(p.y)) throw new Error("No se puede reproyectar");
  return { x: p.x, y: p.y };
}

// Posición final: coordenadas en el sistema de salida y altura (apoyada en el terreno si se pide)
export async function resolvePlacement(pl, ctx, tools) {
  const out = reproject(tools, pl.x, pl.y, pl.inEpsg, pl.outEpsg);
  const wgs = reproject(tools, pl.x, pl.y, pl.inEpsg, 4326);
  let z = pl.z || 0;
  if (pl.snap) {
    try { z = (await ctx.map.ground.queryElevation(new tools.Point({ longitude: wgs.x, latitude: wgs.y }))).geometry.z || 0; } catch { z = 0; }
  }
  return { ...out, z, wgs };
}

// Ventana: devuelve { where: "map" | "viewer", inEpsg, outEpsg, x, y, z, angle, anchor, snap } o null si se cancela
export function askPlacement(geo, ctx, tools, model) { // model: { c: centro del modelo (ejes three.js), k: escala de unidades propuesta }
  return new Promise(resolve => {
    let inEpsg = 4326, x, y, z = 0, angle = 0, anchor = "center";
    // Coordenadas propias del modelo (centro): este = x, norte = -z, altura = y (three.js usa Y arriba)
    const own = (sc = model.k) => ({ E: model.c.x * sc, N: -model.c.z * sc, H: model.c.y * sc });
    const projected = Math.abs(own().E) > 1000 || Math.abs(own().N) > 1000;
    if (geo.map) { inEpsg = geo.crs?.epsg ?? "other"; ({ E: x, N: y, H: z } = geo.map); angle = +(Math.atan2(geo.map.xo, geo.map.xa) * 180 / Math.PI).toFixed(4); anchor = "origin"; }
    else if (geo.site) { ({ lon: x, lat: y, elev: z } = geo.site); anchor = "origin"; }
    else if (projected) { inEpsg = 25830; ({ E: x, N: y, H: z } = own()); } // el modelo ya viene en coordenadas de mapa
    else { const v = ctx.view(), c = v.center, near = c && v.scale < 2e6; x = near ? c.longitude : ctx.config.initialView.center[0]; y = near ? c.latitude : ctx.config.initialView.center[1]; }

    const inList = [...CRS];
    if (typeof inEpsg === "number" && !inList.some(([v]) => v === inEpsg)) inList.unshift([inEpsg, `EPSG:${inEpsg} (detectado en el IFC)`]);
    inList.push(["other", "Otro (indicar EPSG)…"]);

    const lines = [];
    lines.push(geo.crs ? `Sistema de referencia del IFC: ${geo.crs.name || "(sin nombre)"}${geo.crs.epsg ? ` → EPSG:${geo.crs.epsg}` : " (no se reconoce el código EPSG)"}` : "El fichero no declara sistema de referencia (no hay IfcProjectedCRS).");
    if (geo.crs) { const d = [geo.crs.description, geo.crs.datum && `datum ${geo.crs.datum}`, geo.crs.projection, geo.crs.zone && `zona ${geo.crs.zone}`].filter(Boolean).join(" · "); if (d) lines.push(d); }
    if (geo.map) lines.push(`Origen del modelo (IfcMapConversion): Este ${geo.map.E}, Norte ${geo.map.N}, Altura ${geo.map.H}`);
    if (geo.site) lines.push(`IfcSite: latitud ${geo.site.lat.toFixed(6)}, longitud ${geo.site.lon.toFixed(6)}`);
    { const o = own(); lines.push(`Coordenadas propias del modelo (centro): Este ${o.E.toFixed(2)}, Norte ${o.N.toFixed(2)}, Altura ${o.H.toFixed(2)}`); }
    if (!geo.map && !geo.site) lines.push(projected ? "Las coordenadas del propio modelo parecen de un sistema proyectado: se propone ETRS89 UTM 30N con su posición real (cámbialo si no es el tuyo)." : "Sin coordenadas de situación: se propone el centro de la vista actual.");

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" style="width:min(720px,94vw)">
      <h3>Posición del modelo IFC</h3>
      <div class="preview" style="padding:8px 10px;font-size:12px;line-height:1.5">${lines.map(l => `<div>${esc(l)}</div>`).join("")}</div>
      <div><button id="pOwn" type="button" style="padding:5px 10px;cursor:pointer">Usar las coordenadas del propio modelo</button></div>
      <div class="modal-row">
        <label>Sistema de entrada<select id="pIn">${inList.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></label>
        <label id="pOtherW" hidden>EPSG<input id="pOther" type="number" placeholder="p. ej. 25830"></label>
      </div>
      <div class="modal-row">
        <label><span id="pXl"></span><input id="pX" type="number" step="any"></label>
        <label><span id="pYl"></span><input id="pY" type="number" step="any"></label>
        <label>Altura Z (m)<input id="pZ" type="number" step="any"></label>
        <label>Rotación (° antihorario desde el este)<input id="pA" type="number" step="any"></label>
        <label>Escala de unidades (× a metros)<input id="pS" type="number" step="any"></label>
      </div>
      <div class="modal-row">
        <label>Sistema de salida<select id="pOut">${CRS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></label>
        <label>Punto de inserción<select id="pAnchor"><option value="origin">Origen del modelo</option><option value="center">Centro del modelo</option></select></label>
        <label class="chk"><input id="pSnap" type="checkbox" checked> Apoyar sobre el terreno</label>
      </div>
      <p class="hint" id="pPrev"></p>
      <div class="modal-actions"><button id="pCancel" type="button">Cancelar</button><button id="pViewer" type="button">Solo ver el modelo</button><button id="pOk" type="button" class="primary">Colocar en el mapa</button></div></div>`;
    document.body.append(overlay);
    const $ = s => overlay.querySelector(s);
    const sIn = $("#pIn"), sOut = $("#pOut");
    sIn.value = inEpsg; sOut.value = 4326; $("#pAnchor").value = anchor;
    $("#pX").value = x; $("#pY").value = y; $("#pZ").value = z; $("#pA").value = angle; $("#pS").value = model.k;

    const inCode = () => (sIn.value === "other" ? +$("#pOther").value : +sIn.value);
    const refresh = () => {
      const geog = inCode() === 4326;
      $("#pXl").textContent = geog ? "Longitud" : "Este (X)";
      $("#pYl").textContent = geog ? "Latitud" : "Norte (Y)";
      $("#pOtherW").hidden = sIn.value !== "other";
      try {
        const o = reproject(tools, +$("#pX").value, +$("#pY").value, inCode(), +sOut.value);
        const w = reproject(tools, +$("#pX").value, +$("#pY").value, inCode(), 4326);
        $("#pPrev").textContent = `Posición reproyectada (EPSG:${sOut.value}): ${o.x.toFixed(+sOut.value === 4326 ? 6 : 2)}, ${o.y.toFixed(+sOut.value === 4326 ? 6 : 2)}  ·  WGS84: ${w.x.toFixed(6)}, ${w.y.toFixed(6)}`;
      } catch { $("#pPrev").textContent = "No se puede reproyectar con estos valores: revisa el sistema de entrada y las coordenadas."; }
    };
    overlay.addEventListener("input", refresh);
    const close = r => { document.removeEventListener("keydown", onKey); overlay.remove(); resolve(r); };
    const onKey = e => { if (e.key === "Escape") close(null); };
    document.addEventListener("keydown", onKey);
    const commit = where => {
      const r = { where, inEpsg: inCode(), outEpsg: +sOut.value, x: +$("#pX").value, y: +$("#pY").value, z: +$("#pZ").value || 0, angle: +$("#pA").value || 0, anchor: $("#pAnchor").value, snap: $("#pSnap").checked, scale: +$("#pS").value > 0 ? +$("#pS").value : model.k };
      if (where === "map") {
        try { reproject(tools, r.x, r.y, r.inEpsg, r.outEpsg); } catch { return alert("No se puede reproyectar con estos valores. Revisa el sistema de entrada y las coordenadas."); }
      }
      close(r);
    };
    $("#pOwn").onclick = () => {
      const o = own(+$("#pS").value > 0 ? +$("#pS").value : model.k);
      if (inCode() === 4326) sIn.value = 25830; // coordenadas de mapa: sistema proyectado
      $("#pX").value = +o.E.toFixed(3); $("#pY").value = +o.N.toFixed(3); $("#pZ").value = +o.H.toFixed(3); $("#pA").value = 0; $("#pAnchor").value = "center";
      refresh();
    };
    $("#pCancel").onclick = () => close(null);
    $("#pViewer").onclick = () => commit("viewer");
    $("#pOk").onclick = () => commit("map");
    refresh();
  });
}
