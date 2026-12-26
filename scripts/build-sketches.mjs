// Ricava due cose da ogni oggetto, visto com'è a riposo nella base:
// - lo schizzo a matita che si vede sul palco finché il suo 3D non è arrivato (src/engine/sketch/sketches.json);
// - la sagoma: quanto è grande e dove copre ciò che ha dietro (src/engine/silhouettes.json). La usano la camera e il titolo.
// Disegna l'oggetto a tinte piatte, senza china né retino, e segue i confini tra una tinta e l'altra. Va rilanciato quando cambia un oggetto.
//
// Uso: node scripts/build-sketches.mjs [id…] [--base http://127.0.0.1:5173] [--svg cartella] [--out cartella]
// Serve il server di sviluppo acceso (npm run dev) e Playwright con il suo Chromium, che non è tra le dipendenze del progetto.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args.splice(at, 2)[1];
};
const base = option('--base', 'http://127.0.0.1:5173');
const svgs = option('--svg', null);
const out = option('--out', null);
const files = { sketches: 'src/engine/sketch/sketches.json', silhouettes: 'src/engine/silhouettes.json' };
/** Con `--out` si parte dai file del progetto ma si scrive altrove. */
const source = (name) => fileURLToPath(new URL(`../${files[name]}`, import.meta.url));
const target = (name) => (out ? `${out}/${name}.json` : source(name));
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

/** Quanto dista la camera a riposo (REST_DISTANCE in src/engine/rest.ts). */
const REST = 7.1;
/** Lato in pixel del quadrato in cui sta l'immagine dell'oggetto (public/posters). Si disegna un po' più largo, per chi ne esce. */
const UNIT = 1024;
const MARGIN = 128;
const SIDE = UNIT + 2 * MARGIN;
/** In quanti passi si divide quel quadrato: le coordinate salvate vanno da 0 a qui, e poco oltre per chi ne esce. */
const GRID = 640;
/** Caselle per lato della maschera (MASK in src/engine/rest.ts). */
const MASK = 64;
/** Il profilo in fasce orizzontali (FEET in src/engine/rest.ts): quante sono, e quale altezza coprono. 1 = metà schermo. */
const FEET = { bands: 40, from: -1.3, to: 0.7 };
/** Metà larghezza inquadrata, a un'unità di distanza, su un telefono normale. */
const PHONE_REACH = 0.165;

/** Nella pagina: l'oggetto da solo, nella posa di riposo e a tinte piatte. */
const paint = async ([side, wider, rest]) => {
  const engine = window.cellBreak;
  cancelAnimationFrame(engine.raf);
  engine.frame = () => {};
  for (let i = 0; i < 90; i++) engine.step(1 / 30);
  const { renderer, camera, pivot, materials, active } = engine;
  const u = materials.uniforms;
  u.dotSpacing.value = 1e7;
  engine.hub.root.visible = false;
  engine.hubFx.visible = false;
  pivot.rotation.set(0.1, -0.3, 0);
  pivot.position.set(0, 0, 0);
  const eye = camera.clone();
  // La camera a riposo del motore, senza lo spostamento che fa posto ai testi.
  eye.position.set(0, 0, rest);
  eye.rotation.set(0, 0, 0);
  eye.fov = (Math.atan(Math.tan((19 * Math.PI) / 180) * wider) * 360) / Math.PI;
  eye.aspect = 1;
  eye.updateProjectionMatrix();
  eye.updateMatrixWorld();
  const Target = engine.frameBreak.plates[0].constructor;
  const target = new Target(side, side, { type: 1015, depthBuffer: true, samples: 0 });
  renderer.setRenderTarget(target);
  renderer.setClearColor(0x000000, 0);
  renderer.render(engine.scene, eye);
  const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, side, side);
  renderer.setRenderTarget(null);
  // Un numero per pixel: 0 dove non c'è niente, altrimenti la tinta.
  const tint = (value) => Math.round(Math.min(1, Math.max(0, value)) ** (1 / 2.2) * 63);
  const labels = new Uint32Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      // WebGL legge le righe dal basso.
      const i = ((side - 1 - y) * side + x) * 4;
      if (data[i + 3] < 0.5) continue;
      labels[y * side + x] = 1 + (tint(data[i]) << 12) + (tint(data[i + 1]) << 6) + tint(data[i + 2]);
    }
  }
  let text = '';
  const bytes = new Uint8Array(labels.buffer);
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};

