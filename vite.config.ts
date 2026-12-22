import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const AUDIO_ROOT = resolve(import.meta.dirname, 'public/audio');
const AUDIO_EXT = /\.(opus|ogg|mp3|wav|m4a|flac)$/i;
const VIRTUAL_ID = 'virtual:audio-files';
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

/**
 * Espone l'elenco dei sample realmente presenti in public/audio.
 * Il motore audio scarica solo questi: nessun 404 in console per gli slot ancora vuoti.
 */
function audioFilesPlugin(): Plugin {
  const scan = (): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (dir: string, prefix: string): void => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, `${prefix}${entry.name}/`);
        else if (AUDIO_EXT.test(entry.name)) {
          const info = statSync(full);
          out[`/audio/${prefix}${entry.name}`] = `${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}`;
        }
      }
    };
    walk(AUDIO_ROOT, '');
    return out;
  };

  return {
    name: 'cell-break:audio-files',
    resolveId: (id) => (id === VIRTUAL_ID ? RESOLVED_ID : undefined),
    load: (id) => (id === RESOLVED_ID ? `export default ${JSON.stringify(scan())};` : undefined),
    configureServer(server) {
      const refresh = (file: string): void => {
        if (!file.startsWith(AUDIO_ROOT) || !AUDIO_EXT.test(file)) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', refresh);
      server.watcher.on('change', refresh);
      server.watcher.on('unlink', refresh);
    },
  };
}

export default defineConfig({
  plugins: [react(), audioFilesPlugin()],
  build: {
    target: 'esnext',
    // La sintassi di cutting-edge.css (if(), attr() tipizzato, corner-shape, shape())
    // va consegnata al browser intatta: nessun minifier CSS la conosce ancora tutta.
    cssMinify: false,
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]build/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
});
