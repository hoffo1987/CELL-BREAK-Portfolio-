import * as THREE from 'three/webgpu';
import { asta, type Pezzetto, posa, sposta, tavola } from './ferramenta';

/**
 * La stanza dentro la pietra, mobile per mobile. È la casa di qualcuno che è uscito un momento: la stufa accesa, il bollitore che fuma,
 * lo scialle sulla sedia. Le misure sono quelle della pietra: X verso destra, Y in su, Z verso chi guarda.
 */
export const SALA = { largo: 0.366, terra: -0.955, alto: -0.235, fondo: -0.02, soglia: 0.49 } as const;
/** La finestrella in fondo: di là c'è la luna. */
const FINESTRA = { x: -0.052, y: -0.45, larga: 0.176, alta: 0.196 } as const;
/** La bocca della stufa e la lampadina: da qui viene la luce. */
export const STUFA = { x: -0.232, z: 0.135, bocca: new THREE.Vector3(-0.232, -0.79, 0.32) } as const;
export const LUME = new THREE.Vector3(0.165, -0.388, 0.21);
export const GOMITOLO = { centro: new THREE.Vector3(0.012, -0.921, 0.315), raggio: 0.034 } as const;
/** La sedia dondola: `raggio` è quello dei pattini, `voltata` quanto si gira verso chi guarda. */
export const SEDIA = { x: 0.185, z: 0.19, raggio: 0.3, voltata: 0.5 } as const;
export const TAPPETO = { x: 0.16, z: 0.225, largo: 0.158, fondo: 0.115 } as const;

const { cos, PI, sin } = Math;
const LEGNO_X = ['legno', 1] as const;
const LEGNO_Y = ['legno', 0, 1] as const;
const LEGNO_Z = ['legno', 0, 0, 1] as const;
const { terra, fondo } = SALA;

const tornito = (profilo: readonly (readonly [raggio: number, alto: number])[], lati = 20): THREE.BufferGeometry =>
  new THREE.LatheGeometry(profilo.map(([x, y]) => new THREE.Vector2(x, y)), lati);
/** Lo stesso, coi punti uniti da una curva: per quello che al tornio non ha spigoli. */
const curvo = (profilo: readonly (readonly [raggio: number, alto: number])[], passi: number, lati = 20): THREE.BufferGeometry =>
  new THREE.LatheGeometry(new THREE.SplineCurve(profilo.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(passi), lati);
const tubo = (punti: readonly THREE.Vector3Tuple[], raggio: number, passi = 14, lati = 8): THREE.BufferGeometry =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(punti.map((p) => new THREE.Vector3(...p))), passi, raggio, lati);
const palla = (raggio: number, lati = 12): THREE.BufferGeometry => new THREE.SphereGeometry(raggio, lati, Math.ceil(lati * 0.7));