/** Nella pagina: i punti dell'oggetto nella posa di riposo, come x, y, z in fila. */
const collect = () => {
  const { pivot, active } = window.cellBreak;
  pivot.updateWorldMatrix(true, true);
  const points = [];
  for (const mesh of active.meshes) {
    if (mesh.userData.only === 'world') continue;
    const at = mesh.position.clone();
    const position = mesh.geometry.getAttribute('position');
    const step = Math.max(1, Math.ceil(position.count / 1500));
    for (let i = 0; i < position.count; i += step) {
      at.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      points.push(at.x, at.y, at.z);
    }
  }
  return points;
};

/** Quanto posto occupa l'oggetto: il centro, la mezza larghezza (un pezzo più vicino alla camera ne occupa di più) e il profilo dal basso in su. */
function sizeOf(points) {
  const tan = Math.tan((19 * Math.PI) / 180);
  const feet = Array.from({ length: FEET.bands }, () => [0, 0]);
  const bandOf = (height) => Math.min(FEET.bands - 1, Math.max(0, Math.floor(((height - FEET.from) / (FEET.to - FEET.from)) * FEET.bands)));
  let [min, max] = [0, 0];
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i], points[i + 1], points[i + 2]];
    const depth = REST - z;
    const foot = feet[bandOf(y / depth / tan)];
    foot[0] = Math.min(foot[0], x / depth);
    foot[1] = Math.max(foot[1], x / depth);
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  for (let i = 1; i < feet.length; i++) feet[i] = [Math.min(feet[i][0], feet[i - 1][0]), Math.max(feet[i][1], feet[i - 1][1])];
  const center = (min + max) / 2;
  let half = 0;
  for (let i = 0; i < points.length; i += 3) half = Math.max(half, Math.abs(points[i] - center) + points[i + 2] * PHONE_REACH);
  const round = (value) => Number(value.toFixed(3));
  return { center: round(center), half: round(half), feet: feet.map((foot) => foot.map(round)) };
}

/** Una casella è piena se lo è per metà. Righe dall'alto, caselle da sinistra: quattro per cifra esadecimale. */
function maskOf(shape) {
  let text = '';
  const cell = UNIT / MASK;
  for (let row = 0; row < MASK; row++) {
    for (let digit = 0; digit < MASK / 4; digit++) {
      let bits = 0;
      for (let k = 0; k < 4; k++) {
        let full = 0;
        for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) full += shape[(MARGIN + row * cell + y) * SIDE + MARGIN + (digit * 4 + k) * cell + x] ? 1 : 0;
        bits = bits * 2 + (full * 2 >= cell * cell ? 1 : 0);
      }
      text += bits.toString(16);
    }
  }
  return text;
}

