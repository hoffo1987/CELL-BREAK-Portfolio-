import { attribute, float, hash, instanceIndex, length, mix, positionLocal, positionWorld, sin, smoothstep, uv, varying, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { cylinder, softLathe } from '../../engine/artifacts/kit';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { lightSprite } from './aria';
import { Vec } from './forest';
import { Bench, paintedMaterial } from './materia';
import { POND } from './pianta';

/**
 * Ciò che si vede solo se ci si porta la lanterna: l'argento incastonato nel bordo del tavolo, gli occhi fra gli alberi,
 * una volpe che beve alla sorgente. Conta la distanza vera dalla fiamma, non dove si è spostata la mano.
 */
export interface Dark {
  /** Va col disco. */
  inlay: THREE.Mesh;
  /** Va col borgo. */
  group: THREE.Group;
  dispose(): void;
}

/** Coppie di occhi: posto, e distanza dalla luce a cui si accorgono di lei. */
const EYES: readonly (readonly [x: number, y: number, z: number])[] = [
  [1.42, 0.17, 0.79], [1.57, 0.12, 0.58], [1.46, 0.23, 0.2], [1.27, 0.24, -0.24],
  [-1.6, 0.27, 0.0], [-1.52, 0.09, 0.16], [-1.33, 0.16, -0.32],
];

export function buildDark(time: FloatNode, lit: FloatNode, lampAt: Vec3Node): Dark {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  /** 1 dove la luce arriva. */
  const reach = (at: Vec3Node, full: number, none: number): FloatNode => smoothstep(none, full, length(at.xz.sub(lampAt.xz))).mul(lit) as unknown as FloatNode;

  // ---------------------------------------------------------------- argento nel legno: spento è solo un'incisione
  const silver = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  const shine = varying(reach(positionWorld as unknown as Vec3Node, 0.55, 1.42));
  const glint = sin(positionWorld.x.mul(21).add(positionWorld.z.mul(17)).add(time.mul(1.3))).mul(0.16).add(0.9);
  silver.colorNode = vec4(mix(Vec('#120B07'), Vec('#E9EEF8').mul(1.5).mul(glint), shine), 1);
  silver.opacityNode = mix(float(0.55), float(1), shine) as unknown as FloatNode;
  const inlay = new THREE.Mesh(keep(engraving()), silver);

  // ---------------------------------------------------------------- occhi fra gli alberi
  const eye = keep(lightSprite());
  const spot = attribute<'vec3'>('aSpot', 'vec3');
  const own = hash(instanceIndex.div(2)).mul(6.28);
  const blink = smoothstep(-0.985, -0.95, sin(time.mul(hash(instanceIndex.div(2).add(9)).mul(0.5).add(0.6)).add(own)));
  eye.positionNode = spot as unknown as Vec3Node;
  eye.scaleNode = float(0.058) as unknown as FloatNode;
  const pupil = smoothstep(0.17, 0.11, length(uv().sub(0.5))).add(smoothstep(0.5, 0, length(uv().sub(0.5))).pow(3).mul(0.5));
  eye.colorNode = vec4(Vec('#F4D35A').mul(pupil).mul(varying(reach(positionWorld as unknown as Vec3Node, 0.85, 1.36).mul(blink))).mul(2.2), 1);
  const eyes = new THREE.Sprite(eye);
  const quad = keep(eyes.geometry.clone());
  // Guardano verso la piazza: la coppia è di traverso rispetto al centro.
  quad.setAttribute('aSpot', new THREE.InstancedBufferAttribute(new Float32Array(EYES.flatMap(([x, y, z]) => {
    const r = Math.hypot(x, z);
    return [-1, 1].flatMap((side) => [x + (z / r) * side * 0.023, y, z - (x / r) * side * 0.023]);
  })), 3));
  eyes.geometry = quad;
  eyes.count = EYES.length * 2;
  eyes.frustumCulled = false;

  // ---------------------------------------------------------------- la volpe: compare a macchie, come quando gli occhi si abituano
  const fur = keep(paintedMaterial(float(2) as unknown as FloatNode));
  const near = reach(positionWorld as unknown as Vec3Node, 1.12, 1.3);
  // Il seme di `hash` è un intero senza segno: sotto zero sarebbe lo stesso per tutti, e mezza volpe comparirebbe insieme.
  fur.maskNode = hash(positionLocal.add(1).mul(900).floor().dot(vec3(1, 57, 113))).mul(0.97).add(0.02).lessThan(near.mul(1.15)) as unknown as THREE.Node<'bool'>;
  const fox = new THREE.Mesh(keep(foxShape()), fur);
  // Fra la prima casa e il bordo: è l'unico tratto di riva che da lontano nessuno copre.
  fox.position.set(-1.49, 0, 0.47);
  fox.rotation.y = 0.6;
  group.add(eyes, fox);

  return {
    inlay,
    group,
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}

/** Fasi della luna, stelle, dadi, fiamme: tutto attorno al bordo, fra due filetti. */
function engraving(): THREE.BufferGeometry {
  const bench = new Bench();
  const Y = -0.0345;
  const flat = [-Math.PI / 2, 0, 0] as const;
  for (const r of [1.747, 1.836]) bench.add(new THREE.RingGeometry(r, r + 0.0036, 128, 1), '#FFFFFF', { at: [0, Y, 0], rot: flat });
  const star = (points: number, out: number, inner: number): THREE.BufferGeometry => {
    const shape = new THREE.Shape();
    for (let i = 0; i <= points * 2; i++) {
      const a = (i / (points * 2)) * Math.PI * 2;
      const r = i % 2 ? inner : out;
      if (i === 0) shape.moveTo(Math.sin(a) * r, Math.cos(a) * r);
      else shape.lineTo(Math.sin(a) * r, Math.cos(a) * r);
    }
    return new THREE.ShapeGeometry(shape);
  };
  /** Falce: l'arco esterno fisso, quello interno più o meno curvo. */
  const moon = (bulge: number): THREE.BufferGeometry => {
    const shape = new THREE.Shape();
    const R = 0.027;
    for (let i = 0; i <= 18; i++) {
      const a = -Math.PI / 2 + (i / 18) * Math.PI;
      if (i === 0) shape.moveTo(Math.cos(a) * R, Math.sin(a) * R);
      else shape.lineTo(Math.cos(a) * R, Math.sin(a) * R);
    }
    for (let i = 17; i > 0; i--) {
      const a = -Math.PI / 2 + (i / 18) * Math.PI;
      shape.lineTo(Math.cos(a) * R * bulge, Math.sin(a) * R);
    }
    return new THREE.ShapeGeometry(shape);
  };
  const SLOTS = 48;
  for (let i = 0; i < SLOTS; i++) {
    const angle = (i / SLOTS) * Math.PI * 2;
    if (Math.abs(Math.atan2(Math.sin(angle - POND.turn), Math.cos(angle - POND.turn))) < 0.07) continue;
    bench.at({ at: [Math.sin(angle) * 1.7935, Y, Math.cos(angle) * 1.7935], rot: [0, angle, 0] });
    if (i % 2) {
      bench.add(star(4, 0.013, 0.0045), '#FFFFFF', { rot: flat });
      continue;
    }
    switch ((i / 2) % 8) {
      case 0: bench.add(moon(0.62), '#FFFFFF', { rot: flat }); break;
      case 1: bench.add(moon(0), '#FFFFFF', { rot: flat }); break;
      case 2: bench.add(moon(-0.5), '#FFFFFF', { rot: flat }); break;
      case 3: bench.add(new THREE.CircleGeometry(0.027, 24), '#FFFFFF', { rot: flat }); break;
      case 4: bench.add(moon(-0.5), '#FFFFFF', { rot: [-Math.PI / 2, 0, Math.PI] }); break;
      case 5: bench.add(moon(0), '#FFFFFF', { rot: [-Math.PI / 2, 0, Math.PI] }); break;
      case 6: bench.add(moon(0.62), '#FFFFFF', { rot: [-Math.PI / 2, 0, Math.PI] }); break;
      default:
        // Un dado da venti visto di fronte: esagono e triangolo.
        bench.add(new THREE.RingGeometry(0.0255, 0.029, 6), '#FFFFFF', { rot: [-Math.PI / 2, 0, Math.PI / 6] });
        bench.add(new THREE.RingGeometry(0.0135, 0.0175, 3), '#FFFFFF', { rot: [-Math.PI / 2, 0, Math.PI / 6] });
    }
  }
  return bench.finish();
}

/** Lunga quanto due celle, a muso basso. Guarda verso z. */
function foxShape(): THREE.BufferGeometry {
  const bench = new Bench();
  const COAT = '#C8642C';
  const WHITE = '#EFE2CD';
  const SOCK = '#2C1E19';
  bench.add(new THREE.SphereGeometry(0.03, 12, 9), COAT, { at: [0, 0.062, -0.005], scale: [0.85, 0.9, 1.75] });
  bench.add(new THREE.SphereGeometry(0.024, 10, 7), WHITE, { at: [0, 0.052, 0.034], scale: [0.8, 0.9, 1] });
  bench.add(new THREE.SphereGeometry(0.022, 12, 9), COAT, { at: [0, 0.045, 0.074], scale: [1, 0.88, 1] });
  bench.add(new THREE.ConeGeometry(0.0125, 0.036, 8), WHITE, { at: [0, 0.035, 0.099], rot: [Math.PI / 2 + 0.35, 0, 0] });
  bench.add(new THREE.SphereGeometry(0.0042, 6, 5), SOCK, { at: [0, 0.029, 0.116] });
  for (const side of [-1, 1]) {
    bench.add(new THREE.ConeGeometry(0.0085, 0.024, 5), SOCK, { at: [side * 0.0135, 0.068, 0.068], rot: [-0.25, 0, side * -0.25] });
    bench.add(new THREE.SphereGeometry(0.0035, 6, 5), '#F6E27A', { at: [side * 0.0125, 0.049, 0.0915], kind: 'acceso' });
    bench.add(cylinder(0.006, 0.0045, 0.05, 6, 0), SOCK, { at: [side * 0.014, 0.025, 0.034], rot: [-0.18, 0, 0] });
    bench.add(cylinder(0.0075, 0.0045, 0.055, 6, 0), SOCK, { at: [side * 0.015, 0.027, -0.034], rot: [0.12, 0, 0] });
  }
  bench.add(softLathe([[0, -0.05], [0.012, -0.036], [0.019, 0], [0.015, 0.026], [0.006, 0.044]], 10), COAT, { at: [0.012, 0.05, -0.088], rot: [-1.19, 0, -0.35] });
  bench.add(softLathe([[0, 0], [0.0125, 0.012], [0.0095, 0.026], [0, 0.04]], 10), WHITE, { at: [0.024, 0.062, -0.118], rot: [-1.35, 0, -0.35] });
  return bench.finish();
}
