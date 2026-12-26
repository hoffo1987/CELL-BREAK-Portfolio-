import * as THREE from 'three/webgpu';
import { cameraPosition, distance, float, instancedBufferAttribute, length, max, mix, smoothstep, step, uv, vec4 } from 'three/tsl';
import type { FloatNode, Vec4Node, WorldFrame } from '../../engine/worlds/types';
import { bayer, hex } from './pixel';
import { CANDLE, FIRST_ON_BRIDGE, FLAMES } from './ponte';
import type { Corner, Mark, Tools, Touch } from './posto';

/**
 * Le lanterne. Quelle della testata sono sempre accese; le otto del ponte le accende, una dopo l'altra, la sera che cala mentre si legge
 * oppure il La ritrovato. Ognuna si può spegnere e riaccendere a mano, e resta come la si lascia.
 */

const EVENING = ['ponte', 'campanaro', 'sotto', 'minuti', 'riga', 'parole', 'voltati', 'manca'] as const;
const AFTERNOON = ['note', 'libro', 'ordito'] as const;
/** Secondi fra una lanterna e la successiva. */
const PACE = 0.24;

export class Lanterne implements Corner {
  readonly group = new THREE.Group();
  readonly touches: Touch[];
  readonly marks = { lanterne: FLAMES.slice(FIRST_ON_BRIDGE, CANDLE).map(([x, y, z]): Mark => [x, y + 1.1, z]) };
  /** Quello che ha deciso la mano: null = nessuno le ha toccate. Per le otto del ponte vale fino al prossimo La. */
  private readonly choice: (boolean | null)[] = FLAMES.map(() => null);
  private isEvening = false;
  /** Secondi da quando le otto hanno cominciato ad accendersi. */
  private clock = 0;
  private isLit = false;

  constructor(private readonly tools: Tools) {
    const { emit, sparks } = tools;
    this.group.add(this.halos());
    // La candela del leggio è l'ultima fiamma, e non è una lanterna.
    this.touches = FLAMES.slice(0, CANDLE).map((at, i) => {
      const spot = new THREE.Vector3(...at);
      return {
        id: `lanterna-${i}`,
        label: 'Spegni la lanterna',
        at: spot,
        radius: 0.42,
        reach: 46,
        act: () => {
          const isOn = this.wants(i);
          this.choice[i] = !isOn;
          emit({ type: 'sfx', id: 'lantern_door', gain: 0.65, rate: isOn ? 0.86 : 1.06 });
          if (!isOn) sparks.spray(spot, 5, { kind: 'ember', speed: 0.25, lift: 0.5, spread: [0.08, 0.05, 0.08] });
        },
      };
    });
  }

  /** Da lontano una lanterna accesa sarebbe un pixel: un alone a retino la fa contare, più piccolo in fondo al ponte. */
  private halos(): THREE.Sprite {
    const { keep, light, sparks } = this.tools;
    const spots = Float32Array.from(FLAMES.slice(FIRST_ON_BRIDGE, CANDLE).flatMap(([x, y, z], i) => [x, y, z, FIRST_ON_BRIDGE + i]));
    const spot = instancedBufferAttribute(new THREE.InstancedBufferAttribute(spots, 4), 'vec4') as unknown as Vec4Node;
    const near = distance(spot.xyz, cameraPosition);
    const power = light.flame(spot.w as unknown as FloatNode).mul(smoothstep(11, 16, near));
    const material = keep(new THREE.SpriteNodeMaterial({ depthWrite: false }));
    material.positionNode = spot.xyz;
    material.scaleNode = max(float(1.5), near.mul(sparks.pixel).mul(11)).mul(step(0.05, power));
    const away = length(uv().sub(0.5)).mul(2);
    material.maskNode = step(bayer(), smoothstep(1, 0.1, away).mul(0.75).mul(power)).greaterThan(0.5) as unknown as typeof material.maskNode;
    material.colorNode = vec4(mix(hex('#B98E2E'), hex('#DCB94E'), step(away, 0.45)), 1);
    const halos = new THREE.Sprite(material);
    halos.count = CANDLE - FIRST_ON_BRIDGE;
    halos.frustumCulled = false;
    halos.renderOrder = 2;
    return halos;
  }

  private wants(i: number): boolean {
    const chosen = this.choice[i];
    if (typeof chosen === 'boolean') return chosen;
    if (i < FIRST_ON_BRIDGE || i === CANDLE) return true;
    return this.isLit && this.clock > 0.3 + (i - FIRST_ON_BRIDGE) * PACE;
  }

  /** La campana ha ritrovato la voce: si accendono tutte, da levante a ponente, anche quelle spente a mano. */
  ring(): void {
    for (let i = FIRST_ON_BRIDGE; i < CANDLE; i++) this.choice[i] = null;
    this.clock = 0;
  }

  /** `dawn`: quanto è già giorno. `isRinging`: la campana ha la sua voce. */
  light(frame: WorldFrame, isRinging: boolean, dawn: number): void {
    const { dt, time, reducedMotion } = frame;
    for (const name of EVENING) if (frame.shot(name) > 0.5) this.isEvening = true;
    for (const name of AFTERNOON) if (frame.shot(name) > 0.5) this.isEvening = false;
    if (frame.progress < 0.02) this.isEvening = false;
    const isLit = this.isEvening || isRinging;
    if (isLit && !this.isLit) this.clock = 0;
    this.isLit = isLit;
    this.clock = reducedMotion ? 99 : this.clock + dt;
    const { flames } = this.tools.light;
    // La fiamma trema a scatti, sei volte al secondo, come uno sprite.
    const beat = Math.floor(time * 6);
    for (let i = 0; i < flames.length; i++) {
      const flame = flames[i]!;
      const isOn = this.wants(i);
      const tremble = reducedMotion ? 0 : ((((beat + i * 17) * 9301 + 49297) % 233) / 233) * 0.07;
      const goal = isOn ? (i < FIRST_ON_BRIDGE || i === CANDLE ? 0.98 + dawn * 0.35 : 1) - tremble : 0;
      flame.w = reducedMotion ? goal : flame.w + (goal - flame.w) * Math.min(1, dt * (isOn ? 9 : 14));
      const touch = this.touches[i];
      if (touch) touch.label = isOn ? 'Spegni la lanterna' : 'Accendi la lanterna';
    }
  }

  reset(): void {
    this.choice.fill(null);
    this.isEvening = this.isLit = false;
    this.clock = 0;
  }
}
