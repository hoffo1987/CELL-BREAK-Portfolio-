import type { MixerLevels, RenderQuality, ThemeOverride } from '../types/project';
import { detectCapabilities } from './detectCapabilities';

/** Ciò che il sito ricorda tra una visita e l'altra. */
export interface Preferences {
  levels: MixerLevels;
  muted: boolean;
  music: boolean;
  hotkeys: boolean;
  hasCut: boolean;
  flat: boolean;
  quality: RenderQuality;
  palette: ThemeOverride | null;
}

const PREFS = 'preferences.json';
const LOCAL_KEY = 'cell-break:preferences';
const AUDIO_DIR = 'audio-cache';

let root: Promise<FileSystemDirectoryHandle | null> | null = null;

/** Cartella privata del sito, oppure null (navigazione privata, permessi, browser vecchi). */
function openRoot(): Promise<FileSystemDirectoryHandle | null> {
  root ??= detectCapabilities().opfs ? navigator.storage.getDirectory().catch(() => null) : Promise.resolve(null);
  return root;
}

async function openAudioDir(): Promise<FileSystemDirectoryHandle | null> {
  const base = await openRoot();
  return base ? base.getDirectoryHandle(AUDIO_DIR, { create: true }).catch(() => null) : null;
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: string | ArrayBuffer): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true });
  // Safari prima della 26 espone la cartella ma non la scrittura dal thread principale.
  if (typeof handle.createWritable !== 'function') throw new Error('scrittura OPFS non disponibile');
  const stream = await handle.createWritable();
  await stream.write(data);
  await stream.close();
}

/** Nome di file valido e legato alla versione del sample: file nuovo, chiave nuova. */
const cacheName = (path: string, hash: string): string => `${path}@${hash}`.replace(/[^\w.@-]+/g, '_');

let writes: Promise<void> = Promise.resolve();

/** Origin Private File System: cache dei sample e preferenze. Silenzioso, con riserva su localStorage. */
export const opfsStore = {
  get isSupported(): boolean {
    return detectCapabilities().opfs;
  },

  async readAudio(path: string, hash: string): Promise<ArrayBuffer | null> {
    try {
      const dir = await openAudioDir();
      if (!dir) return null;
      const file = await (await dir.getFileHandle(cacheName(path, hash))).getFile();
      return file.size > 0 ? await file.arrayBuffer() : null;
    } catch {
      return null;
    }
  },

  async writeAudio(path: string, hash: string, bytes: ArrayBuffer): Promise<void> {
    try {
      const dir = await openAudioDir();
      if (dir) await writeFile(dir, cacheName(path, hash), bytes);
    } catch {
      // Disco pieno o quota negata: il sample è già in memoria, la cache è solo un di più.
    }
  },

  /** Una copia rovinata non resta: la prossima volta si riscarica. */
  async dropAudio(path: string, hash: string): Promise<void> {
    try {
      await (await openAudioDir())?.removeEntry(cacheName(path, hash));
    } catch {
      // Non c'era.
    }
  },

  /** Elimina le versioni dei sample che non esistono più nel sito. */
  async pruneAudio(files: Record<string, string>): Promise<void> {
    try {
      const dir = await openAudioDir();
      if (!dir) return;
      const wanted = new Set(Object.entries(files).map(([path, hash]) => cacheName(path, hash)));
      const stale: string[] = [];
      for await (const name of dir.keys()) if (!wanted.has(name)) stale.push(name);
      for (const name of stale) await dir.removeEntry(name);
    } catch {
      // Una cache sporca non è un problema per chi visita.
    }
  },

  async readPreferences(): Promise<Partial<Preferences>> {
    try {
      const base = await openRoot();
      if (base) {
        const file = await (await base.getFileHandle(PREFS)).getFile();
        return JSON.parse(await file.text()) as Partial<Preferences>;
      }
    } catch {
      // Prima visita, oppure scrittura riuscita solo su localStorage.
    }
    try {
      return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Partial<Preferences>;
    } catch {
      return {};
    }
  },

  /** Le scritture sono in coda: due salvataggi ravvicinati non si pestano i piedi. */
  writePreferences(preferences: Preferences): Promise<void> {
    const text = JSON.stringify(preferences);
    writes = writes.then(async () => {
      try {
        const base = await openRoot();
        if (!base) throw new Error('OPFS assente');
        await writeFile(base, PREFS, text);
      } catch {
        try {
          localStorage.setItem(LOCAL_KEY, text);
        } catch {
          // Archiviazione bloccata: le preferenze valgono solo per questa visita.
        }
      }
    });
    return writes;
  },
};
