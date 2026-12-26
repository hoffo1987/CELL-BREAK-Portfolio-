import * as THREE from 'three/webgpu';
import {
  attribute, float, fract, int, mix, normalLocal, positionLocal, pow, sin, smoothstep, step, texture, transformNormalToView, uniform, uniformArray,
  varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { RAGGIO_PIOLI } from './corona';
import { asta, distinta, fondi, type Pezzetto, posa, ruotaDentata, sposta, tavola, vite } from './ferramenta';
import { MELODIA, TACCA, TACCHE } from './giostra';
import type { Officina } from './officina';

/**
 * Il carillon sotto la corona. I pioli delle doghe muovono una lanterna, la lanterna un albero, l'albero il cilindro:
 * un giro di corona è un giro di cilindro, e le sue punte dorate sono la melodia.
 * Le misure sono quelle della pietra: X esce dalla parete, Y va in su, Z verso chi guarda.
 */

/** Tre ottave di Re minore, dal Si bemolle in su: tante lamelle quante note. */
const GRADI = [0, 2, 4, 6, 7, 9, 11] as const;
export const LAMELLE = 21;
/** Quanto accelerare la campana perché dia la nota di una lamella. */
export const intona = (lamella: number): number => 0.25 * 2 ** (Math.floor(lamella / 7) + GRADI[lamella % 7]! / 12);

const { PI, cos, sin: seno } = Math;
const CILINDRO = { x1: 0.64, x2: 1.19, y: -0.8, raggio: 0.15 } as const;
const PASSO_LAMELLA = 0.0245;
const lamellaX = (i: number): number => (CILINDRO.x1 + CILINDRO.x2) / 2 + (i - (LAMELLE - 1) / 2) * PASSO_LAMELLA;
/** Dove il pettine tocca le punte: davanti, all'altezza dell'asse. Verso il tallone sale. */
const PETTINE = { z: 0.158, y: -0.8, sale: 0.24 } as const;
const ALBERO = 1.33;
/** Sull'asse del cilindro, oltre l'albero: i denti guardano indietro, verso il pignone. */
const RUOTA = { x: 1.41, raggio: 0.205 } as const;
const RINVIO = { x: 1.302, z: 0.205 } as const;
const MOLLA = { x: 1.56, y: -0.95, z: 0.3, raggio: 0.19 } as const;
const VENTOLA = { x: 0.8, y: -1.05, z: -0.23 } as const;
/** Il lume di chi ha montato tutto, appeso alla parete. */
const LUME_BASSO = new THREE.Vector3(0.6, -1.06, 0.46);
/** Da dove viene la luce quando si guarda quaggiù: dalla parte del lume, ma più lontano, o l'ottone accanto diventerebbe bianco. */
export const LUCE_BASSA = new THREE.Vector3(0.78, -1.34, 0.86);

export function creaMeccanismo(officina: Officina, nuvole: THREE.Texture, metallo: THREE.Material, tempo: THREE.UniformNode<'float', number>) {
  const { keep, nodo } = officina;
  const gruppo = new THREE.Group();
  gruppo.matrixAutoUpdate = false;
  const monta = (geometry: THREE.BufferGeometry, materiale: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(geometry), materiale);
    mesh.position.set(x, y, z);
    mesh.userData.hover = 0;
    mesh.receiveShadow = true;
    gruppo.add(mesh);
    return mesh;
  };

  monta(fondi(telaio()), metallo);
  monta(new THREE.BoxGeometry(1.2, 0.026, 0.62), keep(materiaPiastra(nuvole)), 1.1, -0.475, 0.1);
  const albero = monta(
    fondi([
      [new THREE.CylinderGeometry(0.02, 0.02, 0.36, 10), 'acciaio', posa(0, -0.42, 0)],
      ...lanterna(),
      [ruotaDentata(0.075, 13, 0.03), 'ottone', posa(0, -0.585, 0, PI / 2)],
    ]),
    metallo,
    ALBERO,
  );
  const cilindro = monta(fondi(cilindroConPunte()), metallo, 0, CILINDRO.y);
  const rinvio = monta(
    fondi([
      [ruotaDentata(0.1, 18, 0.024, 4), 'ottone'],
      [new THREE.CylinderGeometry(0.013, 0.013, 0.2, 16), 'acciaio', posa(0, 0, 0.04, PI / 2)],
      [ruotaDentata(0.055, 12, 0.04), 'ottone', posa(0, 0, MOLLA.z - RINVIO.z - 0.03)],
    ]),
    metallo,
    RINVIO.x,
    CILINDRO.y,
    RINVIO.z,
  );
  const bariletto = monta(fondi(tamburo()), metallo, MOLLA.x, MOLLA.y, MOLLA.z);
  const ventola = monta(
    fondi([
      [new THREE.CylinderGeometry(0.009, 0.009, 0.62, 7), 'acciaio', posa(0, 0.24, 0)],
      // Due falci di luna, una per lato: frenano l'aria, e il carillon non corre.
      [falce(0.074), 'ottone', posa(0.012, -0.004, 0, 0, 0.16)],
      [falce(0.074), 'ottone', posa(-0.012, -0.004, 0, 0, PI + 0.16)],
      [new THREE.CylinderGeometry(0.02, 0.024, 0.03, 12), 'ottoneVecchio', posa(0, 0.024, 0)],
      [new THREE.CylinderGeometry(0.02, 0.016, 0.02, 12), 'ottoneVecchio', posa(0, -0.034, 0)],
    ]),
    metallo,
    VENTOLA.x,
    VENTOLA.y,
    VENTOLA.z,
  );

  /** La molla si stringe quando la si carica. */
  const stretta = uniform(0.35);
  monta(nastroDiMolla(), keep(materiaMolla(stretta)), MOLLA.x, MOLLA.y, MOLLA.z + 0.012);

  // ---------------------------------------------------------------- il pettine: ogni lamella vibra da sola
  const ampiezze = new Array<number>(LAMELLE).fill(0);
  const alzate = new Array<number>(LAMELLE).fill(0);
  const acciaio = keep(materiaLamelle(nuvole, uniformArray(ampiezze, 'float'), uniformArray(alzate, 'float'), tempo));
  monta(lamelle(), acciaio, 0, PETTINE.y, PETTINE.z).rotation.x = -PETTINE.sale;

  const pietra = nodo('pietra');
  const inversa = new THREE.Matrix4();
  const raggio = new THREE.Ray();
  const punto = new THREE.Vector3();
  const piano = new THREE.Plane().setFromNormalAndCoplanarPoint(
    new THREE.Vector3(0, cos(PETTINE.sale), -seno(PETTINE.sale)),
    new THREE.Vector3(0, PETTINE.y, PETTINE.z),
  );
  const presaMolla = new THREE.Sphere(new THREE.Vector3(MOLLA.x, MOLLA.y, MOLLA.z + 0.04), MOLLA.raggio);
  let carica = 0.35;
  let velocitaVentola = 0;

  const pizzica = (lamella: number, forza: number): void => {
    ampiezze[lamella] = forza;
  };

  /** `giri`: quanto ha girato la corona. `voluta` 0-1: quanta molla resta. */
  const aggiorna = (giri: number, velocita: number, voluta: number, dt: number, isFermo: boolean): void => {
    gruppo.matrix.copy(pietra.matrixWorld);
    gruppo.matrixWorldNeedsUpdate = true;
    // Ventiquattro pioli, otto bastoni nella lanterna: tre giri d'albero per ogni giro di corona. Il resto segue i denti.
    albero.rotation.y = -giri * 3;
    cilindro.rotation.x = giri;
    rinvio.rotation.z = -giri * 2.05;
    bariletto.rotation.z = giri * 0.52;
    velocitaVentola += (Math.min(Math.abs(velocita) * 9, 26) - velocitaVentola) * (1 - Math.exp(-dt * (Math.abs(velocita) > 0.1 ? 6 : 1.4)));
    if (!isFermo) ventola.rotation.y += velocitaVentola * dt;
    carica += (voluta - carica) * (isFermo ? 1 : 1 - Math.exp(-dt * 5));
    stretta.value = carica;
    // La punta piega la lamella un attimo prima di lasciarla andare.
    const passo = giri / TACCA + 0.5;
    const quale = Math.floor(passo);
    const prossima = MELODIA[((quale % TACCHE) + TACCHE) % TACCHE]!;
    const calo = Math.exp(-dt * 3.4);
    for (let i = 0; i < LAMELLE; i++) {
      ampiezze[i]! *= calo;
      alzate[i] = i === prossima ? THREE.MathUtils.smoothstep(passo - quale, 0.5, 1) : 0;
    }
  };

  const daVicino = (ray: THREE.Ray): THREE.Ray => raggio.copy(ray).applyMatrix4(inversa.copy(gruppo.matrix).invert());
  /** Quale lamella c'è sotto il dito, -1 se nessuna. */
  const lamellaSotto = (ray: THREE.Ray): number => {
    if (!daVicino(ray).intersectPlane(piano, punto)) return -1;
    const i = Math.round((punto.x - lamellaX(0)) / PASSO_LAMELLA);
    return punto.z > PETTINE.z - 0.04 && punto.z < PETTINE.z + 0.32 && i >= 0 && i < LAMELLE ? i : -1;
  };
  const isSullaMolla = (ray: THREE.Ray): boolean => daVicino(ray).intersectsSphere(presaMolla);
  const quantoLontano = (ray: THREE.Ray): number =>
    punto.set((CILINDRO.x1 + CILINDRO.x2) / 2, PETTINE.y, PETTINE.z).applyMatrix4(gruppo.matrix).distanceTo(ray.origin) - 0.4;

  return { gruppo, aggiorna, pizzica, lamellaSotto, isSullaMolla, quantoLontano };
}
export type Meccanismo = ReturnType<typeof creaMeccanismo>;