/** Assi sul pavimento, perline fino al davanzale, carta da parati a lune, travi. Il muro in fondo ha un buco: la finestra. */
function mura(): Pezzetto[] {
  const { largo, alto, soglia } = SALA;
  const pezzetti: Pezzetto[] = [];
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.11;
    const lunga = soglia - fondo + [0.004, 0.012, -0.006, 0.002, 0.014, -0.002, 0.006][i]!;
    pezzetti.push([tavola(0.106, 0.022, lunga, 0.004), 'noce', posa(x, terra - 0.011, fondo + lunga / 2, 0, 0, (i % 3 - 1) * 0.006), LEGNO_Z]);
    for (const z of [0.012, 0.2, 0.44]) {
      for (const lato of [-0.034, 0.034]) pezzetti.push([new THREE.CylinderGeometry(0.0032, 0.0032, 0.002, 7), 'brunito', posa(x + lato, terra + 0.0004, z)]);
    }
  }
  const zoccolo = 0.272;
  // I muri di lato finiscono dentro lo stipite.
  const lungo = 0.46;
  const perlina = (x: number, z: number, ry: number): void => {
    pezzetti.push([tavola(0.0462, zoccolo, 0.012, 0.0045), 'abete', posa(x, terra + zoccolo / 2, z, 0, ry), LEGNO_Y]);
  };
  for (let i = 0; i < 16; i++) perlina((i - 7.5) * 0.0482, fondo + 0.002, 0);
  for (let i = 0; i < 9; i++) for (const lato of [-1, 1]) perlina(lato * (largo - 0.002), fondo + 0.028 + i * 0.0482, PI / 2);
  const cornice = (y: number, alta: number, sporge: number, tinta: 'noce' | 'miele'): void => {
    pezzetti.push([tavola(largo * 2, alta, sporge, 0.004), tinta, posa(0, y, fondo + sporge / 2), LEGNO_X]);
    for (const lato of [-1, 1]) pezzetti.push([tavola(sporge, alta, lungo, 0.004), tinta, posa(lato * (largo - sporge / 2), y, fondo + lungo / 2), LEGNO_Z]);
  };
  cornice(terra + 0.016, 0.03, 0.018, 'noce');
  cornice(terra + zoccolo + 0.006, 0.02, 0.026, 'noce');
  cornice(alto - 0.008, 0.016, 0.02, 'noce');
  // La carta da parati: in fondo quattro teli attorno alla finestra, ai lati un telo per parte.
  const { x, y, larga, alta } = FINESTRA;
  const sotto = terra + zoccolo;
  const telo = (x1: number, x2: number, y1: number, y2: number): void => {
    pezzetti.push([new THREE.PlaneGeometry(x2 - x1, y2 - y1), 'salvia', posa((x1 + x2) / 2, (y1 + y2) / 2, fondo), ['parato', 1]]);
  };
  telo(-largo, x - larga / 2, sotto, alto);
  telo(x + larga / 2, largo, sotto, alto);
  telo(x - larga / 2, x + larga / 2, sotto, y - alta / 2);
  telo(x - larga / 2, x + larga / 2, y + alta / 2, alto);
  for (const lato of [-1, 1]) {
    pezzetti.push([
      new THREE.PlaneGeometry(lungo, alto - sotto),
      'salvia',
      posa(lato * largo, (alto + sotto) / 2, fondo + lungo / 2, 0, -lato * PI * 0.5),
      ['parato', 1],
    ]);
  }
  // Tra un'asse e l'altra non si deve vedere fuori.
  const nulla = (l: number, h: number, dove: THREE.Matrix4): void => void pezzetti.push([new THREE.PlaneGeometry(l, h), 'legno', dove]);
  nulla(largo * 2.1, lungo + 0.05, posa(0, terra - 0.018, fondo + lungo / 2 + 0.024, -PI / 2));
  nulla(largo * 2, lungo, posa(0, alto + 0.012, fondo + lungo / 2, PI / 2));
  nulla(largo * 2.1, zoccolo + 0.04, posa(0, terra + zoccolo / 2 - 0.02, fondo - 0.002));
  for (const lato of [-1, 1]) nulla(lungo, zoccolo + 0.04, posa(lato * (largo + 0.002), terra + zoccolo / 2 - 0.02, fondo + lungo / 2, 0, -lato * PI * 0.5));
  // Il soffitto: assi scure, e due travi. A quella davanti è appeso il lume.
  for (let i = 0; i < 6; i++) pezzetti.push([tavola(largo * 2, 0.012, 0.072, 0.004), 'legno', posa(0, alto + 0.004, fondo + 0.036 + i * 0.0745), LEGNO_X]);
  for (const z of [0.05, LUME.z]) pezzetti.push([tavola(largo * 2, 0.034, 0.036, 0.006), 'noce', posa(0, alto - 0.016, z), LEGNO_X]);
  pezzetti.push(...stipite(), ...notti());
  return pezzetti;
}

/** Sotto la soglia, una luna per notte: sono nove, e alla nona è piena. */
function notti(): Pezzetto[] {
  const [y, z, r] = [terra - 0.054, 0.436, 0.0185];
  const pezzetti: Pezzetto[] = [[tavola(0.86, 0.064, 0.044, 0.006, 2), 'noce', posa(0, y, z), LEGNO_X]];
  for (let i = 0; i < 9; i++) {
    const x = (i - 4) * 0.088;
    pezzetti.push([new THREE.TorusGeometry(r + 0.0025, 0.0016, 6, 24), 'ottoneVecchio', posa(x, y, z + 0.022)]);
    const quota = i / 8;
    if (quota === 0) continue;
    const spicchio = new THREE.Shape();
    for (let k = 0; k <= 24; k++) {
      // Giù per il bordo destro, su per il confine dell'ombra, che nel mezzo del mese è dritto.
      const a = PI / 2 - (Math.min(k, 24 - k) / 12) * PI;
      const larga = k <= 12 ? cos(a) : cos(a) * (1 - 2 * quota);
      if (k === 0) spicchio.moveTo(0, r);
      else spicchio.lineTo(larga * r, sin(a) * r);
    }
    pezzetti.push([
      new THREE.ExtrudeGeometry(spicchio, { depth: 0.002, bevelEnabled: true, bevelSize: 0.0006, bevelThickness: 0.001, bevelSegments: 1 }),
      'lunetta',
      posa(x, y, z + 0.0215),
    ]);
  }
  return pezzetti;
}

