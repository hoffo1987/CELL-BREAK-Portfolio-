import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, positionLocal, select, varying, vec3 } from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import { clamp } from '../../engine/physics';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Concorrenti } from './concorrenti';
import { ANELLO, caso, geometria, S } from './isola';
import { dati, type Lastre, pezzoDi } from './lastre';
import { antiorario, bordo, type Forma, piano } from './sagome';

/**
 * Indicando il numero delle armi, ogni concorrente lascia andare la sua: volano davanti all'anello e ci si dispongono a raggiera,
 * con la punta in fuori, come una panoplia.
 */

/** Quanto è alta un'arma, a che distanza dal centro sta, quanto è spessa. */
const ALTA = 3.5;
const RAGGIO = 6.25;
const SPESSA = 0.1;
const TUTTE = 24;

const CARTA = 4;
const TINTA = 2;
const INCISA = 3.1;
const asta = (da: number, a: number, largo = 0.05): Forma => [[-largo, da], [largo, da], [largo, a], [-largo, a]];
const specchio = (p: Forma): Forma => p.map(([x, y]) => [-x, y]);
/** Una striscia curva, a quadrilateri: larga dove si vuole. */
const curva = (n: number, punto: (t: number) => readonly [number, number, number]): Forma[] => Array.from({ length: n }, (_, k) => {
  const [x0, y0, w0] = punto(k / n);
  const [x1, y1, w1] = punto((k + 1) / n);
  const l = Math.hypot(x1 - x0, y1 - y0);
  const [nx, ny] = [(y1 - y0) / l, (x0 - x1) / l];
  return [[x0 - nx * w0, y0 - ny * w0], [x0 + nx * w0, y0 + ny * w0], [x1 + nx * w1, y1 + ny * w1], [x1 - nx * w1, y1 - ny * w1]];
});
const penna = (y: number): Forma => [[0.04, y], [0.24, y - 0.2], [0.24, y - 0.44], [0.04, y - 0.24]];
const lama: Forma = [[0.07, 0.66], [0.52, 0.32], [0.7, 0.82], [0.52, 1.32], [0.07, 0.98]];

/** Otto armi, tre volte ciascuna. Ogni pezzo ha il suo tono: carta, tinta piena, o tinta incisa. La punta è in alto. */
const ARMI: readonly (readonly (readonly [number, readonly Forma[]])[])[] = [
  // spada
  [
    [CARTA, [[[-0.15, -0.6], [0, -0.6], [0, 1.52], [-0.13, 1.14]]]],
    [INCISA, [[[0, -0.6], [0.15, -0.6], [0.13, 1.14], [0, 1.52]]]],
    [TINTA, [
      [[-0.52, -0.66], [-0.44, -0.8], [0.44, -0.8], [0.52, -0.66], [0.4, -0.6], [-0.4, -0.6]],
      asta(-1.3, -0.8, 0.075),
      [[0, -1.55], [0.17, -1.4], [0, -1.24], [-0.17, -1.4]],
    ]],
  ],
  // lancia
  [
    [TINTA, [asta(-1.56, 0.72), [[0.05, 0.6], [0.5, 0.44], [0.4, 0.3], [0.05, 0.4]], [[0.05, 0.4], [0.36, 0.14], [0.24, 0.06], [0.05, 0.24]]]],
    [CARTA, [[[-0.23, 0.92], [0, 0.66], [0, 1.6]]]],
    [INCISA, [[[0, 0.66], [0.23, 0.92], [0, 1.6]]]],
  ],
  // ascia doppia
  [[TINTA, [asta(-1.52, 1.44, 0.075)]], [CARTA, [lama]], [INCISA, [specchio(lama)]]],
  // arco
  [
    [CARTA, curva(7, (t) => [Math.sin(t * Math.PI) * 0.62 - 0.3, -1.5 + t * 3, 0.05 + 0.06 * Math.sin(t * Math.PI)])],
    [TINTA, [asta(-1.42, 1.42, 0.022).map(([x, y]) => [x - 0.28, y]), [[0.2, -0.24], [0.42, -0.24], [0.42, 0.24], [0.2, 0.24]]]],
  ],
  // falce
  [
    [TINTA, [asta(-1.55, 1.36), [[0.05, -0.3], [0.3, -0.36], [0.3, -0.26], [0.05, -0.18]]]],
    [CARTA, curva(6, (t) => [-0.1 + 1.02 * Math.sin(t * 1.45), 1.3 - 1.05 * (1 - Math.cos(t * 1.45)), 0.17 * (1 - t) + 0.012])],
  ],
  // tridente
  [
    [TINTA, [asta(-1.56, 0.5), [[-0.42, 0.5], [0.42, 0.5], [0.42, 0.64], [-0.42, 0.64]]]],
    [CARTA, [-0.35, 0, 0.35].map((x): Forma => [[x - 0.07, 0.64], [x + 0.07, 0.64], [x + 0.09, 1.16], [x, x ? 1.42 : 1.58], [x - 0.09, 1.16]])],
  ],
  // mazza
  [
    [TINTA, [asta(-1.5, 0.5, 0.075), [[-0.13, -1.55], [0.13, -1.55], [0.13, -1.4], [-0.13, -1.4]]]],
    [INCISA, [Array.from({ length: 8 }, (_, k) => [Math.cos((k + 0.5) * 0.7854) * 0.4, 0.9 + Math.sin((k + 0.5) * 0.7854) * 0.4])]],
    [CARTA, Array.from({ length: 7 }, (_, k): Forma => {
      const a = -0.7 + k * 0.757;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      return [[c * 0.36 + s * 0.13, 0.9 + s * 0.36 - c * 0.13], [c * 0.68, 0.9 + s * 0.68], [c * 0.36 - s * 0.13, 0.9 + s * 0.36 + c * 0.13]];
    })],
  ],
  // freccia
  [
    [TINTA, [asta(-1.5, 0.98, 0.045)]],
    [CARTA, [[[-0.2, 0.92], [0, 1.02], [0.2, 0.92], [0, 1.6]], ...[-0.92, -1.2].flatMap((y) => [penna(y), specchio(penna(y))])]],
  ],
];