/** Una falce di lamiera con le punte in fuori, che esce verso X. */
function falce(raggio: number): THREE.BufferGeometry {
  const sagoma = new THREE.Shape();
  sagoma.absarc(raggio * 0.62, 0, raggio, PI * 0.36, PI * 1.64, false);
  sagoma.absarc(raggio * 1.16, 0, raggio * 0.94, -PI * 0.66, PI * 0.66, true);
  return new THREE.ExtrudeGeometry(sagoma, { depth: 0.002, bevelSize: 0.0014, bevelThickness: 0.0014, bevelSegments: 1, curveSegments: 18 }).translate(0, 0, -0.001);
}

/** La piastra murata: ferro con l'orlo d'ottone e una falce traforata, da cui si vede il sasso. Sta nel piano ZY e guarda verso X. */
function piastraMurata(): Pezzetto[] {
  const [largo, alto, tondo] = [0.25, 0.37, 0.07];
  const orlo = <T extends THREE.Path>(sagoma: T, dentro: number): T => {
    const [w, h, r] = [largo - dentro, alto - dentro, tondo - dentro];
    sagoma.absarc(w - r, h - r, r, 0, PI / 2, false);
    sagoma.absarc(r - w, h - r, r, PI / 2, PI, false);
    sagoma.absarc(r - w, r - h, r, PI, PI * 1.5, false);
    sagoma.absarc(w - r, r - h, r, PI * 1.5, PI * 2, false);
    return sagoma;
  };
  const buco = new THREE.Path();
  buco.absarc(0, -0.11, 0.12, PI * 0.3, PI * 1.7, false);
  buco.absarc(0.063, -0.11, 0.0985, -PI * 0.56, PI * 0.56, true);
  const lamiera = orlo(new THREE.Shape(), 0);
  lamiera.holes.push(buco);
  const cornice = orlo(new THREE.Shape(), 0.012);
  cornice.holes.push(orlo(new THREE.Path(), 0.026));
  const dove = posa(0.5, -0.8, 0.1, 0, PI / 2);
  const taglio = { bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 1, curveSegments: 14 };
  return [
    [new THREE.ExtrudeGeometry(lamiera, { ...taglio, depth: 0.026 }), 'brunito', dove],
    [new THREE.ExtrudeGeometry(cornice, { ...taglio, depth: 0.006 }), 'ottoneVecchio', posa(0.528, -0.8, 0.1, 0, PI / 2)],
  ];
}