/** Le macchie troppo piccole per una matita prendono la tinta di chi le circonda di più. */
function tidy(labels, side, least) {
  const total = side * side;
  const parent = new Int32Array(total).map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const join = (a, b) => {
    const [x, y] = [find(a), find(b)];
    if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
  };
  for (let i = 0; i < total; i++) {
    if (i % side && labels[i] === labels[i - 1]) join(i, i - 1);
    if (i >= side && labels[i] === labels[i - side]) join(i, i - side);
  }
  for (let round = 0; round < 12; round++) {
    const area = new Map();
    for (let i = 0; i < total; i++) area.set(find(i), (area.get(find(i)) ?? 0) + 1);
    const small = new Set([...area].filter(([, size]) => size < least).map(([root]) => root));
    if (small.size === 0) break;
    const touch = new Map();
    const meet = (a, b) => {
      const [x, y] = [find(a), find(b)];
      if (x === y) return;
      for (const [from, to] of [[x, y], [y, x]]) {
        if (!small.has(from)) continue;
        const near = touch.get(from) ?? touch.set(from, new Map()).get(from);
        near.set(to, (near.get(to) ?? 0) + 1);
      }
    };
    for (let i = 0; i < total; i++) {
      if (i % side) meet(i, i - 1);
      if (i >= side) meet(i, i - side);
    }
    const into = new Map();
    for (const [root, near] of touch) {
      // Meglio dentro una macchia grande che in un'altra briciola.
      const best = [...near].sort((a, b) => (small.has(a[0]) ? 1 : 0) - (small.has(b[0]) ? 1 : 0) || b[1] - a[1])[0];
      if (best && !(small.has(best[0]) && into.get(best[0]) === root)) into.set(root, best[0]);
    }
    const tint = new Map([...into].map(([root, to]) => [root, labels[to]]));
    for (let i = 0; i < total; i++) {
      const next = tint.get(find(i));
      if (next !== undefined) labels[i] = next;
    }
    for (const [root, to] of into) join(root, to);
    for (let i = 0; i < total; i++) {
      if (i % side && labels[i] === labels[i - 1]) join(i, i - 1);
      if (i >= side && labels[i] === labels[i - side]) join(i, i - side);
    }
  }
}

/** Il giro della sagoma e dei suoi buchi: anelli chiusi, col pieno sempre a destra di chi cammina. */
function rings(labels, side) {
  const at = (x, y) => (x < 0 || y < 0 || x >= side || y >= side ? 0 : labels[y * side + x] ? 1 : 0);
  const STEP = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  // I due pixel davanti a chi arriva su un angolo, a destra e a sinistra del suo verso.
  const ahead = [([x, y]) => [at(x, y), at(x, y - 1)], ([x, y]) => [at(x - 1, y), at(x, y)], ([x, y]) => [at(x - 1, y - 1), at(x - 1, y)], ([x, y]) => [at(x, y - 1), at(x - 1, y - 1)]];
  const seen = new Set();
  const found = [];
  for (let y = 0; y <= side; y++) {
    for (let x = 0; x < side; x++) {
      if (!at(x, y) || at(x, y - 1) || seen.has(y * (side + 1) + x)) continue;
      const points = [];
      let [px, py, turn] = [x, y, 0];
      do {
        if (turn === 0) seen.add(py * (side + 1) + px);
        points.push([px, py]);
        px += STEP[turn][0];
        py += STEP[turn][1];
        const [right, left] = ahead[turn]([px, py]);
        if (!right) turn = (turn + 1) % 4;
        else if (left) turn = (turn + 3) % 4;
      } while (px !== x || py !== y || turn !== 0);
      points.push([x, y]);
      found.push(points);
    }
  }
  return found;
}

