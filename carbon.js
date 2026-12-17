// Calculadora de huella de carbono para camiones y maquinaria de obra.
// Utiliza OSRM (OpenStreetMap) para calcular la ruta real por carretera entre Origen y Destino,
// permite abrirla en Google Maps o exportarla en GeoJSON, y se despliega en el panel lateral derecho (#editPanel).

const VEHICLES = [
  { id: "van", name: "Furgoneta de obra (< 3,5 t)", mode: "km", factor: 0.24 },          // kg CO2e / km (diésel base)
  { id: "rigid_light", name: "Camión rígido (3,5 – 12 t)", mode: "km", factor: 0.52 },
  { id: "rigid_heavy", name: "Camión rígido pesado (> 12 t)", mode: "km", factor: 0.85 },
  { id: "tipper", name: "Camión basculante / bañera", mode: "km", factor: 0.98 },
  { id: "mixer", name: "Camión hormigonera", mode: "km", factor: 1.12 },
  { id: "trailer", name: "Tráiler articulado (40 t)", mode: "km", factor: 0.94 },
  { id: "excavator", name: "Retroexcavadora (por horas)", mode: "h", factor: 26.5 },    // kg CO2e / hora (diésel base)
  { id: "loader", name: "Pala cargadora (por horas)", mode: "h", factor: 22.0 },
  { id: "crane", name: "Grúa autopropulsada (por horas)", mode: "h", factor: 18.5 },
  { id: "roller", name: "Compactador / rodillo (por horas)", mode: "h", factor: 14.0 }
];

const FUELS = [
  { id: "diesel", name: "Diésel (B7)", mult: 1.0 },
  { id: "hvo", name: "HVO / Biocombustible", mult: 0.15 },
  { id: "gas", name: "Gas Natural (GNC / GNL)", mult: 0.82 },
  { id: "electric", name: "Eléctrico (BEV)", mult: 0.28 }
];

