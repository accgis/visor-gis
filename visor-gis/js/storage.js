// Almacenamiento local en el navegador (IndexedDB). Los datos se quedan en este navegador y en este origen
// (p. ej. http://127.0.0.1:5500); no se envían a ningún servidor.
//  - "layers": copias de capas CSV guardadas una a una (icono 💾)
//  - "workspace": configuración completa (capas, grupos y ficheros añadidos), botón de disco del encabezado
const DB = "visor-gis";

const open = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(DB, 2);
  req.onupgradeneeded = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains("layers")) db.createObjectStore("layers", { keyPath: "id" });
    if (!db.objectStoreNames.contains("workspace")) db.createObjectStore("workspace");
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => { db.close(); resolve(req.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}

export const saveLayer = rec => run("layers", "readwrite", s => s.put(rec));
export const deleteLayer = id => run("layers", "readwrite", s => s.delete(id));
export const listLayers = () => run("layers", "readonly", s => s.getAll());
export const saveWorkspace = ws => run("workspace", "readwrite", s => s.put(ws, "main"));
export const loadWorkspace = () => run("workspace", "readonly", s => s.get("main"));
export const clearWorkspace = () => run("workspace", "readwrite", s => s.delete("main"));