/** Quello che regge la porta che non c'è: due montanti e un architrave, tenuti negli angoli da due piastre d'ottone. */
function stipite(): Pezzetto[] {
  const z = 0.446;
  const meta = SALA.largo + 0.0205;
  const pezzetti: Pezzetto[] = [
    [tavola(meta * 2 + 0.052, 0.046, 0.094, 0.007, 2), 'noce', posa(0, SALA.alto - 0.013, z), LEGNO_X],
    [tavola(meta * 2 + 0.07, 0.012, 0.106, 0.004), 'miele', posa(0, SALA.alto + 0.012, z), LEGNO_X],
  ];
  for (const lato of [-1, 1]) {
    pezzetti.push([tavola(0.044, 0.705, 0.082, 0.007, 2), 'noce', posa(lato * meta, SALA.alto - 0.375, z), LEGNO_Y]);
    pezzetti.push([tavola(0.056, 0.026, 0.092, 0.005), 'noce', posa(lato * meta, terra + 0.012, z), LEGNO_X]);
    pezzetti.push([tavola(0.03, 0.074, 0.003, 0.0012), 'ottone', posa(lato * meta, SALA.alto - 0.05, z + 0.0478)]);
    pezzetti.push([tavola(0.092, 0.024, 0.003, 0.0012), 'ottone', posa(lato * (meta - 0.031), SALA.alto - 0.013, z + 0.0482)]);
    for (const [dx, dy] of [[0, -0.012], [0, -0.072], [-0.062, -0.013]] as const) {
      pezzetti.push([palla(0.0052, 10), 'ottoneVecchio', posa(lato * (meta + dx), SALA.alto + dy, z + 0.049, 0, 0, 0, 1, 1, 0.55)]);
    }
  }
  return pezzetti;
}

/** Telaio, croce e davanzale di legno chiaro, e due tende corte su un bastone d'ottone. */
function finestra(): Pezzetto[] {
  const { x, y, larga, alta } = FINESTRA;
  const z = fondo + 0.008;
  const pezzetti: Pezzetto[] = [
    [tavola(0.0065, alta, 0.01, 0.002), 'latte', posa(x, y, z - 0.012), LEGNO_Y],
    [tavola(larga, 0.0065, 0.01, 0.002), 'latte', posa(x, y + 0.012, z - 0.012), LEGNO_X],
    [tavola(larga + 0.05, 0.013, 0.05, 0.004), 'latte', posa(x, y - alta / 2 - 0.004, z + 0.014), LEGNO_X],
    [tavola(larga + 0.036, 0.018, 0.022, 0.004), 'latte', posa(x, y + alta / 2 + 0.007, z), LEGNO_X],
    [asta([x - larga / 2 - 0.036, y + alta / 2 + 0.026, z + 0.022], [x + larga / 2 + 0.036, y + alta / 2 + 0.026, z + 0.022], 0.0032, 8), 'ottone'],
  ];
  for (const lato of [-1, 1]) {
    pezzetti.push([tavola(0.018, alta + 0.024, 0.022, 0.004), 'latte', posa(x + lato * (larga / 2 + 0.007), y, z), LEGNO_Y]);
    pezzetti.push([palla(0.0062, 10), 'ottone', posa(x + lato * (larga / 2 + 0.038), y + alta / 2 + 0.026, z + 0.022)]);
    pezzetti.push([tenda(lato), 'vino', posa(x + lato * (larga / 2 + 0.006), y + alta / 2 + 0.026, z + 0.022), ['maglia', 0, 1]]);
  }
  return pezzetti;
}

/** Un telo a pieghe, raccolto a due terzi da un laccio. `lato`: 1 a destra, -1 a sinistra. */
function tenda(lato: number): THREE.BufferGeometry {
  const telo = new THREE.PlaneGeometry(1, 1, 22, 14);
  const p = telo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5;
    const giu = 0.5 - p.getY(i);
    // Largo in alto, stretto dove c'è il laccio, poi si riapre.
    const stretta = 1 - 0.62 * Math.exp(-(((giu - 0.62) / 0.2) ** 2));
    const larghezza = 0.062 * stretta;
    p.setXYZ(i, lato * (0.012 - u * larghezza), 0.004 - giu * 0.205, sin(u * PI * 7) * 0.0055 * (0.5 + stretta * 0.6) + 0.002);
  }
  // Quella di destra è disegnata a rovescio: le si girano le facce, o guarderebbe fuori.
  if (lato > 0) telo.index!.array.reverse();
  telo.computeVertexNormals();
  return telo;
}

