import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { abs, attribute, float, fract, mix, mx_noise_float, positionLocal, smoothstep, uniform, uv, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { box, cylinder, extrude, hardLathe, torus, tube } from '../../engine/artifacts/kit';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { linear } from './film';
import { SCREEN, UNIT } from './hall';
import { Bench, BRASS, CANOPY, CAST, COPPER, ENAMEL, FELT, type Finish, GRAPHITE, INK, MILK, OAK, PAPER, RUBBER, STEEL, TIN, WALNUT } from './workshop';

/**
 * La cabina, in fondo alla sala sopra le teste: la macchina da proiezione, le bobine e la finestra da cui parte il fascio.
 * Misure in metri. L'origine è il centro dell'obiettivo, -Z va verso il telo, +X è il lato di chi la manovra.
 */

/** Da dove esce il fascio, nelle coordinate della sala. */
export const LENS = { x: 0, y: 9.7, z: 15.4 };

/** La lampada appesa sul banco, in metri dall'obiettivo: da qui viene la luce calda della cabina. */
export const BENCH_LAMP = { x: 1.02, y: 0.62, z: -0.14 };

/** Bobina: raggio delle flange, del mozzo, spessore. */
const REEL = { r: 0.27, hub: 0.052, w: 0.052 };
const UPPER = { y: 0.63, z: 0.36 };
const LOWER = { y: -0.6, z: 0.4 };
/** Dove passa la pellicola, sul fianco di chi manovra. */
const TRACK = 0.178;
/** Una bobina intera di pellicola dura così, girando da sola, in secondi. */
const LENGTH = 95;

const TIRED: Finish = { tint: [0.2, 0.19, 0.17], roughness: 0.55, metalness: 0.6 };

export class Booth {
  readonly group = new THREE.Group();
  /** Bersaglio per la mano: sfera invisibile attorno alla bobina di sopra. */
  readonly grip = new THREE.Sphere(new THREE.Vector3(), REEL.r * UNIT * 1.12);
  /** 0 = arco spento, 1 = macchina in moto. */
  readonly arc = uniform(0);
  private readonly top: THREE.Group;
  private readonly bottom: THREE.Group;
  private readonly packs: readonly [THREE.Mesh, THREE.Mesh];
  /** Metri di pellicola passati: fa scorrere i fori. */
  private readonly travel = uniform(0);
  private readonly trash: { dispose(): void }[] = [];
  /** Spezzoni appesi ad asciugare: li muove l'aria della macchina. */
  private readonly drying: THREE.Mesh;
  /** Giri al secondo della bobina di sopra. La macchina la riporta sempre alla sua andatura. */
  spin = 0;
  private angle = 0;
  private lower = 0;
  private sway = 0;
  /** Quanta pellicola resta sopra, 0-1. */
  private wound = 0.74;

  constructor(material: THREE.Material) {
    const keep = <T extends { dispose(): void }>(thing: T): T => {
      this.trash.push(thing);
      return thing;
    };
    const { group } = this;
    group.position.set(LENS.x, LENS.y, LENS.z);
    group.scale.setScalar(UNIT);
    const place = (geometry: THREE.BufferGeometry, paint: THREE.Material, parent: THREE.Object3D = group): THREE.Mesh => {
      const mesh = new THREE.Mesh(keep(geometry), paint);
      parent.add(mesh);
      return mesh;
    };

    place(room(), material);
    place(machine(), material);

    // ---------------------------------------------------------------- bobine
    const spool = keep(reel());
    const film = keep(new THREE.CylinderGeometry(1, 1, REEL.w * 0.72, 64, 1).rotateZ(Math.PI / 2));
    const celluloid = keep(new THREE.MeshStandardNodeMaterial({ metalness: 0.15 }));
    // Avvolta, la pellicola è un disco di righe finissime che luccica di taglio.
    const radius = positionLocal.yz.length();
    const layers = mx_noise_float(vec3(radius.mul(74), 0, 0)).mul(0.5).add(0.5);
    celluloid.colorNode = vec4(mix(linear('#1B120E'), linear('#4A2C1C'), layers), 1);
    celluloid.roughnessNode = mix(0.22, 0.5, layers) as unknown as FloatNode;
    const mount = (y: number, z: number): [THREE.Group, THREE.Mesh] => {
      const axle = new THREE.Group();
      axle.position.set(TRACK, y, z);
      group.add(axle);
      axle.add(new THREE.Mesh(spool, material));
      const pack = new THREE.Mesh(film, celluloid);
      axle.add(pack);
      return [axle, pack];
    };
    const [top, topPack] = mount(UPPER.y, UPPER.z);
    const [bottom, bottomPack] = mount(LOWER.y, LOWER.z);
    this.top = top;
    this.bottom = bottom;
    this.packs = [topPack, bottomPack];

    // ---------------------------------------------------------------- pellicola in corsa
    const strip = keep(new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.25, metalness: 0.1, transparent: true }));
    const q = uv();
    // `aFilm`: quanto è lungo lo spezzone, e se la macchina lo sta tirando.
    const film35 = attribute<'vec2'>('aFilm', 'vec2');
    const along = q.x.mul(film35.x).add(this.travel.mul(film35.y));
    const edge = abs(q.y.sub(0.5));
    const hole = smoothstep(0.045, 0.03, abs(edge.sub(0.41))).mul(smoothstep(0.32, 0.26, abs(fract(along.mul(105)).sub(0.5))));
    const frame = smoothstep(0.34, 0.32, edge).mul(smoothstep(0.46, 0.43, abs(fract(along.mul(26)).sub(0.5))));
    strip.colorNode = vec4(mix(linear('#150D09'), linear('#8A5228'), frame.mul(0.62)), 1);
    strip.opacityNode = hole.oneMinus() as unknown as FloatNode;
    // Davanti al quadruccio il fotogramma è attraversato dalla luce; gli spezzoni appesi prendono quella che arriva dal telo.
    const gate = smoothstep(0.13, 0.02, abs(positionLocal.y)).mul(this.arc).mul(1.6);
    strip.emissiveNode = linear('#FFB45E').mul(frame).mul(mix(float(0.05), gate, film35.y)) as unknown as Vec3Node;
    place(ribbon(THREADING, TRACK, 150, 1), strip);
    this.drying = place(hanging(), strip);
    this.drying.position.set(0, WIRE.y, WIRE.z);

    // ---------------------------------------------------------------- l'arco: feritoie, spioncino, lente
    const hot = keep(new THREE.MeshBasicNodeMaterial());
    hot.colorNode = vec4(linear('#FFC27A').mul(this.arc.mul(3.4).add(0.02)), 1);
    const slits = new Bench();
    for (let i = 0; i < 6; i++) slits.add(new THREE.BoxGeometry(0.004, 0.012, 0.2), INK, { at: [0.1712, 0.03 + i * 0.034, 0.93] });
    slits.add(new THREE.CylinderGeometry(0.031, 0.031, 0.004, 28), INK, { at: [0.02, 0.06, 1.243], turn: [Math.PI / 2, 0, 0] });
    slits.add(new THREE.CylinderGeometry(0.021, 0.021, 0.003, 24), INK, { at: [0.1735, -0.075, 0.8], turn: [0, 0, Math.PI / 2] });
    place(slits.build(), hot);
    const lens = keep(new THREE.MeshBasicNodeMaterial());
    lens.colorNode = vec4(linear('#FFF0D2').mul(this.arc.mul(9).add(0.03)), 1);
    place(new THREE.CircleGeometry(0.04, 32), lens).rotation.y = Math.PI;

    this.wind();
  }

  /** La bobina di sopra si svuota, quella di sotto si riempie. */
  private wind(): void {
    const a = girth(this.wound);
    const b = girth(1 - this.wound);
    this.packs[0].scale.set(1, a, a);
    this.packs[1].scale.set(1, b, b);
  }

  /** `power` 0-1: la macchina è accesa. `isHeld`: la mano tiene la bobina. Restituisce la velocità della pellicola, 1 = normale. */
  update(dt: number, power: number, isHeld: boolean, isCalm: boolean): number {
    const CRUISE = 0.62;
    this.arc.value += (power - this.arc.value) * Math.min(1, dt * (power > this.arc.value ? 2.6 : 6));
    if (isCalm) {
      this.arc.value = power;
      return 1;
    }
    // Il motore riporta la bobina alla sua andatura, ma con calma: chi la lancia la vede girare a lungo.
    if (!isHeld) this.spin += (CRUISE * power - this.spin) * (1 - Math.exp(-dt * (Math.abs(this.spin) > CRUISE * 1.4 || this.spin < 0 ? 0.75 : 1.5)));
    this.angle += this.spin * dt * Math.PI * 2;
    const speed = this.spin / CRUISE;
    this.wound = (((this.wound - (dt * speed) / LENGTH) % 1) + 1) % 1;
    const share = Math.min(0.96, Math.max(0.04, this.wound));
    this.lower += this.spin * dt * Math.PI * 2 * Math.sqrt((share + 0.05) / (1.05 - share));
    this.top.rotation.x = -this.angle;
    this.bottom.rotation.x = -this.lower;
    this.travel.value = (this.travel.value + dt * speed * 0.42) % 100;
    this.wind();
    this.sway += dt;
    this.drying.rotation.x = Math.sin(this.sway * 1.1) * 0.014 + Math.sin(this.sway * 0.43) * 0.011;
    this.top.getWorldPosition(this.grip.center);
    return speed;
  }

  reset(): void {
    this.spin = 0;
    this.arc.value = 0;
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}