/** Una staffa murata nella pietra regge la piastra, e dalla piastra pende tutto. */
function telaio(): Pezzetto[] {
  const { x1, x2, y } = CILINDRO;
  const pezzetti: Pezzetto[] = [
    // Il bordo tornito della piastra.
    [tavola(1.22, 0.02, 0.034, 0.006), 'ottone', posa(1.1, -0.49, 0.41)],
    [tavola(1.22, 0.02, 0.034, 0.006), 'ottone', posa(1.1, -0.49, -0.21)],
    [tavola(0.034, 0.02, 0.62, 0.006), 'ottone', posa(1.7, -0.49, 0.1)],
    ...piastraMurata(),
    [tavola(0.34, 0.03, 0.05, 0.006), 'brunito', posa(0.68, -0.505, -0.17)],
    [tavola(0.42, 0.035, 0.05, 0.006), 'brunito', posa(0.67, -0.63, -0.17, 0, 0, 0.72)],
    // Il blocco che tiene il pettine.
    [tavola(0.58, 0.07, 0.08, 0.012, 2), 'ottoneVecchio', posa(0.915, -0.685, 0.44, -PETTINE.sale)],
    [tavola(0.06, 0.2, 0.05, 0.008), 'ottoneVecchio', posa(0.7, -0.58, 0.42)],
    [tavola(0.06, 0.2, 0.05, 0.008), 'ottoneVecchio', posa(1.13, -0.58, 0.42)],
    // Il braccio del bariletto e il ponte del rinvio.
    [tavola(0.06, 0.52, 0.03, 0.007), 'brunito', posa(MOLLA.x, -0.72, MOLLA.z - 0.08)],
    [new THREE.CylinderGeometry(0.05, 0.05, 0.05, 16), 'ottoneVecchio', posa(MOLLA.x, MOLLA.y, MOLLA.z - 0.08, PI / 2)],
    [tavola(0.04, 0.36, 0.02, 0.005), 'ottoneVecchio', posa(RINVIO.x - 0.012, -0.65, RINVIO.z + 0.036)],
    [new THREE.CylinderGeometry(0.028, 0.028, 0.03, 12), 'oro', posa(RINVIO.x, y, RINVIO.z + 0.036, PI / 2)],
    // Sotto la ventola, una punta di rubino al posto del cuscinetto.
    [tavola(0.34, 0.016, 0.03, 0.004), 'ottoneVecchio', posa(0.68, VENTOLA.y - 0.075, VENTOLA.z)],
    [new THREE.CylinderGeometry(0.014, 0.014, 0.02, 10), 'rubino', posa(VENTOLA.x, VENTOLA.y - 0.082, VENTOLA.z)],
  ];
  // Le due guance con i cuscinetti del cilindro.
  for (const x of [x1 - 0.045, x2 + 0.03]) {
    pezzetti.push(
      [tavola(0.022, 0.36, 0.13, 0.006), 'ottone', posa(x, y + 0.16, 0)],
      [new THREE.CylinderGeometry(0.052, 0.052, 0.03, 18), 'ottone', posa(x, y, 0, 0, 0, PI / 2)],
      [new THREE.CylinderGeometry(0.022, 0.022, 0.04, 12), 'rubino', posa(x, y, 0, 0, 0, PI / 2)],
    );
  }
  for (const [x, z] of [[0.6, 0.35], [1.42, 0.35], [1.62, -0.15], [0.98, -0.15], [1.62, 0.12]] as const) {
    pezzetti.push(...sposta(vite(0.024), posa(x, -0.495, z, PI, x * 7)));
  }
  for (const x of [0.68, 0.8, 0.915, 1.03, 1.15]) pezzetti.push(...sposta(vite(0.017), posa(x, -0.722, 0.435, PI - PETTINE.sale, x * 11)));
  for (const [yy, z] of [[-0.51, 0.27], [-0.51, -0.07], [-1.09, 0.27], [-1.09, -0.07]] as const) {
    pezzetti.push(...sposta(vite(0.024), posa(0.537, yy, z, yy * 9 + z, 0, -PI / 2)));
  }
  // Il lume, col suo gancio.
  const { x, y: giu, z } = LUME_BASSO;
  pezzetti.push(
    [asta([0.53, giu + 0.14, z - 0.12], [x, giu + 0.12, z], 0.007, 6), 'brunito'],
    [asta([x, giu + 0.12, z], [x, giu + 0.07, z], 0.004, 5), 'brunito'],
    [new THREE.CylinderGeometry(0.012, 0.05, 0.04, 8), 'ottoneVecchio', posa(x, giu + 0.055, z)],
    [new THREE.CylinderGeometry(0.03, 0.025, 0.062, 8), 'lume', posa(x, giu, z)],
    [new THREE.CylinderGeometry(0.034, 0.04, 0.02, 8), 'ottoneVecchio', posa(x, giu - 0.042, z)],
  );
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI * 2 + 0.4;
    pezzetti.push([
      asta([x + cos(a) * 0.037, giu + 0.036, z + seno(a) * 0.037], [x + cos(a) * 0.034, giu - 0.036, z + seno(a) * 0.034], 0.0035, 5),
      'ottoneVecchio',
    ]);
  }
  return pezzetti;
}

