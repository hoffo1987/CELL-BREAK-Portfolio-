import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  clamp,
  convertToTexture,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  pmremTexture,
  positionLocal,
  screenSize,
  sin,
  smoothstep,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ARC_SECONDS, BAR_SECONDS, BAR_START, type CircuitState, NODE_ANGLE, U } from '../../engine/artifacts/createCircuito';
import { slotInputs, slotValue, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { drawWatermark } from './filigrana';
import { createLight, hex, K, studioMap, wallMaterial, WALL_Z } from './luce';
import { createStrips, type Pulse } from './strisce';

/**
 * IL CIRCUITO, «Filigrana»: il fascio di strisce di carta che nel sito cambia forma a ogni sezione.
 * Di giorno una finestra lo attraversa, di notte ci corre dentro la corrente.
 */

/** Tinte del sito (`spec.ts`): smalto del marchio, avorio, rame, ambra. */
const PALETTE: WorldPalette = {
  body: '#0B7466',
  chalk: '#FFFFFF',
  accent: '#C77A3E',
  secondary: '#0B7F70',
  steel: '#E8B04A',
  gunmetal: '#07423D',
  rubber: '#063B36',
  copper: '#D98A48',
  tint1: '#0B7F70',
  tint2: '#FBBF24',
  tint3: '#C77A3E',
  glow: '#FBBF24',
  signal: '#33D1BA',
  glass: '#22D8C0',
  cream: '#F6F3E9',
  board: '#0D5C54',
};

export async function loadScene(): Promise<WorldFactory> {
  const words = await drawWatermark();
  return (context) => createWorld(context, words);
}

function createWorld({ rig, camera, reducedMotion, signal }: WorldContext, words: THREE.Texture): World {
  const state = rig.root.userData.circuito as CircuitState;
  const light = createLight();
  const strips = createStrips(light, words);
  const { uniforms, pulses } = strips;
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [strips, words];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  environment.add(strips.mesh, light.sun, light.sun.target);

  const wall = new THREE.Mesh(keep(new THREE.PlaneGeometry(60, 40)), keep(wallMaterial(light)));
  wall.position.z = WALL_Z;
  wall.receiveShadow = true;
  environment.add(wall);

  /** La lampada sta sotto il puntatore, davanti alla carta. */
  const lamp = new THREE.PointLight('#FFFFFF', 0, 0, 2);
  environment.add(lamp);
  const lampDay = new THREE.Color(1, 0.86, 0.62);
  const lampNight = new THREE.Color(1, 0.66, 0.3);

  // ---------------------------------------------------------------- smalto, perle, oro, carta
  const slots = slotInputs(PALETTE);
  const is = (names: (keyof WorldPalette)[]): FloatNode => slotValue(Object.fromEntries(names.map((name) => [name, 1])), 0);
  const [enamel, sheet, pearl, resin] = [is(['tint1']), is(['cream']), is(['chalk']), is(['tint2'])];
  const solid = keep(new THREE.MeshPhysicalNodeMaterial());
  const at = positionLocal;
  // Lo smalto del marchio sfuma in diagonale, dal verde acqua al verde scuro.
  const slope = clamp(at.y.sub(at.x).mul(0.36).add(0.5), 0, 1);
  const glaze = mix(hex('#07423D'), hex('#19B8A4'), slope.mul(slope).mul(0.85).add(slope.mul(0.15)));
  // Le strisce verdi dei cerchi usano lo stesso colore dello smalto ma stanno lontane dal centro.
  const isPlate = enamel.mul(step(length(at), 1.63));
  const flatInk = mix(slots.color, glaze, isPlate);
  const nightPaper = mix(vec3(1), hex('#2C544D').div(hex('#F6F3E9')), light.night);
  solid.colorNode = vec4(mix(flatInk, slots.color.mul(nightPaper), sheet), 1);
  solid.roughnessNode = slotValue({ tint1: 0.26, chalk: 0.22, copper: 0.24, tint2: 0.2, cream: 0.78 }, 0.4);
  solid.metalnessNode = slotValue({ copper: 0.95 }, 0);
  solid.clearcoatNode = slotValue({ tint1: 0.95, chalk: 0.6, tint2: 1 }, 0);
  solid.clearcoatRoughnessNode = float(0.08) as unknown as FloatNode;
  const maps = [keep(studioMap(true)), keep(studioMap(false))] as const;
  solid.envNode = mix(pmremTexture(maps[0]), pmremTexture(maps[1]), light.night) as unknown as typeof solid.envNode;
  // La corrente gira nei cerchi di carta: menta sulla scia, ambra sul nodo.
  const turnUniform = uniform(0);
  const chase = (speed: number, lag: number) => {
    const phase = fract(atan(at.y, at.x).div(Math.PI * 2).sub(turnUniform.mul(speed)).add(lag));
    return exp(phase.oneMinus().mul(-13)).add(smoothstep(0.03, 0, phase));
  };
  const hoopCurrent = light.mint.mul(chase(0.21, 0)).add(light.amber.mul(chase(0.21, 0.45)).mul(0.8)).mul(mix(0.12, 2.2, light.night));
  const back = light.fromHalo(vec3(0, 0, 1) as unknown as Vec3Node).same;
  // Nel marchio l'impulso fa il giro del logo vero: dal nodo bianco lungo la C fino all'ambra, poi la stanghetta.
  const beat = uniform(state.beat);
  const alongArc = atan(at.y.negate(), at.x.negate()).add(Math.PI - NODE_ANGLE).div((Math.PI - NODE_ANGLE) * 2);
  const alongBar = at.x.div(U).add(1).div(16);
  const isBar = step(abs(at.y), 4.3 * U).mul(step(-6 * U, at.x));
  const lag = mix(beat.div(ARC_SECONDS).sub(alongArc), beat.sub(BAR_START).div(BAR_SECONDS).sub(alongBar), isBar);
  const impulse = exp(lag.mul(lag).mul(-1400)).add(step(0, lag).mul(exp(max(lag, 0).mul(-6))).mul(0.78));
  const logoCurrent = light.mint.mul(impulse).mul(slots.glow).mul(2.4);
  solid.emissiveNode = slots.color
    .mul(slots.glow)
    .mul(resin)
    .mul(mix(0.35, 3.4, light.night))
    .add(logoCurrent.mul(pearl))
    .add(hoopCurrent.mul(sheet))
    .add(back.mul(slots.color).mul(nightPaper).mul(sheet).mul(0.25))
    .add(slots.color.mul(slots.hover).mul(0.16)) as unknown as Vec3Node;
  rig.root.traverse((object) => {
    if (object instanceof THREE.Mesh) object.castShadow = object.receiveShadow = true;
  });

  // ---------------------------------------------------------------- tempo
  const switchNode = rig.root.getObjectByName('lampada');
  // Con il movimento ridotto la corrente c'è lo stesso, ferma in sette punti della carta.
  const running: Pulse[] = pulses.map((_, i) =>
    reducedMotion ? { u: -0.9 + i * 0.29, s: 0.3 + ((i * 0.37) % 0.5), energy: 1, tone: i % 3 === 1 ? 1 : 0, age: 1 } : { u: 0, s: 9, energy: 0, tone: 0, age: 0 },
  );
  const target = new THREE.Vector3();
  const lampTint = new THREE.Color();
  let clock = 0;
  let nextPulse = 0;
  let cursor = 0;
  let front = 0;
  let level = 0;
  let pushes = 0;
  let form = 0;
  let seed = 7;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const spark = (u = random() * 2 - 1): void => {
    running[cursor] = { u, s: -0.06, energy: 1, tone: random() < 0.62 ? 0 : 1, age: 0 };
    cursor = (cursor + 1) % running.length;
  };
  const glowStrength = uniform(0.05);
  const dark = uniform(0);

  const reset = (): void => {
    front = state.night ? 24 : 0;
    level = state.night ? 1 : 0;
    form = state.form;
    uniforms.from.value = uniforms.to.value = form;
    uniforms.morph.value = 9;
    pushes = state.pushes;
    signal('--notte', level);
    signal('--forma', form);
    signal('--spinte', pushes);
  };

  return {
    environment,
    background: new THREE.Color('#DCE2D5'),
    solid,
    view: { elevation: 0.05, yaw: 0.24, pitch: 0.02 },
    wipeSeconds: 0.8,
    wipe(uv, progress) {
      // Una veneziana di carta: ogni striscia si srotola dall'alto, poi si gira di taglio e resta solo il rame.
      const q = squareUv(uv);
      const PITCH = 0.115;
      const column = floor(q.x.div(PITCH));
      const local = fract(q.x.div(PITCH));
      const delay = clamp(abs(q.x.add(0.35)).mul(0.62).add(sin(column.mul(12.9)).mul(0.06)), 0, 0.5);
      const t = progress.mul(1.5).sub(delay);
      const fall = smoothstep(0, 0.5, t);
      const turn = smoothstep(0.5, 1, t);
      const half = turn.oneMinus().mul(0.5);
      const off = abs(local.sub(0.5));
      const covered = step(uv.y, fall.mul(1.02)).mul(step(off, half)).mul(step(turn, 0.99));
      const aa = float(1.5).div(screenSize.y.mul(PITCH));
      const copper = max(smoothstep(half.sub(0.035), half.sub(0.035).add(aa), off), smoothstep(0.012, 0, fall.mul(1.02).sub(uv.y)));
      const shade = mix(1, 0.72, turn).mul(local.mul(0.1).add(0.93));
      const face = mix(hex('#F6F3E9').mul(shade), hex('#C77A3E'), copper);
      return { mask: step(0.5, t) as unknown as FloatNode, front: vec4(face.mul(covered), covered) as unknown as Vec4Node };
    },
    compose({ source, uv, color, depth }) {
      // Fuoco sul marchio. Ogni campione conta solo se anche lui è sfocato almeno quanto è lontano: i bordi nitidi non sbavano.
      const RADIUS = 7;
      const TAPS = 16;
      const reach = uniforms.eye.z.mul(K);
      const blurAt = (d: FloatNode): FloatNode => smoothstep(1.4, 5, d.sub(reach)).add(smoothstep(0.9, 2.8, reach.sub(d))).clamp(0, 1) as unknown as FloatNode;
      const layer = keep(convertToTexture(vec4(color(uv).rgb, blurAt(depth(uv))))) as unknown as THREE.TextureNode;
      const here = layer.sample(uv).toVar();
      const pixels = here.a.mul(RADIUS).mul(screenSize.y.div(900)).toVar();
      let sum = here.rgb as unknown as Vec3Node;
      let weight = float(1) as unknown as FloatNode;
      for (let i = 0; i < TAPS; i++) {
        const far = Math.sqrt((i + 0.5) / TAPS);
        const turn = i * 2.39996;
        const tap = layer.sample(uv.add(vec2(Math.cos(turn) * far, Math.sin(turn) * far).mul(pixels).div(screenSize)));
        const w = smoothstep(0, far, tap.a.div(max(here.a, 0.001)));
        sum = sum.add(tap.rgb.mul(w)) as unknown as Vec3Node;
        weight = weight.add(w) as unknown as FloatNode;
      }
      const focused = sum.div(weight);
      const halo = keep(bloom(source, 1, 0.62, 1)) as unknown as THREE.TextureNode;
      const q = squareUv(uv);
      const vignette = smoothstep(0.35, 1.35, length(q)).mul(mix(0.16, 0.55, dark)).oneMinus();
      const c = focused.add(halo.rgb.mul(glowStrength)).mul(vignette).mul(mix(1, 1.1, dark)).toVar();
      // La curva del sito: lineare fino a 0,62, poi una spalla morbida che tiene la tinta.
      const peak = max(c.r, max(c.g, c.b)).toVar();
      const S = 0.62;
      const rolled = mix(peak, float(1).sub(exp(peak.sub(S).div(1 - S).negate())).mul(1 - S).add(S), step(S, peak));
      return mix(c.mul(rolled.div(max(peak, 0.00001))), vec3(rolled), smoothstep(1, 9, peak).mul(0.55)) as unknown as Vec3Node;
    },
    onEnter: reset,
    onLeave() {
      signal('--notte', 0);
    },
    update({ dt, explode, pointer }) {
      const moving = reducedMotion ? 0 : dt;
      clock += moving;
      uniforms.time.value = clock;
      // Si accumula: moltiplicando il tempo totale, a fine spinta la corrente tornerebbe indietro.
      turnUniform.value += moving * (1 + state.boost * 2.2);
      beat.value = state.beat;
      uniforms.flow.value += moving * state.boost * 1.4;

      // Tutto è allineato all'occhio: il buco del vortice resta attorno al marchio anche quando la camera si sposta.
      uniforms.eye.value.copy(camera.position).divideScalar(K);
      const high = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
      uniforms.wide.value = (high * camera.aspect) / K + Math.abs(uniforms.eye.value.x) * 0.5;
      uniforms.core.value += (4.15 + explode * 1.7 - uniforms.core.value) * Math.min(1, dt * 5);
      light.halo.value.copy(camera.position).multiplyScalar(WALL_Z / camera.position.z).setZ(WALL_Z + 0.1);

      if (state.form !== form) {
        uniforms.from.value = form;
        form = state.form;
        uniforms.to.value = form;
        uniforms.morph.value = reducedMotion ? 9 : 0;
        signal('--forma', form);
      }
      uniforms.morph.value += dt;

      // La notte si allarga dal nodo ambra, che è l'interruttore.
      if (switchNode) switchNode.getWorldPosition(light.origin.value);
      const goal = state.night ? 24 : 0;
      if (reducedMotion) front = goal;
      else if (front !== goal) front = state.night ? Math.min(goal, front + dt * (5 + front * 3.2)) : Math.max(0, front - dt * (8 + front * 3.2));
      light.front.value = front;
      const before = level;
      const aim = state.night ? 1 : 0;
      level = reducedMotion ? aim : level + (aim - level) * Math.min(1, dt * 4.5);
      if (Math.abs(level - aim) < 0.004) level = aim;
      if (before !== level) signal('--notte', level);
      dark.value = level;
      glowStrength.value = 0.05 + level * 0.4;

      if (state.pushes !== pushes) {
        pushes = state.pushes;
        signal('--spinte', pushes);
        if (!reducedMotion) for (let i = 0; i < 3; i++) spark();
      }
      nextPulse -= moving * (1 + state.boost * 3);
      if (nextPulse <= 0 && !reducedMotion) {
        spark();
        nextPulse = 1.1 + random() * 0.8;
      }
      running.forEach((pulse, i) => {
        pulse.s += moving * 0.16 * (1 + state.boost * 1.2);
        pulse.age += moving;
        const envelope = THREE.MathUtils.smoothstep(pulse.age, 0, 0.35) * THREE.MathUtils.smoothstep(8 - pulse.age, 0, 0.7);
        pulses[i]!.set(pulse.u, pulse.s, pulse.energy * envelope, pulse.tone);
      });

      target.set(camera.position.x + pointer.x * high * camera.aspect, camera.position.y + pointer.y * high, 1.2);
      lamp.position.lerp(target, Math.min(1, dt * 6));
      lamp.color.copy(lampTint.copy(lampDay).lerp(lampNight, level));
      lamp.intensity = 0.5 + level * 2.6;
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      light.sun.dispose();
    },
  };
}