/** La stufa di ghisa: sportello con le sbarre, cassetto della cenere, zampe curve e il tubo che sale nel soffitto. */
function stufa(): Pezzetto[] {
  const { x, z } = STUFA;
  const davanti = z + 0.1;
  const pezzetti: Pezzetto[] = [
    [tavola(0.216, 0.222, 0.196, 0.02, 3), 'ghisa', posa(x, terra + 0.178, z)],
    [tavola(0.256, 0.017, 0.232, 0.007, 2), 'ghisa', posa(x, terra + 0.297, z)],
    [tavola(0.236, 0.014, 0.212, 0.006, 2), 'ghisa', posa(x, terra + 0.07, z)],
    // Lo sportello, coi cardini a sinistra e il pomo a destra.
    [tavola(0.142, 0.118, 0.014, 0.009, 2), 'ghisa', posa(x, terra + 0.182, davanti)],
    [new THREE.PlaneGeometry(0.108, 0.084), 'lume', posa(x, terra + 0.182, davanti + 0.0078), ['fuoco']],
    [tavola(0.014, 0.012, 0.016, 0.004), 'ottone', posa(x + 0.062, terra + 0.182, davanti + 0.012)],
    [asta([x + 0.062, terra + 0.182, davanti + 0.016], [x + 0.062, terra + 0.182, davanti + 0.034], 0.0028, 8), 'acciaio'],
    [palla(0.0085, 14), 'ottone', posa(x + 0.062, terra + 0.182, davanti + 0.038)],
    // Il cassetto della cenere, e la falce di chi l'ha fusa.
    [tavola(0.128, 0.03, 0.012, 0.005, 2), 'ghisa', posa(x, terra + 0.1, davanti)],
    [palla(0.006, 12), 'ottone', posa(x, terra + 0.1, davanti + 0.011)],
    [new THREE.TorusGeometry(0.0125, 0.0032, 7, 18, PI * 1.25), 'ottone', posa(x, terra + 0.264, davanti - 0.001, 0, 0, 1.2)],
    // Due piastre tonde in cima.
    [new THREE.TorusGeometry(0.036, 0.0024, 6, 30), 'brunito', posa(x - 0.052, terra + 0.3055, z + 0.04, PI / 2)],
    [new THREE.TorusGeometry(0.036, 0.0024, 6, 30), 'brunito', posa(x + 0.056, terra + 0.3055, z + 0.04, PI / 2)],
    // Il tubo, con due collari e la chiavetta del tiraggio.
    [new THREE.CylinderGeometry(0.029, 0.029, 0.41, 22, 1, true), 'ghisa', posa(x + 0.01, terra + 0.505, z - 0.055)],
    [new THREE.TorusGeometry(0.031, 0.0046, 8, 26), 'ottoneVecchio', posa(x + 0.01, terra + 0.318, z - 0.055, PI / 2)],
    [new THREE.TorusGeometry(0.031, 0.0046, 8, 26), 'ghisa', posa(x + 0.01, terra + 0.52, z - 0.055, PI / 2)],
    [new THREE.TorusGeometry(0.034, 0.006, 8, 26), 'ottoneVecchio', posa(x + 0.01, SALA.alto - 0.008, z - 0.055, PI / 2)],
    [asta([x + 0.01, terra + 0.44, z - 0.03], [x + 0.01, terra + 0.44, z + 0.004], 0.0026, 7), 'acciaio'],
    [new THREE.TorusGeometry(0.008, 0.0026, 6, 14), 'ottone', posa(x + 0.01, terra + 0.44, z + 0.012, 0, PI / 2)],
  ];
  for (let i = 0; i < 5; i++) pezzetti.push([tavola(0.0058, 0.09, 0.0062, 0.002), 'ghisa', posa(x + (i - 2) * 0.0208, terra + 0.182, davanti + 0.0112)]);
  for (const dy of [-0.045, 0.045]) pezzetti.push([tavola(0.114, 0.007, 0.008, 0.002), 'ghisa', posa(x, terra + 0.182 + dy, davanti + 0.0105)]);
  for (const dy of [-0.036, 0.036]) {
    pezzetti.push([new THREE.CylinderGeometry(0.0055, 0.0055, 0.02, 10), 'ottoneVecchio', posa(x - 0.073, terra + 0.182 + dy, davanti + 0.005)]);
  }
  for (const [dx, dz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
    const [px, pz] = [x + dx * 0.092, z + dz * 0.08];
    pezzetti.push([
      tubo(
        [
          [px, terra + 0.074, pz],
          [px + dx * 0.012, terra + 0.052, pz + dz * 0.01],
          [px + dx * 0.003, terra + 0.024, pz + dz * 0.003],
          [px + dx * 0.014, terra + 0.004, pz + dz * 0.012],
        ],
        0.0085,
        10,
        8,
      ),
      'ghisa',
    ]);
    pezzetti.push([palla(0.011, 10), 'ghisa', posa(px + dx * 0.014, terra + 0.0075, pz + dz * 0.012, 0, 0, 0, 1, 0.7, 1)]);
  }
  for (let i = 0; i < 7; i++) pezzetti.push([palla(0.0034, 8), 'brunito', posa(x + (i - 3) * 0.029, terra + 0.281, davanti - 0.001)]);
  return pezzetti;
}

/** Tappeto a treccia, mensola, ritratto, legna, e un mantello blu sul gancio: è lo stesso di chi sta sopra. */
function resto(): Pezzetto[] {
  const pezzetti: Pezzetto[] = [];
  const { x: tx, z: tz, largo, fondo: stretto } = TAPPETO;
  (['vino', 'latte', 'lanaBlu', 'latte', 'vino', 'latte'] as const).forEach((tinta, i) => {
    const r = 1 - i * 0.165;
    pezzetti.push([
      new THREE.CylinderGeometry(largo * r - 0.002, largo * r, 0.006, 44),
      tinta,
      posa(tx, terra + 0.003 + i * 0.0007, tz, 0, 0, 0, 1, 1, stretto / largo),
      ['treccia'],
    ]);
  });

  // La mensola: tre libri che si appoggiano, un barattolo, una tazza, una candela spenta.
  const my = terra + 0.375;
  const mz = fondo + 0.032;
  pezzetti.push([tavola(0.262, 0.011, 0.062, 0.003), 'miele', posa(0.225, my, mz), LEGNO_X]);
  for (const x of [0.125, 0.325]) {
    pezzetti.push([
      tubo([[x, my - 0.006, fondo + 0.054], [x, my - 0.012, fondo + 0.03], [x, my - 0.034, fondo + 0.014], [x, my - 0.052, fondo + 0.002]], 0.0035, 8, 6),
      'brunito',
    ]);
  }
  for (const [x, l, h, tinta, storto] of [[0.112, 0.014, 0.062, 'vino', 0], [0.129, 0.017, 0.056, 'smalto', 0], [0.151, 0.013, 0.06, 'miele', 0.22]] as const) {
    pezzetti.push([tavola(l, h, 0.044, 0.002), tinta, posa(x, my + 0.006 + h / 2, mz, 0, 0, storto)]);
    pezzetti.push([tavola(l * 0.72, h - 0.006, 0.043, 0.001), 'panno', posa(x + (storto ? 0.0006 : 0), my + 0.0068 + h / 2, mz + 0.0014, 0, 0, storto)]);
    for (const dy of [-0.018, 0.018]) {
      pezzetti.push([tavola(l + 0.0006, 0.0018, 0.0446, 0.0006), 'oro', posa(x - dy * Math.tan(storto), my + 0.006 + h / 2 + dy, mz, 0, 0, storto)]);
    }
  }
  pezzetti.push(
    [tornito([[0, 0], [0.017, 0], [0.0195, 0.004], [0.0195, 0.03], [0.015, 0.036], [0.015, 0.041]], 18), 'latte', posa(0.212, my + 0.0055, mz)],
    [tornito([[0.0165, 0.04], [0.0165, 0.046], [0.004, 0.049], [0.0055, 0.055], [0, 0.058]], 16), 'miele', posa(0.212, my + 0.0055, mz)],
    [tornito([[0, 0], [0.011, 0], [0.0175, 0.012], [0.019, 0.03], [0.0175, 0.03], [0.0155, 0.012], [0, 0.004]], 18), 'smalto', posa(0.262, my + 0.0055, mz + 0.004)],
    [new THREE.TorusGeometry(0.0085, 0.0022, 6, 14, PI * 1.2), 'smalto', posa(0.281, my + 0.022, mz + 0.004, 0, 0, -1.9)],
    [
      tornito([[0, 0], [0.02, 0], [0.021, 0.004], [0.007, 0.005], [0.0072, 0.013], [0.0085, 0.014], [0.0075, 0.04], [0, 0.041]], 16),
      'latte',
      posa(0.32, my + 0.0055, mz),
    ],
  );
  for (const x of [0.178, 0.262]) pezzetti.push([new THREE.TorusGeometry(0.0072, 0.0016, 6, 12, PI * 1.4), 'ottone', posa(x, my - 0.014, mz + 0.012, 0, 0, -0.6)]);

  // Il ritratto della padrona di casa di fronte: ovale, con la cornice d'oro.
  const ritratto = posa(0.302, -0.418, fondo + 0.006, -0.06, 0, -0.05);
  pezzetti.push(...sposta([
    [new THREE.TorusGeometry(0.042, 0.0058, 8, 34), 'oro', posa(0, 0, 0, 0, 0, 0, 1, 1.24, 1)],
    [new THREE.CylinderGeometry(0.04, 0.04, 0.004, 30), 'lanaBlu', posa(0, 0, -0.002, PI / 2, 0, 0, 1, 1, 1.24)],
    [palla(0.021, 18), 'panno', posa(0, 0.006, 0, 0, 0, 0, 1, 1, 0.16)],
    [palla(0.0034, 8), 'legno', posa(-0.0076, 0.0105, 0.003, 0, 0, 0, 1, 1, 0.4)],
    [palla(0.0034, 8), 'legno', posa(0.0076, 0.0105, 0.003, 0, 0, 0, 1, 1, 0.4)],
    [asta([0, 0.052, 0], [0, 0.078, -0.003], 0.0012, 5), 'corda'],
  ], ritratto));

  // La legna nel suo ferro.
  const [lx, lz] = [-0.055, 0.085];
  const ceppi = [[-0.024, 0.026, 0.0205, 0.06, 0.4], [0.02, 0.025, 0.0195, -0.05, 1.3], [-0.002, 0.061, 0.0205, 0.02, 2.2], [0.041, 0.057, 0.015, -0.12, 0.9]];
  for (const [x, y, r, gira, apre] of ceppi) {
    const tronco = posa(lx + x, terra + y, lz, 0, gira, apre);
    pezzetti.push([new THREE.CylinderGeometry(r, r * 1.04, 0.15, 13).rotateX(PI / 2), 'legno', tronco, LEGNO_Z]);
    pezzetti.push([new THREE.CylinderGeometry(r * 0.88, r * 0.88, 0.0024, 13).rotateX(PI / 2), 'miele', tronco.clone().multiply(posa(0, 0, 0.0752)), ['legno', 1]]);
    pezzetti.push([new THREE.TorusGeometry(r * 0.45, 0.0008, 4, 14), 'noce', tronco.clone().multiply(posa(0.001, 0, 0.0765))]);
  }
  for (const z of [lz - 0.045, lz + 0.05]) {
    pezzetti.push([
      tubo(
        [[lx - 0.056, terra + 0.085, z], [lx - 0.05, terra + 0.02, z], [lx, terra + 0.004, z], [lx + 0.055, terra + 0.02, z], [lx + 0.063, terra + 0.085, z]],
        0.0032,
        18,
        6,
      ),
      'brunito',
    ]);
  }

  // Un ramo di pioli sul muro di destra, e il mantello appeso per il cappuccio.
  const mx = SALA.largo - 0.008;
  pezzetti.push([tavola(0.012, 0.026, 0.2, 0.004), 'miele', posa(mx, -0.5, 0.2), LEGNO_Z]);
  for (const z of [0.13, 0.2, 0.27]) {
    pezzetti.push([asta([mx, -0.5, z], [mx - 0.034, -0.49, z], 0.0042, 8), 'miele'], [palla(0.0068, 10), 'miele', posa(mx - 0.035, -0.49, z)]);
  }
  pezzetti.push([mantello(), 'lanaBlu', posa(mx - 0.026, -0.486, 0.2), ['maglia', 0, 1]]);
  return pezzetti;
}

/** Appeso per il cappuccio: stretto in alto, poi cade a pieghe. Asse Y, la schiena contro il muro. */
function mantello(): THREE.BufferGeometry {
  const profilo = [
    [0.049, -0.214], [0.052, -0.212], [0.047, -0.17], [0.041, -0.12], [0.033, -0.07], [0.024, -0.05], [0.029, -0.036], [0.03, -0.016], [0.02, 0.004],
    [0.004, 0.012],
  ] as const;
  const telo = tornito(profilo, 36);
  const p = telo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const a = Math.atan2(z, x);
    const cade = Math.min(1, Math.max(0, (-y - 0.045) / 0.12));
    const piega = 1 + cade * 0.17 * sin(a * 7 + 0.6) + cade * 0.06 * sin(a * 13);
    // Contro il muro la stoffa si schiaccia.
    p.setXYZ(i, Math.min(0.022, x * piega * 0.86), y - cade * 0.006 * cos(a * 5), z * piega * 1.12);
  }
  telo.computeVertexNormals();
  return telo;
}

