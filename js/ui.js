// Utilidades de interfaz: menú contextual flotante y ventana de diálogo.
let current = null;

function closeMenu() {
  if (!current) return;
  current.el.remove();
  document.removeEventListener("mousedown", current.away, true);
  document.removeEventListener("keydown", current.key);
  current = null;
}

// items: [{ label, run, disabled?, danger?, title? }]
export function showMenu(anchor, items) {
  closeMenu();
  const el = document.createElement("div");
  el.className = "ctx-menu";
  for (const it of items) {
    const b = document.createElement("button");
    b.textContent = it.label;
    b.disabled = !!it.disabled;
    if (it.danger) b.className = "danger";
    if (it.title) b.title = it.title;
    b.onclick = () => { closeMenu(); Promise.resolve(it.run()).catch(e => alert(e.message || e)); };
    el.append(b);
  }
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.top = Math.max(8, Math.min(r.bottom + 2, innerHeight - el.offsetHeight - 8)) + "px";
  el.style.left = Math.max(8, r.right - el.offsetWidth) + "px";
  const away = e => { if (!el.contains(e.target)) closeMenu(); };
  const key = e => { if (e.key === "Escape") closeMenu(); };
  current = { el, away, key };
  document.addEventListener("mousedown", away, true);
  document.addEventListener("keydown", key);
}

// Ventana modal con título y contenido (nodo DOM). Se cierra con Cerrar, Esc o clic fuera.
export function showDialog(title, node) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  const card = document.createElement("div");
  card.className = "modal-card";
  const h = document.createElement("h3");
  h.textContent = title;
  const actions = document.createElement("div");
  actions.className = "modal-actions";
  actions.innerHTML = '<button class="primary" type="button">Cerrar</button>';
  card.append(h, node, actions);
  overlay.append(card);
  document.body.append(overlay);
  const close = () => { document.removeEventListener("keydown", onKey); overlay.remove(); };
  const onKey = e => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  actions.querySelector("button").onclick = close;
  overlay.addEventListener("mousedown", e => { if (e.target === overlay) close(); });
}

// Aviso de "trabajando…" mientras dura una tarea pesada; devuelve la función que lo quita
export function showBusy(msg) {
  const d = document.createElement("div");
  d.className = "busy";
  d.textContent = msg;
  document.body.append(d);
  return () => d.remove();
}

// Aviso breve en la parte inferior de la pantalla
export function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2500);
}

// Panel flotante con un deslizador de transparencia (0-100 %) que se aplica en directo.
// onChange recibe la opacidad (1 = opaco). Solo hay un panel flotante a la vez.
export function showOpacityPanel(title, opacity, onChange) {
  document.querySelector(".float-panel")?.remove();
  const p = document.createElement("div");
  p.className = "float-panel";
  p.innerHTML = '<b></b><label>Transparencia <span class="v"></span><input type="range" min="0" max="100" step="1"></label><div class="row"><button type="button" class="primary">Cerrar</button></div>';
  p.querySelector("b").textContent = title;
  const range = p.querySelector("input"), label = p.querySelector(".v");
  range.value = Math.round((1 - opacity) * 100);
  label.textContent = range.value + " %";
  range.oninput = () => { label.textContent = range.value + " %"; onChange(1 - range.value / 100); };
  p.querySelector("button").onclick = () => p.remove();
  document.getElementById("mapArea").append(p);
}
