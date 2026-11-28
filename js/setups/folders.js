// The save folder link: a FileSystemDirectoryHandle to a directory junction pointing at
// %LOCALAPPDATA%\acr\Saved\SaveGames, picked once and remembered in IndexedDB (the browser asks
// again for permission on a later visit). Chrome refuses the folder picker for AppData and Program
// Files themselves, which is why the game files and the save file are otherwise read through an
// ordinary file picker (page.js). Also the small IndexedDB store the page keeps its cache in.
//
// Chrome and Edge only: other browsers have no showDirectoryPicker.

const DB = 'acr-car-lab', STORE = 'folders';

export const supported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}

export const remember = (key, handle) => tx('readwrite', s => s.put(handle, key));
export const recall = key => tx('readonly', s => s.get(key));

/** 'granted' | 'prompt' | 'denied' without asking. */
export async function permission(handle, mode) {
  try { return await handle.queryPermission({ mode }); } catch { return 'denied'; }
}

/** Ask (needs a click). */
export async function request(handle, mode) {
  try { return (await handle.requestPermission({ mode })) === 'granted'; } catch { return false; }
}

export const SAVE_FILE = 'CarSetupsDataSaveSlot.sav';
export const BACKUP_DIR = 'CarLabBackups';

/** True when the folder holds the setups save. */
export async function isSaveFolder(dir) {
  try { await dir.getFileHandle(SAVE_FILE); return true; } catch { return false; }
}

export async function readSave(dir) {
  return new Uint8Array(await (await (await dir.getFileHandle(SAVE_FILE)).getFile()).arrayBuffer());
}

/**
 * Write the save, after copying the current file to CarLabBackups/<name>-<time>.sav.
 * The backup is written and read back before the save is touched. Returns the backup's name.
 */
export async function writeSave(dir, bytes, now = new Date()) {
  const current = await readSave(dir);
  const backups = await dir.getDirectoryHandle(BACKUP_DIR, { create: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const name = `CarSetupsDataSaveSlot-${stamp}.sav`;
  const bh = await backups.getFileHandle(name, { create: true });
  const bw = await bh.createWritable();
  await bw.write(current);
  await bw.close();
  const check = new Uint8Array(await (await bh.getFile()).arrayBuffer());
  if (check.length !== current.length || check.some((b, i) => b !== current[i])) {
    throw new Error('The backup did not read back the same: the save was not changed.');
  }
  const fh = await dir.getFileHandle(SAVE_FILE);
  const w = await fh.createWritable();
  await w.write(bytes);
  await w.close();
  return `${BACKUP_DIR}\\${name}`;
}