export function initCarbonTool(ctx) {
  const btn = document.getElementById("btnTool2");
  const panel = document.getElementById("editPanel");
  const titleEl = document.getElementById("rpTitle");
  const body = document.getElementById("rpBody");
  const closeBtn = document.getElementById("rpClose");
  if (!btn || !panel || !body) return;

  let active = false;
  let picking = null; // "origin" | "dest" | null
  let clickHandle = null;
  let routeLayer = null;
  let originPt = null;
  let destPt = null;
  let lastRoute = null; // { km, min, paths }

  const ensureRouteLayer = async () => {
    if (routeLayer) return routeLayer;
    const [GraphicsLayer] = await $arcgis.import(["@arcgis/core/layers/GraphicsLayer.js"]);
    routeLayer = new GraphicsLayer({ title: "Ruta Huella CO2", listMode: "hide" });
    ctx.map.add(routeLayer);
    return routeLayer;
  };

  // Distancia en línea recta (fórmula de Haversine) como respaldo si no hay red vial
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

  // Consulta la ruta real por carretera a OSRM (OpenStreetMap, sin API Key)
  const fetchRoadRoute = async (p1, p2) => {
    const url = `https://router.project-osrm.org/route/v1/driving/${p1.longitude},${p1.latitude};${p2.longitude},${p2.latitude}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("OSRM no disponible");
    const data = await res.json();
    if (!data.routes?.length) throw new Error("No se encontró ruta por carretera");
    const r = data.routes[0];
    return {
      km: r.distance / 1000,
      min: Math.round(r.duration / 60),
      paths: [r.geometry.coordinates] // [ [lon, lat], ... ]
    };
  };

  const drawRoute = async () => {
    const layer = await ensureRouteLayer();
    layer.removeAll();
    const [Graphic] = await $arcgis.import(["@arcgis/core/Graphic.js"]);

    if (originPt) {
      layer.add(new Graphic({
        geometry: originPt,
        symbol: { type: "simple-marker", color: [46, 139, 87], size: 10, outline: { color: [255, 255, 255], width: 1.5 } }
      }));
    }
    if (destPt) {
      layer.add(new Graphic({
        geometry: destPt,
        symbol: { type: "simple-marker", color: [217, 83, 79], size: 10, outline: { color: [255, 255, 255], width: 1.5 } }
      }));
    }
    if (originPt && destPt) {
      if (lastRoute?.paths) {
        // Ruta real por carretera (línea continua)
        layer.add(new Graphic({
          geometry: { type: "polyline", paths: lastRoute.paths },
          symbol: { type: "simple-line", color: [61, 139, 253], width: 4 }
        }));
      } else {
        // Respaldo en línea recta (línea discontinua)
        layer.add(new Graphic({
          geometry: {
            type: "polyline",
            paths: [[[originPt.longitude, originPt.latitude], [destPt.longitude, destPt.latitude]]]
          },
          symbol: { type: "simple-line", color: [61, 139, 253], width: 3, style: "dash" }
        }));
      }
    }
  };

  const stopPicking = () => {
    picking = null;
    clickHandle?.remove();
    clickHandle = null;
    body.querySelectorAll(".c-pick").forEach(b => b.classList.remove("active"));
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
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;gap:8px;font-size:10px;color:#fff;";
    wrap.innerHTML = `
      <div class="c-sec">
        <div class="c-lbl">1. Ruta / Ubicación</div>
        <div style="display:flex;gap:4px;margin-top:4px;">
          <button type="button" id="cPickO" class="c-btn c-pick" style="flex:1">📍 Origen</button>
          <button type="button" id="cPickD" class="c-btn c-pick" style="flex:1">🏁 Destino</button>
        </div>
        <div id="cCoords" style="margin-top:4px;color:rgba(255,255,255,.7);font-size:9px;line-height:1.4;">
          Sin puntos marcados en el mapa.
        </div>
      </div>

      <label class="c-field">Vehículo / Maquinaria
        <select id="cVeh" class="c-inp">
          ${VEHICLES.map(v => `<option value="${v.id}">${v.name}</option>`).join("")}
        </select>
      </label>

      <label class="c-field">Combustible
        <select id="cFuel" class="c-inp">
          ${FUELS.map(f => `<option value="${f.id}">${f.name}</option>`).join("")}
        </select>
      </label>

      <div id="cKmRow" style="display:flex;gap:6px;">
        <label class="c-field" style="flex:1">Distancia (km)
          <input id="cDist" type="number" min="0" step="0.1" value="0" class="c-inp">
        </label>
        <label class="c-field" style="width:72px">Factor vial
          <input id="cRoad" type="number" min="1" max="2.5" step="0.05" value="1.25" class="c-inp" title="Multiplicador sobre línea recta si no hay red vial">
        </label>
      </div>

      <label id="cHoursRow" class="c-field" hidden>Horas de trabajo
        <input id="cHours" type="number" min="0" step="0.5" value="8" class="c-inp">
      </label>

      <div style="display:flex;gap:6px;">
        <label class="c-field" style="flex:1">Nº viajes / u.
          <input id="cTrips" type="number" min="1" step="1" value="1" class="c-inp">
        </label>
        <label class="c-field" style="flex:1">Carga
          <select id="cLoad" class="c-inp">
            <option value="0.72">Vacío (0%)</option>
            <option value="0.86">Media (50%)</option>
            <option value="1" selected>Completa (100%)</option>
          </select>
        </label>
      </div>

      <label class="c-field">Alcance
        <select id="cScope" class="c-inp">
          <option value="1.22" selected>WTW (ciclo completo +22%)</option>
          <option value="1.0">TTW (solo escape)</option>
        </select>
      </label>

      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;padding:2px 0;">
        <input id="cRound" type="checkbox" checked style="accent-color:var(--accent)"> Ida y vuelta (×2)
      </label>

      <div id="cResult" style="margin-top:4px;padding:10px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:4px;">
        <div style="font-size:9px;text-transform:uppercase;color:#a9c4e8;letter-spacing:.05em;">Huella estimada</div>
        <div id="cVal" style="font-size:20px;font-weight:700;margin:2px 0;color:#fff;">0,00 kg CO₂e</div>
        <div id="cSub" style="font-size:9px;color:rgba(255,255,255,.75);">Marca origen y destino o introduce los datos.</div>
      </div>

      <div style="display:flex;gap:4px;margin-top:2px;">
        <button type="button" id="cGmaps" class="c-btn" style="flex:1" title="Abrir la ruta en Google Maps">🗺️ Google Maps</button>
        <button type="button" id="cExport" class="c-btn" style="flex:1" title="Descargar la ruta en formato GeoJSON">⬇️ GeoJSON</button>
      </div>
      <button type="button" id="cClear" class="c-btn" style="margin-top:2px;">Limpiar ruta y datos</button>
    `;

    const style = document.createElement("style");
    style.textContent = `
      .c-sec { border-bottom:1px solid rgba(255,255,255,.14); padding-bottom:8px; }
      .c-lbl { font-size:10px; font-weight:600; color:#a9c4e8; text-transform:uppercase; letter-spacing:.05em; }
      .c-field { display:flex; flex-direction:column; gap:3px; font-size:10px; color:rgba(255,255,255,.9); }
      .c-inp { background:rgba(255,255,255,.1); color:#fff; border:1px solid rgba(255,255,255,.22); border-radius:4px; padding:5px 6px; font-size:10px; width:100%; }
      .c-inp option { background:#1f3a5f; color:#fff; }
      .c-btn { background:rgba(255,255,255,.14); color:#fff; border:1px solid rgba(255,255,255,.2); border-radius:4px; padding:6px 8px; font-size:10px; cursor:pointer; }
      .c-btn:hover { background:rgba(255,255,255,.25); }
      .c-btn.active { background:var(--accent); border-color:var(--accent); }
    `;
    wrap.prepend(style);
    body.replaceChildren(wrap);

    const $ = id => wrap.querySelector("#" + id);

    const recalc = () => {
      const veh = VEHICLES.find(v => v.id === $("cVeh").value);
      const fuel = FUELS.find(f => f.id === $("cFuel").value);
      const isHours = veh.mode === "h";

      $("cKmRow").hidden = isHours;
      $("cHoursRow").hidden = !isHours;
      $("cRound").parentElement.hidden = isHours;

      const qty = isHours ? (parseFloat($("cHours").value) || 0) : (parseFloat($("cDist").value) || 0);
      const trips = Math.max(1, parseInt($("cTrips").value, 10) || 1);
      const load = parseFloat($("cLoad").value) || 1;
      const scope = parseFloat($("cScope").value) || 1;
      const round = !isHours && $("cRound").checked ? 2 : 1;

      const totalKg = qty * veh.factor * fuel.mult * load * scope * round * trips;
      const trees = totalKg / 22; // ~22 kg CO2 absorbidos por árbol/año

      if (totalKg >= 1000) {
        $("cVal").textContent = `${(totalKg / 1000).toFixed(2)} t CO₂e`;
      } else {
        $("cVal").textContent = `${totalKg.toFixed(2)} kg CO₂e`;
      }
      $("cSub").textContent = totalKg > 0
        ? `≈ ${Math.ceil(trees)} árbol(es)/año para compensar · ${trips} viaje(s)/u.`
        : (isHours ? "Introduce las horas de trabajo." : "Marca origen y destino o introduce los km.");
    };

    const updateDistanceFromPts = async (tryRoad = false) => {
      const coords = [];
      if (originPt) coords.push(`Origen: ${originPt.latitude.toFixed(5)}, ${originPt.longitude.toFixed(5)}`);
      if (destPt) coords.push(`Destino: ${destPt.latitude.toFixed(5)}, ${destPt.longitude.toFixed(5)}`);

      if (originPt && destPt) {
        if (tryRoad) {
          $("cCoords").textContent = "Calculando ruta por carretera…";
          try {
            lastRoute = await fetchRoadRoute(originPt, destPt);
            $("cDist").value = lastRoute.km.toFixed(2);
            $("cRoad").value = "1.00"; // Ya es distancia real por carretera
            coords.push(`Ruta: ${lastRoute.km.toFixed(2)} km (~${lastRoute.min} min)`);
          } catch (e) {
            console.warn("Fallo OSRM, usando línea recta:", e);
            lastRoute = null;
            const straight = distanceKm(originPt, destPt);
            const roadFactor = Math.max(1, parseFloat($("cRoad").value) || 1.25);
            $("cDist").value = (straight * roadFactor).toFixed(2);
            coords.push("Sin red vial: usando línea recta × factor");
          }
          await drawRoute();
        } else if (!lastRoute) {
          const straight = distanceKm(originPt, destPt);
          const roadFactor = Math.max(1, parseFloat($("cRoad").value) || 1.25);
          $("cDist").value = (straight * roadFactor).toFixed(2);
        }
      } else {
        lastRoute = null;
      }

      $("cCoords").textContent = coords.length ? coords.join(" · ") : "Sin puntos marcados en el mapa.";
      recalc();
    };

    const startPick = mode => {
      if (picking === mode) { stopPicking(); return; }
      stopPicking();
      picking = mode;
      $(mode === "origin" ? "cPickO" : "cPickD").classList.add("active");
      ctx.view().container.style.cursor = "crosshair";
      clickHandle = ctx.view().on("click", async e => {
        if (!e.mapPoint) return;
        e.stopPropagation();
        if (picking === "origin") originPt = e.mapPoint;
        else if (picking === "dest") destPt = e.mapPoint;
        stopPicking();
        await drawRoute();
        await updateDistanceFromPts(!!(originPt && destPt));
      });
    };

    $("cPickO").onclick = () => startPick("origin");
    $("cPickD").onclick = () => startPick("dest");

    $("cGmaps").onclick = () => {
      if (!originPt || !destPt) {
        alert("Marca primero el Origen y el Destino en el mapa.");
        return;
      }
      const o = `${originPt.latitude.toFixed(6)},${originPt.longitude.toFixed(6)}`;
      const d = `${destPt.latitude.toFixed(6)},${destPt.longitude.toFixed(6)}`;
      const url = `https://www.google.com/maps/dir/?api=1&origin=${o}&destination=${d}&travelmode=driving`;
      window.open(url, "_blank", "noopener,noreferrer");
    };

    $("cExport").onclick = () => {
      if (!originPt || !destPt) {
        alert("Marca primero el Origen y el Destino en el mapa.");
        return;
      }
      const veh = VEHICLES.find(v => v.id === $("cVeh").value);
      const fuel = FUELS.find(f => f.id === $("cFuel").value);
      const coords = lastRoute?.paths?.[0] || [
        [originPt.longitude, originPt.latitude],
        [destPt.longitude, destPt.latitude]
      ];
      const geojson = {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {
              tipo: "ruta",
              vehiculo: veh.name,
              combustible: fuel.name,
              distancia_km: parseFloat($("cDist").value) || 0,
              viajes: Math.max(1, parseInt($("cTrips").value, 10) || 1),
              ida_y_vuelta: $("cRound").checked,
              huella: $("cVal").textContent
            },
            geometry: { type: "LineString", coordinates: coords }
          },
          {
            type: "Feature",
            properties: { tipo: "origen" },
            geometry: { type: "Point", coordinates: [originPt.longitude, originPt.latitude] }
          },
          {
            type: "Feature",
            properties: { tipo: "destino" },
            geometry: { type: "Point", coordinates: [destPt.longitude, destPt.latitude] }
          }
        ]
      };
      const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: "application/geo+json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "ruta_huella_co2.geojson";
      a.click();
      URL.revokeObjectURL(a.href);
    };

    $("cClear").onclick = () => {
      stopPicking();
      originPt = null;
      destPt = null;
      lastRoute = null;
      routeLayer?.removeAll();
      $("cDist").value = 0;
      $("cRoad").value = "1.25";
      $("cTrips").value = 1;
      updateDistanceFromPts(false);
    };

    $("cRoad").addEventListener("input", () => updateDistanceFromPts(false));
    ["cVeh", "cFuel", "cDist", "cHours", "cTrips", "cLoad", "cScope", "cRound"].forEach(id => {
      $(id).addEventListener("input", recalc);
      $(id).addEventListener("change", recalc);
    });

    updateDistanceFromPts(false);
  };

  const open = () => {
    document.querySelectorAll("#mapToolsStack button.active").forEach(b => b.classList.remove("active"));
    active = true;
    btn.classList.add("active");
    titleEl.textContent = "Huella CO₂";
    panel.classList.remove("hidden");
    renderUI();
  };

  btn.onclick = () => (active ? close() : open());
  closeBtn?.addEventListener("click", () => { if (active) close(); });
}