/** Otto bastoni sotto un disco: i pioli della corona ci entrano uno alla volta. */
function lanterna(): Pezzetto[] {
  const pezzetti: Pezzetto[] = [
    [new THREE.CylinderGeometry(0.186, 0.186, 0.016, 26), 'ottone', posa(0, -0.393, 0)],
    [new THREE.CylinderGeometry(0.05, 0.06, 0.05, 14), 'ottoneVecchio', posa(0, -0.42, 0)],
  ];
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * PI * 2;
    pezzetti.push([
      new THREE.CylinderGeometry(0.012, 0.012, 0.1, 7),
      'acciaio',
      posa(cos(a) * (RAGGIO_PIOLI - ALBERO - 0.018), -0.335, seno(a) * (RAGGIO_PIOLI - ALBERO - 0.018)),
    ]);
  }
  return pezzetti;
}

/** Il cilindro: d'oro le punte di stanotte, ognuna davanti alla sua lamella. Le altre melodie passano tra una lamella e l'altra. */
function cilindroConPunte(): Pezzetto[] {
  const { x1, x2, raggio } = CILINDRO;
  const pezzetti: Pezzetto[] = [
    [new THREE.CylinderGeometry(raggio, raggio, x2 - x1, 48, 1, true), 'ottone', posa((x1 + x2) / 2, 0, 0, 0, 0, PI / 2)],
    [new THREE.CylinderGeometry(0.02, 0.02, RUOTA.x + 0.05 - (x1 - 0.07), 10), 'acciaio', posa((RUOTA.x + 0.05 + x1 - 0.07) / 2, 0, 0, 0, 0, PI / 2)],
    // La ruota in fondo prende il moto dall'albero.
    [ruotaDentata(RUOTA.raggio, 36, 0.024, 6), 'ottone', posa(RUOTA.x, 0, 0, 0, PI / 2)],
  ];
  for (const x of [x1, x2]) {
    pezzetti.push([new THREE.CylinderGeometry(raggio, raggio, 0.012, 48), 'ottoneVecchio', posa(x, 0, 0, 0, 0, PI / 2)]);
    pezzetti.push([new THREE.TorusGeometry(raggio, 0.006, 6, 48), 'ottone', posa(x, 0, 0, 0, PI / 2)]);
  }
  const punta = (x: number, a: number, tinta: 'oro' | 'ottoneVecchio', alta: number): void => {
    pezzetti.push([
      new THREE.CylinderGeometry(0.0028, 0.0052, alta, 5),
      tinta,
      posa(x, seno(a) * (raggio + alta / 2 - 0.002), cos(a) * (raggio + alta / 2 - 0.002), PI / 2 - a),
    ]);
  };
  // La punta della nota n arriva al pettine a tacca e mezza, che è quando la corona scatta.
  MELODIA.forEach((lamella, n) => {
    if (lamella >= 0) punta(lamellaX(lamella), (n + 0.5) * TACCA, 'oro', 0.026);
  });
  let s = 97;
  const caso = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 360; i++) punta(lamellaX(Math.floor(caso() * (LAMELLE - 1))) + PASSO_LAMELLA / 2, caso() * PI * 2, 'ottoneVecchio', 0.017);
  return pezzetti;
}

