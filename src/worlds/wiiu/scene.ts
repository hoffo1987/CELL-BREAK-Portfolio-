import * as THREE from 'three/webgpu';
import {
  abs,
  cos,
  dot,
  float,
  fract,
  hash,
  instanceIndex,
  interleavedGradientNoise,
  length,
  lights,
  max,
  min,
  mix,
  neutralToneMapping,
  normalView,
  positionViewDirection,
  pow,
  screenCoordinate,
  screenSize,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  userData,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { chamferRect, extrude } from '../../engine/artifacts/kit';
import { slotInputs, slotValue, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { createNotice, NOTICE, NOTICE_SHEET } from './notice';
import { type MedalState, TOAST_SECONDS } from './objectives';
import { card, cardMaterial, fibre, MASK_ASPECT, paperGrain, softShadow, studioReflections, waveMask, woodTone } from './paper';
import { buildTheatre, type Prop } from './theatre';

/**
 * WII U ACHIEVEMENTS, "teatrino di carta": tutto è cartoncino tagliato e fotografato da vicino, con la luce di
 * una finestra a sinistra. Tinte e tempi sono quelli del programma (GameStyle.cs, Notification.cs).
 */

const PALETTE: WorldPalette = {
  body: '#747067',
  chalk: '#FBF7EC',
  accent: '#2A9FCB',
  secondary: '#FCF2D6',
  steel: '#C3C8C7',
  gunmetal: '#6C7480',
  rubber: '#343A40',
  copper: '#F2A766',
  tint1: '#0B4C86',
  tint2: '#FFC03E',
  tint3: '#55AE3C',
  glow: '#FFE296',
  signal: '#DB4334',
  glass: '#E6EAEC',
  cream: '#FCF0D0',
  board: '#8E5B34',
};

export async function loadScene(): Promise<WorldFactory> {
  return createWorld;
}

const Vec = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Il cartiglio con la sua cornice, e la profondità a cui scende: un dito davanti alla medaglia. */
const FRAME = { w: NOTICE.w + 0.1, h: NOTICE.h + 0.1 };
const HOOK_Z = 0.9;

/** Come entra e come esce il cartiglio: `easeBack` e tempi di Notification.cs. */
const IN = 0.5;
const OUT = 0.42;
function dropOf(seconds: number): number {
  if (seconds < 0) return 0;
  const left = TOAST_SECONDS - seconds;
  if (left < OUT) return Math.max(0, 1 - (1 - left / OUT) ** 3);
  const t = Math.min(1, seconds / IN) - 1;
  return 1 + 2.70158 * t ** 3 + 1.70158 * t ** 2;
}

function createWorld({ rig, camera, reducedMotion, signal }: WorldContext): World {
  const state = rig.root.userData.wiiu as MedalState;
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  const grain = keep(paperGrain());
  const reflections = keep(studioReflections());
  const mask = keep(waveMask());

  // ---------------------------------------------------------------- teatro
  const paper = keep(cardMaterial(grain));
  const beech = keep(new THREE.MeshLambertNodeMaterial());
  beech.colorNode = vec4(Vec('#B97F4C').mul(woodTone(grain, float(3) as unknown as FloatNode)), 1);
  const theatre = keep(buildTheatre(paper, beech));
  environment.add(theatre.group);

  // ---------------------------------------------------------------- cartiglio
  const notice = createNotice(PALETTE);
  keep(notice.texture);
  const slip = new THREE.Group();
  const print = keep(new THREE.MeshLambertNodeMaterial());
  print.colorNode = vec4(texture(notice.texture).rgb.mul(texture(grain, uv().mul(vec2(2.1, 0.55))).r.sub(0.5).mul(0.16).add(1)), 1);
  const frame = card(keep(extrude(chamferRect(FRAME.w, FRAME.h, 0.07), 0.05, 0)), paper, { top: '#F0C250', foot: '#D9A23A', low: -0.3, high: 0.3 });
  const face = new THREE.Mesh(keep(new THREE.PlaneGeometry(NOTICE.w, NOTICE.h)), print);
  face.position.z = 0.028;
  face.receiveShadow = true;
  // La barra del tempo che resta, lungo il bordo basso della pergamena.
  const sheetW = NOTICE.w * (1 - NOTICE_SHEET);
  const bar = card(keep(new THREE.BoxGeometry(sheetW, 0.032, 0.02).translate(sheetW / 2, 0, 0)), paper, { top: '#0096CE' });
  bar.position.set(NOTICE.w * (NOTICE_SHEET - 0.5), -NOTICE.h / 2 + 0.016, 0.035);
  const thread = keep(new THREE.CylinderGeometry(0.006, 0.006, 9, 5).translate(0, 4.5, 0));
  for (const x of [-0.42, 0.42]) {
    const line = card(thread, paper, { top: '#D8C9A4' });
    line.position.set(x * NOTICE.w, NOTICE.h / 2, 0);
    slip.add(line);
  }
  slip.add(frame, face, bar);
  slip.visible = false;
  environment.add(slip);

  // ---------------------------------------------------------------- luce
  /** Due luci nella stessa direzione: una per il teatro, l'altra, stretta e nitida, solo per la medaglia. */
  const from = new THREE.Vector3(-0.5, 0.66, 0.72).normalize();
  const lamp = (half: number, tall: number, map: number, radius: number, at: readonly [number, number, number]): THREE.DirectionalLight => {
    const light = new THREE.DirectionalLight('#FFF1DC');
    light.target.position.set(...at);
    light.position.copy(light.target.position).addScaledVector(from, 26);
    light.castShadow = true;
    light.shadow.mapSize.set(map, map);
    Object.assign(light.shadow.camera, { left: -half, right: half, top: tall, bottom: -tall, near: 1, far: 60 });
    light.shadow.radius = radius;
    light.shadow.bias = -0.0008;
    light.shadow.normalBias = 0.02;
    light.shadow.filterNode = softShadow as unknown as typeof light.shadow.filterNode;
    environment.add(light, light.target);
    return light;
  };
  const wide = lamp(17, 13, 2048, 9, [0, 0, -6]);
  const close = lamp(2.7, 2.7, 1024, 10, [0, 0, 0]);
  /** Luce diffusa della stanza: la medaglia riceve anche quella dei riflessi, il cartone solo questa. */
  const fill = new THREE.HemisphereLight('#D3ECFA', '#BFD3E2', 0.7);
  const room = new THREE.HemisphereLight('#C6E6FA', '#B4D0E6', 2.4);
  environment.add(fill, room);
  // Ogni materiale legge una sola ombra: metà del lavoro per pixel.
  paper.lightsNode = lights([wide, room]);
  beech.lightsNode = paper.lightsNode;
  print.lightsNode = paper.lightsNode;
  const cold = new THREE.Color('#EAF1F2');
  const warm = new THREE.Color('#FFEBC4');

  // ---------------------------------------------------------------- ritagli che volano allo sblocco
  const burst = uniform(1);
  const seedOf = (n: number): FloatNode => hash(float(instanceIndex).mul(3.17).add(n * 57.3)) as unknown as FloatNode;
  const confetti = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  const angle = seedOf(1).mul(Math.PI * 2);
  const reach = float(1).sub(pow(burst.oneMinus(), 2.6)).mul(seedOf(2).mul(1.5).add(1.1));
  confetti.positionNode = vec3(cos(angle).mul(reach), sin(angle).mul(reach).add(0.3).sub(burst.mul(burst).mul(0.7)), seedOf(3).mul(0.9).add(0.5)) as unknown as Vec3Node;
  confetti.scaleNode = seedOf(4).mul(0.13).add(0.07).mul(smoothstep(1, 0.55, burst)).mul(smoothstep(0, 0.1, burst)) as unknown as FloatNode;
  confetti.rotationNode = seedOf(5).sub(0.5).mul(burst).mul(4) as unknown as FloatNode;
  const tip = abs(uv().sub(0.5)).mul(2);
  // La scintilla a quattro punte del programma.
  confetti.opacityNode = step(pow(tip.x, 0.52).add(pow(tip.y, 0.52)), 0.96) as unknown as FloatNode;
  confetti.colorNode = vec4(mix(mix(Vec('#F6C945'), Vec('#FFFDF4'), step(0.5, seedOf(6))), Vec('#5CC4EA'), step(0.82, seedOf(6))), 1);
  const scraps = new THREE.Sprite(confetti);
  scraps.count = 30;
  scraps.frustumCulled = false;
  scraps.visible = false;
  environment.add(scraps);

  // ---------------------------------------------------------------- materia dell'oggetto
  const slots = slotInputs(PALETTE);
  /** 1 per il legno e le leve della base, 0 per tutto ciò che è cartoncino. */
  const carved = userData('carved', 'float') as unknown as FloatNode;
  const copper = slotValue({ copper: 1 }, 0);
  const wood = copper.add(slotValue({ board: 1 }, 0)).mul(carved);
  const foil = slotValue({ tint2: 1, glass: 1 }, 0).add(copper.mul(carved.oneMinus()));
  const { tone, normal, edge } = fibre(grain, slots.seed, 0.6);
  const solid = keep(new THREE.MeshStandardNodeMaterial());
  solid.lightsNode = lights([close, fill]);
  // Il legno è faggio chiaro: così il bronzo della medaglia non gli si confonde.
  const beechOf = mix(Vec('#DDB585'), Vec('#A9713F'), slotValue({ board: 1 }, 0));
  const stock = mix(slots.color.mul(tone), beechOf.mul(woodTone(grain, slots.seed)), wood);
  const isCard = foil.oneMinus().mul(carved.oneMinus());
  solid.colorNode = vec4(mix(stock, vec3(0.93, 0.91, 0.86), edge.mul(isCard)), 1);
  solid.normalNode = normal;
  // La lamina è carta metallizzata: riflette, ma la fibra sotto la rende satinata.
  solid.roughnessNode = mix(mix(float(0.94), float(0.42), carved), tone.sub(1).mul(0.6).add(0.24), foil).add(wood.mul(0.2)) as unknown as FloatNode;
  solid.metalnessNode = foil.mul(0.92) as unknown as FloatNode;
  solid.emissiveNode = slots.color.mul(slots.hover).mul(0.14) as unknown as Vec3Node;

  rig.root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = !object.userData.surface;
    object.receiveShadow = true;
    let part: THREE.Object3D | null = object;
    let isPaper = false;
    while (part && part.userData.partId === undefined) {
      if (/^(mare|conferma)-/.test(part.name)) isPaper = true;
      part = part.parent;
    }
    object.userData.carved = part?.userData.partId === 'bit' && !isPaper ? 1 : 0;
  });

  /** 0-1: la striscia di luce che attraversa il vetro dopo il giro, solo per argento e oro. */
  const shine = uniform(-1);

  // ---------------------------------------------------------------- inquadratura
  const pointer = new THREE.Vector2();
  /** Mette un pezzo alla sua profondità, dove appare in (x, y) sul piano dell'oggetto; il puntatore dà la parallasse. */
  const place = ({ object, z }: Prop, x: number, y: number): void => {
    const c = camera.position;
    const k = (c.z - z) / Math.max(1, c.z);
    object.position.set(c.x + (x - c.x) * k + pointer.x * z * 0.035, c.y + (y - c.y) * k + pointer.y * z * 0.012, z);
  };

  /** Il posto che la scheda lascia al cartiglio (`.wu-sky`), in pixel. `aspect` 0 = da rileggere. */
  const sky = { x: 0, y: 0, w: 0, h: 0, aspect: 0 };
  const findSky = (): void => {
    const box = document.querySelector('#scheda .wu-sky')?.getBoundingClientRect();
    if (!box) return;
    Object.assign(sky, { x: box.x + box.width / 2, y: box.y + box.height / 2, w: box.width, h: box.height, aspect: camera.aspect });
  };
  /** Sullo schermo il cartiglio è sempre grande uguale, quanto basta per leggerlo: la camera intanto va dove vuole. */
  const ray = new THREE.Vector3();
  const hang = (): void => {
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const y = sky.y - (1 - drop) * (sky.y + sky.h);
    ray.set(((2 * sky.x) / innerWidth - 1) * tan * camera.aspect, (1 - (2 * y) / innerHeight) * tan, -1).applyQuaternion(camera.quaternion);
    const depth = (HOOK_Z - camera.position.z) / ray.z;
    slip.position.copy(camera.position).addScaledVector(ray, depth);
    slip.scale.setScalar((Math.min(sky.w / FRAME.w, sky.h / FRAME.h) * 2 * tan * depth) / innerHeight);
  };

  /** I nomi dei pezzi smontati stanno nella scheda: qui si dice solo dove, in frazioni di schermo. */
  const labels = rig.parts.map((part) => ({ part, x: `--x-${part.id}`, y: `--y-${part.id}` }) as const);
  const point = new THREE.Vector3();
  let sentOut = 0;

  // Il mare va piano: l'ombra grande si ridisegna un fotogramma sì e uno no.
  wide.shadow.autoUpdate = false;
  let isEven = false;

  let open = 0;
  let sentOpen = -1;
  let wasOnScreen = false;
  /** Quanto è sceso il cartiglio, 0-1. */
  let drop = 0;

  return {
    environment,
    background: new THREE.Color('#9AD3E8'),
    reflections: { map: reflections, intensity: 1 },
    solid,
    surface({ map, boost }) {
      if (boost > 2) {
        // Il vetro è un disco d'acetato: si vede solo dove prende la finestra.
        const acetate = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
        const at = uv().sub(0.5).mul(2);
        const slant = at.x.add(at.y.mul(0.55)).add(positionViewDirection.x.mul(0.8));
        const band = smoothstep(0.07, 0.03, abs(slant.add(0.62)).sub(0.1)).add(smoothstep(0.05, 0.02, abs(slant.add(0.36)).sub(0.03)));
        const sweep = smoothstep(0.24, 0, abs(slant.sub(shine.mul(3).sub(1.5)))).mul(step(0, shine)).mul(0.7);
        const rim = pow(length(at), 9).mul(0.28);
        acetate.colorNode = vec4(1, 1, 1, 1);
        acetate.opacityNode = max(max(band.mul(0.17), sweep), rim).mul(step(length(at), 0.995)).mul(abs(dot(normalView, positionViewDirection)).mul(0.6).add(0.4)) as unknown as FloatNode;
        return acetate;
      }
      const label = new THREE.MeshLambertNodeMaterial();
      label.lightsNode = lights([close, room]);
      label.colorNode = vec4(texture(map).rgb.mul(tone), 1);
      return label;
    },
    compose({ uv: at, color, depth }) {
      // Una macro ha poca profondità di campo: a fuoco c'è solo la medaglia.
      const focus = uniform(7);
      focus.onRenderUpdate(() => camera.position.z);
      const pixel = vec2(1).div(screenSize).mul(screenSize.y.div(720));
      const blurOf = (d: FloatNode): FloatNode => min(max(abs(d.sub(focus)).sub(1.1), 0).div(d).mul(8.5), 4.6) as unknown as FloatNode;
      const here = depth(at);
      const own = blurOf(here).toVar();
      const turn = interleavedGradientNoise(screenCoordinate.xy).mul(6.2832);
      const TAPS = 12;
      let sum = vec4(color(at).rgb, 1) as unknown as Vec4Node;
      for (let i = 0; i < TAPS; i++) {
        const r = Math.sqrt((i + 0.5) / TAPS) * 4.6;
        const a = turn.add(i * 2.39996);
        const spot = at.add(vec2(cos(a), sin(a)).mul(pixel).mul(r)) as unknown as Vec2Node;
        const d = depth(spot);
        const theirs = blurOf(d);
        // Chi sta dietro non può sbavare su chi è a fuoco davanti.
        const spread = mix(theirs, min(theirs, own), step(here, d));
        const weight = smoothstep(r - 0.6, r + 0.6, spread);
        sum = sum.add(vec4(color(spot).rgb.mul(weight), weight)) as unknown as Vec4Node;
      }
      const lit = sum.rgb.div(sum.a);
      const q = squareUv(at);
      const vignette = smoothstep(1.5, 0.35, length(q.mul(vec2(0.7, 1)))).mul(0.34).add(0.68);
      const noise = hash(screenCoordinate.x.add(screenCoordinate.y.mul(1913))).sub(0.5).mul(0.022).add(1);
      return neutralToneMapping(lit.mul(vignette).mul(noise), float(1)) as unknown as Vec3Node;
    },
    wipeSeconds: 0.7,
    wipe(at, progress) {
      // Tre fogli di onde salgono dal basso, uno davanti all'altro; dietro all'ultimo c'è già il teatro.
      const TALL = 0.26;
      const GAP = 0.2;
      const up = at.y.oneMinus();
      const across = at.x.mul(screenSize.x.div(screenSize.y));
      const lead = progress.mul(1 + TALL + GAP * 3 + 0.04).sub(TALL + 0.02);
      const sheet = (index: number, lift = 0): Vec4Node => {
        const y = up.sub(lead.sub(index * GAP)).add(lift).div(TALL);
        const x = across.div(TALL * MASK_ASPECT).add(index * 0.37).add(progress.mul(index % 2 === 0 ? 0.6 : -0.5));
        const cut = texture(mask, vec2(fract(x), y.clamp(0.002, 0.998)));
        const inside = step(y, 1).mul(max(step(y, 0.02), step(0.5, cut.r)));
        return vec4(inside, step(0.5, cut.g).mul(step(0.02, y)).mul(step(y, 1)), 0, 0) as unknown as Vec4Node;
      };
      const colors = [Vec('#0B4C86'), Vec('#1E93C2'), Vec('#2EAAB0')];
      let paint = vec4(0, 0, 0, 0) as unknown as Vec4Node;
      const layers = [0, 1, 2, 3].map((i) => sheet(i));
      colors.forEach((tint, i) => {
        const { x: body, y: foam } = layers[i] as unknown as { x: FloatNode; y: FloatNode };
        const shade = (sheet(i + 1, -0.018) as unknown as { x: FloatNode }).x.mul(0.35).oneMinus();
        const filled = mix(tint, Vec('#FCF2D6'), foam).mul(shade).mul(texture(grain, at.mul(vec2(3, 1.7))).r.sub(0.5).mul(0.3).add(1));
        paint = mix(paint, vec4(filled, 1), max(body, foam)) as unknown as Vec4Node;
      });
      const world = (layers[3] as unknown as { x: FloatNode }).x;
      return { mask: world, front: paint.mul(world.oneMinus()) as unknown as Vec4Node };
    },
    view: { elevation: 0.13, distance: 1, yaw: 0.1, pitch: 0.02, isGrounded: true },
    onLeave() {
      wasOnScreen = false;
      drop = 0;
      signal('--wu-unlock', 0);
      signal('--wu-out', 0);
      sentOpen = -1;
      sentOut = 0;
    },
    update({ dt, explode, pointer: at }) {
      isEven = !isEven;
      wide.shadow.needsUpdate = isEven;
      const ease = Math.min(1, dt * 4);
      if (!reducedMotion) pointer.lerp(at, ease);
      const goal = state.isUnlocked ? 1 : 0;
      open = reducedMotion ? goal : open + (goal - open) * Math.min(1, dt * 2.6);
      const rounded = Math.round(open * 100) / 100;
      if (rounded !== sentOpen) signal('--wu-unlock', rounded);
      sentOpen = rounded;

      const swing = 1 + Math.max(0, state.swell - 1) * 0.55;
      for (const row of theatre.rows) {
        const a = state.sea * 0.85 + row.phase;
        const lift = -row.height;
        // Smontata, la medaglia si guarda da più lontano: le onde davanti si abbassano per non coprire il byte.
        place(row, 0, row.y - (row.z > 0 ? explode * 0.25 : 0));
        row.object.position.x += Math.cos(a) * 0.24 * swing;
        row.object.position.y += lift + Math.sin(a) * 0.07 * swing;
      }
      for (const pane of theatre.sky) place(pane, pane.x, 0.1 + open * 1.42);
      for (const prop of theatre.still) place(prop, prop.x, prop.y);
      theatre.hanging.forEach((prop, i) => {
        const a = state.sea * 0.32 + i * 1.7;
        place(prop, prop.x + Math.sin(a) * 0.07, prop.y + Math.sin(a * 1.6) * 0.015);
        prop.object.rotation.z = Math.sin(a + 0.6) * 0.012;
      });
      const drift = state.sea * 0.9 + 1.2;
      place(theatre.boat, theatre.boat.x + Math.sin(state.sea * 0.13) * 0.4, theatre.boat.y + Math.sin(drift) * 0.03 * swing);
      theatre.boat.object.rotation.z = Math.sin(drift + 0.7) * 0.07 * swing;

      wide.color.lerpColors(cold, warm, open);
      close.color.copy(wide.color);
      wide.intensity = 2.3 + open * 0.35;
      close.intensity = wide.intensity;

      const isOnScreen = state.toast >= 0;
      if (isOnScreen && !wasOnScreen) {
        notice.paint(state.objective);
        sky.aspect = 0;
        if (!reducedMotion) burst.value = 0;
      }
      wasOnScreen = isOnScreen;
      // Se si riabbassa il bit prima della fine, il cartiglio torna su da solo.
      const target = isOnScreen ? dropOf(state.toast) : drop - dt / 0.25;
      drop = reducedMotion ? (isOnScreen ? 1 : 0) : Math.max(0, target);
      if (drop > 0 && sky.aspect !== camera.aspect) findSky();
      slip.visible = drop > 0 && sky.aspect > 0;
      if (slip.visible) hang();
      if (isOnScreen) {
        slip.rotation.z = reducedMotion ? 0 : Math.sin(state.toast * 2.4) * 0.02 * Math.exp(-state.toast * 0.5);
        bar.scale.x = Math.max(0.001, 1 - state.toast / TOAST_SECONDS);
      }
      // Il riflesso passa dopo il giro, e solo sulle rarità alte.
      const sweep = (state.toast - 0.95) / 0.8;
      shine.value = !reducedMotion && state.objective.tier !== 'bronzo' && sweep > 0 && sweep < 1 ? sweep : -1;

      const out = THREE.MathUtils.clamp(explode * 2 - 1, 0, 1);
      if (out !== sentOut) signal('--wu-out', out);
      sentOut = out;
      if (out > 0) {
        for (const { part, x, y } of labels) {
          part.object.localToWorld(point.copy(part.anchor)).project(camera);
          signal(x, point.x / 2 + 0.5);
          signal(y, 0.5 - point.y / 2);
        }
      }

      if (burst.value < 1) {
        burst.value = Math.min(1, burst.value + dt / 1.3);
        scraps.visible = burst.value < 1;
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      wide.dispose();
      close.dispose();
    },
  };
}
