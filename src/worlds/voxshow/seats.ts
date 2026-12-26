import * as THREE from 'three/webgpu';
import {
  attribute, cos, dot, float, Fn, fract, If, log2, mix, mx_noise_float, normalView, normalWorld, positionGeometry, positionLocal, positionView,
  positionViewDirection, positionWorld, pow, sin, smoothstep, step, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { Vec3Node } from '../../engine/worlds/types';
import { buildChair, HINGE } from './chair';
import { linear } from './film';
import { at, PITCH, ROWS, UNIT } from './hall';
import { paintDigits } from './prints';

/** Posti per fila, da ogni parte del corridoio. */
const SIDE = 10;
/** Passo tra due posti e distanza del primo dal centro del corridoio, in metri. */
const STEP = 0.74;
const AISLE = 1.3;

/** Dove poggia i piedi chi siede in un posto: fila dal telo, `rank` dal corridoio centrale verso la parete, lato destro (1) o sinistro (-1). */
export const seatAt = (row: number, rank: number, side: -1 | 1): [number, number, number] =>
  at(29.9 + PITCH * row - 0.002 * rank * rank, -side * (AISLE + STEP * rank), -8.02 + 0.34 * row);
/** Il numero sul vetrino: da sinistra a destra, dalla prima fila in su. */
export const seatNumber = (row: number, rank: number, side: -1 | 1): number => row * SIDE * 2 + (side < 0 ? SIDE - rank : SIDE + 1 + rank);

/** Lo schienale cede di colpo sotto chi si siede, resta giù un attimo e poi si richiude sbattendo appena. */
const DOWN = { stiffness: 150, damping: 15 };
const SHUT = { stiffness: 210, damping: 11 };
const STAY = 0.7;
/** Fila dal telo, posto contando dal corridoio, lato. */
type Place = readonly [row: number, rank: number, side: -1 | 1];

/** Quanti posti si possono provare insieme: chi passa il dito su tutta la fila ne vede muovere una manciata. */
const MANY = 6;

interface Trial {
  /** Numero del posto, 0 = libero. */
  seat: number;
  time: number;
  value: number;
  speed: number;
}

export class Seats {
  readonly group = new THREE.Group();
  /** 0-1: quante file sono illuminate, dal telo in qua, quando la scheda dice quanti posti sono. */
  readonly lit = uniform(0);
  private readonly trials: readonly Trial[] = Array.from({ length: MANY }, () => ({ seat: 0, time: 0, value: 0, speed: 0 }));
  /** Dove sta scritto quanto è premuto ogni posto: il numero del posto porta alla sua riga. */
  private readonly slots: { data: THREE.BufferAttribute; index: number }[] = [];
  /** Per ogni fila la quota del pavimento e il piano degli schienali. */
  private readonly rows = Array.from({ length: ROWS }, (_, row) => {
    const [, floor, z] = seatAt(row, 0, 1);
    return { floor, z: z + 0.22 * UNIT };
  });
  /** Le file verso il telo. */
  private readonly front: THREE.Mesh[] = [];
  private readonly trash: { dispose(): void }[] = [];

  /** `rim`: il colore del telo, che passa di striscio sul velluto. */
  constructor(rim: Vec3Node) {
    const paint = this.velvet(rim);
    const near: Place[] = [];
    /** Blocchi di posti vicini tra loro: quelli fuori quadro non si disegnano, e in verticale resta quasi solo chi sta sul corridoio. */
    const far: Place[][] = Array.from({ length: 8 }, () => []);
    for (let row = 0; row < ROWS; row++) {
      for (let rank = 0; rank < SIDE; rank++) {
        for (const side of [-1, 1] as const) {
          // Da vicino si vedono solo quelle davanti a chi guarda i titoli di coda.
          const isNear = row === ROWS - 1 && side > 0 && rank < 7;
          const block = (row < ROWS / 2 ? 0 : 1) + (rank < 4 ? 0 : 2) + (side < 0 ? 0 : 4);
          (isNear ? near : far[block]!).push([row, rank, side]);
        }
      }
    }
    this.add(buildChair(true), near, paint);
    const chair = buildChair(false);
    for (const places of far) {
      const block = this.add(chair.clone(), places, paint);
      if (places[0]![0] < ROWS / 2) this.front.push(block);
    }
    chair.dispose();
  }

  private add(geometry: THREE.BufferGeometry, places: readonly Place[], paint: THREE.Material): THREE.Mesh {
    const mesh = new THREE.InstancedMesh(geometry, paint, places.length);
    const own = new THREE.InstancedBufferAttribute(new Float32Array(places.length * 2), 2);
    own.setUsage(THREE.DynamicDrawUsage);
    const pose = new THREE.Object3D();
    pose.rotation.y = Math.PI;
    pose.scale.setScalar(UNIT);
    places.forEach(([row, rank, side], i) => {
      pose.position.set(...seatAt(row, rank, side));
      pose.updateMatrix();
      mesh.setMatrixAt(i, pose.matrix);
      const number = seatNumber(row, rank, side);
      own.setY(i, number);
      this.slots[number] = { data: own, index: i };
    });
    geometry.setAttribute('aOwn', own);
    this.group.add(mesh);
    this.trash.push(geometry, mesh);
    return mesh;
  }

  /** Da riposo le file verso il telo stanno tutte dietro agli schienali dell'ultima: finché la camera è lì non si disegnano. */
  stand(isAtRest: boolean): void {
    for (const block of this.front) block.visible = !isAtRest;
  }

  /** Velluto, feltro, noce e ottone in un materiale solo: che cos'è lo dicono i vertici. */
  private velvet(rim: Vec3Node): THREE.MeshStandardNodeMaterial {
    const digits = paintDigits();
    const material = new THREE.MeshStandardNodeMaterial();
    this.trash.push(digits, material);
    const tint = attribute<'vec3'>('aTint', 'vec3');
    const finish = attribute<'vec3'>('aFinish', 'vec3');
    const give = attribute<'vec4'>('aGive', 'vec4');
    /** x = quanto è premuta, y = numero del posto. */
    const own = attribute<'vec2'>('aOwn', 'vec2');

    // Lo schienale gira sul perno, la seduta scende. Le file guardano tutte il telo, quindi i versi valgono per ogni poltrona.
    const angle = own.x.mul(give.x).mul(-0.2);
    const y = positionGeometry.y.sub(HINGE.y);
    const z = positionGeometry.z.sub(HINGE.z);
    const sink = own.x.mul(give.y);
    const rise = y.mul(cos(angle)).sub(z.mul(sin(angle))).sub(y).sub(sink.mul(0.035));
    const slide = z.sub(y.mul(sin(angle)).add(z.mul(cos(angle)))).sub(sink.mul(0.03));
    material.positionNode = positionLocal.add(vec3(0, rise, slide).mul(UNIT)) as unknown as Vec3Node;

    const cloth = smoothstep(0.78, 0.8, finish.x);
    const wood = step(0.42, finish.x).mul(step(finish.x, 0.52));
    const p = positionGeometry.add(own.y.mul(3.71));
    // Una grana fitta per la stoffa, le venature lunghe per il noce. Poi le macchie larghe: velluto schiacciato da chi ci si è seduto, vene del tronco.
    const grain = mx_noise_float(mix(p.mul(210), p.mul(vec3(150, 5, 150)), wood));
    const broad = mx_noise_float(mix(p.mul(vec3(8, 6, 8)), p.mul(vec3(26, 1.3, 26)), wood));
    const worn = grain.mul(mix(0.16, 0.3, wood)).add(1).mul(broad.mul(cloth.add(wood)).mul(0.34).add(1));
    // In basso, tra una fila e l'altra, la luce non arriva.
    const depth = smoothstep(0, 0.62, positionGeometry.y).mul(0.72).add(0.28);
    material.colorNode = vec4(tint.mul(worn).mul(depth), 1);
    material.roughnessNode = finish.x;
    material.metalnessNode = finish.y;

    // Il telo sta davanti alle file e chi guarda sta dietro: la luce si impiglia nel pelo del velluto e accende solo l'orlo.
    const facing = float(1).sub(dot(normalView, positionViewDirection).abs());
    const halo = rim.mul(facing.pow(2.6)).mul(smoothstep(0.3, -0.35, normalWorld.z)).mul(cloth).mul(tint.mul(2.6).add(0.04));
    // Le luci sopra la platea si alzano una fila dopo l'altra: prendono cuscini, braccioli e bordi degli schienali.
    const row = positionWorld.z.sub(at(29, 0, 0)[2]).div(ROWS * PITCH * UNIT);
    const wave = smoothstep(0, 0.22, this.lit.mul(1.22).sub(row));
    const above = wave.mul(normalWorld.y.mul(0.55).add(0.75).max(0.12));
    const number = Fn(() => {
      const ink = float(0).toVar();
      If(give.z.greaterThanEqual(0), () => {
        const cell = give.z.mul(3).floor().min(2);
        const digit = own.y.add(0.5).div(pow(float(10), float(2).sub(cell))).floor().mod(10);
        const u = fract(give.z.mul(3)).sub(0.5).mul(0.86).add(0.5).add(digit).div(10);
        // Quanti pixel della stampa stanno in un pixel dello schermo: da lontano i numeri diventano un barlume.
        const level = log2(positionView.z.negate().mul(0.9)).clamp(0, 5);
        ink.assign(texture(digits, vec2(u, give.w), level).r);
      });
      return ink;
    });
    const plate = linear('#FFB658').mul(number()).mul(wave.mul(2.4).add(0.3));
    material.emissiveNode = halo.add(tint.mul(above).mul(worn)).add(plate) as unknown as Vec3Node;
    return material;
  }

  /** Il posto sotto quella linea di sguardo, 0 se non ce n'è. `axis`: dove passa l'asse della sala. */
  under({ origin, direction }: THREE.Ray, axis: number): number {
    if (direction.z > -0.0001) return 0;
    for (let row = ROWS - 1; row >= 0; row--) {
      const { floor, z } = this.rows[row]!;
      const t = (z - origin.z) / direction.z;
      if (t < 0) continue;
      const height = (origin.y + direction.y * t - floor) / UNIT;
      if (height < 0.4 || height > 1.13) continue;
      const x = (origin.x + direction.x * t - axis) / UNIT;
      const rank = Math.round((Math.abs(x) - AISLE) / STEP);
      if (rank < 0 || rank >= SIDE || Math.abs(Math.abs(x) - AISLE - rank * STEP) > 0.31) continue;
      return seatNumber(row, rank, x < 0 ? -1 : 1);
    }
    return 0;
  }

  /** Qualcuno ci si butta sopra. */
  press(seat: number): void {
    const trial = this.trials.find((one) => one.seat === seat) ?? this.trials.find((one) => one.seat === 0);
    if (!trial) return;
    trial.seat = seat;
    trial.time = 0;
  }

  /** Vero nel fotogramma in cui uno schienale torna a battere. */
  update(dt: number, isCalm: boolean): boolean {
    let isShut = false;
    for (const trial of this.trials) {
      if (trial.seat === 0) continue;
      trial.time += dt;
      const isDown = trial.time < STAY;
      const before = trial.value;
      if (isCalm) trial.value = isDown ? 1 : 0;
      else {
        const { stiffness, damping } = isDown ? DOWN : SHUT;
        trial.speed += (((isDown ? 1 : 0) - trial.value) * stiffness - trial.speed * damping) * dt;
        trial.value += trial.speed * dt;
      }
      if (!isDown && before > 0 && trial.value <= 0) isShut = true;
      if (!isDown && Math.abs(trial.value) < 0.004 && Math.abs(trial.speed) < 0.05) this.settle(trial);
      else this.write(trial.seat, trial.value);
    }
    return isShut;
  }

  private settle(trial: Trial): void {
    this.write(trial.seat, 0);
    trial.seat = trial.time = trial.value = trial.speed = 0;
  }

  private write(seat: number, value: number): void {
    const { data, index } = this.slots[seat]!;
    data.setX(index, value);
    data.needsUpdate = true;
  }

  reset(): void {
    for (const trial of this.trials) if (trial.seat !== 0) this.settle(trial);
    this.lit.value = 0;
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}
