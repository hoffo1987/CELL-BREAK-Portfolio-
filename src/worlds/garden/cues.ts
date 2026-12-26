import type * as THREE from 'three/webgpu';
import type { KindName } from './colors';
import { K } from './kinds';
import { LEDGE } from './land';
import type { Matter } from './matter';
import { CENTER } from './pagodas';
import { CUBE_CUE } from './wire';

/** Ciò che le parole della scheda muovono nella scena: accendono un tipo di cubo, una pagoda, un piano; chiamano le gru e il vento. */

/** Le cose costruite che si possono indicare: centro e metà del lato, gronde comprese. */
const BUILT: Readonly<Record<string, { x: number; z: number; half: number }>> = {
  grande: { ...CENTER, half: 27 },
  piccola: { x: LEDGE.x, z: LEDGE.z, half: 15 },
};

export class Cues {
  /** 0-1: quanto le gru rispondono a chi le indica. */
  call = 0;
  /** Ciò che si sta indicando. */
  current: string | null = null;
  private asked: string | null = null;
  private under: string | null = null;

  constructor(
    private readonly u: Matter['u'],
    /** I pezzi che si smontano, per nome: ognuno con i cubi che si accendono insieme. */
    private readonly pieces: ReadonlyMap<string, readonly THREE.Mesh[]>,
  ) {}

  /**
   * `asked` è la parola indicata nella scheda, `under` il pezzo smontato sotto il puntatore: vince chi ha parlato per ultimo,
   * e la parola parla di nuovo se la si preme.
   * Risponde vero nel fotogramma in cui si comincia a indicare qualcosa di nuovo.
   */
  update(dt: number, asked: string | null, under: string | null, isPressed: boolean): boolean {
    const { u } = this;
    let cue = this.current;
    if (asked !== this.asked || isPressed) cue = asked ?? under;
    else if (under !== this.under) cue = under ?? asked;
    this.asked = asked;
    this.under = under;
    const isNew = cue !== this.current;
    if (isNew && this.current) this.light(this.current, 0);
    this.current = cue;
    // A ogni fotogramma: il motore li spegne tutti quando il puntatore passa da una cosa a un'altra.
    if (cue) this.light(cue, 1);
    const isKind = cue?.startsWith(CUBE_CUE) ?? false;
    const built = cue ? BUILT[cue] : undefined;
    if (isNew && cue && isKind) u.chosen.value.set(K[cue.slice(CUBE_CUE.length) as KindName] ?? 0, 0, 0, 0);
    else if (isNew && built) u.chosen.value.set(0, built.x, built.z, built.half);
    const k = 1 - Math.exp(-dt * 7);
    u.choice.value += ((isKind || built ? 1 : 0) - u.choice.value) * k;
    u.outlined.value += ((cue === 'nascosti' ? 1 : 0) - u.outlined.value) * k;
    this.call += ((cue === 'gru' ? 1 : 0) - this.call) * (1 - Math.exp(-dt * 1.6));
    return isNew && cue !== null;
  }

  reset(): void {
    if (this.current) this.light(this.current, 0);
    this.current = this.asked = this.under = null;
    this.call = this.u.choice.value = this.u.outlined.value = 0;
  }

  private light(name: string, on: 0 | 1): void {
    const meshes = this.pieces.get(name);
    if (meshes) for (const mesh of meshes) mesh.userData.hover = on;
  }
}
