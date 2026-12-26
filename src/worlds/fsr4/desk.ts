import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, positionGeometry, step, uniform, varying, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { nameOf } from './bench';
import { FALSE } from './colors';
import { MAX_PHASES, MODES } from './diorama';
import type { Kit } from './kit';
import { tint } from './palette';
import { INK, Print, strip } from './prints';
import { facing } from './tone';

/** Il centro del selettore sul banco, e il verso di ogni scatto: gli stessi dell'oggetto. */
const DIAL = { x: -0.34, y: -0.04, r: 0.185 };
const angleOf = (mode: number): number => (2 - mode) * 0.6;
/** Quanto sporge la targa stampata. */
const FACE = 0.122;
/** Il corpo del nome sotto la manopola: anche «Ultra prestazioni 1/3» sta nella targa. Il carattere è a pixel, nitido solo a multipli di 11. */
const TYPE = 33;
const TEETH = 44;
const TICKS = 25;
/** L'arco delle fasi: fuori dai numeri, che con la virgola sono larghi, e dentro la targa. */
const ARC = { r: 0.337, half: 1.08, tall: 0.012 };
/** Le tacche: tra la zigrinatura e i numeri c'è posto solo per queste. E un giro di incisioni sulla faccia della manopola. */
const MARKS = { minor: { r: 0.202, size: [0.004, 0.01, 0.012] }, mode: { r: 0.205, size: [0.01, 0.017, 0.012] } } as const;
const GROOVES = { count: 60, r: 0.151, size: [0.003, 0.016, 0.004] } as const;

interface Bit {
  /** Angolo dal mezzogiorno, in senso antiorario, e distanza dal centro. */
  angle: number;
  r: number;
  z: number;
  size: readonly [number, number, number];
  /** Chi è: 0 = dente, 1 = tacca, 2 = tacca di una modalità, 3 = spia di una fase, 4 = incisione. E quale. */
  kind: number;
  index: number;
}

/** Ciò che il banco ha solo da vicino: la zigrinatura della manopola, le tacche, una spia per ogni fase raccolta. */
export class Desk {
  readonly group = new THREE.Group();
  private readonly mode = uniform(1);
  private readonly hint = uniform(-1);
  private readonly phases = uniform(18);
  private readonly done = uniform(0);
  private readonly label: Print;
  private readonly hosts: readonly [THREE.Object3D, THREE.Object3D];

  constructor(private readonly kit: Kit) {
    const { rig } = kit;
    this.hosts = [rig.root.getObjectByName('selettore')!, rig.root.getObjectByName('banco')!];
    const teeth = Array.from({ length: TEETH }, (_, i): Bit => {
      return { angle: (i / TEETH) * Math.PI * 2, r: DIAL.r, z: 0.034, size: [0.012, 0.014, 0.052], kind: 0, index: i };
    });
    for (let i = 0; i < GROOVES.count; i++) {
      const angle = (i / GROOVES.count) * Math.PI * 2;
      // Sotto la barra della manopola non se ne vedrebbero.
      if (Math.abs(Math.sin(angle)) * GROOVES.r > 0.05) teeth.push({ angle, r: GROOVES.r, z: 0.071, size: GROOVES.size, kind: 4, index: i });
    }
    const bits: Bit[] = [];
    for (let i = 0; i < TICKS; i++) {
      const isMode = i % 5 === 2;
      bits.push({ angle: angleOf(2) + (12 - i) * 0.12, ...(isMode ? MARKS.mode : MARKS.minor), z: FACE, kind: isMode ? 2 : 1, index: (i - 2) / 5 });
    }
    // Fino a 71 spie sullo stesso arco: quante se ne vedono, e dove, lo decide la modalità.
    for (let i = 0; i < MAX_PHASES; i++) bits.push({ angle: 0, r: ARC.r, z: FACE, size: [1, ARC.tall, 0.01], kind: 3, index: i });
    this.group.add(this.build(teeth, this.hosts[0], 0, 0), this.build(bits, this.hosts[1], DIAL.x, DIAL.y));

    this.label = new Print(kit, 512, 48, (ctx) => {
      strip(ctx, nameOf(this.mode.value), strip(ctx, MODES[this.mode.value]!.name, 0, 24, TYPE) + 8, 24, TYPE, INK.green);
    });
    const tag = this.follow(this.label.sheet(kit, 0.6), this.hosts[1]);
    tag.geometry.translate(-0.35, -0.285, 0.124);
  }