/** Il bariletto: una scatola tonda aperta verso chi guarda, dentata sul bordo, e la chiave a farfalla. */
function tamburo(): Pezzetto[] {
  const r = MOLLA.raggio;
  const profilo = [
    [r - 0.012, 0.05], [r, 0.05], [r, -0.04], [0.02, -0.04], [0.02, -0.03], [r - 0.012, -0.03], [r - 0.012, 0.05],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  return [
    [new THREE.LatheGeometry(profilo, 48).rotateX(PI / 2), 'ottoneVecchio'],
    [ruotaDentata(r + 0.028, 48, 0.024), 'ottone', posa(0, 0, -0.03)],
    [new THREE.CylinderGeometry(0.026, 0.026, 0.13, 20), 'acciaio', posa(0, 0, 0.02, PI / 2)],
    [new THREE.CylinderGeometry(0.014, 0.014, 0.16, 14), 'ottone', posa(0, 0, 0.12, PI / 2)],
    [new THREE.TorusGeometry(0.034, 0.009, 9, 28), 'ottone', posa(0.036, 0, 0.19)],
    [new THREE.TorusGeometry(0.034, 0.009, 9, 28), 'ottone', posa(-0.036, 0, 0.19)],
  ];
}

const SPIRE = 6.5;
/**
 * Un nastro d'acciaio con il suo spessore: la forma gliela dà il materiale. Gli angoli non cambiano mai, il raggio sì. `aSpira` = a che punto è, lato,
 * dentro o fuori.
 */
function nastroDiMolla(): THREE.BufferGeometry {
  const passi = 380;
  const spira: number[] = [];
  const normali: number[] = [];
  const indici: number[] = [];
  for (let i = 0; i <= passi; i++) {
    const a = (i / passi) * SPIRE * PI * 2;
    const [x, y] = [cos(a), seno(a)];
    // Dentro, il taglio davanti che prende la luce, fuori.
    for (const [lato, fuori, n] of [[-1, -1, -1], [1, -1, -1], [1, -1, 0], [1, 1, 0], [1, 1, 1], [-1, 1, 1]] as const) {
      spira.push(i / passi, lato, fuori);
      normali.push(x * n, y * n, n === 0 ? 1 : 0);
    }
    if (i < passi) for (const k of [0, 2, 4]) indici.push(i * 6 + k, i * 6 + k + 1, i * 6 + k + 6, i * 6 + k + 6, i * 6 + k + 1, i * 6 + k + 7);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(normali.length), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normali, 3));
  geometry.setAttribute('aSpira', new THREE.Float32BufferAttribute(spira, 3));
  geometry.setIndex(indici);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), MOLLA.raggio);
  return geometry;
}

