import * as THREE from 'three/webgpu';
import { softLathe, torus } from '../../engine/artifacts/kit';
import { Bench } from './materia';

/**
 * Una civetta vera, posata sul bordo del tavolo: è lei che dà la misura di tutto il resto.
 * Guarda dove si muove il puntatore. A chiamarla fa un giro sopra il borgo e torna al suo posto.
 */

/** Dove si posa: angolo da chi guarda, raggio e quota del bordo. */
const PERCH = { angle: 1.12, r: 1.8, y: -0.036 } as const;
const FLIGHT = 6.2;
const PLUME = '#8D7455';
const DARK = '#5A4636';
const PALE = '#E6D8BA';

export interface Owl {
  group: THREE.Group;
  /** Dove toccarla, in coordinate mondo. */
  readonly at: THREE.Vector3;
  readonly isFlying: boolean;
  call(): void;
  update(dt: number, now: number, gaze: Readonly<{ x: number; y: number }>, isCalm: boolean): void;
  reset(): void;
  dispose(): void;
}

export function buildOwl(material: THREE.Material, onLand: () => void): Owl {
  const group = new THREE.Group();
  const body = new THREE.Mesh(trunk(), material);
  const head = new THREE.Mesh(face(), material);
  head.position.set(0, 0.285, 0.012);
  const wings = [-1, 1].map((side) => {
    const wing = new THREE.Mesh(wingShape(side), material);
    wing.position.set(side * 0.082, 0.235, -0.005);
    return { wing, side };
  });
  const parts = [body, head, ...wings.map(({ wing }) => wing)];
  for (const mesh of parts) mesh.castShadow = mesh.receiveShadow = true;
  group.add(...parts);

  const at = new THREE.Vector3();
  const next = new THREE.Vector3();
  let flight = -1;
  let calls = 0;
  let turned = 0;
  let nod = 0;
  let spread = 0;

  /** Un giro completo: sale, passa davanti a chi guarda, torna. */
  const route = (t: number, out: THREE.Vector3): THREE.Vector3 => {
    const ease = t * t * (3 - 2 * t);
    const angle = PERCH.angle - ease * Math.PI * 2;
    const away = Math.sin(t * Math.PI);
    const r = PERCH.r + away * 0.95;
    return out.set(Math.sin(angle) * r, PERCH.y + away ** 0.7 * (1.35 + Math.sin(t * Math.PI * 4) * 0.12), Math.cos(angle) * r);
  };

  return {
    group,
    at,
    get isFlying() {
      return flight >= 0;
    },
    call() {
      calls++;
      if (flight < 0) flight = 0;
    },
    update(dt, now, gaze, isCalm) {
      if (flight >= 0 && !isCalm) {
        const before = flight;
        flight += dt / FLIGHT;
        if (flight >= 1) {
          flight = -1;
          nod = 1;
          onLand();
        } else {
          route(flight, group.position);
          route(Math.min(1, flight + 0.012), next);
          const wasTurned = group.rotation.y;
          group.rotation.y = Math.atan2(next.x - group.position.x, next.z - group.position.z);
          const lean = Math.sin(Math.min(1, flight * 7, (1 - flight) * 6) * Math.PI * 0.5);
          let bank = group.rotation.y - wasTurned;
          bank = Math.atan2(Math.sin(bank), Math.cos(bank));
          group.rotation.x = lean * 1.05;
          group.rotation.z = before === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (bank / Math.max(dt, 0.001)) * -0.3)) * lean;
          spread = lean;
        }
      } else {
        flight = -1;
      }
      const isHome = flight < 0;
      if (isHome) {
        group.position.set(Math.sin(PERCH.angle) * PERCH.r, PERCH.y, Math.cos(PERCH.angle) * PERCH.r);
        // Il corpo resta voltato verso il borgo, un po' di lato.
        group.rotation.set(0, -0.35, 0);
        spread *= Math.exp(-dt * 9);
        nod = Math.max(0, nod - dt * 1.6);
      }
      // A scatti, come fanno loro: la testa si muove solo quando il bersaglio è lontano abbastanza.
      const wanted = isCalm ? (calls % 2 ? 1.25 : 0.1) : isHome ? Math.max(-1.35, Math.min(1.35, 0.1 + gaze.x * 1.5)) : 0;
      if (Math.abs(wanted - turned) > 0.16 || !isHome) turned = wanted;
      const follow = isCalm ? 1 : 1 - Math.exp(-dt * 16);
      const spin = isCalm ? 0 : nod * nod * (3 - 2 * nod) * Math.PI * 2 * (calls % 2 ? 1 : -1);
      head.rotation.y += (turned + spin - head.rotation.y) * (nod > 0 ? 1 : follow);
      head.rotation.x += ((isHome ? -gaze.y * 0.35 : -0.95 * spread) - head.rotation.x) * follow;
      head.rotation.z = isCalm || !isHome ? 0 : Math.sin(now * 0.37) ** 3 * 0.28;
      body.scale.y = isCalm ? 1 : 1 + Math.sin(now * 1.7) * 0.008;
      // Quattro battute e una planata.
      const beat = isHome ? 0 : Math.sin(flight * FLIGHT * 15) * (Math.sin(flight * FLIGHT * 2.1) > -0.25 ? 1 : 0.15);
      for (const { wing, side } of wings) {
        wing.scale.set(0.34 + spread * 0.96, 1, 1);
        wing.rotation.set(-1.32 * (1 - spread) + spread * -1.05, 0, side * ((1 - spread) * -1.42 + spread * (0.1 + beat * 0.75)));
      }
      group.updateMatrixWorld();
      at.setFromMatrixPosition(group.matrixWorld);
      at.y += 0.2;
    },
    reset() {
      flight = -1;
      nod = spread = 0;
    },
    dispose() {
      for (const mesh of parts) mesh.geometry.dispose();
    },
  };
}

