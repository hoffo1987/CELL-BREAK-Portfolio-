// Fotografa i set della base e ne ricava le immagini ferme di public/stages:
//   <tipo>.webp          il set dipinto intero, senza oggetto (primo sguardo e Flat Mode)
//   <tipo>-tall.webp     lo stesso, nell'inquadratura del telefono
//   <tipo>-panel.webp    per la tavola indice: sopra il dipinto, sotto il solo tratto a mano (nero = foglio, bianco = china)
//   <tipo>-figure.webp   per la tavola indice: l'oggetto ritagliato
// in src/tavola/tones.json dove stanno il nero e il bianco di ogni immagine, per retinarla;
// in src/data/anchors.json dove cadono i pezzi sull'immagine dell'oggetto: senza 3D i fili delle targhette arrivano lì.
// Va rilanciato quando cambia un set o un oggetto.
//
// Uso: node scripts/build-stills.mjs [id…] [--base http://127.0.0.1:5173]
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
const out = option('--out', fileURLToPath(new URL('../public/stages/', import.meta.url)));
const tonesFile = option('--tones', fileURLToPath(new URL('../src/tavola/tones.json', import.meta.url)));
const anchorsFile = option('--anchors', fileURLToPath(new URL('../src/data/anchors.json', import.meta.url)));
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

/** Le due pose: schermo largo e telefono. Il canvas è il doppio dell'immagine che ne esce. */
const VIEWS = { wide: { width: 1600, height: 900, scale: 2 }, tall: { width: 412, height: 892, scale: 2 } };

/** Tutto ciò che succede nella pagina: ferma il motore, toglie titolo e oggetto, disegna e converte. */
const shoot = async ({ artifact, isTall }) => {
  const engine = window.cellBreak;
  cancelAnimationFrame(engine.raf);
  engine.frame = () => {};
  engine.ticker?.stop();
  for (let i = 0; i < 90; i++) engine.step(1 / 30);
  const u = engine.materials.uniforms;
  engine.hub.title.root.visible = false;
  engine.hubFx.visible = false;
  // Nell'immagine non ci sono testi: il gesso resta tutto.
  u.wipe.value = 0;

  // L'immagine dell'oggetto è un quadrato alto quanto lo schermo, nella stessa inquadratura: i punti si misurano su quello.
  const round = (value) => Number(value.toFixed(3));
  engine.pivot.updateMatrixWorld();
  const parts = Object.fromEntries(
    engine.active.rig.parts.map((part) => {
      const { x, y } = part.object.localToWorld(part.anchor.clone()).project(engine.camera);
      return [part.id, [round(0.5 + (x * engine.width) / engine.height / 2), round(0.5 - y / 2)]];
    }),
  );

  const { canvas } = engine;
  const grab = () => {
    engine.renderer._nodes.nodeFrame.update();
    engine.draw();
    const copy = new OffscreenCanvas(canvas.width, canvas.height);
    copy.getContext('2d').drawImage(canvas, 0, 0);
    return copy;
  };
  // L'ombra dell'oggetto resta sul terreno, l'oggetto no: è un'immagine a parte.
  engine.hub.drawShadow();
  engine.pivot.visible = false;
  const cut = u.cut.value.clone();
  u.cut.value.w = 1;
  const painted = grab();
  u.cut.value.w = 0;
  u.cut.value.x = 99;
  u.hatching.value = 0;
  const drawn = isTall ? null : grab();
  u.cut.value.copy(cut);

  /** Si dimezza a passi: un salto solo lascerebbe scalini nei tratti sottili. */
  const shrink = (source, width, height) => {
    let from = source;
    while (from.width > width * 2) {
      const half = new OffscreenCanvas(Math.ceil(from.width / 2), Math.ceil(from.height / 2));
      const context = half.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(from, 0, 0, half.width, half.height);
      from = half;
    }
    const target = new OffscreenCanvas(width, height);
    const context = target.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(from, 0, 0, width, height);
    return target;
  };
  const encode = async (source, quality) => {
    const blob = await source.convertToBlob({ type: 'image/webp', quality });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  };

  const luma = (data, i) => (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255;
  /** I valori sotto cui sta una certa parte dei pixel: il nero e il bianco dell'immagine. */
  const range = (data, from, to) => {
    const bins = new Uint32Array(256);
    let count = 0;
    for (let i = 0; i < data.length; i += 16) {
      if (data[i + 3] < 128) continue;
      bins[Math.round(luma(data, i) * 255)]++;
      count++;
    }
    const at = (share) => {
      let sum = 0;
      for (let v = 0; v < 256; v++) {
        sum += bins[v];
        if (sum >= count * share) return Number((v / 255).toFixed(3));
      }
      return 1;
    };
    return [at(from), at(to)];
  };
  const pixels = (source) => source.getContext('2d').getImageData(0, 0, source.width, source.height);

  if (isTall) return { files: { [`${artifact}-tall`]: await encode(shrink(painted, 640, Math.round((640 * canvas.height) / canvas.width)), 0.72) } };

  // Il tratto: il gesso sul foglio scuro, ripulito fino a restare solo linea.
  const { width, height } = drawn;
  const lines = pixels(drawn);
  const [paper, chalk] = range(lines.data, 0.3, 0.999);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // Ai lati il motore disegna più piano, per far posto ai testi: qui i tratti tornano tutti uguali.
      const side = Math.min(1, Math.min(x, width - x) / width / 0.34);
      const calm = side * side * (3 - 2 * side) * 0.62 + 0.38;
      const line = (luma(lines.data, i) - paper) / (chalk - paper) / calm;
      // I tratti lontani sono più chiari già sul palco: restano grigi, cioè più sottili quando si stampano.
      lines.data[i] = lines.data[i + 1] = lines.data[i + 2] = Math.min(1, Math.max(0, (line - 0.1) / 0.42)) * 255;
    }
  }
  drawn.getContext('2d').putImageData(lines, 0, 0);
  const panel = new OffscreenCanvas(880, 990);
  const context = panel.getContext('2d');
  context.drawImage(shrink(painted, 880, 495), 0, 0);
  context.drawImage(shrink(drawn, 880, 495), 0, 495);

  const poster = await createImageBitmap(await (await fetch(`/posters/${artifact}.webp`)).blob());
  const figure = new OffscreenCanvas(1280, 1280);
  figure.getContext('2d').drawImage(poster, 0, 0, 1280, 1280);
  const { data: cutout } = pixels(figure);
  const box = [1280, 1280, 0, 0];
  for (let i = 3, at = 0; i < cutout.length; i += 4, at++) {
    if (cutout[i] < 40) continue;
    const [x, y] = [at % 1280, Math.floor(at / 1280)];
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
  }
  /** Un punto appena fuori dalla sagoma, per esempio su un anello visto di taglio, si sposta sul pieno più vicino. */
  const settle = ([u, v]) => {
    const isSolid = (x, y) => x >= 0 && y >= 0 && x < 1280 && y < 1280 && cutout[(Math.round(y) * 1280 + Math.round(x)) * 4 + 3] > 200;
    for (let reach = 0; reach < 200; reach += 4) {
      for (let turn = 0; turn < 48; turn++) {
        const [dx, dy] = [Math.cos((turn * Math.PI) / 24), Math.sin((turn * Math.PI) / 24)];
        const [x, y] = [u * 1280 + dx * reach, v * 1280 + dy * reach];
        // Dentro di qualche pixel, oltre il contorno.
        if (isSolid(x, y)) return isSolid(x + dx * 18, y + dy * 18) ? [round((x + dx * 18 * Math.sign(reach)) / 1280), round((y + dy * 18 * Math.sign(reach)) / 1280)] : [round(x / 1280), round(y / 1280)];
      }
    }
    return [u, v];
  };
  for (const [id, point] of Object.entries(parts)) parts[id] = settle(point);
  return {
    anchors: { box: box.map((value) => round(value / 1280)), parts },
    tones: [...range(pixels(painted).data, 0.01, 0.82), ...range(pixels(figure).data, 0.04, 0.86)],
    files: {
      [artifact]: await encode(shrink(painted, 1600, 900), 0.76),
      [`${artifact}-panel`]: await encode(panel, 0.66),
      [`${artifact}-figure`]: await encode(shrink(figure, 560, 560), 0.82),
    },
  };
};