function materiaMolla(stretta: THREE.UniformNode<'float', number>): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ color: '#5a6a94', metalness: 0.9, roughness: 0.34, side: THREE.DoubleSide });
  const dati = attribute<'vec3'>('aSpira', 'vec3');
  const a = dati.x.mul(SPIRE * PI * 2);
  // Carica, le spire si stringono attorno all'albero; scarica, si appoggiano alla parete.
  const r = pow(dati.x, mix(0.55, 2.1, stretta)).mul(MOLLA.raggio - 0.045).add(0.029).add(dati.z.mul(0.0016));
  m.positionNode = vec3(a.cos().mul(r), a.sin().mul(r), dati.y.mul(0.024)) as unknown as Vec3Node;
  return m;
}

/** Ventuno lamelle d'acciaio di lunghezza scalata, col piombo sotto quelle gravi. `aLamella` = quale, quanto si è verso la punta, piombo. */
function lamelle(): THREE.BufferGeometry {
  const posizioni: number[] = [];
  const normali: number[] = [];
  const dati: number[] = [];
  type Punto = readonly [number, number, number];
  const faccia = (angoli: readonly [Punto, Punto, Punto, Punto], n: Punto, i: number, t: readonly [number, number, number, number], piombo: number): void => {
    for (const k of [0, 1, 2, 0, 2, 3] as const) {
      posizioni.push(...angoli[k]);
      normali.push(...n);
      dati.push(i, t[k], piombo);
    }
  };
  /** Un parallelepipedo da z1 a z2; `t1` e `t2` dicono quanto vibra ai due capi. */
  const barra = (i: number, x: number, largo: number, y1: number, y2: number, z1: number, z2: number, t1: number, t2: number, piombo = 0): void => {
    const [a, b] = [x - largo / 2, x + largo / 2];
    const t = [t1, t1, t2, t2] as const;
    faccia([[a, y1, z1], [b, y1, z1], [b, y1, z2], [a, y1, z2]], [0, -1, 0], i, t, piombo);
    faccia([[b, y2, z1], [a, y2, z1], [a, y2, z2], [b, y2, z2]], [0, 1, 0], i, t, piombo);
    faccia([[a, y2, z1], [a, y1, z1], [a, y1, z2], [a, y2, z2]], [-1, 0, 0], i, t, piombo);
    faccia([[b, y1, z1], [b, y2, z1], [b, y2, z2], [b, y1, z2]], [1, 0, 0], i, t, piombo);
    faccia([[a, y2, z1], [b, y2, z1], [b, y1, z1], [a, y1, z1]], [0, 0, -1], i, [t1, t1, t1, t1], piombo);
  };
  const SEZIONI = 7;
  for (let i = 0; i < LAMELLE; i++) {
    const lunga = 0.252 - i * 0.0056;
    for (let k = 0; k < SEZIONI; k++) {
      barra(i, lamellaX(i), PASSO_LAMELLA * 0.8, -0.0035, 0.0035, (k / SEZIONI) * lunga, ((k + 1) / SEZIONI) * lunga, 1 - k / SEZIONI, 1 - (k + 1) / SEZIONI);
    }
    if (i < 13) barra(i, lamellaX(i), PASSO_LAMELLA * 0.66, -0.03 + i * 0.0014, -0.0035, 0.018, 0.075 - i * 0.002, 0.94, 0.72, 1);
  }
  // Il tallone: la lastra da cui le lamelle sono state tagliate, più a fondo dalla parte delle gravi.
  const [a, b] = [lamellaX(0) - PASSO_LAMELLA, lamellaX(LAMELLE - 1) + PASSO_LAMELLA];
  const [grave, acuta] = [0.222, 0.112];
  const s = 0.007;
  faccia([[a, -s, grave], [b, -s, acuta], [b, -s, 0.34], [a, -s, 0.34]], [0, -1, 0], 0, [0, 0, 0, 0], 0);
  faccia([[b, s, acuta], [a, s, grave], [a, s, 0.34], [b, s, 0.34]], [0, 1, 0], 0, [0, 0, 0, 0], 0);
  faccia([[a, s, grave], [b, s, acuta], [b, -s, acuta], [a, -s, grave]], [(acuta - grave) * 0.99, 0, -(b - a)], 0, [0, 0, 0, 0], 0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(posizioni, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normali, 3));
  geometry.setAttribute('aLamella', new THREE.Float32BufferAttribute(dati, 3));
  return geometry;
}