/** Tutto quello che non si può togliere. */
export const arredo = (): Pezzetto[] => [...mura(), ...finestra(), ...stufa(), ...resto()];

/** Smalto blu, coperchio, beccuccio e il manico ad arco con l'impugnatura di legno. */
export function bollitore(): Pezzetto[] {
  const profilo = [[0.03, 0], [0.0425, 0.005], [0.0465, 0.017], [0.0455, 0.032], [0.038, 0.047], [0.027, 0.055], [0.0215, 0.057]] as const;
  const coperchio = [[0.023, 0.0555], [0.0225, 0.059], [0.013, 0.0645], [0.004, 0.066], [0.0035, 0.069]] as const;
  return sposta([
    [curvo(profilo, 20, 34), 'smalto'],
    [tornito(coperchio, 26), 'smalto'],
    [new THREE.TorusGeometry(0.0228, 0.0013, 6, 28), 'latte', posa(0, 0.0562, 0, PI / 2)],
    [palla(0.0062, 12), 'miele', posa(0, 0.0735, 0)],
    [tubo([[-0.036, 0.02, 0], [-0.053, 0.027, 0], [-0.0605, 0.042, 0], [-0.0735, 0.054, 0]], 0.0066, 14, 10), 'smalto'],
    [new THREE.TorusGeometry(0.0066, 0.0013, 6, 14), 'latte', posa(-0.0735, 0.054, 0, 0, PI / 2, 0.75)],
    [
      tubo([[-0.029, 0.052, 0], [-0.037, 0.08, 0], [-0.022, 0.106, 0], [0, 0.112, 0], [0.022, 0.106, 0], [0.037, 0.08, 0], [0.029, 0.052, 0]], 0.0022, 26, 7),
      'acciaio',
    ],
    [new THREE.CylinderGeometry(0.0056, 0.0056, 0.034, 12).rotateZ(PI / 2), 'miele', posa(0, 0.1118, 0), LEGNO_X],
  ], posa(STUFA.x - 0.052, terra + 0.3075, STUFA.z + 0.04, 0, 0.5, 0));
}