mkdirSync(out, { recursive: true });
const tones = existsSync(tonesFile) ? JSON.parse(readFileSync(tonesFile, 'utf8')) : {};
const anchors = existsSync(anchorsFile) ? JSON.parse(readFileSync(anchorsFile, 'utf8')) : {};
const browser = await chromium.launch({ args: ['--no-sandbox'] });

const take = async ({ id, artifact }, name) => {
  const { width, height, scale } = VIEWS[name];
  const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale })).newPage();
  try {
    await page.goto(`${base}/?solo&gl#${id}`);
    await page.waitForFunction(() => window.cellBreak && !document.querySelector('.stage-poster') && window.cellBreak.hub?.active, null, { timeout: 240_000 });
    const shot = await page.evaluate(shoot, { artifact, isTall: name === 'tall' });
    if (shot.tones) tones[artifact] = shot.tones;
    if (shot.anchors) anchors[artifact] = shot.anchors;
    for (const [file, bytes] of Object.entries(shot.files)) {
      const buffer = Buffer.from(bytes, 'base64');
      writeFileSync(`${out}/${file}.webp`, buffer);
      console.log(`${file}.webp ${(buffer.length / 1024).toFixed(0)} KB`);
    }
  } catch (error) {
    console.error(`${id} (${name}): ${error.message}`);
    process.exitCode = 1;
  } finally {
    await page.context().close();
  }
};

// Una pagina per volta: senza scheda grafica due disegni insieme andrebbero più piano, non più svelti.
for (const project of wanted) for (const name of Object.keys(VIEWS)) await take(project, name);
await browser.close();

/** Un tipo per volta, nell'ordine dei progetti, con le liste di numeri su una riga sola. */
const save = (file, values) => {
  const sorted = Object.fromEntries(projects.filter(({ artifact }) => values[artifact]).map(({ artifact }) => [artifact, values[artifact]]));
  writeFileSync(file, `${JSON.stringify(sorted, null, 2).replace(/\[\s+([^\]]+?)\s+\]/g, (_, list) => `[${list.replace(/\s+/g, ' ')}]`)}\n`);
};
save(tonesFile, tones);
save(anchorsFile, anchors);
