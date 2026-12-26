// Disegna le icone in public/icons (dal favicon) e public/social.jpg, l'anteprima di chi condivide il link: la tavola indice vera, senza comandi intorno.
// Va rilanciato dopo build-stills.mjs, perché la tavola stampa quelle immagini.
//
// Uso: node scripts/build-social.mjs [--base http://127.0.0.1:5173] [--icons] [--social]
// Serve il server di sviluppo acceso (npm run dev) e Playwright con il suo Chromium, che non è tra le dipendenze del progetto.
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const at = args.indexOf('--base');
const base = at < 0 ? 'http://127.0.0.1:5173' : args[at + 1];
const isAll = !args.includes('--icons') && !args.includes('--social');
const publicFile = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url));

const load = async () => {
  try {
    return await import('playwright');
  } catch {
    return createRequire(import.meta.url)('playwright');
  }
};
const { chromium } = await load();
const browser = await chromium.launch();

if (isAll || args.includes('--icons')) {
  mkdirSync(publicFile('icons'), { recursive: true });
  const mark = readFileSync(publicFile('favicon.svg'), 'utf8');
  /** `fit` = parte del quadrato occupata dal segno: chi ritaglia l'icona a cerchio ne mostra solo il centro. */
  const draw = async (name, size, fit = 1) => {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#09090b}svg{width:${fit * 100}%;height:${fit * 100}%}</style>${mark}`);
    await page.screenshot({ path: publicFile(`icons/${name}.png`) });
    await page.close();
  };
  await draw('180', 180);
  await draw('192', 192);
  await draw('512', 512);
  await draw('maskable', 512, 0.72);
}

if (isAll || args.includes('--social')) {
  // Col movimento ridotto le vignette sono già inchiostrate: altrimenti la foto le coglie a metà.
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await page.goto(`${base}/?gl&solo`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app[data-painted="true"]', { timeout: 120_000 });
  await page.click('button.brand');
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => document.querySelector('[data-inked]') && !document.querySelector('[data-inked="false"]'), null, { timeout: 120_000 });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: publicFile('social.jpg'), quality: 84 });
}
await browser.close();