/** Il gomitolo coi due ferri infilati, e il capo del filo che arriva fino alla sedia. */
export function gomitolo(): Pezzetto[] {
  const { centro: { x, y, z }, raggio } = GOMITOLO;
  const ferro = (da: THREE.Vector3Tuple, a: THREE.Vector3Tuple): Pezzetto[] => [[asta(da, a, 0.0017, 7), 'miele'], [palla(0.0044, 10), 'ottone', posa(...a)]];
  return [
    [palla(raggio, 26), 'lana', posa(x, y, z), ['gomitolo']],
    [
      tubo(
        [
          [x + 0.022, y - 0.024, z + 0.014], [x + 0.045, terra + 0.002, z + 0.03], [x + 0.075, terra + 0.008, z + 0.012],
          [x + 0.1, terra + 0.0085, z - 0.03], [x + 0.13, terra + 0.0085, z - 0.022], [x + 0.15, terra + 0.0085, z - 0.06],
        ],
        0.0015,
        34,
        5,
      ),
      'lana',
    ],
    ...ferro([x - 0.012, y + 0.004, z + 0.006], [x + 0.032, y + 0.062, z + 0.008]),
    ...ferro([x + 0.014, y + 0.002, z + 0.004], [x - 0.034, y + 0.058, z - 0.002]),
  ];
}

