import {
  attribute, cos, dot, float, fwidth, hash, mix, mx_noise_float, normalView, normalWorld, positionLocal, positionViewDirection, screenCoordinate,
  sin, smoothstep, step, uniform, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { cylinder, softLathe, torus, tube } from '../../engine/artifacts/kit';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { HALL_FLOOR, UNIT } from './hall';
import { seatAt, seatNumber } from './seats';
import { Bench, BRASS, type Finish, INK } from './workshop';

/**
 * Gli altri. Si gioca da 2 a 8: mentre si legge, sette amici vengono a sedersi uno alla volta, e l'ottavo sei tu.
 * Si vedono sempre di spalle, contro il telo. Misure in metri, origine a terra sotto il sedile, faccia verso il telo.
 */

const SKIN: readonly Finish[] = [
  { tint: [0.3, 0.16, 0.1], roughness: 0.6 },
  { tint: [0.46, 0.27, 0.18], roughness: 0.6 },
  { tint: [0.12, 0.06, 0.036], roughness: 0.58 },
];
/**
 * Il terzo canale della finitura qui parla di capelli: 1 = lisci, 2 = ricci, 0 = tutto il resto. I decimali dicono quanto è rado un guscio:
 * sopra la massa piena ce ne sono altri, sempre più larghi e bucati, così contro il telo il contorno non è mai una palla liscia.
 */
const CURLY = 1;
const HAIR: readonly Finish[] = [
  { tint: [0.022, 0.014, 0.01], roughness: 0.62, glow: 1 },
  { tint: [0.085, 0.034, 0.014], roughness: 0.56, glow: 1 },
  { tint: [0.27, 0.15, 0.06], roughness: 0.6, glow: 1 },
  { tint: [0.17, 0.034, 0.014], roughness: 0.56, glow: 1 },
];
const wool = (r: number, g: number, b: number): Finish => ({ tint: [r, g, b], roughness: 0.94 });

type Look = 'corti' | 'coda' | 'chignon' | 'berretto' | 'ricci' | 'cuffie' | 'lunghi' | 'cappellino';

interface Friend {
  look: Look;
  skin: number;
  hair: number;
  cloth: Finish;
  /** Quanto è alto da seduto rispetto agli altri, e quanto è largo di spalle. */
  height: number;
  build: number;
  /** Fila, posto dal corridoio, lato. Senza, siede sul bordo della pedana. */
  seat?: readonly [row: number, rank: number, side: -1 | 1];
}

/**
 * In ordine di arrivo. I posti sono scelti dalle due pose da cui si vedono: di spalle dietro all'ultima fila, contro i titoli di coda,
 * e dal leggio. L'ultimo non va in platea: aspetta il suo turno accanto al microfono.
 */
const FRIENDS: readonly Friend[] = [
  { look: 'coda', skin: 1, hair: 1, cloth: wool(0.24, 0.055, 0.026), height: 0.97, build: 0.92, seat: [5, 1, 1] },
  { look: 'berretto', skin: 0, hair: 0, cloth: wool(0.03, 0.1, 0.11), height: 1.04, build: 1.08, seat: [4, 1, 1] },
  { look: 'ricci', skin: 2, hair: 0, cloth: wool(0.32, 0.18, 0.05), height: 1, build: 0.98, seat: [5, 2, 1] },
  { look: 'chignon', skin: 0, hair: 3, cloth: wool(0.11, 0.12, 0.13), height: 0.95, build: 0.9, seat: [3, 0, 1] },
  { look: 'cappellino', skin: 1, hair: 2, cloth: wool(0.05, 0.075, 0.13), height: 1.02, build: 1.04, seat: [5, 4, 1] },
  { look: 'lunghi', skin: 2, hair: 0, cloth: wool(0.3, 0.25, 0.17), height: 0.98, build: 0.92, seat: [3, 1, 1] },
  { look: 'corti', skin: 1, hair: 1, cloth: wool(0.16, 0.05, 0.03), height: 1.02, build: 1.04 },
];
/** Chi sta al leggio quando la camera gli arriva alle spalle: ha le cuffie, come nel gioco. */
const READER: Friend = { look: 'cuffie', skin: 0, hair: 1, cloth: wool(0.05, 0.09, 0.095), height: 1, build: 1, seat: [0, 0, 1] };

/** Sul bordo della pedana, tra il microfono e la scheda: il bacino è all'altezza delle assi, le gambe penzolano di là. */
const EDGE = [1.72, HALL_FLOOR - 0.45 * UNIT, -2.3] as const;

/** Centro della testa, da seduti. */
export const HEAD = { y: 1.21, z: -0.03 };

/** Una testa di ricci: tanti grumi tondi uno accanto all'altro, così contro il telo il contorno è mosso e non è una palla. */
function curls(radius: number, detail: number): THREE.BufferGeometry {
  const MANY = 130;
  const geometry = new THREE.SphereGeometry(1, detail, Math.round(detail * 0.7));
  const position = geometry.getAttribute('position');
  const point = new THREE.Vector3();
  const lumps = Array.from({ length: MANY }, (_, i) => {
    const spot = new THREE.Vector3().setFromSphericalCoords(1, Math.acos(1 - (2 * i + 1) / MANY), i * 2.39996 + Math.sin(i * 12.9) * 0.16);
    return { spot, size: 0.75 + 0.25 * Math.sin(i * 7.7) };
  });
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    let rise = 0;
    for (const { spot, size } of lumps) rise = Math.max(rise, size * Math.sqrt(Math.max(0, 1 - point.distanceToSquared(spot) * 24)));
    point.multiplyScalar(radius * (0.92 + rise * 0.17));
    position.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function sculpt({ look, skin, hair, cloth, height, build }: Friend): THREE.BufferGeometry {
  const body = new Bench();
  const flesh = SKIN[skin]!;
  const locks = HAIR[hair]!;
  const ball = (r: number, detail = 20): THREE.BufferGeometry => new THREE.SphereGeometry(r, detail, Math.round(detail * 0.7));

  // Busto: spalle che scendono dal collo, schiena appena curva.
  const torso = softLathe([[0, 0.44], [0.17, 0.45], [0.178, 0.6], [0.192, 0.76], [0.2, 0.87], [0.176, 0.945], [0.116, 0.99], [0.07, 1.015], [0.062, 1.05]], 30);
  body.add(torso, cloth, { scale: [1.06 * build, 1, 0.6] });
  for (const side of [-1, 1]) {
    body.add(ball(0.078), cloth, { at: [side * 0.182 * build, 0.9, 0], scale: [1, 1.02, 0.94] });
    const out = side * build;
    body.add(tube([[out * 0.21, 0.9, 0], [out * 0.262, 0.74, -0.03], [out * 0.27, 0.63, -0.14], [out * 0.255, 0.65, -0.32]], 0.05, 16, 10), cloth);
    body.add(ball(0.044, 12), flesh, { at: [side * 0.25 * build, 0.66, -0.35] });
  }
  body.add(tube([[-0.075, 1.0, 0.035], [0, 1.012, 0.07], [0.075, 1.0, 0.035]], 0.021, 14, 8), cloth);
  body.add(cylinder(0.052, 0.058, 0.13, 20, 0), flesh, { at: [0, 1.06, -0.004] });

  // Testa: cranio, mascella, orecchie.
  const { y, z } = HEAD;
  body.add(ball(0.1), flesh, { at: [0, y, z], scale: [0.79, 1.1, 0.96] });
  body.add(ball(0.07), flesh, { at: [0, y - 0.062, z - 0.022], scale: [0.86, 0.92, 0.98] });
  for (const side of [-1, 1]) body.add(ball(0.026, 10), flesh, { at: [side * 0.081, y - 0.012, z + 0.004], scale: [0.4, 1, 0.72] });

  const cap = (grow = 1): void => {
    for (const [size, sparse] of [[1, 0], [1.03, 0.4], [1.065, 0.8]] as const) {
      const k = grow * size;
      body.add(ball(0.104, 24), { ...locks, glow: 1 + sparse }, { at: [0, y + 0.02, z + 0.016], scale: [0.85 * k, 1.04 * k, 0.97 * k] });
    }
  };
  if (look === 'corti') {
    cap(1.02);
    body.add(ball(0.07, 14), locks, { at: [0, y - 0.052, z + 0.044], scale: [0.98, 0.72, 0.62] });
  } else if (look === 'coda') {
    cap();
    body.add(ball(0.03, 12), { ...cloth, tint: [0.4, 0.09, 0.03] }, { at: [0, y + 0.05, z + 0.122], scale: [1, 1, 0.7] });
    const tail = tube([[0, y + 0.05, z + 0.12], [0.012, y + 0.03, z + 0.18], [0.02, y - 0.07, z + 0.19], [0.006, y - 0.17, z + 0.15]], 0.03, 18, 10);
    body.add(tail, locks, { scale: [1.15, 1, 1] });
  } else if (look === 'chignon') {
    cap();
    body.add(ball(0.05, 18), locks, { at: [0, y + 0.13, z + 0.05], scale: [1.08, 0.92, 1] });
    for (const side of [-1, 1]) body.add(torus(0.017, 0.0032, Math.PI * 2, 18), BRASS, { at: [side * 0.086, y - 0.058, z], turn: [0, Math.PI / 2, 0] });
  } else if (look === 'berretto') {
    const knit: Finish = wool(0.34, 0.16, 0.035);
    // Risvolto a coste e pompon: contro il telo si deve capire che è lana, non un casco.
    for (let i = 0; i < 30; i++) {
      const [c, s] = [Math.cos((i / 30) * Math.PI * 2), Math.sin((i / 30) * Math.PI * 2)];
      const rib = tube([[c * 0.1, 0, s * 0.112], [c * 0.106, 0.018, s * 0.118], [c * 0.1, 0.04, s * 0.112]], 0.0085, 4, 5);
      body.add(rib, knit, { at: [0, y + 0.006, z + 0.012], turn: [0.16, 0, 0], scale: [0.9, 1, 1] });
    }
    for (let i = 0; i < 22; i++) {
      const v = 1 - (i + 0.5) / 11;
      const r = Math.sqrt(1 - v * v);
      body.add(ball(0.017, 7), wool(0.5, 0.38, 0.22), { at: [Math.cos(i * 2.4) * r * 0.022, y + 0.172 + v * 0.022, z + 0.038 + Math.sin(i * 2.4) * r * 0.022] });
    }
    const crown = softLathe([[0.094, -0.01], [0.103, 0.004], [0.104, 0.03], [0.1, 0.04], [0.099, 0.075], [0.08, 0.115], [0.044, 0.138], [0, 0.146]], 28);
    body.add(crown, knit, { at: [0, y + 0.012, z + 0.012], turn: [0.16, 0, 0], scale: [0.88, 1, 1] });
    body.add(ball(0.082, 16), locks, { at: [0, y - 0.016, z + 0.03], scale: [0.96, 0.8, 0.86] });
  } else if (look === 'ricci') {
    for (const [size, detail, sparse] of [[0.126, 64, 0], [0.13, 40, 0.45], [0.134, 40, 0.85]] as const) {
      body.add(curls(size, detail), { ...locks, glow: 1 + CURLY + sparse }, { at: [0, y + 0.036, z + 0.018], scale: [1, 0.96, 0.98] });
    }
  } else if (look === 'cuffie') {
    cap(1.01);
    body.add(ball(0.07, 14), locks, { at: [0, y - 0.05, z + 0.044], scale: [0.98, 0.7, 0.62] });
    body.add(torus(0.106, 0.011, Math.PI, 30), INK, { at: [0, y + 0.022, z + 0.004], scale: [0.94, 1.02, 1.9] });
    for (const side of [-1, 1]) {
      body.add(cylinder(0.042, 0.042, 0.034, 26, 0.008), INK, { at: [side * 0.1, y - 0.008, z + 0.002], turn: [0, 0, Math.PI / 2], scale: [1, 1, 1] });
      body.add(cylinder(0.026, 0.026, 0.006, 20, 0.002), BRASS, { at: [side * 0.119, y - 0.008, z + 0.002], turn: [0, 0, Math.PI / 2] });
    }
  } else if (look === 'lunghi') {
    cap(1.03);
    const fall = softLathe([[0.062, -0.3], [0.092, -0.27], [0.104, -0.18], [0.1, -0.08], [0.092, 0.02]], 26);
    body.add(fall, locks, { at: [0, y + 0.012, z + 0.024], scale: [0.94, 1, 0.66] });
  } else {
    const twill: Finish = wool(0.035, 0.085, 0.09);
    body.add(ball(0.09, 18), locks, { at: [0, y - 0.004, z + 0.026], scale: [0.92, 0.86, 0.9] });
    body.add(softLathe([[0.098, 0], [0.1, 0.03], [0.09, 0.075], [0.056, 0.102], [0, 0.11]], 28), twill, { at: [0, y + 0.026, z + 0.012], scale: [0.88, 1, 1] });
    // Visiera girata indietro, come chi vuole vedere bene lo schermo.
    const visor = softLathe([[0, 0], [0.074, 0.004], [0.076, 0], [0.074, -0.004], [0, -0.004]], 24);
    body.add(visor, twill, { at: [0, y + 0.03, z + 0.102], scale: [0.92, 1, 0.86], turn: [0.26, 0, 0] });
    body.add(ball(0.009, 8), twill, { at: [0, y + 0.138, z + 0.012] });
  }
  return body.build().scale(1, height, 1);
}

/** Quanto ci mette ognuno a sedersi, da in piedi. */
const SIT = { stiffness: 46, damping: 9.5 };
/** Chi si abbassa per far vedere lo schermo ci resta tanto così, poi torna su. In secondi, e in metri. */
const DUCK = { seconds: 2.6, depth: 0.3 };

interface Guest {
  mesh: THREE.Mesh;
  /** Il numero della sua poltrona, 0 se siede altrove. */
  seat: number;
  /** Quota a cui sta seduto. */
  floor: number;
  /** 0 = in piedi accanto alla poltrona, 1 = seduto. */
  sit: number;
  speed: number;
  phase: number;
  /** Quanto si è abbassato adesso, e per quanto ci resta ancora. */
  duck: number;
  duckFor: number;
}

export class People {
  /** Chi sta in platea si sposta con la sala, chi sta sulla pedana resta con il leggio. */
  readonly hall = new THREE.Group();
  readonly stage = new THREE.Group();
  /** Chi legge al leggio: lo sposta la scena. */
  readonly reader: THREE.Mesh;
  /** Luce del telo che orla le sagome. */
  readonly rim = uniform(new THREE.Color());
  private readonly guests: Guest[];
  private readonly trash: { dispose(): void }[] = [];
  /** Dove guardano tutti: a sinistra o a destra, seguendo l'ombra della mano. */
  private gaze = 0;
  private readonly head = new THREE.Sphere(new THREE.Vector3(), 0.15 * UNIT);

  constructor() {
    const material = this.cloth();
    this.trash.push(material);
    const make = (friend: Friend): THREE.Mesh => {
      const geometry = sculpt(friend);
      this.trash.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.setScalar(UNIT);
      mesh.userData = { presence: 1, look: 0, lean: 0 };
      return mesh;
    };
    this.guests = FRIENDS.map((friend, i) => {
      const mesh = make(friend);
      const [x, y, z] = friend.seat ? seatAt(...friend.seat) : EDGE;
      mesh.position.set(x, y, z);
      (friend.seat ? this.hall : this.stage).add(mesh);
      return { mesh, seat: friend.seat ? seatNumber(...friend.seat) : 0, floor: y, sit: 0, speed: 0, phase: i * 2.4, duck: 0, duckFor: 0 };
    });
    this.reader = make(READER);
    this.stage.add(this.reader);
  }

  /** Stoffa, pelle e capelli insieme. La testa si gira da sola: dal collo in su i vertici ruotano. */
  private cloth(): THREE.MeshStandardNodeMaterial {
    const own = (name: string): FloatNode => uniform(0).onObjectUpdate(({ object }) => (object?.userData[name] as number) ?? 0) as unknown as FloatNode;
    const material = new THREE.MeshStandardNodeMaterial();
    const tint = attribute<'vec3'>('aTint', 'vec3');
    const finish = attribute<'vec3'>('aFinish', 'vec3');
    const p = positionLocal;
    const neck = smoothstep(1.02, 1.12, p.y);
    const turn = own('look').mul(neck);
    const pivot = p.z.sub(HEAD.z);
    const turned = vec3(p.x.mul(cos(turn)).add(pivot.mul(sin(turn))), p.y, pivot.mul(cos(turn)).sub(p.x.mul(sin(turn))).add(HEAD.z));
    // Il busto pende un po' da un lato, facendo perno sul sedile.
    material.positionNode = vec3(turned.x.add(own('lean').mul(p.y.sub(0.45).max(0))), turned.y, turned.z) as unknown as Vec3Node;
    const isHair = step(0.5, finish.z);
    const isCurly = step(CURLY + 0.9, finish.z);
    /** Quanto è rado questo guscio di capelli, 0 = massa piena. */
    const sparse = finish.z.sub(finish.z.add(0.001).floor()).max(0);
    // Ciocche che scendono, oppure riccioli grandi quanto un'unghia.
    const lock = mx_noise_float(p.mul(mix(vec3(240, 16, 240), vec3(98), isCurly)));
    const row = p.y.mul(880);
    // Le maglie della lana si vedono solo da vicino: da lontano farebbero righe.
    const knit = sin(row.add(mx_noise_float(p.mul(150)).mul(1.6))).mul(smoothstep(2.4, 0.9, fwidth(row))).mul(step(0.9, finish.x));
    const depth = mix(1, mix(0.5, 1.25, sparse), isCurly);
    material.colorNode = vec4(tint.mul(mix(knit.mul(0.24).add(1), lock.mul(0.62).add(1).mul(depth), isHair)), 1);
    material.roughnessNode = finish.x;
    material.metalnessNode = finish.y;
    // Il telo sta davanti a loro e la camera dietro: la luce passa di striscio e disegna solo l'orlo.
    const facing = float(1).sub(dot(normalView, positionViewDirection).abs());
    material.emissiveNode = this.rim.mul(facing.pow(2.6)).mul(smoothstep(0.35, -0.25, normalWorld.z)).mul(tint.mul(1.6).add(0.14)) as unknown as Vec3Node;
    // Entrano dal buio: per un attimo sono una grana di punti.
    const grain = hash(screenCoordinate.x.floor().add(screenCoordinate.y.floor().mul(1973)));
    const tuft = step(mix(-0.12, 0.42, sparse), lock).max(step(sparse, 0.01));
    material.maskNode = step(grain, own('presence')).mul(tuft).greaterThan(0.5) as unknown as THREE.Node<'bool'>;
    return material;
  }

  /** In verticale il quadro è stretto: chi aspetta sul bordo si fa più in là, se no copre il braccio del microfono. */
  layout(aspect: number): void {
    const { mesh } = this.guests[FRIENDS.length - 1]!;
    mesh.position.x = EDGE[0] + (aspect < 1 ? 0.2 : 0);
  }

  /** Quella poltrona è già occupata? */
  isTaken(seat: number): boolean {
    for (const guest of this.guests) if (guest.seat === seat && guest.mesh.visible) return true;
    return false;
  }

  /** C'è una testa davanti? Quella già abbassata non conta. */
  isBlocking(ray: THREE.Ray): boolean {
    return this.blocking(ray) !== undefined;
  }

  /** Chi copre lo schermo in quel punto si fa piccolo sulla poltrona. */
  ask(ray: THREE.Ray): boolean {
    const guest = this.blocking(ray);
    if (guest) guest.duckFor = DUCK.seconds;
    return guest !== undefined;
  }

  /** La testa più vicina su quella linea di sguardo. */
  private blocking(ray: THREE.Ray): Guest | undefined {
    let nearest: Guest | undefined;
    for (const guest of this.guests) {
      const { mesh, sit, duckFor } = guest;
      if (!mesh.visible || sit < 0.8 || duckFor > 0) continue;
      mesh.getWorldPosition(this.head.center);
      this.head.center.y += (HEAD.y + 0.02) * UNIT;
      if (ray.intersectsSphere(this.head) && (!nearest || mesh.position.z > nearest.mesh.position.z)) nearest = guest;
    }
    return nearest;
  }

  /**
   * `seated` 0-1: quanta parte della compagnia dev'essere già qui. `look` -1..1 = da che parte sta l'ombra sul telo.
   * A postazione smontata chi sta sulla pedana si alza: lì davanti ci sono i pezzi da guardare.
   */
  update(dt: number, time: number, seated: number, look: number, isCalm: boolean, isApart: boolean): void {
    this.gaze += (look - this.gaze) * Math.min(1, dt * 2.6);
    for (let i = 0; i < this.guests.length; i++) {
      const guest = this.guests[i]!;
      const { mesh, floor, phase } = guest;
      const goal = seated * FRIENDS.length > i + 0.35 && (FRIENDS[i]!.seat || !isApart) ? 1 : 0;
      if (isCalm) guest.sit = goal;
      else {
        guest.speed += ((goal - guest.sit) * SIT.stiffness - guest.speed * SIT.damping) * dt;
        guest.sit += guest.speed * dt;
      }
      const { sit } = guest;
      const presence = Math.min(1, Math.max(0, sit * 3));
      mesh.visible = presence > 0.01;
      if (!mesh.visible) continue;
      mesh.userData.presence = presence > 0.98 ? 2 : presence;
      guest.duckFor = Math.max(0, guest.duckFor - dt);
      const low = guest.duckFor > 0 ? 1 : 0;
      guest.duck += (low - guest.duck) * (isCalm ? 1 : Math.min(1, dt * (low ? 9 : 3.2)));
      // In piedi è più su, poi si siede.
      const up = 1 - sit;
      mesh.position.y = floor + up * 0.95 - guest.duck * DUCK.depth * UNIT;
      const slow = isCalm ? 0 : time;
      // Ogni tanto uno si volta verso il vicino.
      const aside = Math.max(0, Math.sin(slow * 0.17 + phase * 1.7)) ** 8 * (i % 2 ? 0.5 : -0.5);
      mesh.userData.look = this.gaze * (0.34 - (i % 3) * 0.05) + Math.sin(slow * 0.31 + phase) * 0.09 + aside;
      mesh.userData.lean = Math.sin(slow * 0.23 + phase * 2) * 0.035 + guest.duck * (i % 2 ? 0.16 : -0.16);
    }
  }

  reset(): void {
    for (const guest of this.guests) {
      guest.sit = guest.speed = guest.duck = guest.duckFor = 0;
      guest.mesh.visible = false;
    }
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}
