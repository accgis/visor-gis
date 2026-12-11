// Ventana de vista previa para CSV: elegir separador, columnas X / Y / Z y sistema de coordenadas.

export function guessDelimiter(text) {
  const first = text.split(/\r?\n/, 1)[0] || "";
  return [";", "\t", ",", "|"].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
}

// Parser CSV con comillas, comillas escapadas y saltos de línea dentro de campos
export function parseCsv(text, delimiter) {
  const rows = []; let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = ""; rows.push(row); row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ""));
}

const NAMES = {
  x: ["x", "lon", "lng", "long", "longitude", "longitud", "este", "easting", "coord_x", "coordenada_x", "utm_x", "coordx"],
  y: ["y", "lat", "latitude", "latitud", "norte", "northing", "coord_y", "coordenada_y", "utm_y", "coordy"],
  z: ["z", "alt", "altitude", "altitud", "elevation", "elevacion", "elevación", "cota", "height", "altura", "coord_z"]
};
const CRS = [
  [4326, "WGS84 (grados lon/lat) – EPSG:4326"],
  [25830, "ETRS89 UTM 30N – EPSG:25830"],
  [25829, "ETRS89 UTM 29N – EPSG:25829"],
  [25831, "ETRS89 UTM 31N – EPSG:25831"],
  [25828, "ETRS89 UTM 28N (Canarias) – EPSG:25828"],
  [3857, "Web Mercator – EPSG:3857"],
  ["other", "Otro (indicar EPSG)…"]
];
const esc = v => String(v).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const guessCol = (header, names) => header.findIndex(h => names.includes(h.toLowerCase().replace(/\s+/g, "_")));

// Devuelve { header, rows, xi, yi, zi, wkid } o null si se cancela. rows incluye la fila de cabecera en [0].
export function askCsv(text, fileName) {
  return new Promise(resolve => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <h3>Cargar CSV: <span class="fname"></span></h3>
        <div class="modal-row">
          <label>Separador <select id="cDelim"><option value=";">Punto y coma ( ; )</option><option value=",">Coma ( , )</option><option value="&#9;">Tabulador</option><option value="|">Barra ( | )</option></select></label>
          <label>Sistema de coordenadas <select id="cCrs">${CRS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
          <label id="cEpsgWrap" hidden>EPSG <input id="cEpsg" type="number" placeholder="p. ej. 25830"></label>
        </div>
        <div class="modal-row">
          <label>X / Longitud <select id="cX"></select></label>
          <label>Y / Latitud <select id="cY"></select></label>
          <label>Z / Altura (opcional) <select id="cZ"></select></label>
        </div>
        <div class="preview"><table></table></div>
        <p class="hint"></p>
        <div class="modal-actions"><button id="cCancel" type="button">Cancelar</button><button id="cOk" type="button" class="primary">Cargar</button></div>
      </div>`;
    overlay.querySelector(".fname").textContent = fileName;
    document.body.appendChild(overlay);
    const $ = s => overlay.querySelector(s);
    const delim = $("#cDelim"), crs = $("#cCrs"), selX = $("#cX"), selY = $("#cY"), selZ = $("#cZ");
    let rows = [], header = [];

    const close = result => { document.removeEventListener("keydown", onKey); overlay.remove(); resolve(result); };
    const onKey = e => { if (e.key === "Escape") close(null); };
    document.addEventListener("keydown", onKey);

    function render() {
      const xi = +selX.value, yi = +selY.value, zi = +selZ.value;
      const badge = i => (i === xi ? '<b class="tag x">X</b>' : i === yi ? '<b class="tag y">Y</b>' : i === zi ? '<b class="tag z">Z</b>' : "");
      const body = rows.slice(1, 9).map(r => `<tr>${header.map((_, i) => `<td>${esc(r[i] ?? "")}</td>`).join("")}</tr>`).join("");
      $("table").innerHTML = `<thead><tr>${header.map((h, i) => `<th>${badge(i)}${esc(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody>`;
      $(".hint").textContent = `Vista previa de las primeras ${Math.min(8, rows.length - 1)} de ${rows.length - 1} filas.`;
    }

    function load(keepSelection) {
      rows = parseCsv(text, delim.value);
      const names = (rows[0] || []).map((h, i) => h.trim() || `columna ${i + 1}`);
      const seen = {};
      header = names.map(h => (seen[h] = (seen[h] || 0) + 1) > 1 ? `${h}_${seen[h]}` : h);
      const opts = (none) => (none ? '<option value="-1">— ninguna —</option>' : "") + header.map((h, i) => `<option value="${i}">${esc(h)}</option>`).join("");
      const prev = [selX.value, selY.value, selZ.value];
      selX.innerHTML = opts(false); selY.innerHTML = opts(false); selZ.innerHTML = opts(true);
      if (keepSelection && prev[0] < header.length) { [selX.value, selY.value, selZ.value] = prev; }
      else {
        const gx = guessCol(header, NAMES.x), gy = guessCol(header, NAMES.y), gz = guessCol(header, NAMES.z);
        selX.value = gx >= 0 ? gx : 0; selY.value = gy >= 0 ? gy : Math.min(1, header.length - 1); selZ.value = gz >= 0 ? gz : -1;
        // Si los valores no caben en grados, proponemos UTM 30N
        const num = v => Number(String(v ?? "").trim().replace(",", "."));
        const sample = rows.slice(1, 20);
        if (sample.some(r => Math.abs(num(r[selX.value])) > 180 || Math.abs(num(r[selY.value])) > 90)) crs.value = "25830";
      }
      render();
    }

    delim.value = guessDelimiter(text);
    delim.onchange = () => load(false);
    [selX, selY, selZ].forEach(s => (s.onchange = render));
    crs.onchange = () => ($("#cEpsgWrap").hidden = crs.value !== "other");
    $("#cCancel").onclick = () => close(null);
    overlay.addEventListener("mousedown", e => { if (e.target === overlay) close(null); });
    $("#cOk").onclick = () => {
      const xi = +selX.value, yi = +selY.value;
      if (xi === yi) return alert("X e Y no pueden ser la misma columna.");
      const wkid = crs.value === "other" ? +$("#cEpsg").value : +crs.value;
      if (!wkid) return alert("Indica el código EPSG.");
      close({ header, rows, xi, yi, zi: +selZ.value, wkid });
    };
    load(false);
  });
}