/** Segue i confini tra i pixel: ogni confine esce una volta sola, spezzato dove si incontrano tre tinte. */
function chains(labels, side) {
  const at = (x, y) => (x < 0 || y < 0 || x >= side || y >= side ? 0 : labels[y * side + x]);
  const wide = side + 1;
  const key = (x, y) => y * wide + x;
  // Per ogni angolo, le quattro direzioni in cui parte un confine: destra, giù, sinistra, su.
  const open = new Uint8Array(wide * wide);
  for (let y = 0; y <= side; y++) {
    for (let x = 0; x <= side; x++) {
      if (x < side && at(x, y - 1) !== at(x, y)) {
        open[key(x, y)] |= 1;
        open[key(x + 1, y)] |= 4;
      }
      if (y < side && at(x - 1, y) !== at(x, y)) {
        open[key(x, y)] |= 2;
        open[key(x, y + 1)] |= 8;
      }
    }
  }
  const degree = (bits) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) + ((bits >> 3) & 1);
  const crossing = new Uint8Array(open.length).map((_, i) => (degree(open[i]) > 2 ? 1 : 0));
  const STEP = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const found = [];
  const follow = (x, y, first) => {
    const points = [[x, y]];
    let isOuter = false;
    let turn = first;
    for (;;) {
      const [dx, dy] = STEP[turn];
      open[key(x, y)] &= ~(1 << turn);
      const sides = dy === 0 ? [at(Math.min(x, x + dx), y - 1), at(Math.min(x, x + dx), y)] : [at(x - 1, Math.min(y, y + dy)), at(x, Math.min(y, y + dy))];
      if (sides.includes(0)) isOuter = true;
      x += dx;
      y += dy;
      open[key(x, y)] &= ~(1 << ((turn + 2) % 4));
      points.push([x, y]);
      if (crossing[key(x, y)] || open[key(x, y)] === 0) break;
      turn = [turn, (turn + 1) % 4, (turn + 3) % 4].find((next) => open[key(x, y)] & (1 << next));
      if (turn === undefined) break;
    }
    found.push({ points, isOuter });
  };
  for (const only of [true, false]) {
    for (let y = 0; y <= side; y++) {
      for (let x = 0; x <= side; x++) {
        if (only && !crossing[key(x, y)]) continue;
        for (let turn = 0; turn < 4; turn++) if (open[key(x, y)] & (1 << turn)) follow(x, y, turn);
      }
    }
  }
  return found;
}

const distance = ([ax, ay], [bx, by]) => Math.hypot(ax - bx, ay - by);
/** Doppia area con segno: positiva per una sagoma, negativa per un buco. */
const areaOf = (points) => points.reduce((sum, [x, y], i) => (i ? sum + points[i - 1][0] * y - x * points[i - 1][1] : 0), 0);
const lengthOf = (points) => points.reduce((sum, point, i) => (i ? sum + distance(point, points[i - 1]) : 0), 0);

/** Via gli scalini dei pixel: ogni punto diventa la media dei vicini, gli estremi restano dove sono. */
function smooth(points, reach) {
  const isClosed = distance(points[0], points.at(-1)) < 1.5;
  const n = points.length;
  return points.map((point, i) => {
    if (!isClosed && (i === 0 || i === n - 1)) return point;
    let [x, y, count] = [0, 0, 0];
    const span = isClosed ? reach : Math.min(reach, i, n - 1 - i);
    for (let k = -span; k <= span; k++) {
      const [px, py] = points[isClosed ? (((i + k) % (n - 1)) + n - 1) % (n - 1) : i + k];
      x += px;
      y += py;
      count++;
    }
    return [x / count, y / count];
  });
}

