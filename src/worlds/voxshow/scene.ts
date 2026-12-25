import { RectAreaLightTexturesLib } from 'three/addons/lights/RectAreaLightTexturesLib.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  acesFilmicToneMapping,
  atan,
  cos,
  dot,
  float,
  Fn,
  fract,
  hash,
  instanceIndex,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  normalView,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { loadModel, type Model } from '../../engine/models';
import { slotInputs, slotValue, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { buildHall, HALL_FLOOR, SCREEN } from './hall';

/**
 * VOXSHOW, "Sala buia": lo schermo è la luce principale, il copione sta sotto la lampada del leggio.
 * La barra che attraversa e il cerchio che chiude (streamer e punch) sono quelli del gioco, con i suoi tempi.
 */

/** Le tinte degli studi della versione 3D (`VoxDemoRoom.cpp`, `leggio.py`), appena schiarite per lo schermo di un sito. */
const PALETTE: WorldPalette = {
  body: '#7E3F26',
  chalk: '#F6E9CE',
  accent: '#D8A24A',
  secondary: '#ECE4D3',
  steel: '#9A978F',
  gunmetal: '#2A2D31',
  rubber: '#17191B',
  copper: '#C28A45',
  tint1: '#6A4229',
  tint2: '#1F6166',
  tint3: '#C75A30',
  glow: '#FFD79A',
  signal: '#F0301C',
  glass: '#0C0D0E',
  cream: '#E9D9B4',
  board: '#29251F',
};

const STREAMER = 0.44;
const PUNCH = 0.32;

const Vec = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** La sala vera del gioco si scarica insieme alla scena. */
export async function loadScene(): Promise<WorldFactory> {
  const model = await loadModel('voxshow/sala.glb');
  return (context) => createWorld(context, model);
}

function createWorld({ rig, reducedMotion, signal }: WorldContext, model: Model): World {
  THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());

  const time = uniform(0);
  /** 0-1: la barra che attraversa lo schermo; fuori da lì non si vede. */
  const streamer = uniform(-1);
  /** 1 = cerchio appena acceso, 0 = spento. */
  const punch = uniform(0);
  const rec = uniform(0);

  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- la scena proiettata: un traghetto nella nebbia, disegnato qui
  const film = Fn(([at]: [Vec2Node]) => {
    const p = vec2(at.x.sub(0.5).mul(SCREEN.w / SCREEN.h), at.y).toVar();
    const horizon = 0.36;
    const drift = mx_noise_float(vec3(p.x.mul(1.3).add(time.mul(0.03)), p.y.mul(4), time.mul(0.05))).mul(0.5).add(0.5);
    const sky = mix(Vec('#E5A25A'), Vec('#2C5562'), smoothstep(horizon - 0.02, 0.98, p.y.add(drift.mul(0.12))));
    const sun = smoothstep(0.62, 0, length(vec2(p.x.add(0.42), p.y.sub(horizon + 0.05).mul(1.5))));
    const color = mix(sky, Vec('#FFD9A0'), sun.mul(0.75)).toVar();

    // Faro: torre scura e fascio che gira.
    const lamp = vec2(0.6, 0.68);
    const turn = time.mul(0.55);
    const toLamp = p.sub(lamp);
    const reach = cos(turn);
    const wedge = smoothstep(0.075, 0, abs(atan(toLamp.y, toLamp.x.mul(reach.sign())))).mul(pow(abs(reach), 3));
    color.addAssign(Vec('#FFE2B4').mul(wedge).mul(smoothstep(1.9, 0.05, abs(toLamp.x))).mul(0.55));
    color.addAssign(Vec('#FFE2B4').mul(smoothstep(0.11, 0, length(toLamp))).mul(0.9));
    const tower = step(abs(toLamp.x), mix(0.042, 0.022, smoothstep(horizon, 0.66, p.y))).mul(step(p.y, 0.64));
    color.assign(mix(color, Vec('#33434A'), tower.mul(0.86)));

    // Traghetto: scafo, due ponti, fumaiolo, finestre accese.
    const boat = vec2(p.x.sub(mix(-0.95, 0.35, fract(time.mul(0.006).add(0.42)))), p.y.sub(horizon).sub(sin(time.mul(0.7)).mul(0.004)));
    const slab = (cx: number, cy: number, hw: number, hh: number) => step(abs(boat.x.sub(cx)), hw).mul(step(abs(boat.y.sub(cy)), hh));
    const hull = step(abs(boat.x), float(0.4).add(boat.y.mul(0.5))).mul(step(abs(boat.y.sub(0.028)), 0.034));
    const ship = max(max(hull, slab(-0.04, 0.085, 0.31, 0.026)), max(max(slab(-0.08, 0.13, 0.21, 0.022), slab(-0.14, 0.185, 0.035, 0.036)), slab(0.1, 0.17, 0.006, 0.05)));
    color.assign(mix(color, Vec('#24353C'), ship.mul(0.82)));
    const row = step(abs(fract(boat.x.mul(26)).sub(0.5)), 0.2).mul(max(slab(-0.04, 0.088, 0.29, 0.007), slab(-0.08, 0.132, 0.19, 0.006)));
    color.addAssign(Vec('#FFC98A').mul(row).mul(1.25));

    // Mare: la luce si rompe in righe orizzontali.
    const depth = float(horizon).sub(p.y);
    const wave = mx_noise_float(vec3(p.x.mul(3.2), p.y.mul(46).add(time.mul(0.35)), time.mul(0.22))).mul(0.5).add(0.5);
    const glint = smoothstep(0.52, 0.86, wave).mul(smoothstep(0.75, 0, abs(p.x.add(0.42))).mul(0.85).add(0.16));
    const sea = mix(Vec('#4C6A6C'), Vec('#122A32'), smoothstep(0, horizon, depth)).add(Vec('#F4B26C').mul(glint).mul(0.62));
    color.assign(mix(color, sea, step(0, depth)));
    // Banchi di nebbia davanti a tutto.
    const haze = smoothstep(0.2, 0, abs(p.y.sub(horizon + 0.02))).mul(drift);
    color.assign(mix(color, Vec('#C9B699'), haze.mul(0.42)));

    // Registrando la scena si abbassa, poi passano la barra e il cerchio.
    color.mulAssign(mix(1, 0.42, rec));
    const bar = smoothstep(0.012, 0.007, abs(at.x.sub(streamer)));
    color.assign(mix(color, vec3(1.5, 1.42, 1.25), bar));
    const disc = smoothstep(0.005, -0.005, length(vec2(p.x, p.y.sub(0.5))).sub(mix(0.05, 0.3, punch)));
    color.assign(mix(color, vec3(1.9, 1.8, 1.6), disc.mul(step(0.001, punch))));
    const edge = smoothstep(0, 0.012, min(min(at.x, at.x.oneMinus()), min(at.y, at.y.oneMinus())));
    return color.mul(edge);
  });

  const canvas = new THREE.Group();
  environment.add(canvas);
  const screenMaterial = keep(new THREE.MeshBasicNodeMaterial());
  screenMaterial.colorNode = vec4((film as unknown as (at: Vec2Node) => Vec3Node)(uv() as unknown as Vec2Node).mul(1.15), 1);
  const screen = new THREE.Mesh(keep(new THREE.PlaneGeometry(SCREEN.w, SCREEN.h)), screenMaterial);
  screen.position.set(0, SCREEN.y, SCREEN.z);
  canvas.add(screen);

  // ---------------------------------------------------------------- sala
  const place = (geometry: THREE.BufferGeometry, material: THREE.Material, at: [number, number, number], parent: THREE.Object3D = environment): THREE.Mesh => {
    const mesh = new THREE.Mesh(keep(geometry), material);
    mesh.position.set(...at);
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const gold = keep(new THREE.MeshBasicNodeMaterial());
  gold.colorNode = vec4(Vec('#F0A43A').mul(mix(0.85, 0.12, rec)), 1);
  /** Luci di sala: in proiezione restano accese solo quelle basse, e si spengono quasi del tutto quando si registra. */
  const house = uniform(1);
  const hall = buildHall(model, house as unknown as FloatNode);
  disposables.push(hall);
  canvas.add(hall.group);

  // Pedana del leggio: legno scuro che riflette lo schermo.
  const planks = keep(new THREE.MeshStandardNodeMaterial({ metalness: 0 }));
  const plank = positionWorld.x.div(0.62);
  const boardTone = hash(plank.floor()).mul(0.45).add(0.65);
  const fibre = mx_noise_float(vec3(positionWorld.x.mul(9), 0, positionWorld.z.mul(0.7).add(hash(plank.floor()).mul(40)))).mul(0.28).add(0.9);
  const seam = smoothstep(0, 0.022, min(fract(plank), fract(plank).oneMinus()));
  planks.colorNode = vec4(Vec('#2E1B10').mul(boardTone).mul(fibre).mul(seam.mul(0.75).add(0.25)), 1);
  planks.roughnessNode = mix(0.42, 0.6, fibre.mul(0.5)) as unknown as FloatNode;
  // È alta come un palco: in verticale la camera arretra oltre il bordo e ne vede il frontale.
  place(new THREE.BoxGeometry(23, 8, 14), planks, [0, HALL_FLOOR - 4, 4.4]);
  place(new THREE.BoxGeometry(23, 0.03, 0.03), gold, [0, HALL_FLOOR - 0.05, -2.62]).receiveShadow = false;

  // ---------------------------------------------------------------- luci
  /** La luce che esce dallo schermo: riflessi estesi da una, ombre lunghe dall'altra. */
  const area = new THREE.RectAreaLight('#FFFFFF', 5, SCREEN.w, SCREEN.h);
  area.position.set(0, SCREEN.y, SCREEN.z + 0.1);
  area.rotation.y = Math.PI;
  canvas.add(area);
  const back = new THREE.SpotLight('#FFFFFF', 700, 0, 0.42, 1, 2);
  back.position.set(0, 3.2, -13);
  back.target.position.set(0, -0.6, 0);
  back.castShadow = true;
  back.shadow.mapSize.set(1024, 1024);
  back.shadow.camera.near = 6;
  back.shadow.camera.far = 26;
  back.shadow.radius = 5;
  back.shadow.bias = -0.0006;
  back.shadow.normalBias = 0.03;
  canvas.add(back);
  environment.add(back.target);
  // Un filo di luce calda davanti: quanto basta a leggere la materia dell'oggetto.
  const front = new THREE.SpotLight('#FFCB9A', 60, 0, 0.6, 1, 2);
  front.position.set(3.6, 3.4, 6.4);
  front.target.position.set(0, 0, 0);
  environment.add(front, front.target);
  const fill = new THREE.HemisphereLight('#7C8F92', '#3A2414', 0.32);
  environment.add(fill);
  const lampLight = new THREE.SpotLight('#FFC477', 14, 6, 1.05, 0.9, 1.6);
  environment.add(lampLight, lampLight.target);
  const redLight = new THREE.PointLight('#FF3A26', 0, 9, 1.6);
  environment.add(redLight);

  // ---------------------------------------------------------------- fascio del proiettore e polvere
  const beamMaterial = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  const facing = abs(dot(normalView, positionViewDirection));
  const smoke = mx_noise_float(vec3(positionWorld.xy.mul(0.7), positionWorld.z.mul(0.16).add(time.mul(0.1)))).mul(0.35).add(0.75);
  beamMaterial.colorNode = vec4(
    mix(Vec('#F2C48C'), Vec('#A9C4C8'), 0.35)
      .mul(pow(facing, 2.2))
      .mul(smoke)
      .mul(smoothstep(12, -6, positionWorld.z))
      .mul(mix(0.085, 0.03, rec)),
    1,
  );
  const beam = new THREE.Mesh(keep(beamGeometry()), beamMaterial);
  canvas.add(beam);

  const dustMaterial = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const seedOf = (n: number): FloatNode => hash(float(instanceIndex).mul(7.13).add(n * 91.7)) as unknown as FloatNode;
  const wander = (n: number): FloatNode => sin(time.mul(seedOf(n).mul(0.16).add(0.05)).add(seedOf(n + 1).mul(6.28))) as unknown as FloatNode;
  dustMaterial.positionNode = vec3(
    seedOf(1).sub(0.5).mul(9).add(wander(4).mul(0.5)),
    fract(seedOf(2).add(time.mul(0.006))).mul(4.6).sub(0.6).add(wander(6).mul(0.2)),
    seedOf(3).mul(10).sub(8),
  ) as unknown as Vec3Node;
  dustMaterial.scaleNode = seedOf(8).mul(seedOf(9)).mul(0.028).add(0.008);
  dustMaterial.colorNode = vec4(Vec('#FFDDAE').mul(smoothstep(0.5, 0, length(uv().sub(0.5)))).mul(wander(10).mul(0.5).add(0.6)).mul(0.5).mul(mix(1, 0.35, rec)), 1);
  const dust = new THREE.Sprite(dustMaterial);
  dust.count = reducedMotion ? 60 : 150;
  dust.frustumCulled = false;
  environment.add(dust);

  // ---------------------------------------------------------------- materia dell'oggetto
  const slots = slotInputs(PALETTE);
  const is = (name: keyof WorldPalette): FloatNode => slotValue({ [name]: 1 }, 0);
  const wood = is('tint1');
  const lens = is('signal');
  const local = positionLocal;
  // Coordinate in metri del modello: la grana ha la misura di quella vera.
  const grain = mx_noise_float(vec3(local.x.mul(6), local.y.mul(60), local.z.mul(60).add(slots.seed.mul(5)))).mul(0.4).add(0.95);
  const hide = mx_noise_float(local.mul(420)).mul(0.22).add(1);
  const solid = keep(new THREE.MeshStandardNodeMaterial());
  const tone = slots.color.mul(mix(1, grain, wood)).mul(mix(1, hide, is('body')));
  // A lampada spenta il vetro rosso della spia è bruno scuro.
  const unlit = mix(tone, Vec('#3A120C'), lens.mul(slots.glow.oneMinus()));
  solid.colorNode = vec4(unlit.mul(slots.glow.mul(0.4).oneMinus()), 1);
  solid.roughnessNode = slotValue({ steel: 0.34, gunmetal: 0.5, copper: 0.3, rubber: 0.78, tint1: 0.42, tint2: 0.3, tint3: 0.35, cream: 0.9, chalk: 0.35, body: 0.62, signal: 0.24 }, 0.6);
  solid.metalnessNode = slotValue({ steel: 0.86, gunmetal: 0.4, copper: 0.88 }, 0);
  solid.emissiveNode = slots.color.mul(slots.glow.mul(mix(3.6, 2.2, lens))).add(slots.color.mul(slots.hover).mul(0.2)) as unknown as Vec3Node;

  for (const mesh of meshesOf(rig.root)) {
    // Il velo dell'antipop lascia passare la luce: la sua ombra è quella del cerchio.
    mesh.castShadow = mesh.parent?.name !== 'velo-vero';
    mesh.receiveShadow = true;
  }
  const capsule = rig.root.getObjectByName('led:solid');
  const lamp = rig.root.getObjectByName('lamp');
  const sign = rig.root.getObjectByName('sign');
  const page = rig.root.getObjectByName('stack');

  // ---------------------------------------------------------------- tempo
  const point = new THREE.Vector3();
  const teal = new THREE.Color('#8FB4B8');
  const amber = new THREE.Color('#F2BE86');
  const white = new THREE.Color('#FFF6E4');
  let level = 0;
  let wasRecording = false;
  const aside = { x: 0 };
  /** Secondi dall'inizio del segnale di attacco, -1 = nessuno in corso. */
  let cue = -1;

  return {
    environment,
    background: new THREE.Color('#060504'),
    solid,
    surface({ map, printed }) {
      if (!printed) {
        // Il velo dell'antipop è nylon nero: conta solo quanta trama c'è, il resto è aria.
        const nylon = new THREE.MeshStandardNodeMaterial({ color: PALETTE.glass, roughness: 0.95, transparent: true, depthWrite: false, side: THREE.DoubleSide });
        nylon.opacityNode = texture(map).r as unknown as FloatNode;
        return nylon;
      }
      const paper = new THREE.MeshStandardNodeMaterial({ roughness: 0.93 });
      paper.colorNode = vec4(texture(map).rgb.mul(mx_noise_float(uv().mul(90)).mul(0.05).add(0.98)), 1);
      return paper;
    },
    compose({ source, uv: at, color }) {
      const halo = keep(bloom(source, 0.42, 0.55, 0.82)) as unknown as THREE.TextureNode;
      const lit = color(at).rgb.add(halo.rgb);
      const q = squareUv(at);
      const vignette = smoothstep(1.25, 0.35, length(q.mul(vec2(0.82, 1.05)))).mul(0.55).add(0.45);
      return acesFilmicToneMapping(lit.mul(vignette), float(1.12)) as unknown as Vec3Node;
    },
    wipeSeconds: STREAMER + PUNCH,
    wipe(at, progress) {
      // Streamer e punch: la barra attraversa e scopre la sala, il cerchio lampeggia e si chiude.
      const cross = STREAMER / (STREAMER + PUNCH);
      const x = progress.div(cross);
      const mask = step(at.x, x.sub(0.001));
      const bar = smoothstep(0.006, 0.003, abs(at.x.sub(x)));
      const close = smoothstep(cross, 1, progress);
      const disc = smoothstep(0.003, -0.003, length(squareUv(at)).sub(close.oneMinus().mul(0.16))).mul(step(cross, progress)).mul(step(close, 0.999));
      const alpha = max(bar, disc);
      return { mask: mask as unknown as FloatNode, front: vec4(vec3(1, 0.95, 0.84).mul(alpha), alpha) as unknown as Vec4Node };
    },
    view: { elevation: 0.09, yaw: 0.16, pitch: 0, isGrounded: true },
    shots: {
      // Seduti in platea: davanti c'è solo il telo.
      telo: {
        get look() {
          return [canvas.position.x + aside.x * (-14 - SCREEN.z), SCREEN.y - 0.6, -14] as const;
        },
        distance: 1.15,
        elevation: -0.02,
        fov: 46,
      },
      // Sopra la spalla di chi legge.
      copione: { look: [-1.02, 0, -0.1], distance: 0.42, elevation: 0.32, orbit: -0.2, yaw: 0.05, fov: 30 },
      // Il punto di vista di chi parla: capsula e filtro.
      microfono: { look: [0.42, 0.5, -0.2], distance: 0.46, elevation: -0.1, orbit: 0.42, fov: 26 },
      insegna: { look: [-1.1, 0.86, -0.5], distance: 0.5, elevation: -0.2, orbit: 0.38, roll: -0.035, fov: 34 },
    },
    onEnter() {
      wasRecording = false;
      cue = -1;
    },
    onLeave() {
      signal('--rec', 0);
      signal('--on-air', 0);
    },
    update({ dt, time: now, audio, aside: side }) {
      if (!reducedMotion) time.value = now;
      aside.x = side.x;
      // Lo schermo resta dietro all'oggetto anche quando la camera si sposta per fare posto alla pagina.
      canvas.position.x = side.x * SCREEN.z * 0.86;

      const isRecording = Number(capsule?.userData.glow ?? 0) > 0.05;
      if (isRecording !== wasRecording) {
        wasRecording = isRecording;
        // Il tasto della consolle cambia subito, senza aspettare il segnale di attacco.
        signal('--on-air', isRecording ? 1 : 0);
        cue = isRecording && !reducedMotion ? 0 : -1;
      }
      if (cue >= 0) {
        cue += dt;
        streamer.value = cue < STREAMER ? cue / STREAMER : -1;
        punch.value = cue < STREAMER ? 0 : Math.max(0, 1 - (cue - STREAMER) / PUNCH);
        if (cue > STREAMER + PUNCH) cue = -1;
      } else {
        streamer.value = -1;
        punch.value = 0;
      }
      // La spia si accende quando il cerchio ha finito, come nel gioco.
      const target = isRecording && cue < 0 ? 1 : 0;
      const before = level;
      level = reducedMotion ? target : level + (target - level) * Math.min(1, dt * 9);
      rec.value = level;
      if (Math.abs(before - level) > 0.0005 || (level > 0 && level < 0.002)) signal('--rec', level < 0.002 ? 0 : level);

      // Il colore medio della scena proiettata è il colore della sala: cambia quando il fascio del faro passa.
      const sweep = Math.abs(Math.cos(time.value * 0.55)) ** 3;
      const flash = punch.value * 0.45;
      area.color.copy(teal).lerp(amber, 0.42 + sweep * 0.25).lerp(white, Math.min(1, flash));
      back.color.copy(area.color);
      const dim = (1 - level * 0.62) * (1 + sweep * 0.12 + flash);
      area.intensity = 1.9 * dim;
      back.intensity = 300 * dim;
      front.intensity = 185 * (1 - level * 0.72);
      fill.intensity = 0.7 * (1 - level * 0.6);

      if (lamp && page) {
        lamp.getWorldPosition(lampLight.position);
        lampLight.position.y += 0.18;
        lampLight.position.z += 0.5;
        page.getWorldPosition(lampLight.target.position);
        lampLight.target.position.y -= 0.25;
        lampLight.intensity = 3.4 + level * 2.6;
      }
      if (sign) {
        sign.getWorldPosition(point);
        redLight.position.set(point.x, point.y - 0.1, point.z + 0.7);
        redLight.intensity = level * (16 + audio.bass * 10);
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      back.dispose();
      front.dispose();
      lampLight.dispose();
    },
  };
};

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) found.push(object);
  });
  return found;
}

/** Tronco di cono schiacciato dal proiettore, sopra le nostre teste, fino ai bordi dello schermo. */
function beamGeometry(): THREE.BufferGeometry {
  const from = { x: 0, y: 11.5, z: 18, rx: 0.3, ry: 0.15 };
  const to = { x: 0, y: SCREEN.y, z: SCREEN.z + 0.3, rx: SCREEN.w * 0.5, ry: SCREEN.h * 0.5 };
  const rings = 22;
  const sides = 40;
  const positions: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const rx = from.rx + (to.rx - from.rx) * t;
      const ry = from.ry + (to.ry - from.ry) * t;
      positions.push(from.x + Math.cos(a) * rx, from.y + (to.y - from.y) * t + Math.sin(a) * ry, from.z + (to.z - from.z) * t);
      if (r < rings && s < sides) {
        const i = r * (sides + 1) + s;
        index.push(i, i + 1, i + sides + 1, i + 1, i + sides + 2, i + sides + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