function trunk(): THREE.BufferGeometry {
  const bench = new Bench();
  bench.add(softLathe([[0, 0.02], [0.05, 0.025], [0.083, 0.07], [0.096, 0.13], [0.09, 0.19], [0.07, 0.24], [0.04, 0.265], [0, 0.27]], 20), PLUME, { scale: [1, 1, 0.92] });
  // Il petto chiaro, a file di penne.
  for (let row = 0; row < 5; row++) {
    const y = 0.075 + row * 0.034;
    const wide = [3, 4, 4, 4, 3][row]!;
    for (let i = 0; i < wide; i++) {
      const a = (i - (wide - 1) / 2) * 0.36;
      const r = 0.088 - Math.abs(row - 2) * 0.006;
      bench.add(new THREE.OctahedronGeometry(0.021, 0), (row + i) % 2 ? PALE : '#A8967B', {
        at: [Math.sin(a) * r, y, Math.cos(a) * r * 0.92],
        rot: [-0.35, a, 0],
        scale: [0.86, 1.15, 0.36],
      });
    }
  }
  bench.add(new THREE.ConeGeometry(0.05, 0.13, 7), DARK, { at: [0, 0.03, -0.085], rot: [-2.45, 0, 0], scale: [1, 1, 0.35] });
  for (const side of [-1, 1]) {
    for (let i = -1; i <= 1; i++) bench.add(new THREE.ConeGeometry(0.0085, 0.05, 6), '#C99A4B', { at: [side * 0.036 + i * 0.013, 0.012, 0.05], rot: [1.75, i * 0.3, 0] });
    bench.add(softLathe([[0.012, 0], [0.018, 0.03], [0.024, 0.05]], 8), PALE, { at: [side * 0.036, 0.005, 0.02] });
  }
  return bench.finish();
}

function face(): THREE.BufferGeometry {
  const bench = new Bench();
  bench.add(new THREE.SphereGeometry(0.076, 20, 14), PLUME, { scale: [1.1, 0.88, 0.95] });
  for (const side of [-1, 1]) {
    bench.add(new THREE.SphereGeometry(0.042, 16, 8), PALE, { at: [side * 0.032, -0.004, 0.05], rot: [0, side * 0.32, 0], scale: [1, 1.06, 0.38] });
    bench.add(torus(0.021, 0.0045, Math.PI * 2, 18), DARK, { at: [side * 0.034, 0.003, 0.066], rot: [0, side * 0.32, 0] });
    bench.add(new THREE.SphereGeometry(0.0195, 14, 10), '#F2A93B', { at: [side * 0.034, 0.003, 0.062], kind: 'acceso' });
    bench.add(new THREE.SphereGeometry(0.0105, 10, 8), '#0B0908', { at: [side * 0.036, 0.003, 0.0745], kind: 'lucido' });
    bench.add(new THREE.ConeGeometry(0.017, 0.048, 5), DARK, { at: [side * 0.05, 0.066, 0.012], rot: [0, 0, side * -0.42] });
    // Le sopracciglia le danno l'aria severa.
    bench.add(new THREE.OctahedronGeometry(0.022, 0), DARK, { at: [side * 0.032, 0.034, 0.062], rot: [0.3, 0, side * 0.42], scale: [1.25, 0.32, 0.5] });
  }
  bench.add(new THREE.ConeGeometry(0.0115, 0.034, 6), '#3A3530', { at: [0, -0.014, 0.082], rot: [2.75, 0, 0], kind: 'lucido' });
  return bench.finish();
}

/** Aperta lungo x, dalla spalla in fuori: quattro file di penne. */
function wingShape(side: number): THREE.BufferGeometry {
  const bench = new Bench();
  bench.add(new THREE.SphereGeometry(0.05, 10, 7), PLUME, { at: [side * 0.055, 0, 0], scale: [1.5, 0.26, 0.85] });
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const long = 0.13 + Math.sin(t * Math.PI * 0.75) * 0.05;
    bench.add(new THREE.OctahedronGeometry(0.5, 0), i % 3 === 1 ? PALE : i % 2 ? DARK : PLUME, {
      at: [side * (0.045 + t * 0.19), -0.002 - t * 0.004, -0.045 - long * 0.36 + t * 0.045],
      rot: [0, side * -(0.08 + t * 0.62), 0],
      scale: [0.036, 0.007, long],
    });
  }
  return bench.finish();
}
