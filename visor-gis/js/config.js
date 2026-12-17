// Configuración central del visor. Edita aquí título, capas y autenticación.
export const config = {
  title: "Visor Web GIS",
  portalUrl: "https://www.arcgis.com",
  // Para login OAuth: registra una app en ArcGIS Online (Contenido > Nuevo elemento > Aplicación)
  // añade esta URL como "Redirect URI" y pega aquí el Client ID. Si está vacío, se usa el diálogo usuario/contraseña.
  oauthAppId: "",
  initialView: { center: [-3.7, 40.4], zoom: 6 },
  basemaps: { vector: "streets-vector", imagery: "hybrid" },
  // type: feature | map-image | tile | vector-tile | scene
  layers: [
    {
      id: "estados", title: "Estados USA (ejemplo público)", type: "feature", visible: true, secured: false,
      url: "https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/USA_States_Generalized_Boundaries/FeatureServer/0"
    },
    {
      id: "survey123", title: "Survey123 (protegida)", type: "feature", visible: false, secured: true,
      url: "https://services-eu1.arcgis.com/uLFBZVzvULQJnW7N/arcgis/rest/services/survey123_e2f0dfd952c74718b32eebca59fa4a43/FeatureServer/0"
    }
    // { id:"privada", title:"Mi capa protegida", type:"feature", secured:true, visible:false, url:"https://services.arcgis.com/XXXX/arcgis/rest/services/MiCapa/FeatureServer/0" }
  ]
};
