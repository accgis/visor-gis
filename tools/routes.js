// Herramienta de cálculo de múltiples rutas (Botón 3).
// Calcula hasta N rutas reales por carretera (OSRM / OpenStreetMap) entre un punto de origen
// marcado en el mapa y los destinos más cercanos de una capa del visor dentro de una distancia máxima.

const ROUTE_COLORS = [
  [61, 139, 253],   // azul
  [46, 139, 87],    // verde
  [230, 126, 34],   // naranja
  [155, 89, 182],   // morado
  [231, 76, 60],    // rojo
  [26, 188, 156],   // turquesa
  [241, 196, 15]    // amarillo
];

const NAME_PRIORITY = ["nombre", "NOMBRE", "Nombre", "name", "NAME", "Name", "titulo", "TITULO", "descripcion", "DESCRIPCION"];

export function initRoutesTool(ctx) {
  const btn = document.getElementById("btnTool3");
  const panel = document.getElementById("editPanel");
  const titleEl = document.getElementById("rpTitle");
  const body = document.getElementById("rpBody");
  const closeBtn = document.getElementById("rpClose");
  if (!btn || !panel || !body) return;

  let active = false;
  let picking = false;
  let clickHandle = null;
  let routeLayer = null;
  let originPt = null;
  let results = []; // [{ name, km, min, dest, paths, color }]

  const ensureRouteLayer = async () => {
    if (routeLayer) return routeLayer;
    const [GraphicsLayer] = await $arcgis.import(["@arcgis/core/layers/GraphicsLayer.js"]);
    routeLayer = new GraphicsLayer({ title: "Múltiples Rutas OSRM", listMode: "hide" });
    ctx.map.add(routeLayer);
    return routeLayer;
  };

  // Distancia en línea recta (Haversine) en km
  const distanceKm = (p1, p2) => {
    const R = 6371;
    const toRad = d => (d * Math.PI) / 180;
    const dLat = toRad(p2.latitude - p1.latitude);
    const dLon = toRad(p2.longitude - p1.longitude);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(p1.latitude)) * Math.cos(toRad(p2.latitude)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  // Consulta de ruta real por carretera a OSRM
  const fetchRoadRoute = async (p1, p2) => {
    const url = `https://router.project-osrm.org/route/v1/driving/${p1.longitude},${p1.latitude};${p2.longitude},${p2.latitude}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("OSRM no disponible");
    const data = await res.json();
    if (!data.routes?.length) throw new Error("Sin ruta");
    const r = data.routes[0];
    return {
      km: r.distance / 1000,
      min: Math.round(r.duration / 60),
      paths: [r.geometry.coordinates]
    };
  };

  // Obtiene la lista de campos disponibles de una capa
  const getLayerFields = async layer => {
    if (!layer) return [];
    if (Array.isArray(layer.fields) && layer.fields.length) {
      return layer.fields.map(f => ({ name: f.name, alias: f.alias || f.name }));
    }
    if (typeof layer.queryFeatures === "function") {
      try {
        const q = await layer.queryFeatures({ where: "1=1", outFields: ["*"], returnGeometry: false, num: 1 });
        const attrs = q.features?.[0]?.attributes;
        if (attrs) return Object.keys(attrs).map(k => ({ name: k, alias: k }));
      } catch {}
    }
    const sample = layer.graphics?.items?.find(g => g.attributes)?.attributes;
    if (sample) return Object.keys(sample).map(k => ({ name: k, alias: k }));
    return [];
  };

  // Obtiene los destinos (lat/lon + nombre según el campo elegido) de cualquier capa compatible del visor
  const getLayerDestinations = async (layer, nameField) => {
    const [webMercatorUtils] = await $arcgis.import(["@arcgis/core/geometry/support/webMercatorUtils.js"]);

    const toLatLon = geom => {
      if (!geom) return null;
      let pt = geom.type === "point" ? geom : geom.extent?.center;
      if (!pt) return null;
      if (pt.latitude != null && pt.longitude != null) {
        return { latitude: pt.latitude, longitude: pt.longitude };
      }
      if (pt.spatialReference?.isWebMercator) {
        const g = webMercatorUtils.webMercatorToGeographic(pt);
        return { latitude: g.y, longitude: g.x };
      }
      return null;
    };

    const pickName = (attrs, idx) => {
      if (!attrs) return `Destino ${idx + 1}`;
      if (nameField && attrs[nameField] != null && String(attrs[nameField]).trim() !== "") {
        return String(attrs[nameField]);
      }
      for (const k of [...NAME_PRIORITY, "id", "ID", "OBJECTID"]) {
        if (attrs[k] != null && String(attrs[k]).trim() !== "") return String(attrs[k]);
      }
      return `Destino ${idx + 1}`;
    };

    let graphics = [];
    if (typeof layer.queryFeatures === "function") {
      try {
        const q = await layer.queryFeatures({ where: "1=1", outFields: ["*"], returnGeometry: true });
        graphics = q.features || [];
      } catch {
        graphics = [];
      }
    } else if (layer.graphics?.items) {
      graphics = layer.graphics.items;
    }

    const out = [];
    graphics.forEach((f, i) => {
      const ll = toLatLon(f.geometry);
      if (ll) out.push({ name: pickName(f.attributes, i), ...ll });
    });
    return out;
  };

  const getSelectableLayers = () => {
    return (ctx.layers || []).filter(l => {
      if (!l || l === routeLayer || l.listMode === "hide") return false;
      return typeof l.queryFeatures === "function" || l.graphics?.length > 0;
    });
  };

  const drawAll = async () => {
    const layer = await ensureRouteLayer();
    layer.removeAll();
    const [Graphic] = await $arcgis.import(["@arcgis/core/Graphic.js"]);

    if (originPt) {
      layer.add(new Graphic({
        geometry: originPt,
        symbol: { type: "simple-marker", color: [255, 255, 255], size: 12, outline: { color: [31, 58, 95], width: 2.5 } }
      }));
    }

    results.forEach((r, idx) => {
      layer.add(new Graphic({
        geometry: { type: "polyline", paths: r.paths },
        symbol: { type: "simple-line", color: r.color, width: 3.5 }
      }));
      layer.add(new Graphic({
        geometry: { type: "point", latitude: r.dest.latitude, longitude: r.dest.longitude },
        symbol: {
          type: "simple-marker",
          color: r.color,
          size: 9,
          outline: { color: [255, 255, 255], width: 1.5 }
        },
        popupTemplate: {
          title: `${idx + 1}. ${r.name}`,
          content: `Distancia: <b>${r.km.toFixed(2)} km</b><br>Tiempo estimado: <b>~${r.min} min</b>`
        }
      }));
    });
  };

  const stopPicking = () => {
    picking = false;
    clickHandle?.remove();
    clickHandle = null;
    body.querySelector("#rPickO")?.classList.remove("active");
    ctx.view().container.style.cursor = "";
  };

  const close = () => {
    stopPicking();
    active = false;
    btn.classList.remove("active");
    panel.classList.add("hidden");
    body.replaceChildren();
  };

  const renderUI = () => {
    const layers = getSelectableLayers();
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;gap:8px;font-size:10px;color:#fff;";
    wrap.innerHTML = `
      <div class="r-sec">
        <div class="r-lbl">1. Punto de origen</div>
        <button type="button" id="rPickO" class="r-btn" style="width:100%;margin-top:4px;">📍 Seleccionar origen en el mapa</button>
        <div id="rOriginInfo" style="margin-top:4px;color:rgba(255,255,255,.7);font-size:9px;">
          ${originPt ? `Origen: ${originPt.latitude.toFixed(5)}, ${originPt.longitude.toFixed(5)}` : "Sin punto de origen seleccionado."}
        </div>
      </div>

      <label class="r-field">2. Capa de destinos
        <select id="rLayer" class="r-inp">
          ${layers.length
            ? layers.map((l, i) => `<option value="${i}">${l.title || `Capa ${i + 1}`}</option>`).join("")
            : `<option value="">(No hay capas con puntos en el visor)</option>`}
        </select>
      </label>

      <label class="r-field">3. Campo para el nombre
        <select id="rNameField" class="r-inp">
          <option value="">(Automático)</option>
        </select>
      </label>

      <div style="display:flex;gap:6px;">
        <label class="r-field" style="flex:1">Nº de rutas
          <input id="rCount" type="number" min="1" max="20" step="1" value="5" class="r-inp">
        </label>
        <label class="r-field" style="flex:1">Dist. máx. (km)
          <input id="rMaxKm" type="number" min="1" max="1000" step="1" value="50" class="r-inp">
        </label>
      </div>

      <button type="button" id="rCalc" class="r-btn" style="background:var(--accent);border-color:var(--accent);font-weight:600;">Calcular rutas</button>

      <div id="rStatus" style="font-size:9px;color:#a9c4e8;min-height:14px;"></div>

      <div id="rList" style="display:flex;flex-direction:column;gap:4px;"></div>

      <div style="display:flex;gap:4px;margin-top:2px;">
        <button type="button" id="rExport" class="r-btn" style="flex:1">⬇️ GeoJSON</button>
        <button type="button" id="rClear" class="r-btn" style="flex:1">Limpiar</button>
      </div>
    `;

    const style = document.createElement("style");
    style.textContent = `
      .r-sec { border-bottom:1px solid rgba(255,255,255,.14); padding-bottom:8px; }
      .r-lbl { font-size:10px; font-weight:600; color:#a9c4e8; text-transform:uppercase; letter-spacing:.05em; }
      .r-field { display:flex; flex-direction:column; gap:3px; font-size:10px; color:rgba(255,255,255,.9); }
      .r-inp { background:rgba(255,255,255,.1); color:#fff; border:1px solid rgba(255,255,255,.22); border-radius:4px; padding:5px 6px; font-size:10px; width:100%; }
      .r-inp option { background:#1f3a5f; color:#fff; }
      .r-btn { background:rgba(255,255,255,.14); color:#fff; border:1px solid rgba(255,255,255,.2); border-radius:4px; padding:6px 8px; font-size:10px; cursor:pointer; }
      .r-btn:hover { background:rgba(255,255,255,.25); }
      .r-btn.active { background:var(--accent); border-color:var(--accent); }
      .r-item { display:flex; align-items:center; justify-content:space-between; gap:6px; padding:6px; background:rgba(255,255,255,.08); border:1px solid rgba(255,255,255,.14); border-radius:4px; font-size:9px; }
      .r-dot { width:8px; height:8px; border-radius:50%; flex-shrink:0; }
      .r-gm { border:0; background:rgba(255,255,255,.16); color:#fff; border-radius:3px; padding:3px 6px; font-size:9px; cursor:pointer; }
      .r-gm:hover { background:var(--accent); }
    `;
    wrap.prepend(style);
    body.replaceChildren(wrap);

    const $ = id => wrap.querySelector("#" + id);

    // Rellena el selector de campos según la capa elegida
    const refreshNameFields = async () => {
      const idx = $("rLayer").value;
      const sel = $("rNameField");
      sel.innerHTML = `<option value="">(Automático)</option>`;
      if (idx === "" || !layers[idx]) return;

      const fields = await getLayerFields(layers[idx]);
      fields.forEach(f => {
        const opt = document.createElement("option");
        opt.value = f.name;
        opt.textContent = f.alias !== f.name ? `${f.alias} (${f.name})` : f.name;
        sel.appendChild(opt);
      });

      // Preselección inteligente si existe un campo típico de nombre
      const preferred = fields.find(f => NAME_PRIORITY.includes(f.name));
      if (preferred) sel.value = preferred.name;
    };

    $("rLayer").addEventListener("change", refreshNameFields);
    refreshNameFields();

    const renderList = () => {
      const list = $("rList");
      list.replaceChildren();
      results.forEach((r, i) => {
        const div = document.createElement("div");
        div.className = "r-item";
        const c = `rgb(${r.color.join(",")})`;
        div.innerHTML = `
          <span class="r-dot" style="background:${c}"></span>
          <div style="flex:1;min-width:0;">
            <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${i + 1}. ${r.name}</div>
            <div style="color:rgba(255,255,255,.72);">${r.km.toFixed(2)} km · ~${r.min} min</div>
          </div>
          <button type="button" class="r-gm" title="Abrir en Google Maps">🗺️</button>
        `;
        div.querySelector(".r-gm").onclick = () => {
          const o = `${originPt.latitude.toFixed(6)},${originPt.longitude.toFixed(6)}`;
          const d = `${r.dest.latitude.toFixed(6)},${r.dest.longitude.toFixed(6)}`;
          window.open(`https://www.google.com/maps/dir/?api=1&origin=${o}&destination=${d}&travelmode=driving`, "_blank", "noopener,noreferrer");
        };
        list.appendChild(div);
      });
    };

    $("rPickO").onclick = () => {
      if (picking) { stopPicking(); return; }
      picking = true;
      $("rPickO").classList.add("active");
      ctx.view().container.style.cursor = "crosshair";
      clickHandle = ctx.view().on("click", async e => {
        if (!e.mapPoint) return;
        e.stopPropagation();
        originPt = e.mapPoint;
        $("rOriginInfo").textContent = `Origen: ${originPt.latitude.toFixed(5)}, ${originPt.longitude.toFixed(5)}`;
        stopPicking();
        await drawAll();
      });
    };

    $("rCalc").onclick = async () => {
      if (!originPt) { alert("Selecciona primero el punto de origen en el mapa."); return; }
      const idx = $("rLayer").value;
      if (idx === "" || !layers[idx]) { alert("Carga primero una capa con puntos/destinos en el visor."); return; }

      const nameField = $("rNameField").value;
      const maxRoutes = Math.max(1, parseInt($("rCount").value, 10) || 5);
      const maxKm = Math.max(1, parseFloat($("rMaxKm").value) || 50);

      $("rStatus").textContent = "Leyendo destinos de la capa…";
      results = [];
      renderList();

      const allDests = await getLayerDestinations(layers[idx], nameField);
      const candidates = allDests
        .map(d => ({ ...d, straightKm: distanceKm(originPt, d) }))
        .filter(d => d.straightKm <= maxKm)
        .sort((a, b) => a.straightKm - b.straightKm)
        .slice(0, maxRoutes * 2);

      if (!candidates.length) {
        $("rStatus").textContent = `No hay destinos a menos de ${maxKm} km en línea recta.`;
        await drawAll();
        return;
      }

      for (let i = 0; i < candidates.length && results.length < maxRoutes; i++) {
        const dest = candidates[i];
        $("rStatus").textContent = `Calculando ruta ${i + 1}/${candidates.length} (OSRM)…`;
        try {
          const r = await fetchRoadRoute(originPt, dest);
          if (r.km <= maxKm) {
            results.push({
              name: dest.name,
              km: r.km,
              min: r.min,
              dest,
              paths: r.paths,
              color: ROUTE_COLORS[results.length % ROUTE_COLORS.length]
            });
          }
        } catch (err) {
          console.warn("Error OSRM en destino:", dest.name, err);
        }
      }

      results.sort((a, b) => a.km - b.km);
      $("rStatus").textContent = results.length
        ? `${results.length} ruta(s) encontradas dentro de ${maxKm} km.`
        : `Ninguna ruta por carretera quedó por debajo de ${maxKm} km.`;

      await drawAll();
      renderList();
    };

    $("rExport").onclick = () => {
      if (!results.length) { alert("Calcula primero las rutas para exportarlas."); return; }
      const geojson = {
        type: "FeatureCollection",
        features: results.map((r, i) => ({
          type: "Feature",
          properties: { orden: i + 1, destino: r.name, distancia_km: +r.km.toFixed(2), tiempo_min: r.min },
          geometry: { type: "LineString", coordinates: r.paths[0] }
        }))
      };
      const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: "application/geo+json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "rutas_multiples.geojson";
      a.click();
      URL.revokeObjectURL(a.href);
    };

    $("rClear").onclick = () => {
      stopPicking();
      originPt = null;
      results = [];
      routeLayer?.removeAll();
      $("rOriginInfo").textContent = "Sin punto de origen seleccionado.";
      $("rStatus").textContent = "";
      renderList();
    };

    renderList();
  };

  const open = () => {
    document.querySelectorAll("#mapToolsStack button.active").forEach(b => b.classList.remove("active"));
    active = true;
    btn.classList.add("active");
    titleEl.textContent = "Rutas";
    panel.classList.remove("hidden");
    renderUI();
  };

  btn.onclick = () => (active ? close() : open());
  closeBtn?.addEventListener("click", () => { if (active) close(); });
}