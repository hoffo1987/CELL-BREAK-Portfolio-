import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  acesFilmicToneMapping,
  acos,
  atan,
  cos,
  dot,
  float,
  floor,
  fract,
  fwidth,
  hash,
  instanceIndex,
  interleavedGradientNoise,
  length,
  max,
  mix,
  mod,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  pmremTexture,
  positionWorld,
  pow,
  reflector,
  rtt,
  screenCoordinate,
  sin,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { slotInputs, slotValue, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory, WorldSurface } from '../../engine/worlds/types';
import { fractureOf, type Side, SIDES, SLAB, type VersusState } from './lastra';
import { buildVault, FLOOR, inlay, Vec } from './vault';

/**
 * VERSUS // ARCHIVE, "Caveau 07": metallo, vetro e penombra. Un solo faro dall'alto, il portale tondo in fondo
 * come un'aureola dietro alle due lastre, il pavimento lucido che raddoppia tutto.
 * Leghe, luci da studio e palette sono quelle del gioco (`studio.ts`, `slabMaterials.ts`, `VaultLock.ts`).
 */

const PALETTE: WorldPalette = {
  body: '#222C39',
  chalk: '#CFC7B8',
  accent: '#B4200F',
  secondary: '#1746CC',
  steel: '#C4C6C8',
  gunmetal: '#333A45',
  rubber: '#0C0D10',
  copper: '#B06A3C',
  tint1: '#D9AE68',
  tint2: '#4F6C92',
  tint3: '#C9BFAC',
  glow: '#FFD7A0',
  signal: '#FF3A26',
  glass: '#0A0D12',
  cream: '#A39A87',
  board: '#1C1D22',
};

const TINT = { rossa: '#FF2E1C', blu: '#2A66FF' } as const satisfies Record<Side, string>;
const ENAMEL = { rossa: '#D8230F', blu: '#1A4BE0' } as const satisfies Record<Side, string>;

type Textures = Record<'colore' | 'rilievo' | 'materia' | 'acciaio' | 'cemento' | 'ottone' | 'rosso' | 'blu', THREE.Texture>;

const FILES: Readonly<Record<keyof Textures, readonly [file: string, isColour: boolean]>> = {
  colore: ['lastre-colore', true],
  rilievo: ['lastre-rilievo', false],
  materia: ['lastre-materia', false],
  acciaio: ['acciaio', false],
  cemento: ['cemento', false],
  ottone: ['ottone', true],
  rosso: ['vetro-rosso', true],
  blu: ['vetro-blu', true],
};

export async function loadScene(): Promise<WorldFactory> {
  const loader = new THREE.TextureLoader();
  const entries = await Promise.all(
    Object.entries(FILES).map(async ([name, [file, isColour]]) => {
      const map = await loader.loadAsync(`${import.meta.env.BASE_URL}models/versus/${file}.webp`);
      map.colorSpace = isColour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      map.wrapS = map.wrapT = THREE.MirroredRepeatWrapping;
      map.anisotropy = name === 'colore' || name === 'cemento' ? 4 : 1;
      return [name, map] as const;
    }),
  );
  const maps = Object.fromEntries(entries) as Textures;
  return (context) => createWorld(context, maps);
}

