import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type HtmlTagDescriptor, type Plugin } from 'vite';
import type { ProjectEntry } from './src/types/project';

const PROJECTS = resolve(import.meta.dirname, 'src/data/projects.json');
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

/**
 * Il primo codice della pagina è solo la copertina. Il sito vero si prenota già dall'HTML,
 * così il browser lo scarica insieme a lei e non quando è lei a chiederlo.
 */
function bookAppPlugin(): Plugin {
  let base = '/';
  return {
    name: 'cell-break:book-app',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle, chunk }) {
        const scripts = new Set<string>();
        const styles = new Set<string>();
        const visit = (name: string): void => {
          const entry = bundle?.[name];
          if (entry?.type !== 'chunk' || name === chunk?.fileName || scripts.has(name)) return;
          scripts.add(name);
          entry.viteMetadata?.importedCss.forEach((file) => styles.add(file));
          entry.imports.forEach(visit);
        };
        for (const name of chunk?.dynamicImports ?? []) visit(name);
        const book = (rel: string, file: string, attrs = {}): HtmlTagDescriptor => ({ tag: 'link', attrs: { rel, href: `${base}${file}`, ...attrs }, injectTo: 'head' });
        return [...[...scripts].map((file) => book('modulepreload', file, { crossorigin: true })), ...[...styles].map((file) => book('preload', file, { as: 'style', crossorigin: true }))];
      },
    },
  };
}

const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

/**
 * Chi non esegue JavaScript trova comunque l'elenco dei progetti, e chi condivide il link un'anteprima.
 * I testi vengono da projects.json. L'indirizzo pubblico si legge da SITE_URL, o da quello che Vercel dichiara durante la build.
 */
function plainPagePlugin(): Plugin {
  const { SITE_URL, VERCEL_PROJECT_PRODUCTION_URL } = process.env;
  const site = (SITE_URL ?? (VERCEL_PROJECT_PRODUCTION_URL ? `https://${VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/+$/, '');
  const list = (projects: ProjectEntry[]): string =>
    projects
      .map(({ title, kind, tagline, links }) => {
        const more = links.map(({ label, url }) => `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`).join(', ');
        return `<li><h3>${escapeHtml(title)}</h3><p>${escapeHtml(kind)}. ${escapeHtml(tagline)}${more && ` ${more}.`}</p></li>`;
      })
      .join('');
  let base = '/';
  return {
    name: 'cell-break:plain-page',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml(html) {
      // Letto a ogni pagina e non importato: una modifica ai testi non deve far ripartire il server di sviluppo.
      const { projects } = JSON.parse(readFileSync(PROJECTS, 'utf8')) as { projects: ProjectEntry[] };
      const [main, bsides] = [projects.filter(({ mode }) => mode === 'main'), projects.filter(({ mode }) => mode === 'bsides')];
      const description = /name="description"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
      const share: [name: string, content: string][] = [
        ['og:type', 'website'],
        ['og:locale', 'it_IT'],
        ['og:site_name', 'CELL-BREAK'],
        ['og:title', 'CELL-BREAK'],
        ['og:description', description],
        ['og:image', site ? `${site}/social.jpg` : `${base}social.jpg`],
        ['og:image:width', '1200'],
        ['og:image:height', '630'],
        ['og:image:alt', 'La tavola con i quattordici progetti, stampata come una pagina di manga'],
      ];
      if (site) share.push(['og:url', `${site}/`]);
      const tags: HtmlTagDescriptor[] = share.map(([property, content]) => ({ tag: 'meta', attrs: { property, content }, injectTo: 'head' }));
      tags.push({ tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' }, injectTo: 'head' });
      if (site) tags.push({ tag: 'link', attrs: { rel: 'canonical', href: `${site}/` }, injectTo: 'head' });
      return { html: html.replace('<!--progetti-->', `<h2>Main</h2><ul>${list(main)}</ul><h2>B-Sides</h2><ul>${list(bsides)}</ul>`), tags };
    },
  };
}

export default defineConfig({
  plugins: [react(), audioFilesPlugin(), plainPagePlugin(), bookAppPlugin()],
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