/** Il raggio della pellicola avvolta: segue l'area, non la quantità. */
const girth = (full: number): number => Math.sqrt(REEL.hub ** 2 + full * ((REEL.r * 0.94) ** 2 - REEL.hub ** 2));

/** Una bobina di lamiera: due flange con cinque finestre, mozzo, perno. Asse lungo X. */
function reel(): THREE.BufferGeometry {
  const bench = new Bench();
  const on = (angle: number, r: number): [number, number] => [Math.cos(angle) * REEL.r * r, Math.sin(angle) * REEL.r * r];
  const holes = Array.from({ length: 5 }, (_, i) => {
    const from = (i / 5) * Math.PI * 2 + 0.16;
    const to = ((i + 1) / 5) * Math.PI * 2 - 0.16;
    const points: [number, number][] = [];
    for (let k = 0; k <= 9; k++) points.push(on(from + ((to - from) * k) / 9, 0.84));
    for (let k = 5; k >= 0; k--) points.push(on(from + 0.12 + ((to - from - 0.24) * k) / 5, 0.36));
    return points;
  });
  const rim = Array.from({ length: 56 }, (_, i) => on((i / 56) * Math.PI * 2, 1));
  for (const side of [-1, 1]) {
    bench.add(extrude(rim, 0.004, 0.001, holes), TIN, { at: [(side * REEL.w) / 2, 0, 0], turn: [0, Math.PI / 2, 0] });
    bench.add(torus(REEL.r, 0.0042, Math.PI * 2, 56), TIN, { at: [(side * REEL.w) / 2, 0, 0], turn: [0, Math.PI / 2, 0] });
  }
  bench.add(cylinder(REEL.hub, REEL.hub, REEL.w, 28, 0.003), TIRED, { turn: [0, 0, Math.PI / 2] });
  bench.add(cylinder(0.013, 0.013, REEL.w + 0.05, 16, 0.003), BRASS, { turn: [0, 0, Math.PI / 2] });
  bench.add(box(0.012, 0.062, 0.012, 0.004), BRASS, { at: [REEL.w / 2 + 0.022, 0, 0] });
  return bench.build();
}

