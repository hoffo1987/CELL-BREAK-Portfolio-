import * as THREE from 'three/webgpu';
import {
  add,
  dot,
  float,
  Fn,
  interleavedGradientNoise,
  lights,
  max,
  min,
  mix,
  positionWorld,
  screenCoordinate,
  smoothstep,
  texture,
  uniform,
  vec3,
  vogelDiskSample,
} from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { LAYER } from './cutter';
import { WINDOW_LIGHT } from './paper';

/**
 * La luce di una finestra alta, a sinistra. Sono due lampade nella stessa direzione: una larga per il teatro, che si
 * stringe sul posto che si guarda, e una piccola e nitida solo per la medaglia.
 */

/** Penombra: campioni e raggio in texel. Una mappa non troppo fitta la tiene morbida senza puntini. */
const SAMPLES = 12;
const REACH = 5;

const softShadow = Fn((inputs: { depthTexture: THREE.DepthTexture; shadowCoord: Vec3Node; shadow: THREE.LightShadow }) => {
  const { depthTexture, shadowCoord, shadow } = inputs;
  const turn = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2);
  const taps = Array.from({ length: SAMPLES }, (_, i) =>
    texture(depthTexture, shadowCoord.xy.add(vogelDiskSample(float(i), float(SAMPLES), turn).mul(REACH / shadow.mapSize.width))).compare(shadowCoord.z),
  );
  return (add as (...nodes: unknown[]) => FloatNode)(...taps).div(SAMPLES);
});

/** Assi del piano che guarda la finestra: lì sopra si disegnano i vetri e le traverse. */
const ACROSS = new THREE.Vector3(0, 1, 0).cross(WINDOW_LIGHT).normalize();
const UP = WINDOW_LIGHT.clone().cross(ACROSS);
/** Intensità della luce diffusa: il cielo fuori e le pareti. */
const ROOM = 1.72;
/** Tre vetri per tre, in unità mondo: dove comincia la finestra e quanto è largo un vetro. */
const PANE = { left: -15.2, bottom: -10.4, w: 9.2, h: 8.4, count: 3 };

/** 1 dove batte il sole, meno sull'ombra delle traverse, quasi niente fuori dalla finestra. */
function panes(): FloatNode {
  const at = (axis: THREE.Vector3): FloatNode => dot(positionWorld, vec3(axis.x, axis.y, axis.z)) as unknown as FloatNode;
  const strip = (along: FloatNode, from: number, size: number): FloatNode => {
    const t = along.sub(from).div(size);
    const inside = smoothstep(-0.09, 0.05, t).mul(smoothstep(PANE.count + 0.09, PANE.count - 0.05, t));
    // Distanza dalla traversa più vicina, tra un vetro e l'altro.
    const bars = Array.from({ length: PANE.count - 1 }, (_, i) => t.sub(i + 1).abs());
    const nearest = (min as (...nodes: unknown[]) => FloatNode)(...bars);
    return inside.mul(mix(0.55, 1, smoothstep(0.02, 0.1, nearest))) as unknown as FloatNode;
  };
  return max(strip(at(ACROSS), PANE.left, PANE.w).mul(strip(at(UP), PANE.bottom, PANE.h)), 0.1) as unknown as FloatNode;
}

export interface Daylight {
  /** Luci per i fogli e per tutto ciò che sta sul tavolo. */
  paper: THREE.LightsNode;
  /** Luci per la medaglia: la sua ombra nitida e una luce diffusa più bassa, perché ha anche i riflessi. */
  medal: THREE.LightsNode;
  /** Luci per la striscia stampata: ombra della medaglia, diffusa della carta. */
  print: THREE.LightsNode;
  /** La lampadina dietro le quinte, spenta: la appende e la accende il palco. */
  bulb: THREE.PointLight;
  /** `warmth` 0-1: il sole si scalda quando la medaglia si sblocca. `dusk` 0-1: la finestra si abbassa e resta la lampadina. */
  set(warmth: number, dusk: number): void;
  /** Stringe la mappa d'ombra larga attorno a ciò che si guarda. */
  aim(x: number, y: number, z: number, half: number): void;
  dispose(): void;
}

export function daylight(parent: THREE.Object3D): Daylight {
  const lamp = (half: number, map: number, layer: number): THREE.DirectionalLight => {
    const light = new THREE.DirectionalLight('#FFFFFF');
    light.position.copy(WINDOW_LIGHT).multiplyScalar(30);
    light.castShadow = true;
    light.shadow.mapSize.set(map, map);
    Object.assign(light.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 70 });
    light.shadow.camera.layers.set(layer);
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.02;
    light.shadow.filterNode = softShadow as unknown as typeof light.shadow.filterNode;
    parent.add(light, light.target);
    return light;
  };
  const wide = lamp(11, 1536, LAYER.wide);
  const close = lamp(2.7, 1024, LAYER.close);
  const tint = uniform(new THREE.Color());
  (wide as THREE.DirectionalLight & { colorNode: THREE.Node }).colorNode = tint.mul(panes());

  // Il sole è appena caldo e l'ombra tende al blu del cielo fuori: sommati fanno bianco, da soli danno colore.
  const [day, floor] = [new THREE.Color('#BCD5FF'), new THREE.Color('#D9C8D2')];
  // Dietro le quinte la stanza è in ombra: quasi blu, perché l'ambra della lampadina si veda.
  const [night, deep] = [new THREE.Color('#86ADFF'), new THREE.Color('#7C94DC')];
  const room = new THREE.HemisphereLight(day, floor, ROOM);
  const fill = new THREE.HemisphereLight('#D3ECFA', '#C9C3B4', 0.75);
  parent.add(room, fill);
  const bulb = new THREE.PointLight('#FFC07A', 0, 12);

  const cold = new THREE.Color('#FFF2DC');
  const warm = new THREE.Color('#FFE3B2');
  let aimed = 0;
  return {
    paper: lights([wide, room, bulb]),
    medal: lights([close, fill, bulb]),
    print: lights([close, room]),
    bulb,
    set(warmth, dusk) {
      close.color.lerpColors(cold, warm, warmth);
      close.intensity = 2.5 + warmth * 0.35;
      tint.value.copy(close.color).multiplyScalar((3.7 + warmth * 0.5) * (1 - dusk * 0.5));
      room.intensity = ROOM * (1 - dusk * 0.12);
      room.color.lerpColors(day, night, dusk);
      room.groundColor.lerpColors(floor, deep, dusk);
    },
    aim(x, y, z, half) {
      wide.target.position.set(x, y, z);
      wide.position.copy(wide.target.position).addScaledVector(WINDOW_LIGHT, 34);
      if (Math.abs(half - aimed) < 0.01) return;
      aimed = half;
      const { shadow } = wide;
      shadow.camera.left = shadow.camera.bottom = -half;
      shadow.camera.right = shadow.camera.top = half;
      shadow.camera.updateProjectionMatrix();
      // Con un campo più largo il texel è più grande: lo scostamento cresce insieme.
      shadow.normalBias = 0.006 + half * 0.0014;
    },
    dispose() {
      wide.dispose();
      close.dispose();
      room.dispose();
      fill.dispose();
      bulb.dispose();
    },
  };
}
