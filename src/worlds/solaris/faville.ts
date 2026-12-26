import * as THREE from 'three/webgpu';
import { abs, cameraPosition, distance, floor, fract, hash, instancedBufferAttribute, instanceIndex, max, mix, select, sin, step, uniform, uv, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Light } from './luce';
import { hex, HOT } from './pixel';

const FLYING = 160;
const MOTES = 110;

/** Che cosa vola: braci che salgono, polvere di pietra, schegge di quarzo, oro. */
const SPARK = { ember: 0, dust: 1, quartz: 2, gold: 3 } as const;
type Spark = keyof typeof SPARK;
const LIFE: Record<Spark, number> = { ember: 2.1, dust: 1.3, quartz: 1.7, gold: 1 };
/** Accelerazione verticale: le braci vanno su, il resto cade. */
const FALL: Record<Spark, number> = { ember: 0.12, dust: -1.6, quartz: -4.2, gold: -3 };

interface Spray {
  kind: Spark;
  /** Velocità in tutte le direzioni e spinta verso l'alto, in metri al secondo. */
  speed: number;
  lift: number;
  /** Mezzo lato della zona da cui partono. */
  spread: readonly [x: number, y: number, z: number];
}

/** Tutto ciò che è grande un pixel e vola: polvere di quarzo sospesa e particelle dei colpi, in una mesh sola. */
export class Faville {
  readonly sprite: THREE.Sprite;
  /** Lato di un pixel piccolo a un metro dalla camera: qui ogni granello è grande un numero intero di pixel. */
  readonly pixel = uniform(0.003);
  private readonly clock = uniform(0);
  /** Punto e istante di partenza. */
  private readonly born = new THREE.InstancedBufferAttribute(new Float32Array((MOTES + FLYING) * 4).fill(-99), 4);
  /** Velocità e tipo. */
  private readonly flight = new THREE.InstancedBufferAttribute(new Float32Array((MOTES + FLYING) * 4), 4);
  private next = 0;

  constructor(
    light: Light,
    time: THREE.UniformNode<'float', number>,
    keep: <T extends { dispose(): void }>(thing: T) => T,
    /** Col movimento ridotto non vola niente. */
    private readonly isStill: boolean,
  ) {
    const born = instancedBufferAttribute(this.born, 'vec4') as unknown as Vec4Node;
    const flight = instancedBufferAttribute(this.flight, 'vec4') as unknown as Vec4Node;
    const seed = (n: number): FloatNode => hash(instanceIndex.toFloat().mul(5.31).add(n * 77.3)) as unknown as FloatNode;
    const isFlying = step(MOTES - 0.5, instanceIndex.toFloat());
    const kind = flight.w;
    const pick = (of: Record<Spark, number>): FloatNode =>
      select(kind.lessThan(0.5), of.ember, select(kind.lessThan(1.5), of.dust, select(kind.lessThan(2.5), of.quartz, of.gold))) as unknown as FloatNode;

    const age = max(this.clock.sub(born.w), 0);
    const life = pick(LIFE);
    // Le braci ondeggiano mentre salgono.
    const wander = sin(age.mul(5).add(seed(1).mul(40))).mul(0.05).mul(step(kind, 0.5)).mul(age);
    const flown = born.xyz.add(flight.xyz.mul(age)).add(vec3(wander, age.mul(age).mul(pick(FALL)), 0));

    // La polvere riempie una scatola attorno alla camera e rientra dall'altro lato: ce n'è ovunque ci si fermi.
    const room = vec3(22, 11, 22);
    const drift = vec3(time.mul(0.05).add(sin(time.mul(0.35).add(seed(5).mul(6.28))).mul(0.02)), time.mul(seed(2).mul(0.02).add(0.012)), 0);
    const mote = cameraPosition.add(fract(vec3(seed(3), seed(1), seed(4)).add(drift).sub(cameraPosition.div(room))).sub(0.5).mul(room));

    const at = mix(mote, flown, isFlying) as unknown as Vec3Node;
    const material = keep(new THREE.SpriteNodeMaterial());
    material.positionNode = at;
    const near = distance(at, cameraPosition);
    const moteSize = step(seed(9), light.day.mul(0.35).add(0.35)).mul(step(1.6, near)).mul(select(near.lessThan(5), 2, 1));
    const flySize = step(age, life).mul(select(age.lessThan(life.mul(0.35)), 3, select(age.lessThan(life.mul(0.7)), 2, 1)));
    material.scaleNode = mix(moteSize, flySize, isFlying).mul(near).mul(this.pixel);

    // Le schegge grandi sono rombi, il resto quadratini.
    const rhombus = abs(uv().x.sub(0.5)).add(abs(uv().y.sub(0.5)));
    material.maskNode = max(step(rhombus, 0.55), step(kind, 1.5)).greaterThan(0.5) as unknown as typeof material.maskNode;
    const fade = floor(age.div(life).mul(3));
    const ember = mix(hex('#F3E08E'), mix(hex('#FC8D74'), hex('#A94667'), step(1.5, fade)), step(0.5, fade)).mul(mix(HOT, 1, step(1.5, fade)));
    const dust = mix(hex('#C4C8D6'), hex('#5D5F72'), step(0.5, fade));
    const quartz = mix(hex('#8AE8D8'), hex('#7A4374'), step(1.5, fade));
    const gold = mix(hex('#F3E08E'), hex('#B98E2E'), step(1.5, fade));
    const thrown = select(kind.lessThan(0.5), ember, select(kind.lessThan(1.5), dust, select(kind.lessThan(2.5), quartz, gold)));
    const floating = mix(hex('#3DBFB0'), hex('#DCB94E'), step(seed(11), light.day.mul(0.5)));
    material.colorNode = vec4(mix(floating, thrown, isFlying), 1);

    this.sprite = new THREE.Sprite(material);
    this.sprite.count = MOTES + FLYING;
    this.sprite.frustumCulled = false;
  }

  spray(at: THREE.Vector3, count: number, { kind, speed, lift, spread }: Spray): void {
    if (this.isStill) return;
    const { born, flight } = this;
    for (let i = 0; i < count; i++) {
      const slot = MOTES + this.next;
      this.next = (this.next + 1) % FLYING;
      const jitter = (): number => Math.random() * 2 - 1;
      born.setXYZW(slot, at.x + jitter() * spread[0], at.y + jitter() * spread[1], at.z + jitter() * spread[2], this.clock.value + Math.random() * 0.12);
      flight.setXYZW(slot, jitter() * speed, lift * (0.5 + Math.random() * 0.7) + jitter() * speed * 0.3, jitter() * speed, SPARK[kind]);
    }
    born.needsUpdate = true;
    flight.needsUpdate = true;
  }

  step(dt: number): void {
    this.clock.value += dt;
  }

  clear(): void {
    for (let i = 0; i < FLYING; i++) this.born.setW(MOTES + i, -99);
    this.born.needsUpdate = true;
  }
}