export function preparaPanoplia(rig: ArtifactRig, lastre: Lastre, concorrenti: Concorrenti, reducedMotion: boolean) {
  const isola = rig.parts.find((part) => part.id === 'isola')!.object.children[0]!;
  const pezzi: THREE.BufferGeometry[] = [];
  ARMI.forEach((arma, variante) => {
    arma.forEach(([tono, forme], k) => {
      const facce = forme.map(antiorario);
      const metti = (che: ReturnType<typeof piano>[], quale: number): void => {
        pezzi.push(pezzoDi(geometria(che), 'body', 930 + variante * 7 + k, { variante, quale }));
      };
      metti(facce.flatMap((p) => [piano(p, SPESSA / 2), piano(p, -SPESSA / 2)]), tono);
      metti(facce.flatMap((p) => bordo(p, SPESSA / 2)), tono === TINTA ? 0.8 : TINTA);
    });
  });
  const geometry = mergeGeometries(pezzi);
  for (const pezzo of pezzi) pezzo.dispose();
  const r = caso('panoplia');
  geometry.setAttribute('mia', new THREE.InstancedBufferAttribute(Float32Array.from({ length: TUTTE }, (_, i) => (i * 3) % ARMI.length), 1));
  const mia = attribute<'float'>('mia', 'float');
  const material = lastre.materia({
    posizione: select(mia.sub(attribute<'float'>('variante', 'float')).abs().lessThan(0.5), positionLocal, vec3(0, -60, 0)) as unknown as Vec3Node,
    ritocca: () => varying(attribute<'float'>('quale', 'float')) as unknown as FloatNode,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, TUTTE);
  mesh.name = 'panoplia';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.visible = false;
  Object.assign(mesh.userData, dati(S), { acceso: 1 });
  mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
  mesh.matrixWorld = isola.matrixWorld;

  /** Chi parte prima e quanto gira in volo. */
  const volo = Array.from({ length: TUTTE }, () => ({ dopo: r() * 0.42, giri: r.tra(0.6, 1.4) * (r() < 0.5 ? -1 : 1) }));
  const [cx, cy, cz] = ANELLO.centro;
  const da = new THREE.Vector3();
  const posa = new THREE.Object3D();
  let ora = 0;
  return {
    mesh,
    /** `quanto` 0-1: da in mano a chi gioca, a disposte sull'anello. */
    update(dt: number, quanto: number): void {
      mesh.visible = quanto > 0.004;
      if (!mesh.visible) {
        ora = 0;
        return;
      }
      ora += dt;
      // Ferma la raggiera non resta mai: gira di un posto alla volta, come l'anello delle arene.
      const scatti = reducedMotion ? 0 : Math.max(0, ora - 1.5) / 1.1;
      const passo = Math.floor(scatti) + clamp((scatti % 1) * 5, 0, 1) ** 2;
      for (let i = 0; i < TUTTE; i++) {
        const { dopo, giri } = volo[i]!;
        const k = reducedMotion ? 1 : clamp((quanto * 1.42 - dopo) / 1, 0, 1);
        const q = k * k * (3 - 2 * k);
        const a = ((i + passo) / TUTTE) * Math.PI * 2;
        concorrenti.dove(i, da);
        da.y += 1.1;
        // Dalla mano all'anello, con una curva che passa davanti: arrivano di taglio e si raddrizzano.
        posa.position.set(cx + Math.sin(a) * RAGGIO, cy + Math.cos(a) * RAGGIO, cz + 0.9).lerp(da, 1 - q);
        posa.position.z += Math.sin(q * Math.PI) * 2.6;
        posa.rotation.set(0, (1 - q) * giri * 5, -a * q - (1 - q) * giri * 3);
        posa.scale.setScalar((0.35 + 0.65 * q) * clamp(k * 6, 0, 1) * (ALTA / 3.1) + 1e-4);
        posa.updateMatrix();
        mesh.setMatrixAt(i, posa.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
