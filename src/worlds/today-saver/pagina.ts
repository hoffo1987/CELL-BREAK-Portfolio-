import * as THREE from 'three/webgpu';
import { abs, exp, floor, fract, max, mix, sin, smoothstep, step, uniform, userData, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { clamp } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { ICON, mintShapes, toIcon } from './icona';
import { col, FILM, gel, grainOf, ink, type Lume, MINT, slab } from './luce';
import { Lucido, type Posa } from './lucidi';
import type { Cosa } from './mani';
import { bend, newton, type Sheets, sheen } from './pellicole';
import type { Scritte } from './scritte';

/**
 * La pagina in PDF: sopra al testo stanno due pellicole arancio, il JavaScript e i cookie. Si sfilano da sole, una alla volta,
 * e quello che resta passa sotto la barra della stampa. Chi le rimette sulla pagina le vede scivolare via di nuovo: lì sopra non stanno.
 */

const PAGINA = { w: 2.3, h: 3.1 } as const;
/** Le due pellicole: quanto si alzano per farsi contare, a quanti secondi dall'arrivo se ne vanno, e dove, dal centro della pagina. */
const VELI = [
  { name: 'il JavaScript', plate: 1, high: 1.12, when: 0.85, x: -2.12, z: -1.62, turn: 0.2, curl: [-1, -1] },
  { name: 'i cookie', plate: 2, high: 0.56, when: 1.35, x: 2.12, z: -0.42, turn: -0.15, curl: [1, -1] },
] as const;
/** Il nome scritto su ognuna sta dal lato della pagina: è quello che resta in quadro quando si fanno da parte. */
const NAME = 0.24;
/** Quanto dura un viaggio, e quanto resta sulla pagina una pellicola rimessa a mano. */
const TRIP = 0.85;
const STAY = 0.45;
/** Con il centro più vicino di così, una pellicola copre ancora la pagina. */
const COVER = 2.1;
/** La stampa: l'attesa con la pagina scoperta, poi la passata. */
const WAIT = 0.3;
const PASS = 1.2;

interface Velo {
  readonly name: string;
  readonly sheet: Lucido;
  readonly high: number;
  readonly when: number;
  readonly away: Posa;
  /** Il viaggio in corso: da dove, verso dove, a che punto. 1 = la pellicola è libera, sul banco o in mano. */
  readonly from: Posa & { air: number };
  readonly spot: Posa;
  to: Posa | null;
  run: number;
  /** Da quanto è appoggiata sulla pagina senza che nessuno la tenga. */
  rest: number;
}

const ease = (t: number): number => {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
};

export function createPagina(lume: Lume, sheets: Sheets, words: Scritte, at: { x: number; z: number; turn: number }, emit: (event: ArtifactEvent) => void) {
  const group = new THREE.Group();
  /** Ciò che resta fermo: la pagina e la barra. Le pellicole si muovono in misure del banco, come tutte le altre. */
  const place = new THREE.Group();
  place.position.set(at.x, 0, at.z);
  place.rotation.y = at.turn;
  group.add(place);
  /** Fin dove è passata la barra della stampa: 0 = in cima, 1 = in fondo. */
  const printed = uniform(0);

  const { w, h } = PAGINA;
  const material = gel(new THREE.MeshBasicNodeMaterial());
  {
    const { p, rise, slope, position } = bend();
    const kind = userData('plate', 'float') as unknown as FloatNode;
    const is = (n: number): FloatNode => step(abs(kind.sub(n)), 0.4) as unknown as FloatNode;
    material.positionNode = position;
    const outline = slab(p, w, h, 0.03).toVar();
    const body = lume.inside(outline).toVar();
    const hem = lume.line(outline.add(0.008) as unknown as FloatNode, 0.007);
    const block = (x: number, y: number, bw: FloatNode | number, bh: number, radius = 0.012): FloatNode =>
      lume.inside(slab(p.sub(vec2(x, y)) as unknown as Vec2Node, bw, bh, radius));

    // La pagina: testata, figura, righe di testo su due colonne.
    const bar = block(0, -1.34, 1.94, 0.2);
    const picture = vec2(p.x.add(0.5), p.y.add(0.62)) as unknown as Vec2Node;
    const frame = lume.inside(slab(picture, 0.94, 0.94));
    const shape = lume.inside(mintShapes(toIcon(picture, 0.94)).mul(0.94 / ICON) as unknown as FloatNode);
    const rows = p.y.add(1.05).div(0.104).toVar();
    const nth = floor(rows).toVar();
    const lineY = fract(rows).sub(0.5).mul(0.104).toVar();
    const isRow = step(nth, 22.5).mul(step(0.5, fract(nth.add(1).div(7)).mul(7)));
    // Ogni riga è lunga a modo suo: sul salto dall'una all'altra il bordo va misurato sul foglio.
    const grain = grainOf(p).toVar();
    // A destra della figura le righe cominciano dall'alto, a sinistra solo sotto di lei.
    const column = (start: number, base: number, first: number, seed: number): FloatNode => {
      const long = sin(nth.mul(3.1).add(seed)).mul(0.11).add(base);
      const inLine = vec2(p.x.sub(start).sub(long.mul(0.5)), lineY) as unknown as Vec2Node;
      return lume.inside(slab(inLine, long as unknown as FloatNode, 0.032, 0.012), grain).mul(step(first, nth)) as unknown as FloatNode;
    };
    const lines = max(column(-0.97, 0.8, 10, 0), column(0.1, 0.84, 0, 1.7)).mul(isRow);
    // Prima della stampa la pagina è un'immagine da schermo: figure a punti e testo chiaro. Dopo, è inchiostro pieno.
    const front = printed.mul(h + 0.3).sub(h / 2 + 0.15);
    const isDone = lume.inside(p.y.sub(front) as unknown as FloatNode).toVar();
    const figure = max(bar, frame.mul(shape.oneMinus())).toVar();
    const raster = lume.halftone(p, 0.034, 0.785, figure.mul(0.62) as unknown as FloatNode);
    const dark = mix(max(raster, lines.mul(0.42)), max(figure, lines.mul(0.92)), isDone);
    const label = words.write('pdf', vec2(p.x.sub(0.85), p.y.sub(1.4)) as unknown as Vec2Node, 0.17).mul(isDone).mul(smoothstep(0.97, 1, printed));
    const glow = exp(abs(p.y.sub(front)).mul(-9)).mul(step(0.004, printed)).mul(step(printed, 0.996));
    const paper = mix(col('#E4EDEF'), vec3(1), isDone.mul(0.8));
    const sheet = paper.mul(ink(max(max(dark.mul(0.95), label), hem.mul(0.55)) as unknown as FloatNode));
    const tinted = sheet.mul(mix(vec3(1), col(MINT), frame.mul(shape).mul(mix(0.55, 1, isDone))));
    const page = mix(tinted, mix(vec3(1), col(MINT), 0.2), glow.mul(0.9));

    // Il JavaScript: finestre che si aprono una sull'altra. I cookie: la fascia in fondo con i suoi due tasti.
    const pop = (x: number, y: number, bw: number, bh: number): FloatNode => {
      const box = slab(p.sub(vec2(x, y)) as unknown as Vec2Node, bw, bh, 0.03);
      const lid = lume.inside(slab(p.sub(vec2(x, y - bh / 2 + 0.06)) as unknown as Vec2Node, bw, 0.12, 0.03));
      return max(max(lume.line(box, 0.008), lid.mul(0.75)), lume.inside(box).mul(0.12)) as unknown as FloatNode;
    };
    const title = words.write('javascript', p.sub(vec2(1.02 - (NAME * words.aspect('javascript')) / 2, 0.98)) as unknown as Vec2Node, NAME);
    const script = max(max(pop(-0.25, -0.5, 1.25, 0.86), pop(0.22, -0.08, 1.25, 0.86)), title);
    const strip = p.sub(vec2(0, 1.05)) as unknown as Vec2Node;
    const banner = slab(strip, 2.1, 0.74, 0.04);
    const key = (x: number): FloatNode => slab(strip.sub(vec2(x, 0.18)) as unknown as Vec2Node, 0.72, 0.2, 0.05);
    const keys = max(lume.line(key(0.42), 0.008), lume.inside(key(-0.42)).mul(0.8));
    const word = words.write('cookie', strip.sub(vec2((NAME * words.aspect('cookie')) / 2 - 0.97, -0.14)) as unknown as Vec2Node, NAME);
    const biscuit = max(max(lume.line(banner, 0.009), lume.inside(banner).mul(0.1)), max(word, keys));
    const layer = col(FILM.amber).mul(ink(max(script.mul(is(1)).add(biscuit.mul(is(2))).mul(0.85), hem.mul(0.7)) as unknown as FloatNode, '#7A3A22'));
    const look = mix(layer, page, is(0)) as unknown as Vec3Node;
    const shine = sheen(slope).mul(is(0).mul(0.7).oneMinus());
    material.colorNode = vec4(mix(vec3(1), mix(look, vec3(1), shine).mul(newton(p, rise)).mul(lume.rim(hem)), body), 1);
  }
  const make = (plate: number, seed: number, curl: THREE.Vector4): THREE.Mesh => sheets.make(material, w, h, FILM.clear, { plate, seed, curl });
  const page = make(0, 21, new THREE.Vector4(1, 1, 0.05, 0.9));
  page.position.y = 0.006;
  page.renderOrder = 8;
  place.add(page);

  const over: Posa = { ...at };
  const cosine = Math.cos(at.turn);
  const sine = Math.sin(at.turn);
  const veils = VELI.map<Velo>(({ name, plate, high, when, x, z, turn, curl }, i) => {
    const mesh = make(plate, 22 + i, new THREE.Vector4(...curl, 0.34, 1.3));
    mesh.renderOrder = 16 - i;
    group.add(mesh);
    const sheet = new Lucido(mesh, w, h, over);
    sheet.level = 2 - i;
    const away = { x: at.x + x * cosine + z * sine, z: at.z - x * sine + z * cosine, turn: at.turn + turn };
    return { name, sheet, high, when, away, from: { ...over, air: 0 }, spot: { ...over }, to: null, run: 0, rest: 0 };
  });

  // ---------------------------------------------------------------- barra della stampa
  const beamMaterial = gel(new THREE.MeshBasicNodeMaterial());
  const lit = uniform(0);
  {
    const across = abs(uv().y.sub(0.5)).mul(2);
    const glass = mix(mix(vec3(1.3), col('#6FC9B4'), smoothstep(0.25, 0.8, across)), col('#2C7F80'), smoothstep(0.8, 1, across));
    const ends = smoothstep(0.955, 0.98, abs(uv().x.sub(0.5)).mul(2));
    beamMaterial.colorNode = vec4(mix(vec3(1), mix(glass, col('#173D52'), ends), lit) as unknown as Vec3Node, 1);
  }
  const beamGeometry = new THREE.PlaneGeometry(w + 0.5, 0.13);
  beamGeometry.rotateX(-Math.PI / 2);
  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  beam.renderOrder = 17;
  place.add(beam);

  let time = 0;
  let bare = 0;
  let isHere = false;
  let isMoved = false;
  let under: Velo | null = null;
  let held: Velo | null = null;

  const send = (veil: Velo, to: Posa): void => {
    const { x, z, turn, air } = veil.sheet;
    Object.assign(veil.from, { x, z, turn, air });
    veil.to = to;
    veil.run = veil.rest = 0;
    emit({ type: 'sfx', id: 'paper_slide', gain: 0.5, rate: to === over ? 1.05 : 1.2 });
  };
  const covers = ({ sheet }: Velo): boolean => sheet.away(over) < COVER;

  const move = (veil: Velo, dt: number, now: number, isCalm: boolean): void => {
    const { sheet, from, spot, to } = veil;
    if (to) {
      veil.run = isCalm ? 1 : Math.min(1, veil.run + dt / TRIP);
      const k = ease(veil.run);
      spot.x = from.x + (to.x - from.x) * k;
      spot.z = from.z + (to.z - from.z) * k;
      spot.turn = from.turn + (to.turn - from.turn) * k;
      sheet.park(spot);
      sheet.air = from.air * (1 - k * k) + Math.sin(k * Math.PI) * 0.25;
    } else if (veil.run === 0) {
      // Ancora sulla pagina: si alza quanto basta per contarla, e aspetta il suo turno.
      const up = isCalm ? 0 : ease(time / 0.7);
      sheet.park(over);
      sheet.air = up * (veil.high + Math.sin(now * 1.2 + veil.high * 3) * 0.012);
      if (isHere && (isCalm || time > veil.when)) send(veil, veil.away);
    } else if (!sheet.isHeld) {
      sheet.air = sheet.air < 0.002 ? 0 : sheet.air * Math.exp(-9 * dt);
      veil.rest = covers(veil) ? veil.rest + dt : 0;
      if (veil.rest > STAY) send(veil, veil.away);
    }
    sheet.update(dt, isCalm);
    if (to && veil.run === 1) {
      veil.to = null;
      sheet.park(null);
    }
  };

  const reset = (): void => {
    for (const veil of veils) {
      veil.sheet.reset();
      veil.to = null;
      veil.run = veil.rest = 0;
    }
    time = bare = 0;
    held = under = null;
    isMoved = beam.visible = false;
    printed.value = lit.value = 0;
  };
  reset();

  return {
    group,
    flat: [page, ...veils.map(({ sheet }) => sheet.mesh)],
    thing: {
      id: 'velo',
      get label() {
        return under && covers(under) ? `Togli ${under.name}` : `Rimetti ${under?.name}`;
      },
      hit(aim) {
        under = null;
        if (!isHere) return false;
        for (const veil of veils) {
          aim.at(veil.sheet.air);
          if (veil.sheet.covers(aim.x, aim.z) && (!under || veil.sheet.level > under.sheet.level)) under = veil;
        }
        aim.at(0);
        return under !== null;
      },
      grab(aim) {
        held = under;
        if (!held) return;
        for (const { sheet } of veils) sheet.level = sheet === held.sheet ? 2 : 1;
        held.to = null;
        held.run = 1;
        held.rest = 0;
        held.sheet.park(null);
        // In mano resta all'altezza a cui la si è presa: se scendesse, scapperebbe da sotto il dito.
        aim.at(held.sheet.air);
        held.sheet.take(aim.x, aim.z);
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.45, rate: 1.1 });
      },
      drag(aim) {
        if (!held) return;
        aim.at(held.sheet.air);
        held.sheet.drag(aim.x, aim.z);
      },
      drop(isTap) {
        if (!held) return;
        held.sheet.drop();
        // Toccata e basta, va da sola: sulla pagina, o via.
        if (isTap) send(held, covers(held) ? held.away : over);
        held = null;
      },
    } satisfies Cosa,
    /** `amount`: quanto si sta guardando la pagina. */
    update(dt: number, now: number, amount: number, isCalm: boolean) {
      isHere = amount > 0.6;
      // L'arancio è forte: fuori da qui spunterebbe negli angoli delle altre inquadrature.
      group.visible = amount > 0.001;
      if (amount < 0.02) {
        if (isMoved) reset();
        return;
      }
      isMoved = true;
      if (isHere) time += dt;
      let isBare = true;
      for (const veil of veils) {
        move(veil, dt, now, isCalm);
        if (covers(veil)) isBare = false;
      }
      // Appena una pellicola torna sopra, l'inchiostro si ritira.
      bare = isBare ? bare + dt : 0;
      const before = printed.value;
      const isPassing = isBare && bare > WAIT && before < 1;
      if (isCalm) printed.value = Number(isBare);
      else if (!isBare) printed.value = Math.max(0, before - dt * 3);
      else if (isPassing) printed.value = Math.min(1, before + dt / PASS);
      if (isPassing && before === 0 && !isCalm) emit({ type: 'sfx', id: 'plate_slide', gain: 0.45, rate: 0.9 });
      lit.value = isCalm ? 0 : clamp(lit.value + (isPassing ? dt : -dt) * 6, 0, 1);
      beam.visible = lit.value > 0;
      beam.position.set(0, 0.08, printed.value * (h + 0.3) - h / 2 - 0.15);
    },
    reset,
    dispose() {
      for (const thing of [material, beamMaterial, beamGeometry]) thing.dispose();
    },
  };
}
