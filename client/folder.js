import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { getJSON, setJSON } from './db.js';
import { sampleMode } from './env.js';
import { copy } from './platform.js';
import { cloudDirectory, cloudFolderId } from './cloud.js';

/** @typedef {{name:string,uri:string,bookmark:string|null}} Folder */
/** @type {{bookmark:(uri:string)=>Promise<string>,restore:(bookmark:string)=>Promise<{uri:string,bookmark:string}>}|null} */
const native = requireOptionalNativeModule(/** @type {string} */ ('ExportFolder'));

/** @returns {Record<string,Folder>} */
function folders() {
  return getJSON('folders', {});
}

/** Ask the system picker for a folder (an Obsidian vault, an iCloud Drive folder, …). iOS keeps
 * access through a security-scoped bookmark stored only on this phone.
 * @returns {Promise<{id:string,name:string}>} */
export async function pickFolder() {
  if (Platform.OS === 'ios' && !native)
    throw new Error('Folder access needs the native app build.');
  const directory = await Directory.pickDirectoryAsync();
  const bookmark = Platform.OS === 'ios' ? ((await native?.bookmark(directory.uri)) ?? null) : null;
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const name = directory.name || 'Selected folder';
  setJSON('folders', { ...folders(), [id]: { name, uri: directory.uri, bookmark } });
  return { id, name };
}

/** Drop a stored folder and its bookmark (the folder itself is untouched). @param {string} id */
export function forgetFolder(id) {
  const { [id]: _gone, ...rest } = folders();
  setJSON('folders', rest);
}

/** How the app's own export folder appears in Files. */
export function documentsLabel() {
  return `${copy.documentsRoot}/${documents().name}`;
}

/** The app's own Documents folder, visible in Files under On My iPhone › screentime.md. Android
 * keeps it private to the app; a picked folder is how notes reach other apps there. */
function documents() {
  return new Directory(Paths.document, sampleMode ? 'Sample exports' : 'Exports');
}

/** The folder for a stored id (the app's Documents when null), with security-scoped access
 * restored on iOS. @param {string|null} id */
export async function resolve(id) {
  if (id === cloudFolderId) return cloudDirectory();
  if (!id) {
    const d = documents();
    d.create({ intermediates: true, idempotent: true });
    return d;
  }
  const folder = folders()[id];
  if (!folder) throw new Error('Choose the export folder again.');
  let uri = folder.uri;
  if (Platform.OS === 'ios') {
    if (!native || !folder.bookmark) throw new Error('Choose the export folder again.');
    const restored = await native.restore(folder.bookmark);
    uri = restored.uri;
    setJSON('folders', { ...folders(), [id]: { ...folder, uri, bookmark: restored.bookmark } });
  }
  const directory = new Directory(uri);
  if (!directory.exists) throw new Error('The export folder is unavailable. Choose it again.');
  return directory;
}

/** Replace a file's text. Android document URIs must be truncated in place rather than deleted
 * and recreated, and a plain write may leave the old tail when the new text is shorter.
 * @param {File} target @param {string} text */
export function writeText(target, text) {
  if (Platform.OS === 'android' && target.uri.startsWith('content://')) {
    const handle = target.open(FileMode.Truncate);
    try {
      // writeBytes is async since SDK 58: unawaited, `finally` closed the handle first and every
      // file came out empty. The sync variant finishes before close.
      handle.writeBytesSync(new TextEncoder().encode(text));
    } finally {
      handle.close();
    }
  } else target.write(text);
}

/** Write files into the destination folder (plus an optional subfolder).
 * @param {{folderId:string|null,subfolder:string}} destination
 * @param {import('../core/format.js').ExportFile[]} files
 * @param {import('../core/settings.js').ConflictMode} conflict
 * @returns {Promise<{written:string[],skipped:string[],folder:string}>} */
export async function writeFiles(destination, files, conflict) {
  let directory = await resolve(destination.folderId);
  if (destination.subfolder) {
    const existing = directory
      .list()
      .find((i) => i instanceof Directory && i.name === destination.subfolder);
    directory =
      existing instanceof Directory ? existing : directory.createDirectory(destination.subfolder);
  }
  /** @type {string[]} */
  const written = [];
  /** @type {string[]} */
  const skipped = [];
  for (const file of files) {
    const entries = directory.list();
    const has = (/** @type {string} */ n) => entries.some((i) => i.name === n);
    let name = file.name;
    if (has(name)) {
      if (conflict === 'skip') {
        skipped.push(name);
        continue;
      }
      if (conflict === 'keep') {
        const dot = name.lastIndexOf('.');
        let n = 1;
        while (has(`${file.name.slice(0, dot)} (${n})${file.name.slice(dot)}`)) n++;
        name = `${file.name.slice(0, dot)} (${n})${file.name.slice(dot)}`;
      }
    }
    const existing = entries.find((i) => i.name === name);
    if (existing instanceof Directory) throw new Error(`A folder named ${name} is in the way.`);
    const target = existing instanceof File ? existing : directory.createFile(name, file.mime);
    writeText(target, file.content);
    written.push(name);
  }
  return {
    written,
    skipped,
    folder: [
      destination.folderId ? (folders()[destination.folderId]?.name ?? 'Folder') : documentsLabel(),
      destination.subfolder,
    ]
      .filter(Boolean)
      .join('/'),
  };
}
