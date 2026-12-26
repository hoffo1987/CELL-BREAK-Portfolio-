import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, cameraPosition, cross, dot, exp, float, fract, fwidth, max, min, mix, modelWorldMatrix, normalGeometry, normalize,
  positionGeometry, positionWorld, pow, reflect, sign, smoothstep, step, uniform, userData, vec3, vec4,
} from 'three/tsl';
import { box, cylinder, hardLathe, softLathe } from '../../engine/artifacts/kit';
import type { ArtifactRig } from '../../engine/artifacts/types';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { Innesto } from './innesto';
import { col, type Lume, MINT, NIGHT, TABLE } from './luce';
import { createMolla, SPOT } from './molle';
import { Pezzo } from './officina';

/**
 * La ferramenta della pressa: il plexiglas resta trasparente, e ciò che nella realtà sarebbe acciaio qui è acciaio.
 * Ogni gruppo segue il suo pezzo anche quando la pressa gira o si smonta. Le misure sono quelle di `createTodaySaver.ts`.
 */

const STEEL = '#C9DAE1';
const DARK = '#2A5F78';
/** L'altezza della barra della maniglia sopra la punta della freccia. */
const BAR = 1.886;
const GRIP_X = 0.62;
/** Le guide e la traversa. */
const ROD = { x: 0.95, z: -0.8, r: 0.043 };
const BEAM = 0.8;
/** Le lavorazioni che la materia sa fare. */
const SATIN = 0;
const KNURL = 1;
const CHROME = 2;
const SCALE = 3;
const VIAL = 4;
/** Satinato come gli altri, ma scorre in alto: sono i bracci a cui si agganciano le molle. */
const LIFT = 5;
/** La traversa: satinata, coi centimetri incisi per lungo. */
const RULE = 6;

const ON_X: readonly [number, number, number] = [0, 0, -Math.PI / 2];
const ON_Z: readonly [number, number, number] = [Math.PI / 2, 0, 0];

/** Testa di bullone con la rondella e il cavo esagonale, rivolta verso +Z. */
function bolt(into: Pezzo, x: number, y: number, z: number, radius = 0.046): void {
  into.add(cylinder(radius, radius, 0.014, 28, 0.004), STEEL, [x, y, z + 0.007], ON_Z, SATIN);
  into.add(cylinder(radius * 0.68, radius * 0.72, 0.034, 24, 0.007), DARK, [x, y, z + 0.03], ON_Z, SATIN);
  into.add(cylinder(radius * 0.36, radius * 0.36, 0.004, 6, 0), NIGHT, [x, y, z + 0.0472], ON_Z, SATIN);
}

function handleGeometry(): THREE.BufferGeometry {
  const it = new Pezzo();
  it.add(cylinder(0.05, 0.05, 0.86, 40, 0.004), STEEL, [0, BAR, 0], ON_X, CHROME);
  for (const side of [-1, 1]) {
    const out: readonly [number, number, number] = [0, 0, (-side * Math.PI) / 2];
    const at = (x: number): readonly [number, number, number] => [side * x, BAR, 0];
    // Il collare che stringe la barra contro il plexiglas.
    it.add(hardLathe([[0.05, -0.03], [0.098, -0.03], [0.108, -0.02], [0.108, 0.014], [0.082, 0.03], [0.05, 0.03]], 40), STEEL, at(0.248), out);
    it.add(cylinder(0.016, 0.016, 0.012, 6, 0), NIGHT, [side * 0.246, BAR + 0.106, 0]);
    // Impugnatura: un fuso zigrinato fra due anelli, col tappo tornito.
    const body = Array.from({ length: 15 }, (_, i): [number, number] => {
      const t = i / 7 - 1;
      return [0.132 - 0.016 * t * t, t * 0.19];
    });
    it.add(softLathe(body, 72), DARK, at(GRIP_X), out, KNURL);
    for (const end of [-1, 1]) {
      const ring = hardLathe([[0.09, -0.014], [0.121, -0.014], [0.125, -0.009], [0.125, 0.009], [0.121, 0.014], [0.09, 0.014]], 48);
      it.add(ring, MINT, at(GRIP_X + end * 0.205), out);
    }
    it.add(hardLathe([[0.05, -0.02], [0.112, -0.02], [0.112, 0.012], [0.05, 0.012]], 40), DARK, at(GRIP_X - 0.232), out);
    it.add(hardLathe([[0.121, -0.028], [0.121, 0], [0.11, 0.016], [0.082, 0.024], [0.078, 0.018], [0, 0.018]], 48), STEEL, at(GRIP_X + 0.247), out);
    it.add(cylinder(0.034, 0.034, 0.004, 6, 0), NIGHT, at(GRIP_X + 0.2665), out);
  }
  return it.build();
}