/** Douglas-Peucker: restano solo i punti che contano. */
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  const stack = [];
  if (distance(points[0], points.at(-1)) < 1.5) {
    let far = 0;
    points.forEach((point, i) => {
      if (distance(point, points[0]) > distance(points[far], points[0])) far = i;
    });
    keep[0] = keep[far] = keep[points.length - 1] = 1;
    stack.push([0, far], [far, points.length - 1]);
  } else {
    keep[0] = keep[points.length - 1] = 1;
    stack.push([0, points.length - 1]);
  }
  while (stack.length) {
    const [from, to] = stack.pop();
    const [[ax, ay], [bx, by]] = [points[from], points[to]];
    const long = Math.hypot(bx - ax, by - ay) || 1;
    let [worst, best] = [0, -1];
    for (let i = from + 1; i < to; i++) {
      const [x, y] = points[i];
      const off = Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / long;
      if (off > worst) [worst, best] = [off, i];
    }
    if (worst > tolerance) {
      keep[best] = 1;
      stack.push([from, best], [best, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** `outer`: la sagoma e i suoi buchi, anelli chiusi. `inner`: i confini tra un pezzo e l'altro. Coordinate del quadrato dell'immagine. */
const known = (name) => (existsSync(source(name)) ? JSON.parse(readFileSync(source(name), 'utf8')) : {});
const [sketches, silhouettes] = [known('sketches'), known('silhouettes')];
const browser = await chromium.launch({ args: ['--no-sandbox'] });
for (const { id, artifact } of wanted) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  try {
    await page.goto(`${base}/?solo&gl#${id}`);
    await page.waitForFunction(() => window.cellBreak && !document.querySelector('.stage-poster') && window.cellBreak.active, null, { timeout: 240_000 });
    const packed = await page.evaluate(paint, [SIDE, SIDE / UNIT, REST]);
    const points = await page.evaluate(collect);
    const bytes = Buffer.from(packed, 'base64');
    const labels = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    // La sagoma si segue da sola: tra le tinte uscirebbe spezzata a ogni incontro.
    const shape = Uint32Array.from(labels, (label) => (label ? 1 : 0));
    silhouettes[artifact] = { ...sizeOf(points), mask: maskOf(shape) };
    tidy(shape, SIDE, UNIT * UNIT * 0.00012);
    const outer = rings(shape, SIDE).map((points) => simplify(smooth(points, 3), 1.5));
    tidy(labels, SIDE, UNIT * UNIT * 0.00042);
    const inner = chains(labels, SIDE)
      .filter(({ isOuter }) => !isOuter)
      .map(({ points }) => simplify(smooth(points, 3), 1.9));
    const byLength = (lines, least) => lines.map((points) => ({ points, long: lengthOf(points) })).filter(({ long }) => long > UNIT * least).sort((a, b) => b.long - a.long).map(({ points }) => points);
    const lines = { outer: byLength(outer, 0.02), inner: byLength(inner, 0.036) };
    /** Il primo punto per intero, gli altri come passi dal precedente: numeri piccoli, che si comprimono meglio. */
    const pack = (points) => {
      const grid = points.map(([x, y]) => [Math.round(((x - MARGIN) / UNIT) * GRID), Math.round(((y - MARGIN) / UNIT) * GRID)]);
      return grid.flatMap(([x, y], i) => (i ? [x - grid[i - 1][0], y - grid[i - 1][1]] : [x, y]));
    };
    sketches[artifact] = { outer: lines.outer.map(pack), inner: lines.inner.map(pack) };
    const all = [...lines.outer, ...lines.inner];
    console.log(artifact, `${all.length} tratti, ${all.reduce((sum, points) => sum + points.length, 0)} punti`);
    if (svgs) {
      mkdirSync(svgs, { recursive: true });
      const path = (points) => `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
      writeFileSync(
        `${svgs}/${artifact}.svg`,
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIDE} ${SIDE}" width="640" height="640"><rect width="100%" height="100%" fill="#f0ece4"/><path d="${lines.outer.map(path).join('')}" fill="#fff" fill-rule="evenodd"/><g fill="none" stroke="#3f86b8" stroke-linejoin="round" stroke-linecap="round"><path stroke-width="4" d="${lines.outer.map(path).join('')}"/><path stroke-width="2" d="${lines.inner.map(path).join('')}"/></g></svg>`,
      );
    }
  } catch (error) {
    console.error(`${id}: ${error.stack}`);
    process.exitCode = 1;
  } finally {
    await page.close();
  }
}
await browser.close();

for (const [name, found] of Object.entries({ sketches, silhouettes })) {
  const sorted = Object.fromEntries(projects.filter(({ artifact }) => found[artifact]).map(({ artifact }) => [artifact, found[artifact]]));
  mkdirSync(dirname(target(name)), { recursive: true });
  writeFileSync(target(name), `${JSON.stringify(sorted)}\n`);
  console.log(`${name}: ${(JSON.stringify(sorted).length / 1024).toFixed(1)} KB`);
}
