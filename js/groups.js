// Grupos de capas del panel lateral. Los grupos solo organizan la lista (no cambian el mapa):
// el interruptor del grupo muestra u oculta todas sus capas. Un grupo vive en una sola sección (2D o 3D).
import { showMenu } from "./ui.js";

export function createGroup(ctx, { id = `g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name, is3D, collapsed = false }) {
  const li = document.createElement("li");
  li.className = "lgroup"; // (no "group": esa clase ya la usan los botones del encabezado)
  li.innerHTML = `<div class="ghead"><button class="caret" title="Contraer / expandir"></button><label><input type="checkbox" checked> <span class="name"></span></label><span class="icons"><span class="slot"></span><span class="slot"></span><span class="slot"></span><span class="slot"><button class="more" title="Más opciones">⋮</button></span></span></div><ul class="gchildren"></ul>`;
  const g = { id, name, is3D, collapsed, li, ul: li.querySelector(".gchildren"), input: li.querySelector("input"), members: new Set() };
  const caret = li.querySelector(".caret");
  const apply = () => { g.ul.hidden = g.collapsed; caret.textContent = g.collapsed ? "▸" : "▾"; };
  li.querySelector(".name").textContent = name;
  caret.onclick = () => { g.collapsed = !g.collapsed; apply(); };
  g.input.onchange = () => { for (const e of g.members) { e.layer.visible = g.input.checked; e.refresh(); } };
  const more = li.querySelector(".more");
  more.onclick = () => showMenu(more, [
    { label: "Cambiar nombre", run: () => { const t = prompt("Nombre del grupo", g.name)?.trim(); if (t) { g.name = t; li.querySelector(".name").textContent = t; } } },
    { label: "Desagrupar", run: () => deleteGroup(ctx, g) }
  ]);
  apply();
  ctx.groups.set(id, g);
  ctx.lists[is3D ? "3d" : "2d"].append(li);
  return g;
}

export function addToGroup(ctx, entry, g) {
  removeFromGroup(ctx, entry, false);
  g.ul.append(entry.li);
  g.members.add(entry);
  entry.group = g;
  syncGroup(g);
}

// moveOut=false: la capa se va a mover o eliminar en otro sitio
export function removeFromGroup(ctx, entry, moveOut = true) {
  const g = entry.group;
  if (!g) return;
  g.members.delete(entry);
  entry.group = null;
  if (moveOut) ctx.lists[entry.is3D ? "3d" : "2d"].append(entry.li);
  if (g.members.size) syncGroup(g); else deleteGroup(ctx, g);
}

export function deleteGroup(ctx, g) {
  for (const e of [...g.members]) { ctx.lists[e.is3D ? "3d" : "2d"].append(e.li); e.group = null; }
  g.members.clear();
  g.li.remove();
  ctx.groups.delete(g.id);
}

export function syncGroup(g) {
  const v = [...g.members].map(e => e.layer.visible);
  g.input.checked = v.some(Boolean);
  g.input.indeterminate = v.some(Boolean) && !v.every(Boolean);
}