function guideGeometry(): THREE.BufferGeometry {
  const it = new Pezzo();
  for (const side of [-1, 1]) {
    const x = side * ROD.x;
    it.add(cylinder(ROD.r, ROD.r, 2.28, 36, 0.004), STEEL, [x, -0.15, ROD.z], [0, 0, 0], SCALE);
    // Il manicotto che regge la traversa, con le guarnizioni e la vite di blocco.
    it.add(hardLathe([[0.05, -0.15], [0.094, -0.15], [0.108, -0.136], [0.108, 0.136], [0.094, 0.15], [0.05, 0.15]], 40), DARK, [x, BEAM, ROD.z]);
    for (const end of [-1, 1]) it.add(cylinder(0.074, 0.074, 0.022, 32, 0.005), STEEL, [x, BEAM + end * 0.161, ROD.z]);
    bolt(it, x, BEAM, ROD.z + 0.104, 0.036);
    // Dado cieco in cima.
    it.add(cylinder(0.072, 0.072, 0.05, 6, 0.008), STEEL, [x, 1.0, ROD.z]);
    const dome = Array.from({ length: 9 }, (_, i): [number, number] => [0.056 * Math.cos((i / 16) * Math.PI), 0.056 * Math.sin((i / 16) * Math.PI)]);
    it.add(softLathe(dome, 32), STEEL, [x, 1.024, ROD.z], [0, 0, 0], CHROME);
    // Le braccia che portano i rulli dietro la freccia.
    it.add(box(0.055, 0.32, 0.5, 0.014), DARK, [side * 0.29, BEAM, -0.46]);
    // Il braccio della molla, infilato nella traversa: quando la freccia sale oltre il riposo si alza con lei.
    it.add(box(0.066, 0.036, 0.46, 0.01), DARK, [side * SPOT.x, SPOT.top + 0.024, -0.6], [0, 0, 0], LIFT);
    it.add(cylinder(0.028, 0.028, 0.07, 20, 0.008), STEEL, [side * SPOT.x, SPOT.top + 0.024, SPOT.z], [0, 0, 0], LIFT);
    it.add(cylinder(0.017, 0.017, 0.46, 16, 0.003), STEEL, [side * SPOT.x, SPOT.top - 0.2, ROD.z], [0, 0, 0], LIFT);
    it.add(cylinder(0.028, 0.028, 0.022, 6, 0.004), STEEL, [side * SPOT.x, SPOT.top + 0.05, ROD.z], [0, 0, 0], LIFT);
  }
  it.add(box(1.72, 0.16, 0.13, 0.016), '#A9C5D0', [0, BEAM, ROD.z], [0, 0, 0], RULE);
  for (const x of [-0.56, 0, 0.56]) {
    it.add(cylinder(0.034, 0.034, 0.012, 24, 0.004), STEEL, [x, BEAM + 0.012, ROD.z - 0.069], ON_Z);
    it.add(cylinder(0.018, 0.018, 0.004, 6, 0), NIGHT, [x, BEAM + 0.012, ROD.z - 0.0765], ON_Z);
  }
  for (const y of [-0.1, 0.1]) {
    it.add(cylinder(0.041, 0.041, 0.5, 32, 0.008), '#EDF4F5', [0, BEAM + y, -0.214], ON_X);
    for (const side of [-1, 1]) it.add(cylinder(0.018, 0.018, 0.024, 6, 0.003), STEEL, [side * 0.328, BEAM + y, -0.214], ON_X);
  }
  // La livella: senza il piano in bolla i fogli scivolano.
  it.add(box(0.4, 0.034, 0.1, 0.01), DARK, [0, BEAM + 0.096, ROD.z]);
  it.add(cylinder(0.034, 0.034, 0.3, 28, 0.006), MINT, [0, BEAM + 0.132, ROD.z], ON_X, VIAL);
  for (const side of [-1, 1]) it.add(cylinder(0.04, 0.04, 0.03, 28, 0.006), STEEL, [side * 0.158, BEAM + 0.132, ROD.z], ON_X, CHROME);
  return it.build();
}

function arrowGeometry(): THREE.BufferGeometry {
  const it = new Pezzo();
  for (const side of [-1, 1]) {
    const x = side * SPOT.x;
    bolt(it, x, SPOT.hook, 0.168);
    it.add(cylinder(0.019, 0.019, 0.33, 16, 0.004), STEEL, [x, SPOT.hook, -0.325], ON_Z);
    it.add(cylinder(0.046, 0.046, 0.03, 24, 0.008), DARK, [x, SPOT.hook, -0.186], ON_Z);
    it.add(cylinder(0.034, 0.034, 0.018, 20, 0.005), DARK, [x, SPOT.hook, -0.48], ON_Z);
  }
  return it.build();
}

