# Visor Web GIS

Visor basado en ArcGIS Maps SDK for JavaScript 4.31 (CDN), HTML, CSS y JS (módulos ES).

## Estructura
- `index.html` – maqueta (incluye el importmap de three.js)
- `css/styles.css` – estilos
- `js/main.js` – arranque del visor
- `js/config.js` – título, capas, mapas base, OAuth
- `js/layers.js` – panel de capas (secciones 2D/3D, menú ⋮)
- `js/groups.js` – grupos de capas
- `js/layerInfo.js` – propiedades y tabla de atributos
- `js/basemapEntry.js` – entrada "Mapa base"
- `js/auth.js` – login ArcGIS Online
- `js/fileLoader.js` – carga de ficheros (CSV, GeoJSON, KML, KMZ, GPX y TIFF de terreno)
- `js/csvDialog.js` – vista previa y columnas X/Y/Z de CSV
- `js/urlLoader.js` – servicios web por URL
- `js/ifcLoader.js`, `js/ifcPlace.js` – modelos IFC y su georreferenciación
- `js/dtmLoader.js` – modelos digitales del terreno (GeoTIFF)
- `js/workspace.js`, `js/storage.js` – guardado de la configuración (IndexedDB)
- `js/ui.js` – menús, diálogos y avisos
- `js/tools/index.js`, `js/tools/edit.js` – herramientas del encabezado y edición
- `oauth-callback.html` – página de retorno del login OAuth

## Cómo ejecutarlo en Mac

Los módulos ES no funcionan abriendo `index.html` con doble clic: hace falta un servidor local.

### Opción 1: Terminal con Python (recomendada)
1. Descomprime `visor-gis.zip` y deja la carpeta `visor-gis` en el Escritorio.
2. Abre Terminal (`Cmd + Espacio`, escribe "Terminal", Enter).
3. Entra en la carpeta:
   ```
   cd ~/Desktop/visor-gis
   ```
   Si está en otro sitio, escribe `cd ` (con espacio) y arrastra la carpeta a la ventana de Terminal.
4. Arranca el servidor (en Mac es `python3`, no `python`):
   ```
   python3 -m http.server 8000
   ```
   Si macOS ofrece instalar las "herramientas de línea de comandos", acepta y repite el comando.
5. Abre `http://localhost:8000` en Safari o Chrome.
6. Para parar el servidor: `Ctrl + C` en Terminal.

### Opción 2: Node.js
```
cd ~/Desktop/visor-gis
npx serve .
```
Abre la dirección que indique (normalmente `http://localhost:3000`).

### Opción 3: VS Code
1. Abre la carpeta `visor-gis` en VS Code.
2. Instala la extensión **Live Server**.
3. Clic derecho en `index.html` > **Open with Live Server**.

### Recargar tras cambios
Pulsa `Cmd + Shift + R` en el navegador. No hace falta reiniciar el servidor.

### Si no carga
Abre la consola del navegador (Chrome: `Cmd + Opción + J`; en Safari, activa antes el menú Desarrollo en Ajustes > Avanzado) y revisa los errores. Comprueba también que tienes conexión a internet, porque el SDK se descarga de `js.arcgis.com`.

## Cargar ficheros externos
Botón **Cargar archivo** del encabezado, o arrastrando los ficheros sobre el mapa. Formatos: CSV, GeoJSON/JSON, KML, KMZ, GPX y TIFF de terreno (ver más abajo).
- CSV: antes de cargarlo sale una vista previa donde eliges el separador, las columnas X, Y y Z (opcional) y el sistema de coordenadas (WGS84, ETRS89 UTM 28-31N, Web Mercator u otro EPSG; se reproyecta a WGS84 en el navegador). Detecta nombres habituales (lat/lon, x/y, este/norte...) y acepta coma decimal. Con Z, los puntos se colocan a esa altura en 3D.
- KML/KMZ: se respetan colores, grosores, relleno e iconos (también los incluidos dentro del KMZ); no se importan etiquetas ni estilos avanzados. GPX se dibuja con símbolos por defecto. Si mezcla puntos, líneas y polígonos, se crea una capa por cada tipo.
- Los datos no se suben a ningún servidor. Cada capa se quita con la ✕ del panel.
- **Guardar CSV:** las capas de CSV tienen un icono 💾. Al pulsarlo se guardan en este navegador (IndexedDB) y reaparecen solas al abrir el visor. Pulsarlo de nuevo, o quitar la capa con ✕, borra la copia. La copia es propia de cada navegador y dirección (`127.0.0.1:5500` y `localhost:5500` son distintas) y desaparece si se borran los datos del sitio.

