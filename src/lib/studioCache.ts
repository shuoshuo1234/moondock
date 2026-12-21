export const MAX_RECENT_IMAGES = 8;

export interface CachedStudioImage {
  id: string;
  dataUrl: string;
  seed: number;
  width: number;
  height: number;
  workflowPreset: "2step" | "4step";
  prompt: string;
  createdAt: number;
}

const DB_NAME = "moondock-studio-cache";
const DB_VERSION = 1;
const STORE_NAME = "recent_images";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Open IndexedDB failed"));
  });
}

function sortNewest(items: CachedStudioImage[]): CachedStudioImage[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt);
}

export async function loadRecentStudioImages(): Promise<CachedStudioImage[]> {
  try {
    const db = await openDb();
    return await new Promise<CachedStudioImage[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result)
          ? (req.result as CachedStudioImage[])
          : [];
        resolve(sortNewest(list).slice(0, MAX_RECENT_IMAGES));
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function saveRecentStudioImage(
  entry: CachedStudioImage
): Promise<CachedStudioImage[]> {
  try {
    const db = await openDb();
    return await new Promise<CachedStudioImage[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(entry);
      const getAllReq = store.getAll();
      let result: CachedStudioImage[] = [entry];
      getAllReq.onsuccess = () => {
        const all = sortNewest(
          Array.isArray(getAllReq.result)
            ? (getAllReq.result as CachedStudioImage[])
            : [entry]
        );
        result = all.slice(0, MAX_RECENT_IMAGES);
        for (const stale of all.slice(MAX_RECENT_IMAGES)) {
          store.delete(stale.id);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        resolve([entry]);
      };
    });
  } catch {
    return [entry];
  }
}

export async function deleteRecentStudioImage(
  id: string
): Promise<CachedStudioImage[]> {
  try {
    const db = await openDb();
    return await new Promise<CachedStudioImage[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      const getAllReq = store.getAll();
      let result: CachedStudioImage[] = [];
      getAllReq.onsuccess = () => {
        result = sortNewest(
          Array.isArray(getAllReq.result)
            ? (getAllReq.result as CachedStudioImage[])
            : []
        ).slice(0, MAX_RECENT_IMAGES);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  } catch {
    return [];
  }
}

export async function clearRecentStudioImages(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}
