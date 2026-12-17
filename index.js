// Registro de herramientas personalizadas. Para añadir una: crea un objeto y añádelo al array.
// ctx = { map, view (activa), layers, config }
import { loadIfc } from "../ifcLoader.js";
import { loadUrl } from "../urlLoader.js";

export const tools = [
  {
    id: "cargar-archivo",
    label: "Cargar archivo",
    run(ctx) { ctx.openFilePicker(); }
  },
  {
    id: "url",
    label: "URL",
    run(ctx) { loadUrl(ctx); }
  },
  {
    id: "ifc",
    label: "IFC",
    run(ctx) {
      const input = Object.assign(document.createElement("input"), { type: "file", accept: ".ifc" });
      input.onchange = () => input.files[0] && loadIfc(input.files[0], ctx);
      input.click();
    }
  }
];