## Mapa base y transparencia
La última sección de la lista, **Mapa base**, muestra el mapa base actual (Mapa vectorial / Imágenes) con su casilla de visibilidad y menú ⋮ (**Transparencia** y **Mostrar propiedades**). Todas las capas tienen también **Transparencia** en su menú ⋮. La transparencia del mapa base se mantiene al cambiar entre Mapa e Imágenes, y se guarda con la configuración.

## Cargar servicios por URL
Botón **URL** del encabezado. Detecta el tipo por la dirección o se elige en la lista: ArcGIS REST (FeatureServer, MapServer, VectorTileServer, ImageServer, SceneServer), WMS, WMTS, y ficheros remotos GeoJSON, KML/KMZ y CSV. Un FeatureServer con varias capas añade una capa por cada una. Si el servicio es privado se pide el login de ArcGIS; los servicios de otros dominios deben permitir CORS. Las capas añadidas por URL se guardan con la configuración (botón de disco).

## Cargar un modelo digital del terreno (GeoTIFF)
Con **Cargar archivo** (o arrastrando) se aceptan ficheros `.tif` / `.tiff` de elevación. Pasa a la vista 3D y crea, con geotiff.js, el relieve del MDT (una capa de elevación única que combina el terreno mundial de Esri con los MDT cargados, que mandan donde tienen datos) y una imagen coloreada por altura con sombreado para localizarlo. El sistema de coordenadas se lee del propio TIFF (si no lo trae, se pregunta el EPSG). Aparece como una capa en Vista 3D (visibilidad, transparencia de la imagen, zoom, duplicar, eliminar) y se guarda con la configuración. Límite: se lee hasta 4096 px por lado (si es mayor, se remuestrea).

## Cargar IFC (3D)
Botón **IFC** del encabezado. Tras elegir el fichero aparece una ventana que muestra el sistema de referencia que declara el IFC (IfcProjectedCRS / IfcMapConversion / IfcSite), si lo tiene. Ahí eliges el **sistema de entrada** (el detectado u otro EPSG), las coordenadas y el giro del modelo, el **sistema de salida** (WGS84 por defecto) y si se apoya sobre el terreno; la posición se reproyecta al vuelo y se muestra antes de aceptar.
- **Colocar en el mapa**: el modelo se dibuja sobre el globo de la vista 3D, en su posición reproyectada (renderizador externo de Esri con three.js).
- **Solo ver el modelo**: visor 3D propio superpuesto al mapa, sin georreferenciar (en 2D vuelve el mapa).
**Consulta de elementos:** al pinchar en un elemento del modelo se resalta y se abre una ventana con sus datos (clase IFC, nombre, GlobalId, atributos y conjuntos de propiedades y cantidades). En modo mapa es la ventana emergente habitual del visor; en modo "solo ver" es una ventana equivalente dentro del visor propio.
El IFC aparece en la lista de capas (Vista 3D): visibilidad, Acercar, Transparencia, Duplicar y Eliminar. El fichero y su posición se guardan con la configuración (botón de disco).

## Lista de capas, grupos y configuración
- La lista tiene dos secciones, **Vista 2D** y **Vista 3D** (los IFC y las capas de escena van en 3D).
- Menú ⋮ de cada capa: **Crear grupo** y **Unir a grupo** (desactivado si no hay grupos en esa sección). El interruptor del grupo muestra u oculta todas sus capas.
- **Tabla de atributos**: panel inferior con filtro por columna, **Exportar CSV** (separador `;`, abre bien en Excel) y zoom al pulsar una fila.
- Botón de disco del encabezado: **Guardar configuración** (capas, visibilidad, nombres, grupos y los ficheros añadidos: CSV, KML/KMZ, GeoJSON e IFC) y **Borrar configuración guardada**. Se recupera sola al abrir el visor y sustituye a las capas de `config.js` hasta que se borre.

## Capas protegidas
Añade la capa en `js/config.js` con `secured: true`. Al cargarse, el SDK pide usuario y contraseña
automáticamente; el botón "Iniciar sesión" permite hacerlo antes. No guardes credenciales en el código.

## Login con OAuth (opcional)
1. En ArcGIS Online: **Contenido > Nuevo elemento > Credenciales de desarrollador > OAuth 2.0**.
2. En **Redirect URIs** añade `http://localhost:8000/oauth-callback.html` (y más adelante la URL de producción).
3. En **Allowed origins**, si lo pide, añade `http://localhost:8000`.
4. Copia el **Client ID** en `oauthAppId` de `js/config.js`. Nunca uses el Client Secret en el navegador.

## SQL Server / PostgreSQL (siguiente fase)
El navegador no puede conectarse directamente a la base de datos. Hace falta una API intermedia
(p. ej. Node/Express o ASP.NET que devuelva GeoJSON, o pg_featureserv/Martin para PostGIS) y
consumirla con `GeoJSONLayer` desde `js/layers.js`.
