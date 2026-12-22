import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import { acesFilmicToneMapping, attribute, exp, float, fog, hash, instanceIndex, length, max, mix, mx_noise_float, normalView, positionView, positionViewDirection, positionWorld, sin, smoothstep, step, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { loadModel, type Model } from '../../engine/models';
import { slotInputs, slotValue, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { buildForest, unpackColor, Vec } from './forest';

/**
 * LANTERNARIA, la notte del gioco: una luna fredda, il bosco nella nebbia e una sola luce calda.
 * Colori, vignettatura e soglia del bagliore sono quelli dell'app; il tremolio è quello delle sue torce.
 */

const PALETTE: WorldPalette = {
  body: '#3B2A1E',
  chalk: '#F4F0E6',
  accent: '#52755A',
  secondary: '#C49A57',
  steel: '#C3CAD4',
  gunmetal: '#4A4F58',
  rubber: '#211C15',
  copper: '#B8863F',
  tint1: '#8E8C88',
  tint2: '#3D6D59',
  tint3: '#8B6B4A',
  glow: '#FFCC78',
  signal: '#D9484A',
  glass: '#2A2F45',
  cream: '#ECE3CC',
  board: '#5A3D27',
};

/** La luce delle lanterne nel gioco. */
const LANTERN = new THREE.Color(1, 0.75, 0.43);
const FOG = '#16223A';
const HAZE = '#2A3B57';

export async function loadScene(): Promise<WorldFactory> {
  const model = await loadModel('lanternaria/borgo.glb');
  return (context) => createWorld(context, model);
}

function createWorld({ rig, reducedMotion, signal }: WorldContext, model: Model): World {
  const time = uniform(0);
  /** 0 = brace, 1 = lanterna accesa. */
  const lit = uniform(0);
  const lampAt = uniform(new THREE.Vector3(0, 0.6, 0));

  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  const forest = keep(buildForest(model, time as unknown as FloatNode, lit as unknown as FloatNode));
  environment.add(forest.group);

  // ---------------------------------------------------------------- luci
  const moon = new THREE.DirectionalLight('#9FB6FF', 1.5);
  moon.position.set(-5, 6.5, -4.5);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  // L'ombra della luna è tenue e quasi ferma: si ridisegna ogni tanto, non a ogni fotogramma.
  moon.shadow.autoUpdate = false;
  Object.assign(moon.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 2, far: 16 });
  moon.shadow.bias = -0.0008;
  moon.shadow.normalBias = 0.012;
  environment.add(moon, moon.target);
  const sky = new THREE.HemisphereLight('#3A4E78', '#10131C', 1.7);
  environment.add(sky);
  /** La lanterna: un cono con le ombre verso il borgo, un punto senza ombre per tutto il resto. */
  const lamp = new THREE.SpotLight(LANTERN, 0, 0, 1.02, 0.75, 1.35);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1536, 1536);
  lamp.shadow.camera.near = 0.35;
  lamp.shadow.camera.far = 7;
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.01;
  lamp.shadow.radius = 3;
  environment.add(lamp, lamp.target);
  const spill = new THREE.PointLight(LANTERN, 0, 9, 1.7);
  environment.add(spill);
  /** Il prato illuminato rimanda un po' di caldo su ciò che guarda chi guarda: dado, targa, miniature. */
  const bounce = new THREE.PointLight('#FFC58A', 0, 6, 1.4);
  bounce.position.set(0.5, -0.1, 3.1);
  environment.add(bounce);

  // ---------------------------------------------------------------- alone, pulviscolo, scintille
  const glowDisc = smoothstep(0.5, 0, length(uv().sub(0.5)));
  const haloMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  haloMaterial.colorNode = vec4(Vec('#FFA24A').mul(glowDisc.mul(glowDisc).mul(glowDisc)).mul(mix(0.1, 0.34, lit)), 1);
  const halo = new THREE.Sprite(haloMaterial);
  halo.scale.setScalar(3.4);
  environment.add(halo);

  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(7.13).add(n * 91.7)) as unknown as FloatNode;
  const wander = (n: number): FloatNode => sin(time.mul(seed(n).mul(0.35).add(0.12)).add(seed(n + 1).mul(6.28))) as unknown as FloatNode;
  const moteMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const moteAt = vec3(seed(1).sub(0.5).mul(4.6).add(wander(4).mul(0.3)), seed(2).mul(2.6).sub(1).add(wander(6).mul(0.25)), seed(3).sub(0.5).mul(4).add(wander(8).mul(0.3)));
  moteMaterial.positionNode = moteAt as unknown as Vec3Node;
  moteMaterial.scaleNode = seed(9).mul(0.012).add(0.007);
  const reach = varying(exp(length(moteAt.sub(lampAt)).mul(-1.25)));
  moteMaterial.colorNode = vec4(Vec('#FFC98A').mul(glowDisc).mul(reach).mul(mix(0.5, 2.4, lit)), 1);
  const motes = new THREE.Sprite(moteMaterial);
  motes.count = reducedMotion ? 40 : 110;
  motes.frustumCulled = false;
  environment.add(motes);

  const sparkAge = uniform(9);
  const sparkFrom = uniform(new THREE.Vector3());
  const sparkMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const spread = vec3(seed(11).sub(0.5).mul(2.4), seed(12).mul(1.9).add(0.5), seed(13).sub(0.5).mul(2.4));
  sparkMaterial.positionNode = sparkFrom.add(spread.mul(sparkAge)).add(vec3(0, sparkAge.mul(sparkAge).mul(-1.9), 0)) as unknown as Vec3Node;
  sparkMaterial.scaleNode = seed(14).mul(0.022).add(0.012).mul(smoothstep(0.95, 0.3, sparkAge));
  sparkMaterial.colorNode = vec4(Vec('#FFB347').mul(glowDisc).mul(3), 1);
  const sparks = new THREE.Sprite(sparkMaterial);
  sparks.count = 26;
  sparks.frustumCulled = false;
  sparks.visible = false;
  environment.add(sparks);

  // ---------------------------------------------------------------- materia
  const slots = slotInputs(PALETTE);
  const is = (name: keyof WorldPalette): FloatNode => slotValue({ [name]: 1 }, 0);
  const packed = attribute<'vec4'>('aCel', 'vec4').w;
  /** 1 = pezzo del borgo con il colore dipinto dal generatore. */
  const painted = varying(step(0.5, packed)) as unknown as FloatNode;
  const paint = varying(unpackColor(max(packed.sub(1), 0) as unknown as FloatNode)) as unknown as Vec3Node;
  const isPane = is('glow');
  const isBrass = is('secondary');
  const solid = keep(new THREE.MeshStandardNodeMaterial());
  const grain = sin(positionWorld.y.mul(70).add(sin(positionWorld.x.mul(4)).mul(2.4)).add(sin(positionWorld.z.mul(5)).mul(1.7))).mul(0.1).add(1);
  const worked = slots.color.mul(mix(1, grain, max(is('body'), is('tint3'))));
  // A luce spenta i vetri delle case sono blu notte, e la fiamma non è ottone.
  const base = mix(mix(worked, Vec('#141C2E'), isPane), paint, painted);
  solid.colorNode = vec4(base.mul(slots.glow.mul(0.85).oneMinus()), 1);
  solid.roughnessNode = mix(slotValue({ steel: 0.3, secondary: 0.34, gunmetal: 0.55, copper: 0.3, body: 0.5, cream: 0.38, rubber: 0.8, glow: 0.2, tint3: 0.95 }, 0.7), 0.9, painted) as unknown as FloatNode;
  solid.metalnessNode = slotValue({ steel: 0.95, secondary: 0.92, gunmetal: 0.7, copper: 0.92 }, 0).mul(painted.oneMinus()) as unknown as FloatNode;
  const fire = mix(slots.color, Vec('#FF9A36'), isBrass);
  solid.emissiveNode = fire.mul(slots.glow).mul(mix(3.2, 2.6, isPane)).add(mix(slots.color, paint, painted).mul(slots.hover).mul(0.08)) as unknown as Vec3Node;

  const meshes = meshesOf(rig.root);
  for (const mesh of meshes) {
    // La gabbia sta attorno alla fiamma: se facesse ombra, il fondo della lanterna spegnerebbe il borgo.
    mesh.castShadow = !['appesa', 'braccio', 'erba', 'segnalino', 'meta'].some((name) => isInside(mesh, name));
    mesh.receiveShadow = true;
  }
  const flame = rig.root.getObjectByName('fiamma')!;
  const flameMesh = rig.root.getObjectByName('fiamma:solid');
  const cage = rig.root.getObjectByName('appesa')!;
  const die = rig.root.getObjectByName('dado');

  const reflections = keep(new THREE.CanvasTexture(paintNight()));
  reflections.mapping = THREE.EquirectangularReflectionMapping;
  reflections.colorSpace = THREE.SRGBColorSpace;

  // ---------------------------------------------------------------- nebbia: cresce con la distanza e ristagna in basso
  const depth = positionView.z.negate();
  const far = exp(depth.sub(8).max(0).mul(-0.062)).oneMinus();
  const swell = sin(positionWorld.x.mul(0.55).add(time.mul(0.09))).mul(sin(positionWorld.z.mul(0.42).sub(time.mul(0.06))));
  const pool = swell.mul(0.6).add(positionWorld.y);
  const low = smoothstep(-2.6, -6, pool).mul(0.72);
  const fogTone = mix(Vec(FOG), Vec(HAZE), smoothstep(14, 46, depth));

  const point = new THREE.Vector3();
  const down = new THREE.Vector3();
  let level = 0;
  let shown = -1;
  let moonAge = 1;
  let rolled = -1;
  let aside = -1;

  return {
    environment,
    // Lo stesso tono della nebbia lontana: dove finisce il suolo non si deve vedere una riga.
    background: Vec(HAZE) as unknown as THREE.Node,
    fog: fog(fogTone, max(far, low)),
    reflections: { map: reflections, intensity: 0.9 },
    solid,
    surface({ map, boost }) {
      if (boost === 3) {
        const pane = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.12, metalness: 0 });
        const rim = normalView.dot(positionViewDirection).abs().oneMinus();
        pane.colorNode = vec4(Vec('#22304A'), 1);
        pane.opacityNode = texture(map).r.mul(0.35).add(0.05).add(rim.mul(rim).mul(0.3)) as unknown as FloatNode;
        return pane;
      }
      // Il dado è d'osso, la targa d'ottone inciso.
      const printed = new THREE.MeshStandardNodeMaterial({ roughness: boost === 2 ? 0.36 : 0.4, metalness: boost === 2 ? 0 : 0.15 });
      printed.colorNode = vec4(texture(map).rgb, 1);
      return printed;
    },
    compose({ source, uv: at, color }) {
      const glare = keep(bloom(source, 0.34, 0.6, 0.82)) as unknown as THREE.TextureNode;
      const q = squareUv(at);
      const shade = smoothstep(0.55, 1.25, length(q.mul(vec2(0.72, 1)))).mul(0.62);
      const image = mix(color(at).rgb.add(glare.rgb), Vec('#04070C'), shade);
      return acesFilmicToneMapping(image, float(1.22)) as unknown as Vec3Node;
    },
    wipeSeconds: 0.75,
    wipe(at, progress) {
      // Si spegne tutto, resta una brace, e dalla brace si allarga il borgo.
      // La brace sta dove nella base c'è la fiamma, un po' sopra il centro.
      const r = length(squareUv(at).add(vec2(0, 0.16))).add(mx_noise_float(vec3(at.mul(9), progress.mul(3))).mul(0.03));
      const dark = smoothstep(0, 0.3, progress);
      const open = smoothstep(0.3, 1, progress);
      const radius = open.mul(open).mul(2.1).sub(0.05);
      const mask = smoothstep(radius.add(0.004), radius.sub(0.03), r);
      const ember = smoothstep(0.1, 0, r.sub(radius.max(0.012))).mul(step(radius, r)).mul(dark).mul(open.oneMinus());
      const alpha = dark.mul(mask.oneMinus());
      const glow = Vec('#FFA94D').mul(ember.mul(ember)).mul(alpha).mul(1.1);
      return { mask: max(mask, step(0.999, progress)).mul(step(0.0001, progress)) as unknown as FloatNode, front: vec4(glow, alpha) as unknown as Vec4Node };
    },
    view: { elevation: 0.45, distance: 1.06, yaw: -0.1, pitch: 0, isGrounded: true },
    onLeave() {
      signal('--luce', 0);
      signal('--tiro', 0);
      signal('--scosta', 0);
      shown = rolled = aside = -1;
    },
    onImpact(origin) {
      if (reducedMotion) return;
      sparkFrom.value.copy(origin);
      sparkAge.value = 0;
      sparks.visible = true;
    },
    update({ dt, time: now }) {
      if (!reducedMotion) time.value = now;
      moonAge += dt;
      if (moonAge > 0.12) {
        moonAge = 0;
        moon.shadow.needsUpdate = true;
      }
      const glow = Number(flameMesh?.userData.glow ?? 0);
      // Da brace (0,42) a fiamma piena (1): la stessa scala della geometria.
      level = Math.min(1, Math.max(0, (glow - 0.43) / 0.57));
      lit.value = level;
      flame.getWorldPosition(point);
      point.y += 0.12;
      lampAt.value.copy(point);
      halo.position.copy(point);
      // Il tremolio di torce e bracieri del gioco, a due frequenze: lì le lanterne stanno ferme. Con meno movimento sta ferma anche questa.
      const flicker = reducedMotion ? 0.94 : 0.88 + Math.sin(now * 11.1 + point.x * 3) * 0.06 + Math.sin(now * 27 + point.z) * 0.04;
      lamp.position.copy(point);
      down.set(0, -1, 0).transformDirection(cage.matrixWorld);
      lamp.target.position.copy(point).addScaledVector(down, 2);
      lamp.intensity = (5 + level * 15) * flicker;
      spill.position.copy(point);
      spill.intensity = (0.9 + level * 3.4) * flicker;
      bounce.intensity = (0.5 + level * 3) * flicker;
      if (sparks.visible) {
        sparkAge.value += dt;
        if (sparkAge.value > 1) sparks.visible = false;
      }
      if (Math.abs(level - shown) > 0.01 || (level === 0 && shown !== 0)) {
        shown = level;
        signal('--luce', level);
      }
      // Tirata a sinistra, la lanterna passa dietro al titolo: finché è lì il titolo sparisce.
      const near = Math.round(Math.min(1, Math.max(0, (-0.28 - point.x) / 0.25)) * 20) / 20;
      if (near !== aside) {
        aside = near;
        signal('--scosta', near);
      }
      const value = Number(die?.userData.value ?? 0) / 20;
      if (value !== rolled) {
        rolled = value;
        signal('--tiro', value);
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      moon.dispose();
      lamp.dispose();
    },
  };
}

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) found.push(object);
  });
  return found;
}

function isInside(object: THREE.Object3D, name: string): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node.name === name) return true;
  return false;
}

/** Ciò che si specchia nell'argento: notte, luna, e il caldo del borgo dal basso. */
function paintNight(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#1A2A4C');
  sky.addColorStop(0.42, '#3C547F');
  sky.addColorStop(0.52, '#0E1726');
  sky.addColorStop(1, '#2B1C10');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 256);
  const spot = (x: number, y: number, r: number, color: string): void => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
  };
  spot(120, 60, 60, 'rgba(222,232,255,0.95)');
  spot(400, 92, 90, 'rgba(120,150,210,0.7)');
  spot(256, 214, 130, 'rgba(255,170,84,0.75)');
  return canvas;
}