/** Il lume: un paralume di smalto, bianco dentro, e la lampadina che spunta sotto. */
export function lume(): Pezzetto[] {
  const { x, y, z } = LUME;
  // Il tornio guarda fuori se il profilo sale, dentro se scende.
  const fuori = [[0.0645, -0.0095], [0.0635, -0.007], [0.056, 0.006], [0.034, 0.024], [0.0135, 0.036], [0.0125, 0.045], [0.009, 0.05]] as const;
  const dentro = [[0.012, 0.031], [0.033, 0.0205], [0.0545, 0.004], [0.062, -0.0075], [0.0645, -0.0095]] as const;
  return sposta([
    [asta([0, 0.05, 0], [0, SALA.alto - y - 0.03, 0], 0.002, 7), 'brunito'],
    [tornito(fuori, 34), 'smalto'],
    [tornito(dentro, 34), 'paralume'],
    [tornito([[0.0095, 0.049], [0.0095, 0.062], [0.005, 0.066], [0, 0.067]], 14), 'ottone'],
    [tornito([[0, -0.03], [0.009, -0.0285], [0.0165, -0.021], [0.0185, -0.011], [0.0155, 0.001], [0.0095, 0.012], [0.008, 0.02]], 22), 'lume'],
    [asta([0.03, 0.012, 0.012], [0.03, -0.05, 0.012], 0.0007, 4), 'ottone'],
    [palla(0.0036, 8), 'ottone', posa(0.03, -0.052, 0.012)],
  ], posa(x, y, z));
}

