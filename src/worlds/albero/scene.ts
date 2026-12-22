import * as THREE from 'three/webgpu';
import { abs, attribute, dot, float, fract, hash, instanceIndex, length, max, mix, mx_noise_float, negateOnBackSide, normalize, normalLocal, normalWorld, positionLocal, pow, select, sin, smoothstep, transformNormalToView, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { slotIndex } from '../../engine/palette';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { type Aria, buildAir, glowThrough, linear } from './aria';
import { leafMaterial, loadLeaves, type Sway, treeBend } from './chioma';
import { buildLens, develop, diaphragm } from './ottica';
import { buildGrass, type Ground, groundMaterial, loadGround } from './prato';
import { FOOT, type Ripresa, STALK, SUN_GAP, SUN_HIGH, WIND } from './ripresa';

/**
 * L'ALBERO AL TRAMONTO: una ripresa vera, controluce. L'ulivo, il terreno, i colori del cielo e i tempi del vento
 * sono quelli del progetto; l'obiettivo mette a fuoco la spiga o l'albero, il resto si scioglie.
 */

/** Tinte botaniche dell'originale. */
const PALETTE: WorldPalette = {
  body: '#3D342C',
  chalk: '#E9E4D8',
  accent: '#FFB347',
  secondary: '#6B5A24',
  steel: '#8A8F6A',
  gunmetal: '#1F1914',
  rubber: '#1A162B',
  copper: '#B39A58',
  tint1: '#544A41',
  tint2: '#6F7034',
  tint3: '#8C6B32',
  glow: '#FFF4D6',
  signal: '#E85D2A',
  glass: '#000000',
  cream: '#D8C07C',
  board: '#7D5C2C',
};

/** Zolle da cinquanta ciuffi. */
const CLUMPS = 76;
const MOTES = 160;
/** Altezza a cui è stato campionato il terreno: la camera sul set sta sempre qui. */
const EYE = -0.93;

export async function loadScene(): Promise<WorldFactory> {
  const [ground, leaves] = await Promise.all([loadGround(), loadLeaves()]);
  return (context) => createWorld(context, ground, leaves);
}

/** Un gruppo che si mette in posa all'ultimo momento, quando l'oggetto e la camera sono già al loro posto. */
class Set3D extends THREE.Group {
  constructor(private readonly follow: () => void) {
    super();
    this.matrixAutoUpdate = false;
  }
  override updateMatrixWorld(force?: boolean): void {
    this.follow();
    super.updateMatrixWorld(force);
  }
}

function createWorld({ rig, camera, reducedMotion, signal }: WorldContext, ground: Ground, leafGeometry: THREE.BufferGeometry): World {
  const air = buildAir();
  const lens = buildLens(new THREE.Vector2(0.5, 0.5));
  const sway: Sway = { tree: uniform(0), hover: uniform(0) };
  const oatSway = uniform(0);
  const state = rig.root.userData.ripresa as Ripresa;
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- set
  const environment = new THREE.Group();
  const stage = new Set3D(follow);
  environment.add(stage);
  const land = new THREE.Mesh(keep(ground.geometry), keep(groundMaterial(air)));
  land.receiveShadow = true;
  land.frustumCulled = false;
  const grass = keep(buildGrass(air, ground, CLUMPS));
  stage.add(land, grass.mesh, motes(air, keep));

  // Le foglie stanno attaccate al pezzo «chioma»: smontando l'albero salgono con lui.
  const crownPart = rig.parts.find((part) => part.id === 'chioma')?.object;
  const leaves = new THREE.Mesh(keep(leafGeometry), keep(leafMaterial(air, sway)));
  leaves.frustumCulled = false;
  leaves.castShadow = true;
  leaves.matrixAutoUpdate = false;
  leaves.matrixWorldAutoUpdate = false;
  environment.add(leaves);

  // ---------------------------------------------------------------- luce
  const sun = new THREE.DirectionalLight('#FFFFFF', 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -3.4, right: 3.4, top: 2.9, bottom: -2.2, near: 1, far: 34 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  const sky = new THREE.HemisphereLight('#FFFFFF', '#FFFFFF', 1);
  sky.color.setRGB(0.15, 0.18, 0.49);
  sky.groundColor.setRGB(0.06, 0.05, 0.11);
  environment.add(sun, sun.target, sky);

  // ---------------------------------------------------------------- legno e avena
  const solid = keep(new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }));
  const slots = slotInputs(PALETTE);
  const slot = attribute<'vec4'>('aCel', 'vec4').x;
  const isWood = abs(slot.sub(slotIndex('tint1'))).lessThan(0.5);
  const oatHeight = max(positionLocal.y, 0).div(2.8);
  const oatPush = (oatSway as unknown as FloatNode).mul(oatHeight.pow(1.8)).mul(0.62).add(sin(air.timeNode.mul(3.5).add(positionLocal.y.mul(2))).mul(oatHeight.pow(2)).mul(0.018));
  // Le spighette appese dondolano per conto loro.
  const dangle = sin(air.timeNode.mul(5.3).add(positionLocal.x.mul(9)).add(positionLocal.z.mul(13))).mul((oatSway as unknown as FloatNode).abs().mul(0.03).add(0.005)).mul(oatHeight);
  const oat = positionLocal.add(vec3(oatPush.mul(0.92).add(dangle), oatPush.mul(oatPush).mul(-0.34), oatPush.mul(-0.35)));
  solid.positionNode = select(isWood, treeBend(positionLocal as unknown as Vec3Node, air, sway), oat) as unknown as Vec3Node;
  // Sui rametti più sottili due vertici dello stesso triangolo guardano da parti opposte e a metà strada la normale si annulla:
  // un filo verso la camera evita il punto senza valore, che lo sfocato allargava in una macchia nera.
  const facing = varying(transformNormalToView(normalLocal)) as unknown as Vec3Node;
  solid.normalNode = negateOnBackSide(normalize(facing.add(vec3(0, 0, 1e-3)))) as unknown as Vec3Node;
  // I pezzi trasparenti servono solo a farsi toccare.
  solid.maskNode = slotValue({ glass: 0 }, 1).greaterThan(0.5) as unknown as typeof solid.maskNode;

  const wood = slotValue({ tint1: 1 }, 0);
  const thin = slotValue({ cream: 1, copper: 0.75, secondary: 0.6, tint2: 0.8, board: 0.3 }, 0);
  // Corteccia: placche allungate, incavi scuri, licheni dalla parte in ombra.
  const plates = mx_noise_float(vec3(positionLocal.x.mul(17), positionLocal.y.mul(5.5), positionLocal.z.mul(17)));
  const cracks = smoothstep(0.02, 0.2, abs(plates));
  const lichen = smoothstep(0.18, 0.5, mx_noise_float(positionLocal.mul(4.3))).mul(0.45);
  const bark = mix(linear('#1F1914'), mix(slots.color, linear('#9AA07A'), lichen), cracks.mul(0.8).add(0.2));
  const tone = mix(slots.color.mul(mx_noise_float(positionLocal.mul(38)).mul(0.22).add(1)), bark, wood);
  solid.colorNode = vec4(tone, 1);
  const setNormal = normalize((air.toSet as unknown as THREE.Node<'mat4'>).mul(vec4(normalWorld, 0)).xyz);
  const ray = normalize(air.place.sub(air.eyeNode));
  // Filo di luce sul bordo dei rami, e glume che si accendono da dietro.
  const rim = pow(dot(setNormal, ray).abs().oneMinus().max(0), 5).mul(max(dot(setNormal, air.sunNode).add(0.55), 0)).mul(glowThrough(air, 3));
  const through = glowThrough(air, 4).mul(1.5).add(0.3).mul(dot(setNormal, air.sunNode).abs().mul(0.6).add(0.4)).mul(thin);
  solid.emissiveNode = air.color.sun
    .mul(rim.mul(wood).mul(0.6).add(through.mul(0.85)))
    .mul(mix(vec3(1), tone.mul(1.5), thin))
    .add(tone.mul(slots.hover).mul(0.7)) as unknown as Vec3Node;

  // L'ombra a terra la fanno tronco e foglie: quella dei rami ci cadrebbe dentro, e costa il doppio.
  for (const mesh of meshesOf(rig.root)) {
    mesh.castShadow = mesh.name.startsWith('tronco');
    mesh.receiveShadow = !mesh.name.includes('da-toccare');
  }
  const crownHandle = rig.root.getObjectByName('masse-da-toccare:solid');
  const sunPart = rig.parts.find((part) => part.id === 'sole')?.object;
  const oatPart = rig.parts.find((part) => part.id === 'spiga')?.object;

  // ---------------------------------------------------------------- tempo e posa
  const turn = new THREE.Matrix4();
  const lean = new THREE.Matrix4();
  const inverse = new THREE.Matrix4();
  const spot = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const point = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const sunWorld = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const clip = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  let grainClock = 0;
  /** Gli ultimi valori mandati alla scheda. */
  const told = { focus: -1, sun: -1 };
  let dusk = -1;

  /**
   * Il set gira con l'oggetto: trascinando si sposta la camera, non l'albero. E si inclina quanto basta perché l'occhio
   * resti ad altezza d'erba in ogni impaginazione, anche in verticale dove la camera scende per lasciare posto al testo.
   */
  function follow(): void {
    rig.root.matrixWorld.decompose(point, quaternion, scale);
    turn.makeRotationFromQuaternion(quaternion);
    foot.copy(FOOT).applyMatrix4(turn);
    const slope = (camera.position.y - EYE) / Math.max(1, camera.position.z - foot.z);
    lean.set(1, 0, 0, 0, 0, 1, slope, -slope * foot.z, 0, 0, 1, 0, 0, 0, 0, 1);
    stage.matrix.multiplyMatrices(lean, turn);
    stage.matrixWorldNeedsUpdate = true;
    inverse.copy(stage.matrix).invert();
    air.toSet.value.copy(inverse);
    air.eye.value.copy(camera.position).applyMatrix4(inverse);
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(stage.matrix);
    grass.cull(frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth));

    if (crownPart) leaves.matrixWorld.copy(crownPart.matrixWorld);
    // Il sole sta all'infinito, ma sempre dietro al punto giusto dell'albero.
    if (sunPart) sunWorld.lerpVectors(SUN_HIGH, SUN_GAP, state.sun).applyMatrix4(sunPart.matrixWorld);
    spot.copy(sunWorld).sub(camera.position).normalize();
    air.sunDir.value.copy(sunWorld).applyMatrix4(inverse).sub(air.eye.value).normalize();
    sun.target.position.set(0, 0.2, 0).addScaledVector(foot, 0.6);
    sun.position.copy(sun.target.position).addScaledVector(spot, 14);
    point.copy(sunWorld).project(camera);
    lens.sunAt.value.set(point.x * 0.5 + 0.5, 0.5 - point.y * 0.5);

    lens.far.value = camera.position.z - foot.z;
    if (oatPart) {
      point.set(STALK.x + 0.3, 0, STALK.z).applyMatrix4(oatPart.matrixWorld);
      lens.near.value = Math.min(lens.far.value - 0.6, camera.position.z - point.z);
    }
  }

  return {
    environment,
    background: air.sky,
    fog: air.fog,
    solid,
    compose: (buffers) => develop(buffers, lens, keep),
    wipe: (at, progress) => diaphragm(at, progress, lens),
    wipeSeconds: 0.78,
    view: {
      elevation: -0.125,
      yaw: 0,
      pitch: 0,
      isGrounded: true,
      // In verticale la larghezza è già il limite: avvicinarsi taglierebbe la chioma.
      get distance() {
        return camera.aspect > 1 ? 0.84 : 1;
      },
    },
    onEnter() {
      told.focus = -1;
    },
    update({ dt, time }) {
      if (!reducedMotion) {
        air.time.value = time;
        grainClock += dt * 24;
        lens.tick.value = Math.floor(grainClock) % 61;
      }
      air.age.value = state.age;
      sway.tree.value = state.tree;
      oatSway.value = state.oat;
      sway.hover.value = Number(crownHandle?.userData.hover ?? 0);
      lens.focus.value = state.focus;
      lens.flare.value = state.sun;
      if (state.sun !== dusk) {
        dusk = state.sun;
        air.setDusk(dusk);
        sun.color.copy(air.sunColor);
        sun.intensity = 4.9 - dusk * 0.9;
      }

      if (Math.abs(state.focus - told.focus) + Math.abs(state.sun - told.sun) > 0.002) {
        told.focus = state.focus;
        told.sun = state.sun;
        signal('--fuoco', state.focus);
        signal('--sole', state.sun);
      }
    },
    onLeave() {
      signal('--fuoco', 0);
      signal('--sole', 0);
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      sun.dispose();
      sky.dispose();
    },
  };
}