function materiaLamelle(
  nuvole: THREE.Texture,
  ampiezze: ReturnType<typeof uniformArray>,
  alzate: ReturnType<typeof uniformArray>,
  tempo: THREE.UniformNode<'float', number>,
): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 1 });
  const dati = attribute<'vec3'>('aLamella', 'vec3');
  const quale = int(dati.x.add(0.5));
  const ampia = ampiezze.element(quale) as unknown as FloatNode;
  const libera = dati.y.mul(dati.y);
  const trema = sin(tempo.mul(dati.x.mul(3.1).add(88))).mul(ampia).mul(0.0125);
  // La punta del cilindro scende: la lamella si piega in giù, poi scappa.
  m.positionNode = positionLocal.add(vec3(0, libera.mul(trema.sub((alzate.element(quale) as unknown as FloatNode).mul(0.017))), 0)) as unknown as Vec3Node;
  const piombo = varying(dati.z);
  // Sul tallone una falce di luna incisa a bulino: è il marchio di chi l'ha fatto.
  const q = positionLocal.xz.sub(vec2((CILINDRO.x1 + CILINDRO.x2) / 2 + 0.13, 0.205));
  const falce = smoothstep(0.0262, 0.0246, q.length()).mul(smoothstep(0.0226, 0.0242, q.sub(vec2(0.0135, -0.004)).length())).mul(step(dati.y, 0.001));
  // Le righe della mola, per traverso. Fitte, o sembrerebbero la vena di un legno.
  const satinato = texture(nuvole, vec2(positionLocal.x.mul(1.6), positionLocal.z.mul(58))).r.sub(0.5).mul(0.24).toVar();
  m.colorNode = vec4(mix(vec3(0.56, 0.64, 0.76).mul(satinato.add(1)), vec3(0.17, 0.17, 0.2), piombo.max(falce.mul(0.85))), 1);
  m.roughnessNode = mix(float(0.3).add(satinato), float(0.65), piombo.max(falce)) as unknown as FloatNode;
  // Mentre suona, la lamella prende il colore dell'oro.
  m.emissiveNode = vec3(1, 0.55, 0.14).mul(varying(ampia.mul(libera))).mul(1.5) as unknown as Vec3Node;
  return m;
}

