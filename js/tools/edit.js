// Herramienta de edición: despliega el panel lateral derecho (mismo estilo que Capas, CO₂ y Rutas)
// con el widget Editor de Esri adaptado mediante variables de Calcite (ArcGIS 4.31) y clases .esri-*.
export function initEditTool(ctx) {
  const btn = document.getElementById("btnEdit");
  const panel = document.getElementById("editPanel");
  const titleEl = document.getElementById("rpTitle");
  const body = document.getElementById("rpBody");
  const closeBtn = document.getElementById("rpClose");
  let editor = null;

  const close = () => {
    editor?.destroy();
    editor = null;
    body.replaceChildren();
    panel.classList.add("hidden");
    btn.classList.remove("active");
  };

  const open = async () => {
    // Cerrar estado activo de otros botones del stack lateral
    document.querySelectorAll("#mapToolsStack button.active").forEach(b => b.classList.remove("active"));

    const [Editor] = await $arcgis.import(["@arcgis/core/widgets/Editor.js"]);

    const wrap = document.createElement("div");
    wrap.className = "e-wrap";
    wrap.innerHTML = `
      <div class="e-sec">
        <div class="e-lbl">Editor de entidades</div>
        <div class="e-hint">Selecciona una entidad del mapa para editar su geometría o atributos, o elige una plantilla para crear una nueva.</div>
      </div>
      <div id="eHost" class="e-host"></div>
    `;

    const style = document.createElement("style");
    style.textContent = `
      .e-wrap { display:flex; flex-direction:column; gap:8px; font-size:10px; color:#fff; }
      .e-sec { border-bottom:1px solid rgba(255,255,255,.14); padding-bottom:8px; }
      .e-lbl { font-size:10px; font-weight:600; color:#a9c4e8; text-transform:uppercase; letter-spacing:.05em; }
      .e-hint { margin-top:4px; color:rgba(255,255,255,.72); font-size:9px; line-height:1.4; }

      /* Variables de Calcite Design System (ArcGIS 4.31) para unificar todo el interior del widget */
      .e-host {
        width: 100%;
        --calcite-font-family: system-ui, "Segoe UI", sans-serif;
        --calcite-font-size--2: 9px;
        --calcite-font-size--1: 10px;
        --calcite-font-size-0: 10px;
        --calcite-font-size-1: 11px;

        --calcite-color-brand: #3d8bfd;
        --calcite-color-brand-hover: #2b75e6;
        --calcite-color-brand-press: #1f5ec2;

        --calcite-color-background: #1f3a5f;
        --calcite-color-foreground-1: #1f3a5f;
        --calcite-color-foreground-2: rgba(255, 255, 255, 0.08);
        --calcite-color-foreground-3: rgba(255, 255, 255, 0.14);
        --calcite-color-foreground-current: rgba(61, 139, 253, 0.25);

        --calcite-color-text-1: #ffffff;
        --calcite-color-text-2: #a9c4e8;
        --calcite-color-text-3: rgba(255, 255, 255, 0.65);
        --calcite-color-text-inverse: #1f3a5f;
        --calcite-color-text-link: #a9c4e8;

        --calcite-color-border-1: rgba(255, 255, 255, 0.22);
        --calcite-color-border-2: rgba(255, 255, 255, 0.16);
        --calcite-color-border-3: rgba(255, 255, 255, 0.12);
        --calcite-color-border-input: rgba(255, 255, 255, 0.25);

        --calcite-color-status-danger: #ff8a8a;
        --calcite-color-status-danger-hover: #ff6b6b;
        --calcite-color-status-warning: #ffd400;
        --calcite-color-status-success: #5cd68d;
      }

      /* Limpieza de fondos, márgenes y ajuste de texto para evitar cortes horizontales */
      .e-host .esri-editor,
      .e-host .esri-widget--panel {
        min-width: 256px;
        white-space: normal !important;
        word-break: break-word;
      }

      .e-host .esri-widget,
      .e-host .esri-editor,
      .e-host .esri-widget--panel,
      .e-host .esri-item-list,
      .e-host .esri-item-list__group,
      .e-host .esri-item-list__list,
      .e-host .esri-feature-form,
      .e-host .esri-feature-form__form,
      .e-host .esri-feature-templates,
      .e-host .esri-editor__panel-content,
      .e-host .esri-editor__content-group,
      .e-host .esri-editor__mode-selection {
        background: transparent !important;
        color: #fff !important;
        font-family: system-ui, "Segoe UI", sans-serif !important;
        font-size: 10px !important;
        box-shadow: none !important;
        width: 100% !important;
        padding-left: 0 !important;
        padding-right: 0 !important;
      }

      .e-host .esri-editor__header,
      .e-host .esri-widget__heading,
      .e-host .esri-item-list__group-header {
        background: transparent !important;
        color: #a9c4e8 !important;
        font-size: 10px !important;
        font-weight: 600 !important;
        text-transform: uppercase;
        letter-spacing: .05em;
        border-bottom: 1px solid rgba(255, 255, 255, .18) !important;
        padding: 6px 0 !important;
        margin-bottom: 6px !important;
      }

      .e-host .esri-item-list__list-item,
      .e-host .esri-feature-templates__list-item,
      .e-host .esri-editor__feature-list-item {
        background: rgba(255, 255, 255, .08) !important;
        color: #fff !important;
        border: 1px solid rgba(255, 255, 255, .14) !important;
        border-radius: 4px !important;
        margin-bottom: 4px !important;
        padding: 6px 8px !important;
      }

      .e-host .esri-item-list__list-item:hover,
      .e-host .esri-feature-templates__list-item:hover,
      .e-host .esri-editor__feature-list-item:hover {
        background: rgba(255, 255, 255, .16) !important;
      }

      .e-host .esri-button {
        background: rgba(255, 255, 255, .14) !important;
        color: #fff !important;
        border: 1px solid rgba(255, 255, 255, .2) !important;
        border-radius: 4px !important;
        font-size: 10px !important;
        padding: 6px 8px !important;
        min-height: 28px !important;
      }

      .e-host .esri-button:hover {
        background: rgba(255, 255, 255, .25) !important;
      }

      .e-host .esri-button--primary,
      .e-host .esri-editor__control-button:not(.esri-button--secondary):not(.esri-button--tertiary) {
        background: var(--accent) !important;
        border-color: var(--accent) !important;
        color: #fff !important;
        font-weight: 600 !important;
      }

      .e-host .esri-button--tertiary {
        color: #ff8a8a !important;
        border-color: rgba(255, 138, 138, .35) !important;
        background: rgba(220, 53, 69, .15) !important;
      }

      .e-host .esri-button--tertiary:hover {
        background: rgba(220, 53, 69, .35) !important;
        color: #fff !important;
      }

      .e-host .esri-input,
      .e-host .esri-select,
      .e-host .esri-feature-form__input {
        background: rgba(255, 255, 255, .1) !important;
        color: #fff !important;
        border: 1px solid rgba(255, 255, 255, .22) !important;
        border-radius: 4px !important;
        font-size: 10px !important;
        padding: 5px 6px !important;
      }

      .e-host .esri-select option {
        background: #1f3a5f !important;
        color: #fff !important;
      }

      .e-host .esri-input::placeholder {
        color: rgba(255, 255, 255, .55) !important;
      }

      .e-host .esri-icon,
      .e-host .esri-editor__back-button {
        color: #fff !important;
      }

      .e-host .esri-editor__overlay {
        background: rgba(15, 29, 48, 0.92) !important;
      }
    `;
    wrap.prepend(style);

    titleEl.textContent = "Edición";
    body.replaceChildren(wrap);
    panel.classList.remove("hidden");
    btn.classList.add("active");

    const host = wrap.querySelector("#eHost");
    editor = new Editor({ view: ctx.view(), container: host });
  };

  btn.onclick = () => (editor ? close() : open().catch(e => {
    close();
    alert("No se pudo abrir la edición: " + e.message);
  }));

  if (closeBtn) {
    closeBtn.addEventListener("click", () => { if (editor) close(); });
  }

  // Al cambiar entre 2D y 3D, el editor se recrea sobre la vista activa
  document.addEventListener("viewchange", () => {
    if (editor) {
      close();
      open();
    }
  });
}