/** Polvere e semi nel controluce: piccoli, mai a stella. */
function motes(air: Aria, keep: <T extends { dispose(): void }>(thing: T) => T): THREE.Sprite {
  const material = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(3.17).add(n * 53.3)) as unknown as FloatNode;
  const home = vec2(seed(1).sub(0.5).mul(11), seed(2).mul(9).sub(4));
  const { force } = air.gustAt(home as unknown as Vec2Node);
  const drift = air.timeNode.mul(seed(3).mul(0.05).add(0.03)).add(force.mul(0.35));
  const wander = sin(air.timeNode.mul(seed(4).mul(0.6).add(0.3)).add(seed(5).mul(6.28)));
  material.positionNode = vec3(
    fract(home.x.div(11).add(0.5).add(drift.mul(WIND.x * 0.4))).sub(0.5).mul(11),
    seed(6).pow(1.6).mul(3.1).sub(1.15).add(wander.mul(0.08)),
    fract(home.y.add(4).div(9).add(drift.mul(WIND.y * 0.4))).mul(9).sub(4),
  ) as unknown as Vec3Node;
  const isSeed = smoothstep(0.9, 0.92, seed(7));
  material.scaleNode = mix(seed(8).mul(0.006).add(0.005), 0.016, isSeed) as unknown as FloatNode;
  const soft = smoothstep(0.05, 0.5, length(uv().sub(0.5))).oneMinus();
  material.colorNode = vec4(air.color.sun.mul(soft).mul(glowThrough(air, 7).mul(2.4).add(0.05)).mul(wander.mul(0.35).add(0.65)), 1);
  const sprite = new THREE.Sprite(material);
  sprite.count = MOTES;
  sprite.frustumCulled = false;
  return sprite;
}

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) found.push(object);
  });
  return found;
}