  private follow<T extends THREE.Mesh>(mesh: T, host: THREE.Object3D): T {
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.onBeforeRender = () => {
      mesh.matrixWorld.copy(host.matrixWorld);
      mesh.userData.wasAt = host.userData.wasAt;
    };
    this.group.add(mesh);
    return mesh;
  }

  private build(list: readonly Bit[], host: THREE.Object3D, x: number, y: number): THREE.Mesh {
    const { kit, mode, hint, phases, done } = this;
    const geometry = kit.keep(new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1) as unknown as THREE.InstancedBufferGeometry));
    geometry.instanceCount = list.length;
    const place = new Float32Array(list.length * 4);
    const size = new Float32Array(list.length * 4);
    list.forEach((bit, i) => {
      place.set([bit.angle, bit.r, bit.z, bit.index], i * 4);
      size.set([...bit.size, bit.kind], i * 4);
    });
    geometry.setAttribute('aPlace', new THREE.InstancedBufferAttribute(place, 4));
    geometry.setAttribute('aBit', new THREE.InstancedBufferAttribute(size, 4));
    const at = attribute('aPlace', 'vec4') as unknown as Vec4Node;
    const bit = attribute('aBit', 'vec4') as unknown as Vec4Node;
    const isGroove = step(3.5, bit.w);
    const isLamp = step(2.5, bit.w).mul(isGroove.oneMinus());
    const isMode = step(1.5, bit.w).mul(step(bit.w, 2.5));
    const spread = float(ARC.half * 2).div(phases);
    const angle = at.x.add(isLamp.mul(float(ARC.half).sub(at.w.add(0.5).mul(spread))));
    const wide = isLamp.mul(spread.mul(ARC.r * 0.62)).add(bit.x.mul(isLamp.oneMinus()));
    // Le spie di troppo si chiudono in un punto: strette soltanto, di sbieco si vedrebbe ancora il loro fianco.
    const isSpare = isLamp.mul(step(phases, at.w));
    const p = positionGeometry.mul(vec3(wide, bit.y, bit.z)).mul(isSpare.oneMinus()).add(vec3(0, at.y, at.z));
    const material = kit.keep(new THREE.MeshBasicNodeMaterial());
    const c = angle.cos();
    const s = angle.sin();
    material.positionNode = vec3(p.x.mul(c).sub(p.y.mul(s)).add(x), p.x.mul(s).add(p.y.mul(c)).add(y), p.z) as unknown as Vec3Node;
    const isHere = isMode.mul(step(at.w.sub(mode).abs(), 0.4));
    const isAsked = isMode.mul(step(at.w.sub(hint).abs(), 0.4));
    const isDone = isLamp.mul(step(at.w, done.sub(0.5)));
    const green = tint(FALSE.right);
    const base = vec3(mix(mix(0.62, 0.09, isLamp), 0.16, isGroove));
    const isLit = max(isHere, isDone);
    const lit = varying(mix(mix(base, green, isLit), vec3(1), isAsked) as unknown as Vec3Node);
    // Le spie sono accese: non si spengono con la distanza come il resto.
    const shade = mix(kit.tone.depth.mul(facing()).mul(1.3), 1, varying(max(isLit, isAsked) as unknown as FloatNode));
    material.colorNode = vec4(lit.mul(shade), 1);
    material.mrtNode = kit.motion.changing;
    return this.follow(new THREE.Mesh(geometry, material), host);
  }

  /** `hinted`: la modalità indicata da una riga della scheda, o -1. */
  update(samples: number, hinted: number): void {
    const { sim } = this.kit;
    this.done.value = samples;
    this.hint.value = hinted;
    if (this.mode.value === sim.mode && this.phases.value === sim.phases) return;
    this.mode.value = sim.mode;
    this.phases.value = sim.phases;
    this.label.draw();
  }
}
