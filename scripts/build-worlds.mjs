// Fotografa i mondi a riposo e ne ricava le immagini ferme di public/worlds:
//   <tipo>.webp       schermo largo
//   <tipo>-tall.webp  telefono
// Si vedono senza 3D, e finché il mondo vero si sta preparando: devono somigliargli il più possibile.
// Accanto scrive src/data/stills.json, che per ogni mondo dice:
//   sky   il bordo alto dell'immagine da telefono, il colore che prende lì la barra del browser
//   x, y  dove sta la finestra lasciata libera dalla scheda, in centesimi: su schermi di altre proporzioni l'immagine si ritaglia attorno a quel punto
// Va rilanciato quando cambia un mondo.
//
// Uso: node scripts/build-worlds.mjs [id…] [--base http://127.0.0.1:5173] [--out cartella]
// Serve il server di sviluppo acceso (npm run dev) e Playwright con il suo Chromium, che non è tra le dipendenze del progetto.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const base = option('--base', 'http://127.0.0.1:5173');
const images = fileURLToPath(new URL('../public/worlds/', import.meta.url));
const out = option('--out', images);
/** In una cartella di prova anche le misure restano lì. */
const notesFile = out === images ? fileURLToPath(new URL('../src/data/stills.json', import.meta.url)) : `${out}/stills.json`;
const { projects } = JSON.parse(readFileSync(new URL('../src/data/projects.json', import.meta.url), 'utf8'));
const wanted = projects.filter(({ id, artifact }) => args.length === 0 || args.includes(id) || args.includes(artifact));

const load = async () => {
  try {
    return await import('playwright');
  } catch {
    return createRequire(import.meta.url)('playwright');
  }
};
const { chromium } = await load();

const VIEWS = [
  { suffix: '', width: 1600, height: 900, scale: 1.5, image: [1920, 1080], quality: 0.8 },
  { suffix: '-tall', width: 412, height: 862, scale: 2, image: [720, 1507], quality: 0.78 },
];

/** Il centro della finestra in cui il mondo inquadra il suo oggetto, in centesimi dello schermo. */
const measure = () => {
  const window = document.querySelector('[data-window]')?.getBoundingClientRect();
  const share = (start, size, whole) => Math.round(((start + size / 2) / whole) * 100);
  return window ? { x: share(window.x, window.width, innerWidth), y: share(window.y, window.height, innerHeight) } : { x: 50, y: 50 };
};

/** Ferma il motore, porta il mondo a regime e lo copia dal canvas: la scheda non c'entra, le sta davanti. */
const shoot = async ({ image: [width, height], quality }) => {
  const engine = window.cellBreak;
  cancelAnimationFrame(engine.raf);
  engine.frame = () => {};
  engine.ticker?.stop();
  // Mentre caricava può aver abbassato la risoluzione da sé.
  engine.setQuality('sharp');
  engine.applySize();
  // Dodici secondi: devono essere finiti anche i gesti d'invito (in Last One il rullo ripassa la lastra fino al nono).
  for (let i = 0; i < 360; i++) engine.step(1 / 30);
  // Qualche mondo mette insieme più fotogrammi: gli ultimi si disegnano davvero.
  for (let i = 0; i < 14; i++) {
    engine.step(1 / 30);
    engine.renderer._nodes.nodeFrame.update();
    engine.draw();
  }
  const target = new OffscreenCanvas(width, height);
  const context = target.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(engine.canvas, 0, 0, width, height);
  // Il bordo alto, impastato in un colore solo.
  const edge = context.getImageData(0, 0, width, Math.round(height * 0.03)).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < edge.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += edge[i + c];
  const sky = `#${sum.map((value) => Math.round((value * 4) / edge.length).toString(16).padStart(2, '0')).join('')}`;
  const blob = await target.convertToBlob({ type: 'image/webp', quality });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { image: btoa(text), sky };
};

mkdirSync(out, { recursive: true });
const notes = existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, 'utf8')) : {};
const browser = await chromium.launch();
for (const { id, artifact } of wanted) {
  for (const view of VIEWS) {
    const isPhone = view.suffix !== '';
    const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.scale, hasTouch: isPhone, isMobile: isPhone });
    const page = await context.newPage();
    await page.goto(`${base}/?solo&gl#${id}`);
    await page.waitForFunction(() => window.cellBreak?.shownProject && !document.querySelector('.stage-poster'), null, { timeout: 180_000 });
    await page.evaluate(() => [...document.querySelectorAll('button')].find(({ textContent }) => textContent?.startsWith('Entra'))?.click());
    await page.waitForFunction(() => window.cellBreak.worlds?.world && !window.cellBreak.worlds.isMoving, null, { timeout: 180_000 });
    const { x, y } = await page.evaluate(measure);
    const { image, sky } = await page.evaluate(shoot, view);
    const data = Buffer.from(image, 'base64');
    notes[artifact] = { sky: '#000000', x: 50, y: 50, ...notes[artifact], ...(isPhone ? { sky, y } : { x }) };
    writeFileSync(`${out}/${artifact}${view.suffix}.webp`, data);
    console.log(`${artifact}${view.suffix} ${Math.round(data.length / 1024)} kB`);
    await context.close();
  }
}
await browser.close();
const lines = Object.entries(notes).sort().map(([type, note]) => `  ${JSON.stringify(type)}: ${JSON.stringify(note)}`);
writeFileSync(notesFile, `{\n${lines.join(',\n')}\n}\n`);
