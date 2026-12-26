import * as THREE from 'three/webgpu';
import { userData } from 'three/tsl';
import { circlePoints } from '../../engine/artifacts/kit';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { Cutter, LAYER, type Workshop } from './cutter';
import { type Pt, waveCrown } from './shapes';

/**
 * La corona d'onde ritagliata di nuovo. Quella dell'oggetto è fatta per la base, con pochi lati per curva; qui la si
 * guarda a un palmo, perciò la copre questa, di cartone ondulato. L'originale resta al suo posto ma non si disegna: è
 * lei che il motore tocca, gira e smonta.
 */

const WAVES = 11;
/** Quanti segmenti per curva, rispetto all'oggetto. */
const DETAIL = 1.7;
/** Gruppo nell'oggetto, raggio della base, altezza delle onde, orlo e tinta. */
const RIMS = [
  ['corona-dietro', 1.12, 0.43, '#8FD8E6', '#2A9FCB'],
  ['corona', 1.05, 0.42, '#2C8FC2', '#0B4C86'],
] as const;

export interface Crown {
  update(): void;
}

const shrunk = (points: readonly Pt[], k: number): Pt[] => points.map(([x, y]) => [x * k, y * k]);

/** `worn` è il materiale che il motore mette all'oggetto nel mondo. */
export function buildCrown(shop: Workshop, parent: THREE.Object3D, rig: ArtifactRig, card: THREE.MeshLambertNodeMaterial, worn: THREE.Material): Crown {
  card.emissiveNode = (card.colorNode as unknown as Vec3Node).mul(userData('hover', 'float') as unknown as FloatNode).mul(0.16) as unknown as Vec3Node;
  const unseen = shop.keep(new THREE.MeshBasicNodeMaterial());
  unseen.visible = false;

  const sheets = RIMS.map(([name, foot, height, rim, color]) => {
    const { body, foam } = waveCrown(WAVES, foot, height, DETAIL);
    const holes = [circlePoints(0.96, 72)];
    const cutter = new Cutter();
    const shade = new Cutter();
    cutter.sheet(body, { top: rim }, { depth: 0.07, holes });
    cutter.sheet(shrunk(body, 0.955), { top: color }, { depth: 0.022, rim: 0.004, holes, at: [0, 0, 0.047] });
    shade.sheet(body, { top: rim }, { depth: 0.07, holes, isShade: true });
    for (const crest of foam) {
      cutter.sheet(crest, { top: '#FCF0D0' }, { depth: 0.04, at: [0, 0, 0.076] });
      shade.sheet(crest, { top: '#FCF0D0' }, { depth: 0.04, at: [0, 0, 0.076], isShade: true });
    }
    // Sul rovescio restano i segni di costruzione: il cerchio di base e un raggio per onda.
    const base = { depth: 0.001, rim: 0, holes: [circlePoints(foot - 0.004, 72)], at: [0, 0, -0.036] } as const;
    cutter.sheet(circlePoints(foot + 0.004, 72), { top: '#6B5237', back: '#6B5237' }, base);
    for (let i = 0; i < WAVES; i++) {
      const a = (i / WAVES) * Math.PI * 2;
      cutter.block(0.008, 0.3, 0.001, '#6B5237', { at: [Math.sin(a) * (foot - 0.01), Math.cos(a) * (foot - 0.01), -0.036], rot: [0, 0, -a] });
    }
    const sheet = shop.put(cutter, parent, [0, 0, 0], false);
    sheet.matrixAutoUpdate = false;
    sheet.userData.hover = 0;
    shop.shade(shade, sheet, LAYER.close);
    return { sheet, source: rig.root.getObjectByName(`${name}:solid`) as THREE.Mesh };
  });

  return {
    update() {
      for (const { sheet, source } of sheets) {
        // Il motore rimette il suo materiale ogni volta che si entra.
        if (source.material === worn) source.material = unseen;
        source.updateWorldMatrix(true, false);
        sheet.matrix.copy(source.matrixWorld);
        sheet.matrixWorldNeedsUpdate = true;
        sheet.userData.hover = source.userData.hover;
      }
    },
  };
}
