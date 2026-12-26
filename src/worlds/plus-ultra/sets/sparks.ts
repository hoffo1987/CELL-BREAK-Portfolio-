import * as THREE from 'three/webgpu';
import { Spring } from '../../../engine/physics';
import { SPARKS_AT } from '../pages';
import { Block, pixels } from '../solids';
import { type Backstage, LAYER, type SetFrame, type StageSet } from './set';

/** Le particelle della mod sono figurine a pixel: qui ogni pixel è un cubetto, e le figurine volano verso chi guarda. */

const PICTURES = [
  ['.....#.....', '..#..#..#..', '...#.#.#...', '....###....', '...#####...', '#####.#####', '...#####...', '....###....', '...#.#.#...', '..#..#..#..', '.....#.....'],
  ['...##......', '..#..#.....', '.....##....', '....##.....', '....#......', '....###....', '......##...', '.......#...', '......##...', '.....##....', '.....#.....'],
  ['...#####...', '..#.....#..', '.#..##...#.', '#..#......#', '#.#.......#', '#.........#', '#.........#', '#........##', '.#......##.', '..#....##..', '...#####...'],
  ['.........##', '.......####', '.....#####.', '....######.', '...######..', '..#######..', '..######...', '.######....', '.####......', '####.......', '##.........'],
] as const;
/** Figurina, posto, misura, giro e se è piena di colore: cinque grandi in fila, e qualche scheggia dietro. */
const CROWD = [
  { kind: 0, x: -3.27, y: 0.05, z: 0.2, size: 1.75, turn: 0.2, ink: 'accent' },
  { kind: 1, x: -1.66, y: -0.02, z: 0.2, size: 1.75, turn: -0.25, ink: 'chalk' },
  { kind: 2, x: -0.04, y: 0.05, z: 0.2, size: 1.6, turn: 0.1, ink: 'accent' },
  { kind: 3, x: 1.95, y: -0.02, z: 0.2, size: 1.75, turn: -0.12, ink: 'chalk' },
  { kind: 0, x: 3.86, y: 0.05, z: 0.2, size: 1.45, turn: 0.55, ink: 'accent' },
  { kind: 2, x: -2.78, y: 1.02, z: -1.2, size: 0.55, turn: 0.3, ink: 'chalk' },
  { kind: 0, x: -1.12, y: -1.08, z: -1.2, size: 0.6, turn: 0.4, ink: 'accent' },
  { kind: 1, x: 1.3, y: 1.05, z: -1.2, size: 0.65, turn: 0.35, ink: 'chalk' },
  { kind: 3, x: 3.95, y: -1.05, z: -1.2, size: 0.6, turn: 0.2, ink: 'accent' },
] as const;
/** Quanto si girano al massimo: di più, una figurina piatta diventa una riga. */
const SWING = 0.42;

export class Sparks implements StageSet {
  readonly group = new THREE.Group();
  private readonly cast: THREE.Mesh[];
  /** Un colpo sulla carta le fa volare via dal centro; poi tornano. */
  private readonly flight = new Spring({ stiffness: 46, damping: 6 });

  constructor({ inks }: Backstage) {
    this.cast = CROWD.map(({ kind, size, ink }) => {
      const mesh = new Block().add(pixels(PICTURES[kind]!, size / 11, size / 8), ink).mesh(inks.props);
      mesh.layers.mask = LAYER.props;
      return mesh;
    });
    this.group.add(...this.cast);
    this.group.position.x = SPARKS_AT;
  }

  open(): void {
    this.flight.snap(0);
  }

  close(): void {}

  jolt(power: number): void {
    this.flight.kick(power * 9);
  }

  step({ dt, onTwos, time, isCalm }: SetFrame): void {
    const away = this.flight.step(dt);
    if (!onTwos) return;
    const t = isCalm ? 0 : time;
    this.cast.forEach((mesh, i) => {
      const { x, y, z, turn } = CROWD[i]!;
      mesh.position.set(x * (1 + away * 0.12), y + Math.sin(t * 0.9 + i * 1.9) * 0.12 + away * (i % 2 === 0 ? 0.3 : -0.3), z + Math.sin(t * 0.6 + i) * 0.25 + away);
      mesh.rotation.set(0, Math.sin(t * 0.7 + i * 2.3) * SWING, turn + away * (i % 2 === 0 ? 1.1 : -1.1));
    });
  }

  dispose(): void {
    for (const mesh of this.cast) mesh.geometry.dispose();
  }
}