function trayGeometry(): THREE.BufferGeometry {
  const it = new Pezzo();
  for (const x of [-0.95, 0.95]) bolt(it, x, -1.39, 1.138, 0.052);
  return it.build();
}

/** Acciaio satinato e lucido, zigrinatura, scala incisa, fiala della livella. */
function createFerro(lume: Lume, bubble: FloatNode, lift: FloatNode): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  const tone = attribute<'vec3'>('aTone', 'vec3') as unknown as Vec3Node;
  const finish = attribute<'float'>('aFinish', 'float') as unknown as FloatNode;
  const hover = userData('hover', 'float') as unknown as FloatNode;
  const is = (kind: number): FloatNode => step(abs(finish.sub(kind)), 0.5) as unknown as FloatNode;
  const at = positionGeometry;
  material.positionNode = at.add(vec3(0, lift.mul(is(LIFT)), 0)) as unknown as Vec3Node;
  const flat = normalize(normalGeometry).toVar();

  // Zigrinatura: due serie di solchi incrociati. Troppo lontana per distinguerla, resta la superficie liscia.
  const round = atan(at.z, at.y.sub(BAR));
  const along = at.x.div(0.03).toVar();
  const about = round.mul(28 / (Math.PI * 2)).toVar();
  const u = fract(along.add(about)).sub(0.5).toVar();
  const v = fract(along.sub(about)).sub(0.5).toVar();
  const isU = step(abs(u), abs(v)).oneMinus();
  const near = smoothstep(0.55, 0.2, fwidth(along).add(fwidth(at.y).add(fwidth(at.z)).div(0.03))).mul(is(KNURL)).toVar();
  const axis = vec3(1, 0, 0);
  const about3 = cross(axis, flat);
  const push = mix(axis.sub(about3).mul(sign(v)), axis.add(about3).mul(sign(u)), isU).mul(near.mul(0.42));
  const groove = min(float(0.5).sub(abs(u)), float(0.5).sub(abs(v))).mul(2);
  const n = normalize(modelWorldMatrix.mul(vec4(flat.add(push), 0)).xyz).toVar();

  const sight = normalize(positionWorld.sub(cameraPosition)).toVar();
  const height = positionWorld.y.sub(TABLE);
  const climb = exp(max(height, 0).mul(-1.6));
  // La luce sale dal piano: ventri chiari, fianchi che sfumano salendo, sopra solo la stanza.
  const from = max(n.y.negate(), 0).mul(1.35).add(abs(n.y).oneMinus().mul(climb.mul(0.8).add(0.5))).add(max(n.y, 0).mul(0.7));
  // Ciò che si specchia: il piano acceso, le pareti luminose coi loro montanti, il soffitto scuro.
  const r = reflect(sight, n).toVar();
  const post = abs(fract(atan(r.z, r.x).mul(1.9)).sub(0.5));
  const pane = smoothstep(0.03, 0.09, post).mul(smoothstep(0.03, 0.12, r.y)).mul(smoothstep(0.42, 0.6, r.y).oneMinus());
  const world = mix(mix(col('#2B566B'), col('#F4FAFB'), pane), col('#FFFFFF'), smoothstep(0.05, -0.1, r.y));
  const polish = is(CHROME).mul(0.8).add(is(SCALE).mul(0.55)).add(is(KNURL).mul(0.12)).add(max(max(is(SATIN), is(LIFT)), is(RULE)).mul(0.2));
  // Sul bianco un metallo lucido sparirebbe: come in uno studio, due bandiere nere ne tengono il contorno.
  const facing = abs(dot(n, sight));
  const flag = smoothstep(0.62, 0.12, facing).mul(0.62);
  const lit = mix(tone.mul(from), tone.mul(world).mul(1.04), polish).mul(mix(vec3(1), col('#245066'), flag)).toVar();

  // La scala millimetrata incisa sul davanti delle guide.
  const y = at.y.add(1.3) as unknown as FloatNode;
  const front = smoothstep(0.35, 0.5, flat.z);
  const fine = lume.comb(y, 0.02, 0.0016).mul(smoothstep(0.7, 0.8, flat.z));
  const ticks = max(lume.comb(y, 0.1, 0.0045), fine).mul(front).mul(is(SCALE));
  // Sulla traversa la scala corre per lungo, sulle due facce in piedi.
  const low = at.y.sub(BEAM - 0.066).toVar();
  const x = at.x as unknown as FloatNode;
  const rule = max(lume.comb(x, 0.1, 0.0026).mul(step(low, 0.05)), lume.comb(x, 0.02, 0.0014).mul(step(low, 0.026)));
  const engraved = rule.mul(step(0.9, abs(flat.z))).mul(step(0, low)).mul(step(abs(at.x), 0.81)).mul(is(RULE));
  // La fiala: liquido menta, due tacche, la bolla che si assesta.
  const spot = vec3(at.x.sub(bubble).div(0.062), at.y.sub(BEAM + 0.15).div(0.03), at.z.sub(ROD.z).div(0.024));
  const inBubble = smoothstep(1.1, 0.86, max(abs(spot.x), abs(spot.z)));
  const marks = lume.line(abs(at.x).sub(0.074) as unknown as FloatNode, 0.0032);
  const fluid = mix(mix(col('#4CCFA6'), col('#B9F5DF'), smoothstep(-0.02, 0.03, at.y.sub(BEAM + 0.132))), col('#F6FFFC'), inBubble).mul(marks.mul(0.85).oneMinus());

  const cut = lit.mul(max(ticks, engraved).mul(0.72).oneMinus()).mul(mix(1, smoothstep(0, 0.35, groove).mul(0.55).add(0.5), near));
  const solid = mix(cut, fluid, is(VIAL));
  // Senza luce bianca intorno un acciaio neutro sembrerebbe marrone: lo si raffredda.
  const warm = solid.mul(mix(vec3(1), col('#5FA3BC'), lume.dark)).add(col(MINT).mul(hover.mul(0.3)));
  // Al buio resta il profilo, acceso dal vassoio: il ferro non deve coprire la pianta che brilla.
  const outline = pow(facing.oneMinus(), 3).mul(0.34).add(is(VIAL).mul(0.5));
  material.colorNode = vec4(mix(col(NIGHT).mul(0.55), warm, lume.level.mul(0.94).add(0.06)).add(col(MINT).mul(outline).mul(lume.dark)), 1);
  return material;
}

