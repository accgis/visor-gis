// Herramienta de edición: botón con lápiz bajo el encabezado + widget Editor de Esri
// (mover, remodelar la geometría y editar atributos de las capas editables del mapa).
export function initEditTool(ctx) {
  const btn = document.getElementById("btnEdit"), panel = document.getElementById("editPanel");
  let editor = null;

  const close = () => { editor?.destroy(); editor = null; panel.hidden = true; btn.classList.remove("active"); };
  const open = async () => {
    const [Editor] = await $arcgis.import(["@arcgis/core/widgets/Editor.js"]);
    const host = document.createElement("div");
    panel.replaceChildren(host);
    panel.hidden = false;
    btn.classList.add("active");
    editor = new Editor({ view: ctx.view(), container: host });
  };

  btn.onclick = () => (editor ? close() : open().catch(e => { close(); alert("No se pudo abrir la edición: " + e.message); }));
  // Al cambiar entre 2D y 3D, el editor se recrea sobre la vista activa
  document.addEventListener("viewchange", () => { if (editor) { close(); open(); } });
}