/** Il percorso della pellicola, quota e profondità: dalla bobina di sopra ai rulli, un'ansa, il quadruccio, un'altra ansa, la bobina di sotto. */
const THREADING: readonly (readonly [number, number])[] = [
  [UPPER.y + 0.03, UPPER.z - 0.2],
  [0.35, 0.19],
  [0.255, 0.215],
  [0.205, 0.27],
  [0.165, 0.33],
  [0.115, 0.3],
  [0.075, 0.232],
  [0.0, 0.222],
  [-0.075, 0.232],
  [-0.12, 0.3],
  [-0.165, 0.335],
  [-0.215, 0.28],
  [-0.27, 0.215],
  [-0.36, 0.2],
  [LOWER.y + 0.06, LOWER.z - 0.2],
];
/** Pellicola: un nastro largo 35 mm che segue i punti dati. `drive` 1 = la macchina lo fa scorrere. */
function ribbon(path: readonly (readonly [y: number, z: number])[], x: number, steps: number, drive: 0 | 1): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path.map(([y, z]) => new THREE.Vector3(0, y, z)), false, 'centripetal');
  const length = curve.getLength();
  const WIDTH = 0.035;
  const position: number[] = [];
  const at: number[] = [];
  const film: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const { y, z } = curve.getPointAt(i / steps);
    for (const side of [0, 1]) {
      position.push(x - WIDTH / 2 + side * WIDTH, y, z);
      at.push(i / steps, side);
      film.push(length, drive);
    }
    if (i < steps) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(at, 2));
  geometry.setAttribute('aFilm', new THREE.Float32BufferAttribute(film, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Il filo teso sopra la finestra, e gli spezzoni appesi: dove sta ognuno, quanto scende, quanto si arriccia. */
const WIRE = { y: 1.36, z: -0.36 };
const CLIPS = [[0.18, 0.62, 0.05], [0.29, 0.44, -0.03], [0.37, 0.78, 0.09], [0.52, 0.36, 0.02], [1.26, 0.58, -0.05], [1.36, 0.4, 0.06], [1.5, 0.7, 0.03]] as const;
function hanging(): THREE.BufferGeometry {
  const strips = CLIPS.map(([x, drop, curl]) =>
    // Chi è stato arrotolato per anni non sta mai dritto: in fondo si arriccia.
    ribbon([[0.012, -0.004], [-drop * 0.4, curl * 0.2], [-drop * 0.8, curl * 0.5], [-drop, curl * 1.3], [-drop + 0.02, curl * 2.1]], x, 26, 0),
  );
  const merged = mergeGeometries(strips, false);
  for (const strip of strips) strip.dispose();
  return merged;
}

/** La macchina: testa con l'obiettivo, lanterna con l'arco, colonna, bracci. Smalto petrolio, ghisa, ottone. */
function machine(): THREE.BufferGeometry {
  const b = new Bench();
  const FLAT: [number, number, number] = [Math.PI / 2, 0, 0];
  const SIDE: [number, number, number] = [0, 0, Math.PI / 2];
  // Obiettivo.
  const barrel: [number, number][] = [
    [0.041, 0], [0.052, 0.002], [0.056, 0.012], [0.056, 0.05], [0.049, 0.056], [0.049, 0.105], [0.06, 0.112], [0.06, 0.15], [0.05, 0.156], [0.05, 0.19],
  ];
  b.add(hardLathe(barrel, 44), BRASS, { turn: FLAT });
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    b.add(new THREE.BoxGeometry(0.0045, 0.0045, 0.034), INK, { at: [Math.cos(a) * 0.0605, Math.sin(a) * 0.0605, 0.131], turn: [0, 0, a] });
  }
  // Testa: scatola con lo sportello aperto, dentro si vede il meccanismo.
  b.add(box(0.2, 0.62, 0.26, 0.022), ENAMEL, { at: [0, 0, 0.31] });
  b.add(box(0.16, 0.56, 0.05, 0.012), CAST, { at: [0, 0, 0.18] });
  b.add(box(0.012, 0.54, 0.2, 0.004), GRAPHITE, { at: [0.104, 0, 0.31] });
  b.add(box(0.2, 0.02, 0.27, 0.006), BRASS, { at: [0, 0.312, 0.31] });
  // Sportello spalancato in avanti, con la maniglia.
  b.add(box(0.012, 0.56, 0.19, 0.005), ENAMEL, { at: [0.2, 0, 0.13], turn: [0, 1.1, 0] });
  // Rulli dentati, quadruccio, tamburo del suono.
  const rollers = [[0.235, 0.235, 0.026], [0.145, 0.315, 0.02], [-0.145, 0.318, 0.02], [-0.245, 0.235, 0.026], [0.36, 0.2, 0.016], [-0.37, 0.205, 0.016]] as const;
  for (const [y, z, r] of rollers) {
    b.add(cylinder(r, r, 0.052, 24, 0.003), STEEL, { at: [TRACK, y, z], turn: SIDE });
    b.add(cylinder(r * 1.28, r * 1.28, 0.006, 24, 0.002), BRASS, { at: [TRACK + 0.028, y, z], turn: SIDE });
    b.add(cylinder(0.006, 0.006, 0.1, 10, 0), TIRED, { at: [0.15, y, z], turn: SIDE });
    b.add(cylinder(0.008, 0.008, 0.012, 6, 0.002), CAST, { at: [TRACK + 0.036, y, z], turn: SIDE });
  }
  b.add(box(0.062, 0.17, 0.018, 0.005), STEEL, { at: [TRACK, 0, 0.238] });
  b.add(box(0.055, 0.15, 0.012, 0.004), CAST, { at: [TRACK, 0, 0.206] });
  b.add(cylinder(0.012, 0.012, 0.05, 14, 0.003), BRASS, { at: [TRACK, 0.04, 0.262], turn: FLAT });
  b.add(cylinder(0.05, 0.05, 0.03, 32, 0.005), TIRED, { at: [0.12, -0.03, 0.375], turn: SIDE });
  b.add(cylinder(0.04, 0.04, 0.02, 32, 0.004), CAST, { at: [0.14, -0.03, 0.375], turn: SIDE });
  // Manopole di fuoco e quadro.
  for (const [y, z, r] of [[-0.22, 0.4, 0.027], [0.22, 0.4, 0.022]] as const) {
    b.add(cylinder(r, r * 0.92, 0.04, 24, 0.005), INK, { at: [0.13, y, z], turn: SIDE });
    b.add(cylinder(r * 0.5, r * 0.5, 0.044, 16, 0.002), BRASS, { at: [0.132, y, z], turn: SIDE });
  }
  // Lanterna: lamiera con le feritoie, spigoli d'ottone, camino, sportello dietro.
  b.add(box(0.34, 0.46, 0.68, 0.036), ENAMEL, { at: [0, 0.03, 0.88] });
  b.add(box(0.2, 0.2, 0.16, 0.02), CAST, { at: [0, 0, 0.49] });
  b.add(box(0.352, 0.016, 0.69, 0.005), BRASS, { at: [0, -0.16, 0.88] });
  b.add(box(0.352, 0.012, 0.69, 0.004), BRASS, { at: [0, 0.222, 0.88] });
  for (let i = 0; i < 6; i++) b.add(box(0.014, 0.013, 0.24, 0.004), ENAMEL, { at: [0.174, 0.047 + i * 0.034, 0.93], turn: [0, 0, 0.6] });
  b.add(cylinder(0.074, 0.074, 0.6, 32, 0.004), CAST, { at: [0, 0.54, 1.0] });
  b.add(cylinder(0.086, 0.086, 0.03, 32, 0.006), BRASS, { at: [0, 0.274, 1.0] });
  b.add(tube([[0, 0.8, 1.0], [0, 1.02, 1.02], [0.02, 1.2, 1.1], [0.04, 1.62, 1.14]], 0.072, 20, 20), CAST);
  b.add(box(0.27, 0.36, 0.018, 0.012), ENAMEL, { at: [0.0, 0.03, 1.226] });
  b.add(torus(0.036, 0.007, Math.PI * 2, 28), BRASS, { at: [0.02, 0.06, 1.24] });
  b.add(cylinder(0.009, 0.009, 0.12, 12, 0.003), BRASS, { at: [0.1, -0.02, 1.262] });
  for (const y of [-0.07, 0.03]) b.add(cylinder(0.006, 0.006, 0.03, 8, 0), BRASS, { at: [0.1, y, 1.248], turn: FLAT });
  b.add(torus(0.026, 0.005, Math.PI * 2, 24), BRASS, { at: [0.174, -0.075, 0.8], turn: [0, Math.PI / 2, 0] });
  for (const z of [0.58, 1.18]) for (const y of [-0.185, 0.245]) b.add(cylinder(0.0085, 0.0085, 0.008, 6, 0.002), BRASS, { at: [0.173, y, z], turn: SIDE });
  // Targhetta senza scritte, amperometro.
  b.add(cylinder(0.044, 0.044, 0.026, 32, 0.005), BRASS, { at: [0.178, 0.12, 0.7], turn: SIDE });
  b.add(cylinder(0.037, 0.037, 0.004, 32, 0), PAPER, { at: [0.193, 0.12, 0.7], turn: SIDE });
  b.add(box(0.002, 0.03, 0.002, 0), INK, { at: [0.196, 0.13, 0.704], turn: [0.6, 0, 0] });
  // Bracci delle bobine.
  b.add(box(0.03, 0.44, 0.05, 0.01), CAST, { at: [0.1, 0.47, 0.35], turn: [0.06, 0, 0] });
  b.add(box(0.03, 0.4, 0.05, 0.01), CAST, { at: [0.1, -0.44, 0.38], turn: [-0.06, 0, 0] });
  for (const { y, z } of [UPPER, LOWER]) b.add(cylinder(0.03, 0.034, 0.05, 24, 0.006), BRASS, { at: [0.125, y, z], turn: SIDE });
  // Tavolo, colonna e piede.
  b.add(box(0.24, 0.05, 1.12, 0.014), CAST, { at: [0, -0.335, 0.72] });
  b.add(cylinder(0.09, 0.13, 0.78, 36, 0.01), CAST, { at: [0, -0.75, 0.82] });
  b.add(cylinder(0.13, 0.13, 0.04, 36, 0.008), BRASS, { at: [0, -0.4, 0.82] });
  b.add(cylinder(0.18, 0.34, 0.09, 40, 0.02), CAST, { at: [0, -1.15, 0.82] });
  b.add(cylinder(0.034, 0.034, 0.05, 20, 0.006), BRASS, { at: [0.12, -0.6, 0.82], turn: SIDE });
  b.add(torus(0.08, 0.009, Math.PI * 2, 32), BRASS, { at: [0.17, -0.6, 0.82], turn: [0, Math.PI / 2, 0] });
  for (let i = 0; i < 3; i++) b.add(cylinder(0.006, 0.006, 0.15, 8, 0), BRASS, { at: [0.17, -0.6, 0.82], turn: [(i / 3) * Math.PI, 0, 0] });
  // Cavo dell'arco.
  b.add(tube([[-0.02, -0.1, 1.24], [0.03, -0.28, 1.36], [-0.05, -0.7, 1.3], [-0.2, -1.12, 1.2]], 0.013, 24, 8), RUBBER);
  return b.build();
}

/** La cabina attorno: parete con la finestra sulla sala, banco con le scatole, mensola, soffitto. */
function room(): THREE.BufferGeometry {
  const b = new Bench();
  const WALL = -0.62;
  const win = { left: -0.52, right: 2.1, bottom: -0.56, top: 0.5 };
  const paint: Finish = { tint: [0.082, 0.064, 0.05], roughness: 0.9 };
  const slab = (x0: number, x1: number, y0: number, y1: number, z = WALL, d = 0.16): void => {
    b.add(new THREE.BoxGeometry(x1 - x0, y1 - y0, d), paint, { at: [(x0 + x1) / 2, (y0 + y1) / 2, z] });
  };
  slab(-3, win.left, -1.4, 1.7);
  slab(win.right, 5, -1.4, 1.7);
  slab(win.left, win.right, win.top, 1.7);
  slab(win.left, win.right, -1.4, win.bottom);
  // Cornice di noce, con il montante tra la feritoia della macchina e la finestra di chi guarda.
  const w = win.right - win.left;
  const cx = (win.left + win.right) / 2;
  for (const y of [win.bottom, win.top]) b.add(box(w + 0.16, 0.08, 0.24, 0.014), WALNUT, { at: [cx, y, WALL + 0.02] });
  for (const x of [win.left, win.right]) b.add(box(0.08, win.top - win.bottom + 0.08, 0.24, 0.014), WALNUT, { at: [x, (win.top + win.bottom) / 2, WALL + 0.02] });
  b.add(box(0.045, win.top - win.bottom, 0.1, 0.01), WALNUT, { at: [0.42, (win.top + win.bottom) / 2, WALL] });
  b.add(box(0.96, 0.03, 0.1, 0.008), WALNUT, { at: [-0.05, 0.3, WALL] });
  // Tra la finestra e il soffitto della sala non deve passare luce.
  b.add(new THREE.BoxGeometry(9, 0.36, 2.7), CANOPY, { at: [1, 0.96, WALL - 1.38] });
  // Soffitto, parete di sinistra, pavimento.
  b.add(new THREE.BoxGeometry(8, 0.1, 4), paint, { at: [1, 1.72, 1.2] });
  b.add(new THREE.BoxGeometry(0.1, 3.2, 4), paint, { at: [-1.75, 0.15, 1.2] });
  b.add(new THREE.BoxGeometry(8, 0.08, 4), FELT, { at: [1, -1.24, 1.2] });
  // Mensola con le scatole di latta, a sinistra.
  for (const y of [0.02, 0.62]) {
    b.add(box(0.34, 0.035, 1.9, 0.008), OAK, { at: [-1.52, y, 0.5] });
    for (let i = 0; i < 4; i++) stack(b, -1.5, y + 0.018, -0.2 + i * 0.44, 2 + ((i * 3 + (y > 0.3 ? 1 : 0)) % 4), 0.165 + (i % 2) * 0.014, i * 1.7);
  }
  // Banco sotto la finestra.
  b.add(box(2.6, 0.06, 0.5, 0.012), OAK, { at: [1.72, -0.66, WALL + 0.3] });
  b.add(box(2.5, 0.5, 0.04, 0.008), WALNUT, { at: [1.72, -0.94, WALL + 0.5] });
  stack(b, 0.98, -0.63, WALL + 0.3, 3, 0.17, 0.4);
  stack(b, 1.42, -0.63, WALL + 0.26, 1, 0.19, 1.2);
  // Giuntatrice, rotolo di nastro, quaderno.
  b.add(box(0.26, 0.022, 0.09, 0.005), STEEL, { at: [1.78, -0.618, WALL + 0.36], turn: [0, 0.22, 0] });
  b.add(box(0.03, 0.05, 0.1, 0.006), CAST, { at: [1.78, -0.6, WALL + 0.36], turn: [0, 0.22, 0] });
  b.add(torus(0.032, 0.014, Math.PI * 2, 24), COPPER, { at: [2.03, -0.616, WALL + 0.3], turn: [Math.PI / 2, 0, 0] });
  b.add(box(0.2, 0.018, 0.27, 0.004), PAPER, { at: [2.3, -0.62, WALL + 0.32], turn: [0, -0.3, 0] });
  // Mensola alta sopra la finestra: scatole in piedi come libri, una bobina vuota, il filo con le mollette.
  b.add(box(2.1, 0.035, 0.26, 0.008), OAK, { at: [1.62, 0.76, WALL + 0.2] });
  for (const x of [0.72, 1.62, 2.52]) b.add(box(0.02, 0.12, 0.2, 0.004), CAST, { at: [x, 0.69, WALL + 0.17] });
  for (const [x, r, lean] of [[0.75, 0.15, 0.02], [0.81, 0.165, 0.05], [0.88, 0.15, 0.09], [1.9, 0.16, -0.06], [1.97, 0.15, -0.02]] as const) {
    b.add(cylinder(r, r, 0.043, 40, 0.004), x === 0.81 ? TIRED : TIN, { at: [x, 0.78 + r, WALL + 0.22], turn: [0, 0, Math.PI / 2 + lean] });
  }
  b.add(tube([[-0.5, WIRE.y + 0.03, WIRE.z], [0.8, WIRE.y, WIRE.z], [2.4, WIRE.y + 0.03, WIRE.z]], 0.003, 20, 5), STEEL);
  for (const x of [0.18, 0.29, 0.37, 0.52, 1.26, 1.36, 1.5]) b.add(box(0.012, 0.05, 0.016, 0.003), OAK, { at: [x, WIRE.y - 0.004, WIRE.z] });
  // La lampada del banco: è lei che illumina la macchina.
  const { x: lx, y: ly, z: lz } = BENCH_LAMP;
  b.add(tube([[lx, 1.7, lz], [lx, 1.4, lz], [lx, ly + 0.16, lz]], 0.006, 12, 6), RUBBER);
  b.add(hardLathe([[0.156, 0], [0.15, 0.012], [0.05, 0.1], [0.034, 0.12], [0.022, 0.15]], 40), ENAMEL, { at: [lx, ly, lz] });
  b.add(hardLathe([[0, 0.096], [0.046, 0.09], [0.145, 0.008], [0.156, 0]], 40), { tint: [0.9, 0.5, 0.22], roughness: 0.7, glow: 0.5 }, { at: [lx, ly, lz] });
  b.add(new THREE.SphereGeometry(0.036, 20, 14), MILK, { at: [lx, ly + 0.03, lz] });
  // Interruttori sulla spalla della finestra.
  b.add(box(0.13, 0.2, 0.05, 0.012), CAST, { at: [-0.78, 0.08, WALL + 0.1] });
  for (const y of [0.03, 0.12]) b.add(cylinder(0.011, 0.014, 0.05, 12, 0.003), BRASS, { at: [-0.78, y, WALL + 0.14], turn: [1.1, 0, 0] });
  return b.build();
}

/** Scatole da pellicola una sull'altra, mai perfettamente in pila. */
function stack(b: Bench, x: number, y: number, z: number, count: number, r: number, seed: number): void {
  for (let i = 0; i < count; i++) {
    const at: [number, number, number] = [x + Math.sin(seed + i * 2.3) * 0.014, y + 0.024 + i * 0.047, z + Math.cos(seed + i * 1.9) * 0.014];
    b.add(cylinder(r, r, 0.043, 40, 0.004), i % 3 === 1 ? TIRED : TIN, { at });
    b.add(cylinder(r * 1.012, r * 1.012, 0.012, 40, 0.002), TIN, { at: [at[0], at[1] + 0.012, at[2]] });
    // Etichetta di carta sul bordo.
    b.add(new THREE.CylinderGeometry(r * 1.004, r * 1.004, 0.022, 10, 1, true, 0.9 + seed * 0.2 + i * 0.13, 0.62), PAPER, { at: [at[0], at[1] - 0.007, at[2]] });
  }
}

/** Fascio: un tronco di piramide stondato, dalla lente ai bordi del telo. */
export function beamGeometry(): THREE.BufferGeometry {
  const from = { x: LENS.x, y: LENS.y, z: LENS.z, rx: 0.1, ry: 0.1 };
  const to = { x: 0, y: SCREEN.y, z: SCREEN.z + 0.3, rx: SCREEN.w * 0.5, ry: SCREEN.h * 0.5 };
  const rings = 26;
  const sides = 48;
  const positions: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= rings; r++) {
    // Anelli più fitti vicino alla lente, dove il fascio si guarda da un passo.
    const t = (r / rings) ** 1.7;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      // Da tondo, sulla lente, diventa rettangolare come il telo.
      const square = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      const k = 1 + (Math.min(square, 1.32) - 1) * Math.min(1, t * 3);
      const wide = (from.rx + (to.rx - from.rx) * t) * k;
      const tall = (from.ry + (to.ry - from.ry) * t) * k;
      positions.push(from.x + Math.cos(a) * wide, from.y + (to.y - from.y) * t + Math.sin(a) * tall, from.z + (to.z - from.z) * t);
      if (r < rings && s < sides) {
        const i = r * (sides + 1) + s;
        index.push(i, i + 1, i + sides + 1, i + 1, i + sides + 2, i + sides + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