export function createTelaio(lume: Lume, rig: ArtifactRig) {
  const group = new THREE.Group();
  const bubble = uniform(0);
  const lift = uniform(0);
  const metal = createFerro(lume, bubble as unknown as FloatNode, lift as unknown as FloatNode);
  const named = (name: string): THREE.Object3D => rig.root.getObjectByName(name)!;
  const part = (id: string): THREE.Object3D => rig.parts.find((it) => it.id === id)!.object;
  const mounts: { mount: Innesto; mesh: THREE.Mesh; skin: { hover?: number } }[] = [];
  const attach = (host: THREE.Object3D, geometry: THREE.BufferGeometry): Innesto => {
    const mount = new Innesto(host);
    const mesh = new THREE.Mesh(geometry, metal);
    mesh.userData.hover = 0;
    mount.group.add(mesh);
    group.add(mount.group);
    let skin: { hover?: number } = {};
    host.traverse(({ userData: own }) => {
      if ('hover' in own) skin = own;
    });
    mounts.push({ mount, mesh, skin });
    return mount;
  };
  attach(named('maniglia-corsa'), handleGeometry());
  attach(named('freccia-corsa'), arrowGeometry());
  attach(part('vassoio'), trayGeometry());
  const guide = attach(part('guide'), guideGeometry());
  const molla = createMolla(lume);
  guide.group.add(molla.mesh);

  const wobble = new Spring({ stiffness: 90, damping: 5 });
  let last: number | null = null;

  return {
    group,
    /** `tip`: altezza della punta della freccia. */
    update(dt: number, tip: number, isCalm: boolean) {
      const hook = tip + SPOT.hook;
      lift.value = Math.max(0, hook + SPOT.short - SPOT.top);
      molla.stretch(SPOT.top + lift.value, hook);
      // La bolla sente i colpi della pressa.
      const speed = last === null || dt === 0 ? 0 : (tip - last) / dt;
      last = tip;
      wobble.target = Math.max(-0.05, Math.min(0.05, speed * 0.02));
      bubble.value = isCalm ? 0 : Math.max(-0.07, Math.min(0.07, wobble.step(dt)));
      for (const { mount, mesh, skin } of mounts) {
        mount.follow();
        mesh.userData.hover = skin.hover ?? 0;
      }
    },
    dispose() {
      metal.dispose();
      molla.dispose();
      for (const { mesh } of mounts) mesh.geometry.dispose();
    },
  };
}
