import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cos, Discard, dot, float, floor, Fn, fract, length, mix, normalView, positionGeometry, screenCoordinate, screenSize, sin, step, uniform,
  varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { caso, type Faccia, geometria, type P3, prisma } from './isola';
import { dati, type Lastre, pezzoDi, sorte } from './lastre';
import { SOLCO, type Stampa } from './stampa';

/**
 * La sgorbia: trascinando nel vuoto si incide la lastra. Il solco sta sul foglio, non nella scena: è fatto di trattini
 * in pixel di uno schermo alto 800, larghi quando la mano è lenta e sottili quando corre. Dalla punta esce un truciolo che si arriccia
 * e si stacca. Dopo un po' il rullo del nero ripassa e ricopre tutto.
 */

const TRATTI = 1100;
const TRUCIOLI = 44;
/** Metà larghezza del solco, da fermo e di corsa. */
const LARGO = { lento: 12.5, veloce: 3.2 };
/** Un trattino ogni tanti pixel. */
const PASSO = 7;
/** Dopo quanti pixel comincia il taglio, e mai meno di altrettanti CSS: fino a 6 per il motore è un tocco, e su un corvo o sull'anello non lascia segno. */
const PARTE = 7;
/** Secondi di quiete prima che passi il rullo, e quanto ci mette. */
const RULLO = { attesa: 4.6, dura: 1.15 };
/** La sgorbia sta appena davanti agli occhi: nessun pezzo della scena la copre. */
const DAVANTI = 0.8;
const LUNGA = 235;

export type Sgorbia = ReturnType<typeof preparaSgorbia>;

