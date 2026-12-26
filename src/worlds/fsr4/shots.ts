import * as THREE from 'three/webgpu';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { Kit, Take } from './kit';

type Look = readonly [number, number, number];

/** Un punto attaccato a un pezzo dell'oggetto: l'inquadratura lo segue anche se la mano lo ha girato. */
function follow(rig: ArtifactRig, name: string, x: number, y: number, z: number): () => Look {
  const object = rig.root.getObjectByName(name)!;
  const spot = new THREE.Vector3();
  const look: [number, number, number] = [0, 0, 0];
  return () => spot.set(x, y, z).applyMatrix4(object.matrixWorld).toArray(look);
}

/**
 * I pezzi: davanti al cassetto, dritti. La prima scheda è a un passo, le altre salgono dietro di lei, ognuna con la sua riga in vista;
 * e di lato il banco, che è il sesto pezzo dell'elenco. Sul telefono, dritto o sdraiato, lo spazio è basso: si guarda da più in basso, e la fila si accorcia.
 */
const DRAWER = {
  wide: { look: [0.2, 0.4, 0.2], distance: 1.05, orbit: -0.7, elevation: 0.2, fov: 38 },
  tall: { look: [-0.05, 0.3, 0.2], distance: 1.01, orbit: -0.8, elevation: 0.1, fov: 38 },
  low: { look: [0.15, 0.3, 0.2], distance: 0.9, orbit: -0.65, elevation: 0.1, fov: 30 },
} as const;

/** Le inquadrature che restano sull'oggetto. Le lastre sono girate di 0,59 radianti: `orbit` a -0,59 le guarda in faccia. */
export function rigTakes(rig: ArtifactRig, { screen }: Kit['pane']): Record<'selettore' | 'pezzi', Take> {
  // Un po' a sinistra e sopra il centro: nell'angolo in alto dello spazio libero ci sono i comandi.
  const dial = follow(rig, 'banco', -0.36, 0.06, 0.12);
  const drawer = (): (typeof DRAWER)[keyof typeof DRAWER] => DRAWER[screen.w < screen.h ? 'tall' : screen.h <= 520 ? 'low' : 'wide'];
  return {
    // Le misure: il selettore da vicino, con il grandangolo, come lo vede chi lo gira.
    selettore: {
      get look() {
        return dial();
      },
      distance: 0.215,
      orbit: -0.75,
      elevation: 0.5,
      roll: 0.05,
      fov: 58,
      window: [0.75, 1.5],
      isSquare: true,
    },
    pezzi: {
      get look() {
        return drawer().look;
      },
      get distance() {
        return drawer().distance;
      },
      get orbit() {
        return drawer().orbit;
      },
      get elevation() {
        return drawer().elevation;
      },
      get fov() {
        return drawer().fov;
      },
      window: [2.6, 4.6],
    },
  };
}