/** Riflessi da studio fotografico, la ricetta di `studio.ts`: due softbox ai lati, una lama alta dietro, una bassa davanti. In basso, il rosso e il blu dei due lati. */
function studioReflections(): THREE.DataTexture {
  const [w, h] = [256, 128];
  const data = new Uint16Array(w * h * 4);
  const boxes: readonly { at: [number, number, number]; size: [number, number]; color: [number, number, number]; power: number }[] = [
    { at: [0, 0.72, -0.82], size: [0.95, 0.13], color: [1, 0.9, 0.78], power: 7 },
    { at: [0, 0.2, -1], size: [1.05, 0.055], color: [1, 0.76, 0.46], power: 4.2 },
    { at: [-1, 0.5, 0.25], size: [0.13, 0.62], color: [1, 0.83, 0.65], power: 6.4 },
    { at: [1, 0.5, 0.25], size: [0.13, 0.62], color: [0.8, 0.88, 1], power: 6 },
    { at: [0, 0.95, 0.62], size: [0.5, 0.16], color: [1, 0.92, 0.8], power: 5 },
    { at: [0, -0.2, 1], size: [0.95, 0.06], color: [1, 0.86, 0.7], power: 2.6 },
    { at: [-1, -0.22, 0.7], size: [0.4, 0.2], color: [1, 0.09, 0.03], power: 2.4 },
    { at: [1, -0.22, 0.7], size: [0.4, 0.2], color: [0.05, 0.2, 1], power: 3 },
  ];
  const dir = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const soft = (value: number, edge: number): number => 1 - THREE.MathUtils.smoothstep(Math.abs(value), edge * 0.86, edge * 1.14);
  const frames = boxes.map(({ at }) => {
    axis.set(...at).normalize();
    right.set(0, 1, 0).cross(axis).normalize();
    up.copy(axis).cross(right);
    return { axis: axis.clone(), right: right.clone(), up: up.clone() };
  });
  for (let y = 0; y < h; y++) {
    const polar = (y / (h - 1) - 0.5) * Math.PI;
    for (let x = 0; x < w; x++) {
      const around = (x / w) * Math.PI * 2 - Math.PI;
      dir.set(Math.cos(polar) * Math.cos(around), Math.sin(polar), Math.cos(polar) * Math.sin(around));
      const climb = THREE.MathUtils.smoothstep(dir.y, -0.4, 0.9);
      const warm = 0.5 - dir.x * 0.5;
      const rgb = [0.05 + climb * 0.1 * (0.7 + warm * 0.6), 0.052 + climb * 0.09, 0.062 + climb * 0.1 * (1.3 - warm * 0.6)];
      boxes.forEach(({ size, color, power }, i) => {
        const frame = frames[i]!;
        const front = dir.dot(frame.axis);
        if (front <= 0.05) return;
        const lit = soft(dir.dot(frame.right) / front, size[0]) * soft(dir.dot(frame.up) / front, size[1]) * power;
        for (let k = 0; k < 3; k++) rgb[k]! += color[k]! * lit;
      });
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = THREE.DataUtils.toHalfFloat(rgb[k]!);
      data[i + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapS = THREE.RepeatWrapping;
  map.needsUpdate = true;
  return map;
}

/** Distanza da ogni frattura (rosso) e momento in cui l'oro ci arriva (verde), sulla faccia della lastra. */
function fractureMap(side: Side): THREE.DataTexture {
  const { seams, reach } = fractureOf(side);
  const [w, h] = [320, 512];
  const near = new Float32Array(w * h).fill(REACH);
  const when = new Float32Array(w * h);
  const px = SLAB.w / w;
  for (const { a, b, ra, rb } of seams) {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const span = dx * dx + dy * dy || 1;
    const cell = (value: number, size: number): number => Math.round((value + size / 2) / px);
    const [x0, x1] = [cell(Math.min(a[0], b[0]) - REACH, SLAB.w), cell(Math.max(a[0], b[0]) + REACH, SLAB.w)];
    const [y0, y1] = [cell(Math.min(a[1], b[1]) - REACH, SLAB.h), cell(Math.max(a[1], b[1]) + REACH, SLAB.h)];
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
        const [u, v] = [(x + 0.5) * px - SLAB.w / 2, (y + 0.5) * px - SLAB.h / 2];
        const t = THREE.MathUtils.clamp(((u - a[0]) * dx + (v - a[1]) * dy) / span, 0, 1);
        const d = Math.hypot(u - a[0] - dx * t, v - a[1] - dy * t);
        const i = y * w + x;
        if (d < near[i]!) {
          near[i] = d;
          when[i] = (ra + (rb - ra) * t) / reach;
        }
      }
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = Math.round((1 - near[i]! / REACH) * 255);
    data[i * 4 + 1] = Math.round(when[i]! * 255);
    data[i * 4 + 3] = 255;
  }
  const map = new THREE.DataTexture(data, w, h);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
/** Oltre questa distanza la frattura non si vede più. */
const REACH = 0.07;

/** Il disco visto da vicino: smalto blu notte con le scritte in oro, poi acciaio tornito. */
function dialPrint(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#0A1228';
  c.fillRect(0, 0, size, size);
  c.translate(size / 2, size / 2);
  c.scale(size, size);
  const gold = '#E4B566';
  c.strokeStyle = gold;
  c.fillStyle = gold;
  for (let i = 0; i < 144; i++) {
    c.save();
    c.rotate((i / 144) * Math.PI * 2);
    const isLong = i % 12 === 0;
    c.fillRect(-(isLong ? 0.0024 : 0.0011), -0.494, isLong ? 0.0048 : 0.0022, isLong ? 0.024 : 0.013);
    c.restore();
  }
  for (const r of [0.462, 0.397]) {
    c.lineWidth = 0.0024;
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.stroke();
  }
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fontStretch = 'expanded';
  const write = (text: string, middle: number, spread: number): void => {
    [...text].forEach((letter, i) => {
      c.save();
      c.rotate(middle + (i - (text.length - 1) / 2) * spread);
      c.translate(0, -0.43);
      c.scale(1 / 1000, 1 / 1000);
      c.font = '800 40px Archivo, sans-serif';
      c.fillText(letter, 0, 0);
      c.restore();
    });
  };
  write('VERSUS // ARCHIVE', 0, 0.115);
  write('CAVEAU 07', Math.PI, 0.115);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

const SPARKS = 110;
/** Ciò che il pannello legge: punti dei due lati e rincorsa dello scontro. */
const SIGNALS = ['--rossa', '--blu', '--carica'] as const;
/** Apertura del diaframma nel passaggio: metà del tempo per chiudersi, metà per aprirsi. */
const WIPE = 0.8;

function createWorld({ rig, camera, reducedMotion, signal }: WorldContext, maps: Textures): World {
  const state = rig.root.userData.versus as VersusState;
  const environment = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };

  const time = uniform(0);
  const room = uniform(1);
  const open = uniform(0);
  const tide = uniform(new THREE.Color(0, 0, 0));
  const charge = uniform(0);
  /** Quanto rosso e quanto blu cadono sul pavimento ai due lati. */
  const pools = uniform(new THREE.Vector2(0.3, 0.4));
  const scalar = (node: unknown): FloatNode => node as FloatNode;

  // ---------------------------------------------------------------- il caveau
  const vault = buildVault({ room: scalar(room), open: scalar(open), tide: tide as unknown as Vec3Node, concrete: maps.cemento, steel: maps.acciaio });
  trash.push(vault);
  environment.add(vault.group);

  // ---------------------------------------------------------------- pavimento
  const ground = keep(new THREE.MeshStandardNodeMaterial({ metalness: 0 }));
  const mirror = reflector({ resolutionScale: 0.4, bounces: false });
  mirror.target.rotateX(-Math.PI / 2);
  mirror.target.position.y = FLOOR;
  environment.add(mirror.target);
  const spot = positionWorld.xz as unknown as Vec2Node;
  const raw = texture(maps.cemento, spot.mul(0.21)).r.mul(0.62).add(texture(maps.cemento, spot.mul(0.057).add(0.31)).r.mul(0.38)).sub(0.44);
  const radius = length(spot);
  // Il cerchio graduato d'ottone incastonato nel pavimento, 144 divisioni come il quadrante.
  const division = atan(spot.y, spot.x).mul(144 / (Math.PI * 2));
  const tooth = abs(division.sub(division.round())).mul(radius.mul((Math.PI * 2) / 144));
  const isLong = smoothstep(0.05, 0.01, abs(fract(division.round().div(12).add(0.5)).sub(0.5)));
  const ticks = inlay(scalar(tooth), 0.009).mul(smoothstep(3.2, 3.215, radius)).mul(smoothstep(isLong.mul(0.16).add(3.33), isLong.mul(0.16).add(3.31), radius));
  const brass = max(max(inlay(scalar(radius.sub(3.16)), 0.014), inlay(scalar(radius.sub(3.62)), 0.026)), ticks).clamp(0, 1);
  const joints = max(inlay(scalar(abs(fract(spot.x.div(4.6).add(0.5)).sub(0.5)).mul(4.6)), 0.008), inlay(scalar(abs(fract(spot.y.div(4.6).add(0.12)).sub(0.5)).mul(4.6)), 0.008));
  // Specchio appannato: il cemento lucidato sfoca in verticale e muove appena l'immagine.
  const shake = vec2(raw.mul(0.02), raw.mul(0.05));
  const seen = mirror.uvNode as unknown as Vec2Node;
  // Cinque letture a passo uguale; la grana sposta ogni pixel di un passo al massimo e chiude i vuoti fra una e l'altra.
  const STEP = 0.0065;
  const grit = interleavedGradientNoise(screenCoordinate).sub(0.5);
  const blur = (n: number): Vec3Node => mirror.sample(seen.add(shake).add(vec2(0, grit.add(n).mul(STEP)))).rgb as unknown as Vec3Node;
  const image = blur(0).mul(0.28).add(blur(1).add(blur(-1)).mul(0.22)).add(blur(2).add(blur(-2)).mul(0.14));
  const graze = pow(max(dot(normalView, positionViewDirection), 0).oneMinus(), 3);
  const shine = mix(float(0.16), float(0.62), graze).mul(raw.mul(1.6).add(1)).mul(joints.oneMinus());
  ground.colorNode = vec4(mix(Vec('#3A3630').mul(raw.mul(2.4).add(1)).mul(joints.mul(0.7).oneMinus()), Vec('#C99852'), brass), 1);
  ground.roughnessNode = scalar(mix(float(0.52).sub(raw.mul(0.8)), 0.34, brass));
  ground.metalnessNode = scalar(brass.mul(0.85));
  ground.envNode = vec3(0);
  const pool = (x: number): FloatNode => {
    const d = spot.sub(vec2(x, 1.1)).mul(vec2(0.42, 0.6));
    return scalar(dot(d, d).negate().exp());
  };
  ground.emissiveNode = image
    .mul(mix(shine, float(0.42), brass))
    .mul(mix(vec3(1), Vec('#E0A95E'), brass))
    .add(Vec(TINT.rossa).mul(pool(-3.1)).mul(pools.x).add(Vec(TINT.blu).mul(pool(3.1)).mul(pools.y)).mul(raw.mul(2).add(1)).mul(0.1)) as unknown as Vec3Node;
  const plane = new THREE.Mesh(keep(new THREE.PlaneGeometry(64, 40)), ground);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(0, FLOOR, 5.9);
  plane.receiveShadow = true;
  environment.add(plane);

  // ---------------------------------------------------------------- luci
  const key = new THREE.SpotLight('#FFE3BC', 0, 0, 0.36, 0.55, 2);
  key.position.set(1.1, 9.2, 4.6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 4;
  key.shadow.camera.far = 16;
  key.shadow.radius = 5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  environment.add(key, key.target);
  // Controluce: stacca le lastre dal portale.
  const rim = new THREE.SpotLight('#FFC988', 110, 0, 0.5, 0.8, 2);
  rim.position.set(0, 6.2, -6.6);
  environment.add(rim, rim.target);

  // ---------------------------------------------------------------- fascio del faro e polvere
  const beamMaterial = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const facing = abs(dot(normalView, positionViewDirection));
  const drop = smoothstep(FLOOR, 8, positionWorld.y);
  beamMaterial.colorNode = vec4(Vec('#FFE2B8').mul(pow(facing, 2.6)).mul(drop.mul(0.11).add(0.008)).mul(room), 1);
  const beam = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.42, 2.9, 11.4, 64, 1, true)), beamMaterial);
  beam.position.set(0, FLOOR + 5.7, -1.1);
  environment.add(beam);

  const seedOf = (n: number): FloatNode => scalar(hash(float(instanceIndex).mul(7.13).add(n * 91.7)));
  const dustMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const wander = (n: number): FloatNode => scalar(sin(time.mul(seedOf(n).mul(0.16).add(0.05)).add(seedOf(n + 1).mul(6.28))));
  dustMaterial.positionNode = vec3(
    seedOf(1).sub(0.5).mul(6.4).add(wander(4).mul(0.4)),
    fract(seedOf(2).sub(time.mul(0.005))).mul(6).add(FLOOR),
    seedOf(3).mul(7.5).sub(5),
  ) as unknown as Vec3Node;
  dustMaterial.scaleNode = seedOf(8).mul(seedOf(9)).mul(0.022).add(0.007);
  dustMaterial.colorNode = vec4(Vec('#FFDDAE').mul(smoothstep(0.5, 0, length(uv().sub(0.5)))).mul(wander(10).mul(0.5).add(0.6)).mul(0.42).mul(room), 1);
  const dust = new THREE.Sprite(dustMaterial);
  dust.count = reducedMotion ? 60 : 150;
  dust.frustumCulled = false;
  environment.add(dust);

  // ---------------------------------------------------------------- scintille dell'urto
  // Restano sempre in scena, grandi zero: accenderle al momento dell'urto farebbe compilare lo shader proprio lì.
  const burst = uniform(9);
  const from = uniform(new THREE.Vector3());
  const sparkMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const angle = seedOf(21).mul(Math.PI * 2);
  const speed = seedOf(22).mul(4.2).add(1.4);
  const life = seedOf(23).mul(0.55).add(0.4);
  const age = burst.div(life);
  const flight = vec3(cos(angle).mul(speed), sin(angle).mul(speed).mul(0.8).add(1.3), seedOf(24).mul(3.4));
  sparkMaterial.positionNode = from.add(flight.mul(burst).mul(burst.mul(0.5).oneMinus().max(0.4))).sub(vec3(0, burst.mul(burst).mul(4.6), 0)) as unknown as Vec3Node;
  // Schegge incandescenti: strisce sottili messe nel verso in cui volano.
  sparkMaterial.rotationNode = atan(sin(angle).mul(speed).mul(0.8).add(1.3).sub(burst.mul(9.2)), cos(angle).mul(speed));
  sparkMaterial.scaleNode = vec2(speed.mul(0.045), 0.011).mul(step(age, 1)).mul(age.oneMinus().max(0)) as unknown as FloatNode;
  sparkMaterial.colorNode = vec4(mix(Vec('#FFD08A'), Vec('#FF7A1E'), age.clamp(0, 1)).mul(smoothstep(0.5, 0.05, length(uv().sub(0.5)))).mul(2.4), 1);
  const sparks = new THREE.Sprite(sparkMaterial);
  sparks.count = SPARKS;
  sparks.frustumCulled = false;
  environment.add(sparks);

  // ---------------------------------------------------------------- riflessi
  // Legati ai materiali e non alla scena: durante la compilazione a fette la scena è già tornata quella di base,
  // e i metalli compilati in quel momento resterebbero senza riflessi.
  const reflections = keep(studioReflections());
  const studio = pmremTexture(reflections) as unknown as THREE.MeshStandardNodeMaterial['envNode'];

  // ---------------------------------------------------------------- materia dei solidi
  const slots = slotInputs(PALETTE);
  const is = (name: keyof WorldPalette): FloatNode => slotValue({ [name]: 1 }, 0);
  const face = abs(normalLocal);
  // La spazzolatura segue la faccia del pezzo, come se fosse stata data prima del montaggio.
  const lie = face.z.greaterThan(0.6).select(positionLocal.xy, face.y.greaterThan(0.6).select(positionLocal.xz, positionLocal.zy)) as unknown as Vec2Node;
  const brush = texture(maps.acciaio, lie.mul(0.9).add(slots.seed.mul(0.37))).r.sub(0.4);
  const solid = keep(new THREE.MeshStandardNodeMaterial());
  solid.envNode = studio;
  const metalness = slotValue({ body: 0.75, gunmetal: 0.88, steel: 1, copper: 1, tint1: 1, tint2: 0.92, accent: 0.7, secondary: 0.7 }, 0);
  solid.colorNode = vec4(slots.color.mul(mix(float(1), brush.mul(2.4).add(1), metalness)).mul(slots.glow.mul(0.8).oneMinus()), 1);
  solid.roughnessNode = scalar(
    slotValue({ body: 0.42, gunmetal: 0.36, steel: 0.27, copper: 0.3, tint1: 0.25, tint2: 0.3, tint3: 0.24, cream: 0.42, rubber: 0.6, accent: 0.32, secondary: 0.32, glass: 0.1 }, 0.5)
      .sub(brush.mul(metalness).mul(0.55))
      .clamp(0.12, 1),
  );
  solid.metalnessNode = metalness;
  // La lente sotto le lamelle: tre anelli incisi e il cuore acceso.
  const r = length(positionLocal.xy);
  const rings = inlay(scalar(r.sub(0.112)), 0.0035).add(inlay(scalar(r.sub(0.082)), 0.002)).add(smoothstep(0.052, 0.012, r).mul(2.6)).add(0.22);
  const isLens = step(r, 0.16).mul(step(positionLocal.z, 0.06));
  solid.emissiveNode = slots.color
    .mul(is('glow'))
    .mul(slots.glow)
    .mul(mix(float(1.7), rings.mul(2.1), isLens))
    .add(slots.color.mul(slots.hover).mul(0.16)) as unknown as Vec3Node;

  for (const mesh of meshesOf(rig.root)) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }

  // ---------------------------------------------------------------- materia delle superfici
  const slabs = {
    rossa: { shown: uniform(state.shown.rossa), gold: uniform(0), broken: uniform(0), pulse: uniform(0) },
    blu: { shown: uniform(state.shown.blu), gold: uniform(0), broken: uniform(0), pulse: uniform(0) },
  };

  const slabMaterial = (side: Side): THREE.MeshStandardNodeMaterial => {
    const { shown, gold, broken, pulse } = slabs[side];
    const material = new THREE.MeshStandardNodeMaterial();
    const at = uv() as unknown as Vec2Node;
    // Le quattro lastre stanno in un foglio 2 x 2: si sceglie il quarto giusto.
    const corner = vec2(mod(shown, 2), floor(shown.div(2)).oneMinus());
    const inSheet = (p: Vec2Node): Vec2Node => p.add(corner).mul(0.5) as unknown as Vec2Node;
    const RELIEF = 0.085;
    const raised = scalar(texture(maps.rilievo, inSheet(at)).level(float(0)).r).sub(0.3).max(0).mul(RELIEF);
    material.positionNode = positionLocal.add(vec3(0, 0, raised)) as unknown as Vec3Node;

    const crack = texture(keep(fractureMap(side)), at).rg;
    const distance = crack.r.oneMinus().mul(REACH);
    const wide = mix(0.018, 0.0085, crack.g);
    const reached = smoothstep(crack.g.sub(0.02), crack.g.add(0.02), gold.mul(1.08));
    const seam = smoothstep(wide, wide.mul(0.72), distance).mul(reached);

    const [ex, ey] = [1 / 1280, 1 / 2048];
    const lift = (dx: number, dy: number): FloatNode => scalar(texture(maps.rilievo, inSheet(at).add(vec2(dx, dy))).r);
    const slope = vec2(lift(ex, 0).sub(lift(-ex, 0)).div(ex * 4 * SLAB.w), lift(0, ey).sub(lift(0, -ey)).div(ey * 4 * SLAB.h)).mul(RELIEF * 1.5);
    material.normalNode = transformNormalToView(vec3(slope.mul(seam.oneMinus()).negate(), 1).normalize());

    const sheet = texture(maps.colore, inSheet(at)).rgb;
    const code = texture(maps.materia, inSheet(at)).r;
    const isMetal = smoothstep(0.72, 0.95, code);
    const isEnamel = smoothstep(0.28, 0.06, code);
    const enamel = Vec(ENAMEL[side]).mul(pow(sheet, vec3(1.15))).mul(1.9);
    const plain = mix(sheet, enamel, isEnamel);
    const kintsugi = Vec('#F0BE58');
    material.colorNode = vec4(mix(plain, kintsugi, seam), 1);
    material.metalnessNode = scalar(max(isMetal, isEnamel.mul(0.62)).max(seam));
    material.roughnessNode = scalar(mix(mix(mix(float(0.36), float(0.29), isMetal), 0.24, isEnamel), 0.2, seam));

    // Il filo acceso lungo il bordo dice di chi è la lastra; si carica prima dell'urto.
    const p = abs(at.sub(0.5)).mul(vec2(SLAB.w, SLAB.h));
    const half = vec2(SLAB.w / 2, SLAB.h / 2);
    const edge = max(max(p.x.sub(half.x), p.y.sub(half.y)), p.x.add(p.y).sub(SLAB.w / 2 + SLAB.h / 2 - SLAB.cut).div(Math.SQRT2));
    const line = smoothstep(0.011, 0.004, abs(edge.add(0.03)));
    const front = smoothstep(0.16, 0, abs(gold.mul(1.08).sub(crack.g))).mul(step(0.004, gold)).mul(step(gold, 0.985));
    const frost = smoothstep(0.02, 0.002, distance).mul(broken);
    material.emissiveNode = Vec(TINT[side])
      .mul(line)
      .mul(float(1.5).add(charge.mul(3.4)).add(pulse.mul(2.6)))
      .add(kintsugi.mul(seam).mul(front.mul(5).add(0.4)))
      .add(vec3(1, 0.96, 0.9).mul(frost).mul(0.9))
      .add(enamel.mul(isEnamel).mul(charge.mul(0.5).add(pulse.mul(0.35)).add(0.05))) as unknown as Vec3Node;
    return material;
  };

  const seatMaterial = (side: Side, map: THREE.Texture): THREE.MeshStandardNodeMaterial => {
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.16, metalness: 0 });
    const texel = texture(map).rgb;
    const tracks = texture(side === 'rossa' ? maps.rosso : maps.blu, uv()).rgb;
    const dark = smoothstep(0.03, 0.005, max(texel.r, max(texel.g, texel.b)));
    material.colorNode = vec4(texel.mul(0.3), 1);
    material.emissiveNode = pow(texel, vec3(1.25)).mul(slabs[side].pulse.mul(0.35).add(0.5)).add(tracks.mul(dark).mul(0.85)) as unknown as Vec3Node;
    return material;
  };

  const dialMaterial = (): THREE.MeshStandardNodeMaterial => {
    const material = new THREE.MeshStandardNodeMaterial();
    const texel = texture(keep(dialPrint())).rgb;
    const p = uv().sub(0.5) as unknown as Vec2Node;
    const d = length(p);
    const onSteel = smoothstep(0.394, 0.391, d);
    const out = p.div(max(d, 0.01));
    // Rabesco inciso: due onde che si incrociano, come sul disco vero.
    const turn = atan(p.y, p.x).mul(12);
    const lace = (s: number): FloatNode => scalar(smoothstep(0.8, 0.98, cos(d.mul(118).add(sin(turn).mul(s).mul(d.mul(9))))));
    // Da lontano le linee sarebbero più fitte dei pixel: allora sfumano.
    const etched = max(lace(1), lace(-1)).mul(smoothstep(0.011, 0.004, fwidth(d))).mul(smoothstep(0.21, 0.23, d)).mul(smoothstep(0.38, 0.36, d));
    const grooves = texture(maps.acciaio, vec2(0.37, d.mul(5.5))).r.sub(0.4).add(texture(maps.acciaio, vec2(0.71, d.mul(13))).r.sub(0.4));
    const slot = smoothstep(0.012, 0.009, abs(p.y)).mul(smoothstep(0.225, 0.23, abs(p.x))).mul(smoothstep(0.365, 0.36, abs(p.x)));
    const isGold = smoothstep(0.12, 0.3, texel.r);
    const steelTone = vec3(0.7, 0.71, 0.73).mul(etched.mul(0.45).oneMinus()).mul(slot.mul(0.93).oneMinus());
    material.colorNode = vec4(mix(texel, steelTone, onSteel), 1);
    material.metalnessNode = scalar(max(onSteel.mul(slot.oneMinus()), isGold));
    material.roughnessNode = scalar(mix(float(0.22), float(0.26), onSteel));
    material.normalNode = transformNormalToView(vec3(out.mul(grooves.mul(2.6).add(etched.mul(0.08))).mul(onSteel), 1).normalize());
    material.emissiveNode = texel.mul(isGold).mul(onSteel.oneMinus()).mul(0.28) as unknown as Vec3Node;
    return material;
  };

  /** Ottone inciso, avorio smaltato e tasti: la stampa dice dove c'è inchiostro. */
  const plateMaterial = (map: THREE.Texture, isBrass: boolean): THREE.MeshStandardNodeMaterial => {
    const material = new THREE.MeshStandardNodeMaterial();
    const texel = texture(map).rgb;
    if (!isBrass) {
      material.colorNode = vec4(texel.mul(0.62), 1);
      material.roughnessNode = scalar(mix(float(0.5), float(0.22), smoothstep(0.1, 0.4, texel.g)));
      return material;
    }
    const bare = smoothstep(0.08, 0.28, texel.r.min(texel.g));
    const worn = texture(maps.ottone, uv().mul(vec2(1, 0.9))).rgb;
    const depth = (dx: number, dy: number): FloatNode => {
      const t = texture(map, uv().add(vec2(dx, dy))).rgb;
      return scalar(smoothstep(0.05, 0.4, t.r.min(t.g)));
    };
    const slope = vec2(depth(0.0014, 0).sub(depth(-0.0014, 0)), depth(0, 0.0085).sub(depth(0, -0.0085)));
    material.normalNode = transformNormalToView(vec3(slope.mul(-0.75), 1).normalize());
    material.colorNode = vec4(mix(texel.mul(0.55), worn.mul(vec3(1.75, 1.6, 1.4)), bare), 1);
    material.metalnessNode = bare;
    material.roughnessNode = scalar(mix(float(0.55), float(0.34).sub(worn.r.sub(0.35).mul(0.35)), bare));
    return material;
  };

  const dress = (map: THREE.Texture): THREE.MeshStandardNodeMaterial => {
    if (map.name === 'lastra-rossa') return slabMaterial('rossa');
    if (map.name === 'lastra-blu') return slabMaterial('blu');
    if (map.name === 'sedi-rossa') return seatMaterial('rossa', map);
    if (map.name === 'sedi-blu') return seatMaterial('blu', map);
    if (map.name === 'quadrante') return dialMaterial();
    return plateMaterial(map, map.name === 'targa');
  };
  // Le otto schegge di una lastra sono la stessa faccia: un materiale solo.
  const dressed = new Map<THREE.Texture, THREE.MeshStandardNodeMaterial>();
  const surface = ({ map }: WorldSurface): THREE.NodeMaterial => {
    const material = dressed.get(map) ?? dress(map);
    material.envNode = studio;
    dressed.set(map, material);
    return material;
  };

  // ---------------------------------------------------------------- tempo
  const wash = new THREE.Color();
  const red = new THREE.Color(TINT.rossa);
  const blue = new THREE.Color(TINT.blu);
  /** -1 = la sala è rossa, 1 = blu. */
  let lean = 0;
  let glow = 0;
  const values = [0, 0, 0];
  const sent = [-1, -1, -1];

  const follow = (dt: number, speed: number): number => (reducedMotion ? 1 : Math.min(1, dt * speed));

  return {
    environment,
    background: new THREE.Color('#050507'),
    reflections: { map: reflections, intensity: 0.62 },
    solid,
    surface,
    compose({ source, uv: at, color }) {
      const halo = keep(bloom(source, 0.26, 0.6, 1));
      const vignette = smoothstep(1.35, 0.3, length(squareUv(at).mul(vec2(0.74, 1.05)))).mul(0.62).add(0.38);
      const graded = acesFilmicToneMapping(color(at).rgb.add(halo.rgb).mul(vignette), float(1.05)) as unknown as Vec3Node;
      // Fili d'ottone e feritoie sono più sottili di un pixel: il filtro lavora su valori vicini a quelli che vede l'occhio.
      const flat = keep(rtt(vec4(graded.clamp(0, 1).sqrt(), 1)));
      const smooth = fxaa(flat) as unknown as Vec4Node;
      return smooth.rgb.mul(smooth.rgb) as unknown as Vec3Node;
    },
    wipeSeconds: WIPE,
    wipe(at, progress) {
      // Il diaframma del piedistallo: otto lamelle si chiudono sulla base e si riaprono dentro il caveau.
      const p = squareUv(at);
      const d = length(p).max(1e-4);
      const closing = smoothstep(0, 0.42, progress);
      const opening = smoothstep(0.5, 1, progress);
      const WIDE = 1.9;
      const aperture = mix(mix(float(WIDE), 0, closing), WIDE, opening);
      const spin = progress.mul(1.5);
      const a = atan(p.y, p.x).add(spin);
      const EIGHTH = Math.PI / 4;
      const inFace = mod(a.add(EIGHTH / 2), EIGHTH).sub(EIGHTH / 2);
      const isHole = step(d.mul(cos(inFace)), aperture);
      // Le lamelle partono tangenti al foro: l'angolo di tangenza dice a quale appartiene il punto.
      const tangent = a.sub(acos(aperture.div(d).clamp(0, 1)));
      const blade = fract(tangent.div(EIGHTH));
      const across = blade.mul(EIGHTH).mul(d);
      const steel = mix(Vec('#4F647E'), Vec('#141B29'), smoothstep(0, 0.32, across)).mul(0.62);
      const shine = smoothstep(0.35, 1, sin(tangent.mul(2).add(0.8))).mul(0.16);
      const hue = steel.add(Vec('#8FA6C4').mul(shine)).add(Vec('#C9D6E2').mul(smoothstep(0.006, 0.001, across)).mul(0.75));
      const cover = isHole.oneMinus();
      return {
        mask: step(0.46, progress) as unknown as FloatNode,
        front: vec4(hue.mul(cover), cover) as unknown as Vec4Node,
      };
    },
    view: { elevation: 0.1, distance: 1.02, yaw: 0.06, pitch: 0, isGrounded: true },
    onEnter() {
      burst.value = 9;
      sent.fill(-1);
    },
    onLeave() {
      for (const name of SIGNALS) signal(name, 0);
    },
    onImpact(_origin, strength) {
      if (reducedMotion || strength < 0.8 || state.winner === null) return;
      // Le scintille partono dal punto in cui la lastra si crepa.
      const loser: Side = state.winner === 'rossa' ? 'blu' : 'rossa';
      const [x, y] = fractureOf(loser).impact;
      rig.root.getObjectByName(`volo-${loser}`)?.localToWorld(from.value.set(x, y, SLAB.t));
      burst.value = 0;
    },
    update({ dt, time: now }) {
      if (!reducedMotion) time.value = now;
      // La sala scivola di lato con la camera: il portale resta sempre dietro alle lastre.
      vault.group.position.x = (camera.position.x * -12.6) / Math.max(1, camera.position.z);

      open.value += (state.iris - open.value) * follow(dt, 9);
      charge.value += (state.charge - charge.value) * follow(dt, 14);
      burst.value += dt;

      const target = state.winner === null ? 0 : state.winner === 'rossa' ? -1 : 1;
      lean += (target - lean) * follow(dt, 3.2);
      glow += ((state.winner === null ? 0 : 1) - glow) * follow(dt, 3.2);
      // Prima dell'urto la sala trattiene il fiato, poi prende il colore di chi ha vinto.
      room.value = 1 - charge.value * 0.55;
      wash.copy(red).lerp(blue, lean * 0.5 + 0.5);
      tide.value.copy(wash).multiplyScalar(0.5 * glow * Math.abs(lean));

      key.intensity = 330 * (1 - charge.value * 0.3);
      pools.value.set(0.3 + charge.value * 0.9 + Math.max(0, -lean) * 0.7, 0.4 + charge.value * 1.1 + Math.max(0, lean) * 0.9);

      for (const side of SIDES) {
        const slab = slabs[side];
        slab.shown.value = state.shown[side];
        slab.gold.value = state.gold[side];
        slab.broken.value = state.broken[side];
        slab.pulse.value += ((state.winner === side ? 1 : 0) - slab.pulse.value) * follow(dt, 5);
      }

      values[0] = state.score.rossa / 7;
      values[1] = state.score.blu / 7;
      values[2] = Math.round(charge.value * 25) / 25;
      for (let i = 0; i < SIGNALS.length; i++) {
        if (values[i] === sent[i]) continue;
        sent[i] = values[i]!;
        signal(SIGNALS[i]!, values[i]!);
      }
    },
    dispose() {
      for (const thing of trash) thing.dispose();
      mirror.dispose();
      key.dispose();
      rim.dispose();
      for (const map of Object.values(maps)) map.dispose();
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