/** Il sotto della piastra è decorato come negli orologi buoni, a strisce larghe: ognuna è un po' curva, e volta la luce per conto suo. Sopra è liscia. */
function materiaPiastra(nuvole: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0.95 });
  // Di sbieco, come le lascia la mola.
  const [dx, dz] = [0.62, 0.785];
  const traverso = positionLocal.x.mul(dz).sub(positionLocal.z.mul(dx)).toVar();
  const lungo = positionLocal.x.mul(dx).add(positionLocal.z.mul(dz));
  const riga = traverso.mul(13).toVar();
  const dentro = fract(riga).sub(0.5).mul(distinta(riga)).toVar();
  const curva = dentro.mul(0.95).mul(step(normalLocal.y, 0));
  m.normalNode = transformNormalToView(normalLocal.add(vec3(curva.mul(dz), 0, curva.mul(-dx))).normalize()) as unknown as Vec3Node;
  const graffi = texture(nuvole, vec2(traverso.mul(46), lungo.mul(1.4))).r;
  const sporco = texture(nuvole, positionLocal.xz.mul(1.3)).r;
  m.colorNode = vec4(vec3(0.72, 0.46, 0.18).mul(sporco.mul(0.45).add(0.68)), 1);
  m.roughnessNode = graffi.mul(0.16).add(0.3) as unknown as FloatNode;
  return m;
}