export function preparaSgorbia(
  camera: THREE.PerspectiveCamera, lastre: Lastre, stampa: Stampa, dimensioni: THREE.Vector2, reducedMotion: boolean, emit: (event: ArtifactEvent) => void,
) {
  const r = caso('sgorbia');
  const group = new THREE.Group();
  const versoSchermo = (p: THREE.Node<'vec2'>): Vec4Node => vec4(p.x.div(screenSize.x.div(screenSize.y).mul(400)), p.y.div(400), 0, 1) as unknown as Vec4Node;
  /** Pixel di uno schermo alto 800, col centro in mezzo e la y verso l'alto. */
  const quadro = (geometry: THREE.InstancedBufferGeometry, quanti: number): THREE.InstancedBufferGeometry => {
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.instanceCount = quanti;
    return geometry;
  };

  // ---------------------------------------------------------------- solchi
  const da = new THREE.InstancedBufferAttribute(new Float32Array(TRATTI * 4), 4);
  const a = new THREE.InstancedBufferAttribute(new Float32Array(TRATTI * 4), 4);
  /** Nascita e seme del gesto. Nascita negativa = spento. */
  const nato = new THREE.InstancedBufferAttribute(new Float32Array(TRATTI * 2).fill(-1), 2);
  for (const x of [da, a, nato]) x.setUsage(THREE.DynamicDrawUsage);
  const trattini = quadro(new THREE.InstancedBufferGeometry(), TRATTI);
  trattini.setAttribute('da', da);
  trattini.setAttribute('a', a);
  trattini.setAttribute('nato', nato);
  /** I solchi nati prima di quest'ora spariscono dietro al rullo. */
  const soglia = uniform(-1);

  const taglio = new THREE.MeshBasicNodeMaterial();
  Object.assign(taglio, { transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  // Il solco scrive solo in `w`, tenendo il più profondo: carta, tinta e nero di sotto restano leggibili alla passata finale.
  Object.assign(taglio, {
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.MaxEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  {
    const A = attribute<'vec4'>('da', 'vec4');
    const B = attribute<'vec4'>('a', 'vec4');
    const N = attribute<'vec2'>('nato', 'vec2');
    const tratto = B.xy.sub(A.xy);
    const lungo = length(tratto).max(0.001);
    const asse = tratto.div(lungo);
    const bordo = A.z.max(B.z).mul(1.25).add(2);
    const p = positionGeometry;
    const vivo = step(0, N.x);
    /** Lungo il tratto e di lato, in pixel dal suo inizio. */
    const qui = vec2(p.x.mul(0.5).add(0.5).mul(lungo.add(bordo.mul(2))).sub(bordo), p.y.mul(bordo)).mul(vivo);
    taglio.vertexNode = versoSchermo(A.xy.add(asse.mul(qui.x)).add(vec2(asse.y.negate(), asse.x).mul(qui.y)) as unknown as THREE.Node<'vec2'>);
    const q = varying(qui);
    const vA = varying(A);
    const vB = varying(B);
    const vL = varying(lungo);
    const vN = varying(N);
    taglio.outputNode = Fn(() => {
      Discard(step(vN.x, soglia).mul(step(screenCoordinate.x, stampa.fronteNero)).greaterThan(0.5));
      const t = q.x.div(vL).clamp(0, 1).toVar();
      const s = mix(vA.w, vB.w, t).toVar();
      const mezzo = mix(vA.z, vB.z, t).toVar();
      const seme = vN.y;
      // La lama avanza a scatti: ogni nove pixel il bordo fa un dente, e intanto la mano ondeggia.
      const scatto = fract(s.div(9).add(seme)).mul(0.16);
      const mano = sin(s.mul(0.19).add(seme.mul(40))).mul(0.09).add(sin(s.mul(0.47).add(q.y.sign().mul(2))).mul(0.06));
      const w = mezzo.mul(float(1).sub(scatto).add(mano)).max(0.01).toVar();
      const profondo = float(1).sub(length(vec2(q.x.sub(t.mul(vL)), q.y)).div(w)).toVar();
      Discard(profondo.lessThan(0));
      // In un solco largo resta qualche filo in rilievo: lì la lastra non è stata tolta e stampa ancora.
      const pezzo = floor(s.div(54));
      const filo = sorte(pezzo.add(seme.mul(97)) as unknown as FloatNode).sub(0.5).mul(1.1).mul(mezzo);
      const resta = step(0.4, sorte(pezzo.mul(1.7).add(seme.mul(31)) as unknown as FloatNode)).mul(step(7.5, mezzo));
      Discard(step(abs(q.y.sub(filo)), 0.75).mul(resta).greaterThan(0.5));
      return vec4(0, 0, 0, profondo.add(SOLCO));
    })() as unknown as Vec4Node;
  }
  const solchi = new THREE.Mesh(trattini, taglio);
  solchi.renderOrder = 20;

  // ---------------------------------------------------------------- trucioli
  const T = 11;
  const nastro = new THREE.InstancedBufferGeometry();
  nastro.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: T * 2 }, (_, k) => [(k >> 1) / (T - 1), k % 2 ? 1 : -1, 0]).flat(), 3));
  nastro.setIndex(Array.from({ length: T - 1 }, (_, k) => [k * 2, k * 2 + 2, k * 2 + 1, k * 2 + 1, k * 2 + 2, k * 2 + 3]).flat());
  nastro.instanceCount = TRUCIOLI;
  /** x, y, giro e grandezza; poi quanto è arricciato, quanto si vede di taglio e di che carta è. */
  const dove = new THREE.InstancedBufferAttribute(new Float32Array(TRUCIOLI * 4), 4);
  const come = new THREE.InstancedBufferAttribute(new Float32Array(TRUCIOLI * 4), 4);
  for (const x of [dove, come]) x.setUsage(THREE.DynamicDrawUsage);
  nastro.setAttribute('dove', dove);
  nastro.setAttribute('come', come);
  const ricciolo = new THREE.MeshBasicNodeMaterial();
  Object.assign(ricciolo, { transparent: true, blending: THREE.NoBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  {
    const D = attribute<'vec4'>('dove', 'vec4');
    const C = attribute<'vec4'>('come', 'vec4');
    const p = positionGeometry;
    /** Una spirale che si stringe: `C.x` dice quanti giri ha fatto. */
    const punto = (t: FloatNode): THREE.Node<'vec2'> => {
      const raggio = float(1).sub(t.mul(0.66));
      const angolo = t.mul(C.x);
      return vec2(sin(angolo).mul(raggio), cos(angolo).mul(raggio).oneMinus()) as unknown as THREE.Node<'vec2'>;
    };
    const t = p.x as unknown as FloatNode;
    const centro = punto(t);
    const avanti = punto(t.add(0.02) as unknown as FloatNode).sub(centro).normalize();
    const largo = float(0.3).mul(float(1).sub(t.mul(0.35)));
    const piatto = centro.add(vec2(avanti.y.negate(), avanti.x).mul(p.y).mul(largo).mul(C.y)).mul(D.w);
    const giro = vec2(piatto.x.mul(cos(D.z)).sub(piatto.y.mul(sin(D.z))), piatto.x.mul(sin(D.z)).add(piatto.y.mul(cos(D.z))));
    ricciolo.vertexNode = versoSchermo(D.xy.add(giro) as unknown as THREE.Node<'vec2'>);
    const lato = varying(p.y);
    const lungo = varying(p.x);
    const quale = varying(C.z);
    ricciolo.outputNode = Fn(() => {
      // Fuori la carta, sull'orlo il nero che era in rilievo; di quando in quando il rovescio in tinta.
      const orlo = step(0.56, abs(lato.add(sin(lungo.mul(19)).mul(0.1)))).max(step(0.95, lungo));
      const tinta = step(0.5, quale).mul(step(0, lato));
      return vec4(orlo, tinta.mul(float(1).sub(orlo)), 0, 0.03);
    })() as unknown as Vec4Node;
  }
  const trucioli = new THREE.Mesh(nastro, ricciolo);
  trucioli.renderOrder = 21;
  const voli = Array.from({ length: TRUCIOLI }, () => ({ eta: 9, dura: 1, x: 0, y: 0, vx: 0, vy: 0, giro: 0, spin: 0, lato: 1, grande: 0, riccio: 0, stringe: 0 }));

  // ---------------------------------------------------------------- l'attrezzo
  const attrezzo = new THREE.Group();
  const pezzi: THREE.BufferGeometry[] = [];
  const metti = (facce: Faccia[], chiaro: number, scuro: number): void => void pezzi.push(pezzoDi(geometria(facce), 'body', 860 + pezzi.length, { chiaro, scuro }));
  {
    // La lama è mezzo tubo, tagliato di sbieco in punta. L'asse è la y: la punta sta nell'origine.
    const arco = [-1.25, -0.75, -0.25, 0.25, 0.75, 1.25];
    const p = (k: number, raggio: number, y: number): P3 => [Math.sin(arco[k]!) * raggio, y, -Math.cos(arco[k]!) * raggio + 0.05];
    const punta = (k: number): number => Math.abs(arco[k]!) * 0.045;
    const lama: Faccia[] = [];
    for (let k = 0; k < 5; k++) {
      lama.push([p(k + 1, 0.062, punta(k + 1)), p(k, 0.062, punta(k)), p(k, 0.05, 0.44), p(k + 1, 0.05, 0.44)]);
      lama.push([p(k, 0.05, punta(k)), p(k + 1, 0.05, punta(k + 1)), p(k + 1, 0.036, 0.44), p(k, 0.036, 0.44)]);
      lama.push([p(k, 0.062, punta(k)), p(k + 1, 0.062, punta(k + 1)), p(k + 1, 0.05, punta(k + 1)), p(k, 0.05, punta(k))]);
    }
    metti(lama, 4, 0.8);
    metti(prisma(6, 0.026, 0.03, 0.1, 0.4), 4, 0);
    metti(prisma(8, 0.05, 0.056, 0.075, 0.48), 2, 0);
    const manico = [prisma(8, 0.05, 0.088, 0.12, 0.555), prisma(8, 0.088, 0.098, 0.2, 0.675), prisma(8, 0.098, 0.082, 0.14, 0.875), prisma(8, 0.082, 0.03, 0.06, 1.015)];
    metti(manico.flat(), 1.15, 0);
  }
  const forma = mergeGeometries(pezzi);
  for (const pezzo of pezzi) pezzo.dispose();
  // La luce dell'attrezzo è sua, sempre in alto a sinistra di chi guarda: col sole della scena girando diventerebbe tutto nero.
  const metallo = lastre.materia({
    ritocca: () => {
      const luce = step(0.12, dot(normalView, vec3(-0.62, 0.52, 0.58)));
      return mix(attribute<'float'>('scuro', 'float'), attribute<'float'>('chiaro', 'float'), luce) as unknown as FloatNode;
    },
  });
  Object.assign(metallo, { transparent: true, blending: THREE.NoBlending });
  // Attorno, un filo di carta: è un guscio più grande visto da dentro.
  const guscio = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, transparent: true, blending: THREE.NoBlending });
  guscio.positionNode = positionGeometry.add(attribute<'vec3'>('normal', 'vec3').mul(0.016)) as unknown as Vec3Node;
  guscio.outputNode = vec4(0, 0, 0, 0.02);
  const orlo = new THREE.Mesh(forma, guscio);
  const ferro = new THREE.Mesh(forma, metallo);
  Object.assign(ferro.userData, dati(1), { acceso: 1 });
  orlo.renderOrder = 22;
  ferro.renderOrder = 23;
  attrezzo.add(orlo, ferro);
  attrezzo.visible = false;
  group.add(solchi, trucioli, attrezzo);
  for (const mesh of [solchi, trucioli, orlo, ferro]) mesh.frustumCulled = false;

  // ---------------------------------------------------------------- stato del gesto
  let ora = 0;
  let prossimo = 0;
  let vivi = 0;
  let seme = 0;
  /** Il gesto in corso: punti già lisciati, strada fatta, velocità, larghezza. */
  const mano = {
    giu: false, incide: false, x: 0, y: 0, mx: 0, my: 0, dx: 0.6, dy: 0.7, strada: 0, corsa: 0, svelta: 0, largo: 0, ultimoTruciolo: 0, stacca: 100, suono: 0,
  };
  let attaccato = -1;
  let ultimo = -99;
  /** Mentre il rullo passa: da 0 a 1. Oltre 1 è fermo. */
  let rullo = 2;
  const occhio = new THREE.Vector3();
  const verso = new THREE.Vector3();
  const appoggio = new THREE.Vector3();
  const guarda = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const SU = new THREE.Vector3(0, 1, 0);
  const inclina = { x: new Spring({ stiffness: 190, damping: 19 }, 0.42), y: new Spring({ stiffness: 190, damping: 19 }, 0.62) };
  const esce = new Spring({ stiffness: 420, damping: 30 }, 0);

  const scrivi = (i: number, x0: number, y0: number, w0: number, s0: number, x1: number, y1: number, w1: number, s1: number): void => {
    da.setXYZW(i, x0, y0, w0, s0);
    a.setXYZW(i, x1, y1, w1, s1);
    nato.setXY(i, ora, seme);
    da.needsUpdate = a.needsUpdate = nato.needsUpdate = true;
  };
  const nuovo = (): number => {
    const i = prossimo;
    prossimo = (prossimo + 1) % TRATTI;
    vivi = Math.min(TRATTI, vivi + 1);
    return i;
  };
  /** Assottiglia l'inizio del solco: la lama entra di punta. */
  const entra = (strada: number): number => {
    const q = clamp(strada / 58, 0.05, 1);
    return q * (2 - q);
  };

  const lancia = (x: number, y: number, vx: number, vy: number, grande: number): number => {
    let i = voli.findIndex((volo) => volo.eta >= volo.dura);
    if (i < 0) i = Math.floor(r() * TRUCIOLI);
    Object.assign(voli[i]!, {
      eta: 0, dura: r.tra(0.75, 1.25), x, y, vx, vy, giro: r() * 6.28, spin: r.tra(-9, 9), lato: r.tra(0.5, 1), grande, riccio: r.tra(3.4, 6.6), stringe: r.tra(1, 3),
    });
    come.setZ(i, r() < 0.42 ? 1 : 0);
    return i;
  };

  /** Il pezzo di curva dalla metà precedente alla metà nuova, col punto di mezzo a fare da maniglia. */
  function curva(x: number, y: number): void {
    const [x0, y0, cx, cy] = [mano.mx, mano.my, mano.x, mano.y];
    const [x1, y1] = [(mano.x + x) / 2, (mano.y + y) / 2];
    const lunga = Math.hypot(x1 - x0, y1 - y0);
    if (lunga < 0.5) return;
    const passi = Math.max(1, Math.ceil(lunga / PASSO));
    const voluto = LARGO.lento + (LARGO.veloce - LARGO.lento) * clamp((mano.svelta - 260) / 2300, 0, 1) ** 0.7;
    let [px, py] = [x0, y0];
    let prima = mano.largo * entra(mano.strada);
    for (let k = 1; k <= passi; k++) {
      const t = k / passi;
      const u = 1 - t;
      const nx = u * u * x0 + 2 * u * t * cx + t * t * x1;
      const ny = u * u * y0 + 2 * u * t * cy + t * t * y1;
      const d = Math.hypot(nx - px, ny - py);
      mano.largo += (voluto - mano.largo) * Math.min(1, d / 46);
      const s = mano.strada + d;
      const w = mano.largo * entra(s);
      scrivi(nuovo(), px, py, prima, mano.strada, nx, ny, w, s);
      [px, py, prima, mano.strada] = [nx, ny, w, s];
    }
    [mano.mx, mano.my] = [x1, y1];
  }

  function trucioloAttaccato(): void {
    const v = Math.max(1, Math.hypot(mano.dx, mano.dy));
    const [ux, uy] = [mano.dx / v, mano.dy / v];
    if (attaccato < 0) {
      attaccato = lancia(mano.x, mano.y, 0, 0, 0);
      Object.assign(voli[attaccato]!, { spin: 0, lato: 1, riccio: 0.6, stringe: 0 });
      mano.stacca = r.tra(70, 130);
      mano.ultimoTruciolo = mano.strada;
    }
    const volo = voli[attaccato]!;
    const cresce = clamp((mano.strada - mano.ultimoTruciolo) / mano.stacca, 0, 1);
    // Nasce davanti alla lama e si arrotola all'indietro mentre il solco avanza.
    volo.x = mano.x + ux * 4;
    volo.y = mano.y + uy * 4;
    volo.giro = Math.atan2(uy, ux) + 0.35;
    volo.grande = (4 + mano.largo * 1.15) * (0.4 + cresce * 0.9);
    volo.riccio = 0.8 + cresce * 5.2;
    if (cresce < 1) return;
    const spinta = clamp(mano.svelta * 0.24, 90, 420);
    Object.assign(volo, { dura: r.tra(0.7, 1.1), vx: ux * spinta + r.tra(-70, 70), vy: uy * spinta * 0.6 + r.tra(170, 330), spin: r.tra(-12, 12), stringe: 2 });
    attaccato = -1;
    // Con lui partono due schegge più piccole.
    for (let k = 0; k < 2; k++) lancia(mano.x, mano.y, ux * spinta * r.tra(0.2, 1.2) + r.tra(-120, 120), r.tra(120, 360), r.tra(3, 7));
  }

  const versoLavoro = (ray: THREE.Ray): void => {
    appoggio.copy(ray.origin).add(ray.direction).project(camera);
    stampa.inLastra(appoggio, dimensioni);
    appoggio.x *= camera.aspect * 400;
    appoggio.y *= 400;
  };

  return {
    group,
    get stato(): 'ferma' | 'incide' {
      return mano.incide ? 'incide' : 'ferma';
    },
    /** Dove lavora la punta adesso: serve a chi la deve scansare. */
    punta: mano as Readonly<{ x: number; y: number }>,
    giu(ray: THREE.Ray): void {
      versoLavoro(ray);
      const { x, y } = appoggio;
      Object.assign(mano, { giu: true, incide: false, x, y, mx: x, my: y, strada: 0, svelta: 500, largo: LARGO.lento * 0.7, corsa: 0 });
    },
    muovi(ray: THREE.Ray): void {
      if (!mano.giu) return;
      versoLavoro(ray);
      const [dx, dy] = [appoggio.x - mano.x, appoggio.y - mano.y];
      const d = Math.hypot(dx, dy);
      if (d < (mano.incide ? 1.5 : (PARTE * 800 * lastre.u.grande.value) / dimensioni.y)) return;
      if (!mano.incide) {
        mano.incide = true;
        seme = r.tra(0.05, 1);
        emit({ type: 'sfx', id: 'plate_slide', gain: 0.3, rate: 1.7 });
      }
      mano.corsa += d;
      mano.dx += (dx - mano.dx) * 0.4;
      mano.dy += (dy - mano.dy) * 0.4;
      curva(appoggio.x, appoggio.y);
      [mano.x, mano.y] = [appoggio.x, appoggio.y];
      ultimo = ora;
      if (!reducedMotion) trucioloAttaccato();
      if (mano.strada - mano.suono > 150 || mano.suono > mano.strada) {
        mano.suono = mano.strada;
        emit({ type: 'sfx', id: 'paper_slide', gain: 0.16 + 0.1 * clamp(mano.svelta / 2500, 0, 1), rate: 1.35 + mano.svelta / 6000 });
      }
    },
    /** Lascia. Se la mano non si è mossa resta un colpo solo, corto, nella direzione della luce. */
    su(isTap: boolean): void {
      if (!mano.giu) return;
      const v = Math.max(1, Math.hypot(mano.dx, mano.dy));
      let [ux, uy] = [mano.dx / v, mano.dy / v];
      if (isTap || !mano.incide) {
        seme = r.tra(0.05, 1);
        const angolo = r.tra(0.5, 1.1);
        [ux, uy] = [Math.cos(angolo), Math.sin(angolo)];
        const l = r.tra(24, 34);
        scrivi(nuovo(), mano.x - ux * l, mano.y - uy * l, 0.6, 0, mano.x, mano.y, 6.5, l);
        scrivi(nuovo(), mano.x, mano.y, 6.5, l, mano.x + ux * l * 0.7, mano.y + uy * l * 0.7, 0.4, l * 1.7);
        if (!reducedMotion) for (let k = 0; k < 3; k++) lancia(mano.x, mano.y, ux * 160 + r.tra(-110, 110), r.tra(160, 340), r.tra(4, 9));
        emit({ type: 'sfx', id: 'part_tap', gain: 0.5, rate: 1.4 });
      } else {
        // La lama esce di slancio: il solco finisce in punta.
        const fuga = clamp(mano.svelta * 0.035, 14, 78);
        scrivi(nuovo(), mano.mx, mano.my, mano.largo * entra(mano.strada), mano.strada, mano.x, mano.y, mano.largo * 0.8 * entra(mano.strada), mano.strada + 12);
        scrivi(nuovo(), mano.x, mano.y, mano.largo * 0.8 * entra(mano.strada), mano.strada + 12, mano.x + ux * fuga, mano.y + uy * fuga, 0.35, mano.strada + 12 + fuga);
        if (attaccato >= 0) Object.assign(voli[attaccato]!, { dura: 0.9, vx: ux * 170, vy: r.tra(180, 320), spin: r.tra(-10, 10), stringe: 2 });
        emit({ type: 'sfx', id: 'part_tap', gain: 0.35, rate: 1.7 });
      }
      attaccato = -1;
      ultimo = ora;
      Object.assign(mano, { giu: false, incide: false, suono: 0 });
    },
    /** Il tocco era per altro: niente segno. */
    lascia(): void {
      attaccato = -1;
      Object.assign(mano, { giu: false, incide: false });
    },
    /** Il quadro è cambiato: la lastra va ricoperta subito. */
    ricopri(): void {
      ultimo = Math.min(ultimo, ora - RULLO.attesa);
    },
    azzera(): void {
      nato.array.fill(-1);
      nato.needsUpdate = true;
      vivi = 0;
      rullo = 2;
      stampa.u.rulloNero.value = 1;
      attaccato = -1;
      Object.assign(mano, { giu: false, incide: false });
      for (const volo of voli) volo.eta = 9;
      esce.snap(0);
      attrezzo.visible = false;
    },
    update(dt: number): void {
      ora += dt;
      // La velocità si misura per fotogramma: il mouse può mandare più punti nello stesso istante. Nel fermo immagine di un colpo il tempo non passa.
      if (mano.giu && dt > 0) mano.svelta += (clamp(mano.corsa / dt, 0, 5200) - mano.svelta) * Math.min(1, dt * 22);
      mano.corsa = 0;
      // ------------------------------------------------ rullo
      const pieno = vivi > TRATTI * 0.82;
      if (vivi > 0 && rullo > 1 && (pieno || (!mano.incide && ora - ultimo > RULLO.attesa))) {
        rullo = reducedMotion ? 1 : 0;
        // Se si sta ancora incidendo resta scoperto solo ciò che è appena stato fatto.
        soglia.value = pieno && mano.incide ? ora - 1.2 : ora;
        emit({ type: 'sfx', id: 'plate_slide', gain: 0.4, rate: 0.62 });
      }
      if (rullo <= 1) {
        rullo = Math.min(1, rullo + dt / RULLO.dura);
        const q = rullo;
        stampa.u.rulloNero.value = q * q * (3 - 2 * q) * 0.35 + q * 0.65;
        if (rullo === 1) {
          rullo = 2;
          vivi = 0;
          for (let i = 0; i < TRATTI; i++) {
            if (nato.getX(i) <= soglia.value) nato.setX(i, -1);
            else vivi++;
          }
          nato.needsUpdate = true;
          soglia.value = -1;
          stampa.u.rulloNero.value = 1;
        }
      }

      // ------------------------------------------------ trucioli
      let inVolo = false;
      for (let i = 0; i < TRUCIOLI; i++) {
        const volo = voli[i]!;
        const vivo = volo.eta < volo.dura;
        if (vivo) {
          inVolo = true;
          // Il tempo gli corre da quando si stacca, comunque finisca il gesto.
          if (i !== attaccato) {
            volo.eta += dt;
            volo.vy -= 1150 * dt;
            volo.vx *= 1 - dt * 1.1;
            volo.x += volo.vx * dt;
            volo.y += volo.vy * dt;
            volo.giro += volo.spin * dt;
            volo.riccio += volo.stringe * dt;
          }
        }
        const fine = vivo ? clamp((volo.dura - volo.eta) / 0.16, 0, 1) : 0;
        dove.setXYZW(i, volo.x, volo.y, volo.giro, volo.grande * fine);
        come.setX(i, volo.riccio);
        come.setY(i, i === attaccato ? 1 : 0.45 + 0.55 * Math.abs(Math.sin(volo.eta * 9 * volo.lato + i)));
      }
      trucioli.visible = inVolo;
      if (inVolo) dove.needsUpdate = come.needsUpdate = true;
      solchi.visible = vivi > 0;

      // ------------------------------------------------ attrezzo
      const fuori = esce.step(dt);
      esce.target = mano.incide && !stampa.isFoglio ? 1 : 0;
      attrezzo.visible = fuori > 0.02;
      if (!attrezzo.visible) return;
      const v = Math.max(1, Math.hypot(mano.dx, mano.dy));
      // Il manico resta indietro rispetto alla mano, ma sempre un po' dalla parte di chi incide.
      inclina.x.target = 0.36 - (mano.dx / v) * 0.42;
      inclina.y.target = 0.52 - (mano.dy / v) * 0.34;
      const trema = mano.incide && !reducedMotion ? Math.sin(ora * 95) * 0.012 * clamp(mano.svelta / 900, 0, 1) : 0;
      verso.set(inclina.x.step(dt) + trema, inclina.y.step(dt), 0.6).normalize();
      quat.setFromUnitVectors(SU, verso);
      attrezzo.quaternion.copy(camera.quaternion).multiply(quat);
      appoggio.set(mano.x / (camera.aspect * 400), mano.y / 400, 0.5).unproject(camera);
      camera.getWorldPosition(occhio);
      camera.getWorldDirection(guarda);
      appoggio.sub(occhio);
      const quanto = DAVANTI / appoggio.dot(guarda);
      attrezzo.position.copy(occhio).addScaledVector(appoggio, quanto);
      // Sul telefono l'attrezzo intero coprirebbe l'isola.
      const scala = (LUNGA * clamp(dimensioni.x / dimensioni.y, 0.55, 1) * lastre.u.grande.value * DAVANTI) / lastre.u.focale.value;
      // Alzandosi si allontana dal foglio invece di sparire sul posto.
      attrezzo.position.addScaledVector(verso.set(0.3, 0.5, 0).applyQuaternion(camera.quaternion), (1 - fuori) * scala * 0.7);
      attrezzo.scale.setScalar(scala * (0.4 + 0.6 * fuori));
      ferro.userData.misura = attrezzo.scale.x;
    },
    dispose(): void {
      for (const geometry of [trattini, nastro, forma]) geometry.dispose();
      for (const material of [taglio, ricciolo, metallo, guscio]) material.dispose();
    },
  };
}