/** Una sedia a dondolo coi piedi torniti, cuscino e scialle. Guarda la stufa. Sta nell'origine dei suoi pattini: X è la schiena. */
export function sedia(): Pezzetto[] {
  const { raggio } = SEDIA;
  const pattino = (x: number): number => raggio - Math.sqrt(raggio * raggio - x * x);
  const seduta = 0.142;
  const pezzetti: Pezzetto[] = [
    [tavola(0.19, 0.014, 0.178, 0.006, 2), 'miele', posa(-0.002, seduta, 0, 0, 0, -0.045), LEGNO_X],
    [tavola(0.158, 0.026, 0.146, 0.012, 3), 'lanaBlu', posa(-0.006, seduta + 0.019, 0, 0, 0, -0.045), ['maglia', 1]],
    // Lo schienale: un traverso curvo in cima e cinque stecche.
    [
      tubo([[0.121, 0.362, -0.094], [0.132, 0.374, -0.048], [0.135, 0.378, 0], [0.132, 0.374, 0.048], [0.121, 0.362, 0.094]], 0.0105, 18, 8),
      'miele',
      undefined,
      LEGNO_Z,
    ],
  ];
  const gamba = [[0.0062, 0], [0.0085, 0.02], [0.0062, 0.032], [0.0098, 0.05], [0.0098, 0.078], [0.0062, 0.092], [0.0078, 0.128], [0.006, 0.136]] as const;
  for (const lato of [-1, 1]) {
    const z = lato * 0.078;
    pezzetti.push([
      new THREE.TorusGeometry(raggio, 0.0068, 8, 26, 0.96).rotateZ(-PI / 2 - 0.48),
      'miele',
      posa(0, raggio + 0.0068, z, 0, 0, 0, 1, 1, 1.25),
      LEGNO_X,
    ]);
    for (const a of [-0.48, 0.48]) pezzetti.push([palla(0.0074, 10), 'miele', posa(sin(a) * raggio, raggio + 0.0068 - cos(a) * raggio, z, 0, 0, 0, 1, 1, 1.15)]);
    for (const x of [-0.066, 0.068]) pezzetti.push([curvo(gamba, 18, 12), 'miele', posa(x, pattino(x) + 0.008, z, 0, 0, x * 0.5), LEGNO_Y]);
    pezzetti.push([asta([-0.064, 0.068, z], [0.068, 0.06, z], 0.0042, 8), 'miele', undefined, LEGNO_X]);
    // Montante, bracciolo e il suo piedino.
    pezzetti.push([
      tubo([[0.081, seduta - 0.004, z], [0.092, seduta + 0.08, z * 1.08], [0.108, seduta + 0.16, z * 1.16], [0.121, 0.364, z * 1.2]], 0.0072, 16, 8),
      'miele',
      undefined,
      LEGNO_Y,
    ]);
    pezzetti.push([palla(0.0125, 12), 'miele', posa(0.122, 0.372, z * 1.2)]);
    pezzetti.push([
      curvo([[0.0048, 0], [0.0075, 0.022], [0.0048, 0.036], [0.0062, 0.07], [0.0045, 0.08]], 12, 10),
      'miele',
      posa(-0.058, seduta + 0.006, z * 1.04),
      LEGNO_Y,
    ]);
    pezzetti.push([tavola(0.178, 0.0095, 0.022, 0.004, 2), 'miele', posa(0.012, seduta + 0.089, z * 1.1, 0, 0, 0.03), LEGNO_X]);
  }
  pezzetti.push(
    [asta([-0.066, 0.06, -0.078], [-0.066, 0.06, 0.078], 0.0042, 8), 'miele', undefined, LEGNO_Z],
    [asta([0.069, 0.066, -0.078], [0.069, 0.066, 0.078], 0.0042, 8), 'miele', undefined, LEGNO_Z],
  );
  for (let i = -2; i <= 2; i++) {
    pezzetti.push([
      tubo([[0.082, seduta, i * 0.031], [0.101, seduta + 0.1, i * 0.0335], [0.133 - Math.abs(i) * 0.002, 0.37, i * 0.037]], 0.0036, 10, 7),
      'miele',
      undefined,
      LEGNO_Y,
    ]);
  }
  pezzetti.push(...scialle());
  return pezzetti;
}

/** Lo scialle sullo schienale, della lana del gomitolo: scende poco davanti, molto dietro, e finisce in frange. */
function scialle(): Pezzetto[] {
  const nodi = [[0.098, 0.285], [0.109, 0.33], [0.119, 0.374], [0.135, 0.392], [0.15, 0.374], [0.153, 0.32], [0.15, 0.25], [0.146, 0.205]];
  const percorso = new THREE.CatmullRomCurve3(nodi.map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const [righe, colonne] = [30, 14];
  const punti: number[] = [];
  const indici: number[] = [];
  const p = new THREE.Vector3();
  const bordo = (j: number): number => (j / colonne - 0.5) * 0.118;
  for (let i = 0; i <= righe; i++) {
    const t = i / righe;
    percorso.getPoint(t, p);
    for (let j = 0; j <= colonne; j++) {
      const onda = Math.max(0, Math.abs(t - 0.42) - 0.12) * 0.022 * sin(j * 1.25 + (t > 0.42 ? 0 : 1.7));
      punti.push(p.x + (t > 0.42 ? 1 : -1) * onda, p.y, bordo(j) * (1 + Math.abs(t - 0.42) * 0.12) - 0.012);
      if (i < righe && j < colonne) {
        const a = i * (colonne + 1) + j;
        indici.push(a, a + 1, a + colonne + 1, a + 1, a + colonne + 2, a + colonne + 1);
      }
    }
  }
  const telo = new THREE.BufferGeometry();
  telo.setAttribute('position', new THREE.Float32BufferAttribute(punti, 3));
  telo.setIndex(indici);
  telo.computeVertexNormals();
  const pezzetti: Pezzetto[] = [[telo, 'lana', undefined, ['maglia', 0, 1]]];
  for (let j = 0; j <= colonne; j++) {
    const z = bordo(j) * 1.06 - 0.012;
    pezzetti.push([asta([0.146, 0.206, z], [0.145 + sin(j * 2.1) * 0.002, 0.182, z + cos(j * 1.7) * 0.002], 0.0014, 5), 'latte']);
    pezzetti.push([asta([0.098, 0.286, z], [0.096 + sin(j * 1.3) * 0.002, 0.265, z + cos(j * 2.3) * 0.002], 0.0014, 5), 'latte']);
  }
  return pezzetti;
}
