import * as THREE from 'three/webgpu';
import { exp, length, max, min, mix, positionLocal, smoothstep, step, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { box, cylinder, extrude } from '../../engine/artifacts/kit';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { arrow, ICON, tray } from './icona';
import { col, ink, light, type Lume, MINT, slab } from './luce';
import { Pezzo } from './officina';
import type { Scritte } from './scritte';

/**
 * Il visore del montatore: la pellicola passa in un cancelletto, la luce del banco la attraversa e il fotogramma si vede grande
 * su un vetro opalino. Il disegno cambia di scatto, come al cinema. Finché non serve sta ripiegato sul banco.
 */

/** Finestra del cancelletto, lato dell'immagine, misure del vetro. */
const GATE = 0.62;
const IMAGE = 1.62;
const GLASS = { w: 1.96, h: 2.12 };
/** La cerniera: dove sta, quanto è sotto il centro del vetro, e quanto pende il vetro in piedi e ripiegato all'indietro. */
const HINGE = { y: 0.318, z: -0.9, arm: 0.9, up: -0.2, down: -1.7 };

export function createVisore(lume: Lume, metal: THREE.Material, words: Scritte, frames: number) {
  const group = new THREE.Group();
  /** Il fotogramma nel cancelletto, quanto è accesa la proiezione, e se il video è finito. */
  const frame = uniform(0);
  const lamp = uniform(0);
  /** Quale versione del video si guarda, dalla più rada (0) a quella buona (2). */
  const version = uniform(2);
  const ended = uniform(0);
  /** Quanto il vetro è in piedi: la figura si accende intanto che si alza. */
  const shown = uniform(0);

  const face = new THREE.MeshBasicNodeMaterial();
  {
    const p = uv().sub(0.5).mul(vec2(GLASS.w, -GLASS.h)).toVar() as unknown as Vec2Node;
    const q = p.sub(vec2(0, -0.1)).toVar() as unknown as Vec2Node;
    const field = lume.inside(slab(q, IMAGE, IMAGE, 0.09)).toVar();
    const at = q.div(IMAGE / ICON).add(ICON / 2).toVar() as unknown as Vec2Node;
    const fall = frame.div(frames - 1).oneMinus().mul(26);
    const shape = min(arrow(vec2(at.x, at.y.add(fall)) as unknown as Vec2Node), tray(at)).mul(IMAGE / ICON) as unknown as FloatNode;
    const mint = lume.inside(shape).toVar();
    // La lampada è più forte in mezzo, e attorno alle forme chiare la luce sborda un poco nell'opalino.
    const spot = smoothstep(1.35, 0.2, length(q)).mul(0.4).add(0.72);
    const bloom = exp(max(shape, 0).mul(-9)).mul(0.3);
    const lit = mix(col('#1F5068').add(col(MINT).mul(bloom)), mix(col(MINT), vec3(1), 0.28).mul(1.12), mint).mul(spot);
    const opal = col('#F4F9FA').mul(lume.dusk);
    // Le versioni leggere sono fatte di pochi punti: qui, ingrandite, si vede perché si scartano.
    const rough = (pitch: number): Vec3Node => {
      const shade = lume.halftone(p, pitch, 0.785, mint.oneMinus().mul(0.72) as unknown as FloatNode);
      const tint = lume.halftone(p, pitch, 0.3, mint.mul(0.8) as unknown as FloatNode);
      return ink(shade).mul(mix(vec3(1), col(MINT), tint)) as unknown as Vec3Node;
    };
    const day = opal.mul(mix(mix(rough(0.19), rough(0.095), step(0.5, version)), mix(col('#6E95A5'), mix(col(MINT), vec3(1), 0.3), mint), step(1.5, version)));
    const picture = mix(day, lit, lamp);
    const label = words.write('mp4', p.sub(vec2(-0.6, 0.88)) as unknown as Vec2Node, 0.17).mul(ended);
    const hem = lume.line(slab(q, IMAGE + 0.07, IMAGE + 0.07, 0.11), 0.004).mul(0.4);
    const blank = opal.mul(ink(max(label, hem) as unknown as FloatNode)).add(col(MINT).mul(label.add(hem.mul(0.6))).mul(lume.dark));
    face.colorNode = vec4(mix(blank, picture, field.mul(shown)) as unknown as Vec3Node, 1);
  }
  const hinge = new THREE.Group();
  hinge.position.set(0, HINGE.y, HINGE.z);
  const stand = new THREE.Group();
  stand.position.y = HINGE.arm;
  hinge.add(stand);
  const plane = new THREE.PlaneGeometry(GLASS.w, GLASS.h);
  const screen = new THREE.Mesh(plane, face);
  screen.position.z = 0.032;
  const casing = new Pezzo();
  casing.add(box(GLASS.w + 0.1, GLASS.h + 0.1, 0.06, 0.02), '#2A5F78');
  for (const x of [-1, 1]) casing.add(cylinder(0.05, 0.05, 0.2, 18, 0.012), '#9DBBC7', [x * (GLASS.w / 2 + 0.06), -HINGE.arm, 0], [0, 0, Math.PI / 2]);
  const casingGeometry = casing.build();
  stand.add(new THREE.Mesh(casingGeometry, metal), screen);

  // Il cancelletto: una piastra col foro, a cavallo della pellicola, e i due bracci che reggono il vetro.
  const plate = new Pezzo();
  const rect = (w: number, h: number): [number, number][] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  plate.add(extrude(rect(0.98, 1.24), 0.05, 0.012, [rect(GATE, GATE).reverse()]), '#2A5F78', [0, 0.1, 0], [-Math.PI / 2, 0, 0]);
  for (const x of [-0.42, 0.42]) for (const z of [-0.55, 0.55]) plate.add(cylinder(0.035, 0.035, 0.03, 14, 0.008), '#C5D8DF', [x, 0.135, z]);
  for (const x of [-1, 1]) {
    plate.add(box(0.07, 0.08, 0.72, 0.02), '#2A5F78', [x * (GLASS.w / 2 + 0.06), 0.05, HINGE.z + 0.16]);
    plate.add(box(0.07, 0.36, 0.08, 0.02), '#2A5F78', [x * (GLASS.w / 2 + 0.06), 0.19, HINGE.z + 0.02]);
  }
  const plateGeometry = plate.build();
  group.add(hinge, new THREE.Mesh(plateGeometry, metal));

  // Il fascio, dalla pellicola al vetro: si vede solo quando il banco si abbassa.
  const beamMaterial = light(new THREE.MeshBasicNodeMaterial());
  const fade = mix(0.16, 0.02, smoothstep(0, 1.6, positionLocal.y));
  beamMaterial.colorNode = vec4(col(MINT).mul(lamp).mul(lume.level.oneMinus().clamp(0, 1)).mul(fade).mul(step(0.02, lamp)) as unknown as Vec3Node, 1);
  const c = Math.cos(HINGE.up);
  const s = Math.sin(HINGE.up);
  const low = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.Vector3((x! * GATE) / 2, 0.13, (z! * GATE) / 2));
  // L'alto dell'immagine viene dal lato di dietro del fotogramma.
  const high = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => {
    const up = (y! * IMAGE) / 2 + 0.1 + HINGE.arm;
    return new THREE.Vector3((x! * IMAGE) / 2, HINGE.y + up * c, HINGE.z + 0.04 + up * s);
  });
  const corners: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    corners.push(low[i]!, low[j]!, high[j]!, low[i]!, high[j]!, high[i]!);
  }
  const beamGeometry = new THREE.BufferGeometry().setFromPoints(corners);
  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  beam.renderOrder = 70;
  group.add(beam);

  const rise = new Spring({ stiffness: 110, damping: 15 });

  return {
    group,
    show(index: number, which: number, power: number) {
      frame.value = index;
      version.value = which;
      lamp.value = power;
      beam.visible = power > 0.01;
    },
    /** Si alza quando se ne parla; in fondo al video compare il formato del file. */
    update(dt: number, isUp: boolean, isOver: boolean, isCalm: boolean) {
      rise.target = Number(isUp);
      if (isCalm) rise.snap(rise.target);
      else rise.step(dt);
      hinge.rotation.x = HINGE.down + (HINGE.up - HINGE.down) * rise.value;
      shown.value = clamp(rise.value, 0, 1);
      const goal = Number(isOver);
      ended.value = isCalm ? goal : ended.value + (goal - ended.value) * Math.min(1, dt * 8);
    },
    dispose() {
      for (const thing of [face, plane, casingGeometry, plateGeometry, beamMaterial, beamGeometry]) thing.dispose();
    },
  };
}
