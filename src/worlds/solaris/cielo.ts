import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  atan,
  attribute,
  cameraPosition,
  cross,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  step,
  texture,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { dice } from './heap';
import { type Light, MOONRISE } from './luce';
import type { Noise } from './materia';
import { diceMap, hex, paint, v2, v3, weave } from './pixel';
import { SEA } from './ponte';

/** Verso il tramonto, in piano. */
const WEST = vec3(-0.18, 0, -0.98);
/** Raggio della luna, come tangente: quella dei giochi di ruolo, non quella vera. */
const MOON_SIZE = 0.2;

interface Heavens {
  group: THREE.Group;
  /** Vanno tenuti attorno alla camera. */
  follow: THREE.Object3D[];
}

/** Cielo, luna, stelle, mare di nubi diventate quarzo, guglie: tutto ciò che sta oltre il ponte. */
export function createSky(light: Light, noise: Noise, time: THREE.UniformNode<'float', number>, keep: <T extends { dispose(): void }>(thing: T) => T): Heavens {
  const group = new THREE.Group();
  const { day } = light;
  const P = positionWorld;
  const drift = time.mul(0.012);
  const evening = smoothstep(0, 0.5, day);
  const morning = smoothstep(0.5, 1, day);
  const scatter = keep(diceMap());

  /** Il quarzo si rompe in facce piatte: per ogni punto, inclinazione della sua faccia, distanza dalla crepa e un numero a caso. */
  const facets = (at: Vec2Node): Vec4Node => {
    const home = floor(at);
    let best = vec4(9, 0, 0, 0) as unknown as Vec4Node;
    let second = float(9) as unknown as FloatNode;
    for (const [x, y] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      const cell = home.add(vec2(x, y));
      const roll = texture(scatter, cell.add(0.5).div(64)).level(float(0));
      const off = cell.add(roll.xy).sub(at);
      const square = dot(off, off);
      second = min(second, max(square, best.x)) as unknown as FloatNode;
      best = select(square.lessThan(best.x), vec4(square, roll.z, roll.w, roll.x), best) as unknown as Vec4Node;
    }
    return vec4(best.y.sub(0.5), best.z.sub(0.5), second.sqrt().sub(best.x.sqrt()), best.w) as unknown as Vec4Node;
  };

  /** Quanto si guarda verso il tramonto: 1 a ponente, 0 alle spalle, dove resta la notte. */
  const glowAt = (across: Vec2Node): FloatNode => smoothstep(-0.75, 0.55, dot(normalize(across), WEST.xz)) as unknown as FloatNode;
  /** La strada di luce che la luna fa sul mare. */
  const moonPath = (across: Vec2Node): FloatNode => pow(max(dot(normalize(across), normalize(vec2(MOONRISE.x, MOONRISE.z))), 0), 90) as unknown as FloatNode;

  /** Il mare, e sopra l'argento della luna dove il retino lo lascia passare. */
  const silvered = (tone: THREE.Node, silver: FloatNode, shine: THREE.Node = silver): Vec3Node =>
    mix(paint('nubi', tone as FloatNode, 0.42), paint('cobalto', shine as FloatNode, 0.42), step(weave(), silver.mul(1.5))) as unknown as Vec3Node;

  const sea = (at: Vec2Node, distance: FloatNode, across: Vec2Node, isNear: boolean): Vec3Node => {
    const glow = glowAt(across);
    const relief = (p: Vec2Node): FloatNode =>
      noise(p.x.mul(0.055).add(drift) as unknown as FloatNode, p.y.mul(0.08).add(drift.mul(0.7)) as unknown as FloatNode)
        .mul(0.62)
        .add(noise(p.x.mul(0.16).sub(drift).add(11) as unknown as FloatNode, p.y.mul(0.22).add(7) as unknown as FloatNode).mul(0.38)) as unknown as FloatNode;
    const here = relief(at);
    // La luce arriva radente dall'orizzonte: conta la pendenza verso il sole.
    const slope = here.sub(relief(at.add(v2(0.9, -2.4)) as unknown as Vec2Node));
    const far = smoothstep(26, 170, distance);
    const horizon = mix(mix(0.2, 0.34, evening), mix(0.3, 0.7, evening), glow);
    let tone = mix(mix(0.07, 0.14, evening), horizon, far.mul(far.mul(0.35).add(0.65)))
      .add(slope.mul(mix(0.24, 0.42, far)).mul(glow.mul(0.6).add(0.4)))
      .add(here.mul(0.1))
      .add(morning.mul(0.16).mul(glow.mul(0.7).add(0.3)))
      .add(light.ring(at, 5).mul(0.42));
    const path = moonPath(across).mul(light.moonrise);
    if (isNear) {
      // Tre misure di frattura: le lastre, le facce, le schegge vicino a chi guarda. Contro il sole basso ognuna ha un tono suo.
      const plate = facets(at.div(vec2(15, 9)).add(5) as unknown as Vec2Node);
      const face = facets(at.div(3.6) as unknown as Vec2Node);
      const chip = facets(at.div(1.2).add(17) as unknown as Vec2Node);
      const middle = smoothstep(120, 30, distance);
      const close = smoothstep(28, 8, distance);
      const lean = (f: Vec4Node): FloatNode => f.x.mul(-0.45).add(f.y.mul(-0.9)) as unknown as FloatNode;
      const facing = lean(plate).mul(0.2).add(lean(face).mul(middle).mul(0.26)).add(lean(chip).mul(close).mul(0.16));
      const split = smoothstep(0.03, 0.008, plate.z).add(smoothstep(0.06, 0.02, face.z)).mul(middle).mul(0.1);
      const crack = split.add(smoothstep(0.09, 0.02, chip.z).mul(close).mul(0.07));
      // Qualche faccia prende la luce in pieno, e quale dipende da dove si guarda.
      const glint = step(0.94, fract(face.w.add(chip.w.mul(0.35)).add(cameraPosition.x.add(cameraPosition.z).mul(0.004)))).mul(close.mul(0.7).add(0.3));
      const sunlit = light.beams().mul(light.sun);
      tone = tone.add(facing).add(crack).add(sunlit.mul(0.36).mul(smoothstep(90, 20, distance)).mul(facing.mul(1.6).add(1))).add(glint.mul(0.2)) as typeof tone;
      const silver = path.mul(facing.mul(2.4).add(0.75)).add(glint.mul(path)).add(light.moonrise.mul(crack));
      return silvered(tone, silver as unknown as FloatNode, silver.mul(0.9).add(0.12));
    }
    return silvered(tone, path.mul(slope.mul(2).add(0.7)) as unknown as FloatNode);
  };

  // ---------------------------------------------------------------- volta
  const ray = normalize(positionLocal);
  const rise = max(ray.y, 0);
  const facing = dot(normalize(ray.xz), WEST.xz) as unknown as FloatNode;
  const toSun = pow(max(facing, 0), 3);
  const glow = glowAt(ray.xz as unknown as Vec2Node);
  const fall = mix(mix(-24, -15, evening), -4.4, morning);
  const ember = mix(mix(0.3, mix(0.6, 0.72, morning), evening), mix(0.4, 0.92, evening), toSun.mul(mix(0.75, 1, morning)));
  const warmth = exp(rise.mul(fall)).mul(ember).mul(glow.mul(0.62).add(0.38));
  // Velature lunghe e sottili, come quelle del titolo.
  const around = atan(ray.x, ray.z.negate());
  const veil = noise(around.mul(2.3).add(drift.mul(0.6)).add(9) as unknown as FloatNode, ray.y.mul(34).add(3) as unknown as FloatNode);
  const streak = smoothstep(0.1, 0.5, veil).mul(smoothstep(0.015, 0.09, rise));
  const skyTone = warmth.add(0.05).add(streak.mul(mix(mix(0.05, 0.14, evening), 0.26, morning)).mul(toSun.mul(0.5).add(0.5)).mul(glow.mul(0.8).add(0.2)));

  // La luna: piatta, con i mari a macchie e un alone di retino.
  const toward = v3(...MOONRISE.toArray());
  const right = normalize(cross(toward, vec3(0, 1, 0)));
  const up = cross(right, toward);
  const front = max(dot(ray, toward), 0.0001);
  const disc = vec2(dot(ray, right), dot(ray, up)).div(front).div(MOON_SIZE);
  const radius = length(disc);
  const isMoon = step(radius, 1).mul(step(0.5, front)).mul(step(0.001, light.moonrise));
  const wide = noise(disc.x.mul(1.3).add(4) as unknown as FloatNode, disc.y.mul(1.5).add(9) as unknown as FloatNode);
  const fine = noise(disc.x.mul(3.4).add(20) as unknown as FloatNode, disc.y.mul(3.6) as unknown as FloatNode);
  const maria = wide.mul(0.8).add(fine.mul(0.35));
  const moonTone = float(0.72).add(smoothstep(-0.02, 0.24, maria).mul(-0.3)).add(maria.mul(0.12)).sub(pow(radius, 5).mul(0.16)).sub(disc.x.add(disc.y).mul(0.06));
  const halo = exp(radius.sub(1).mul(-1.7)).mul(0.62).mul(step(0.3, front)).mul(light.moonrise);
  const night = mix(paint('cielo', skyTone as unknown as FloatNode, 0.45), paint('cobalto', halo.mul(0.62) as unknown as FloatNode, 0.45), step(weave(), halo.mul(1.7)));
  const above = mix(night, paint('luna', moonTone as unknown as FloatNode, 0.4), isMoon) as unknown as Vec3Node;

  const reach = float(SEA).sub(cameraPosition.y).div(min(ray.y, -0.004));
  const below = sea(cameraPosition.xz.add(ray.xz.mul(reach)) as unknown as Vec2Node, reach as unknown as FloatNode, ray.xz as unknown as Vec2Node, false);
  const heaven = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false }));
  heaven.colorNode = vec4(mix(below, above, step(0, ray.y)), 1);
  const dome = new THREE.Mesh(keep(new THREE.SphereGeometry(110, 48, 24)), heaven);
  dome.renderOrder = -2;
  dome.frustumCulled = false;
  group.add(dome);

  // ---------------------------------------------------------------- stelle: punti veri, così girano col cielo
  const random = dice(77);
  const spots = new Float32Array(900 * 3);
  const looks = new Float32Array(900 * 2);
  for (let i = 0; i < 900; i++) {
    const height = 0.05 + random() ** 1.25 * 0.92;
    const turn = random() * Math.PI * 2;
    const flat = Math.sqrt(1 - height * height);
    spots.set([Math.cos(turn) * flat * 105, height * 105, Math.sin(turn) * flat * 105], i * 3);
    looks.set([random(), random()], i * 2);
  }
  const constellation = keep(new THREE.BufferGeometry());
  constellation.setAttribute('position', new THREE.BufferAttribute(spots, 3));
  constellation.setAttribute('aLook', new THREE.BufferAttribute(looks, 2));
  const look = attribute<'vec2'>('aLook', 'vec2') as unknown as Vec2Node;
  const spark = keep(new THREE.PointsNodeMaterial({ depthWrite: false }));
  spark.colorNode = vec4(mix(hex('#566580'), mix(hex('#A5B3C7'), hex('#F7F4EA'), step(0.9, look.x)), step(0.55, look.x)), 1);
  const twinkle = sin(time.mul(look.y.mul(1.4).add(0.7)).add(look.y.mul(90))).mul(0.5).add(0.5);
  // Dove il cielo è chiaro non si vedono, e davanti alla luna nemmeno.
  spark.maskNode = step(skyTone, 0.27).mul(step(0.14, twinkle)).mul(step(1.15, radius).add(step(light.moonrise, 0.001))).greaterThan(0.5) as unknown as typeof spark.maskNode;
  const stars = new THREE.Points(constellation, spark);
  stars.renderOrder = -1;
  stars.frustumCulled = false;
  group.add(stars);

  // ---------------------------------------------------------------- mare
  const quarry = keep(new THREE.MeshBasicNodeMaterial());
  quarry.colorNode = vec4(sea(P.xz as unknown as Vec2Node, length(P.sub(cameraPosition)) as unknown as FloatNode, P.xz.sub(cameraPosition.xz) as unknown as Vec2Node, true), 1);
  const plain = new THREE.Mesh(keep(new THREE.PlaneGeometry(200, 160).rotateX(-Math.PI / 2)), quarry);
  plain.position.set(-18, SEA, -40);
  group.add(plain);

  const crystal = keep(new THREE.MeshBasicNodeMaterial());
  const N = normalWorld;
  const low = max(dot(N, vec3(0.62, 0.4, -0.2)), 0);
  const haze = smoothstep(34, 105, length(P.sub(cameraPosition)));
  const tone = low.mul(mix(0.6, 0.8, morning)).add(light.moon().mul(0.24)).add(0.1).add(light.ring(P.xz as unknown as Vec2Node, 4).mul(0.5)).add(light.warm().mul(0.3));
  crystal.colorNode = vec4(paint('viola', mix(tone, mix(0.42, 0.62, morning), haze.mul(0.55)) as unknown as FloatNode, 0.35), 1);
  group.add(new THREE.Mesh(keep(quartz()), crystal));
  return { group, follow: [dome, stars] };
}

/** Creste di quarzo che affiorano dal mare di nubi, e le guglie della Cattedrale in fondo. */
function quartz(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const random = dice(49);
  for (let i = 0; i < 120; i++) {
    const depth = 34 + random() ** 1.3 * 66;
    const x = (random() - 0.5) * (50 + depth * 1.9) - 12;
    const width = (1.2 + random() * 2.8) * (0.7 + depth / 60);
    const shard = new THREE.OctahedronGeometry(1, 0).scale(width, width * (0.22 + random() * 0.3), width * 0.7);
    shard.rotateZ((random() - 0.5) * 0.5).rotateY(random() * 3);
    pieces.push(shard.translate(x, SEA + 0.05, -depth));
  }
  const spires: [number, number, number, number][] = [
    // A levante resta posto per il Campanaro, che da lontano sembra una di queste.
    [33, -80, 34, 3.6],
    [41, -88, 44, 4.4],
    [-10, -94, 25, 3],
    [-22, -84, 24, 3.2],
    [-38, -78, 29, 3.8],
    [-52, -88, 36, 4.6],
  ];
  for (const [x, z, height, radius] of spires) {
    const spire = new THREE.LatheGeometry([[radius * 0.72, -3], [radius, height * 0.62], [0, height]].map(([r, y]) => new THREE.Vector2(r, y)), 6).toNonIndexed();
    pieces.push(spire.rotateY(random() * 2).translate(x, SEA, z));
  }
  const merged = mergeGeometries(
    pieces.map((piece) => {
      const plain = piece.index ? piece.toNonIndexed() : piece;
      plain.computeVertexNormals();
      return plain;
    }),
    false,
  );
  for (const piece of pieces) piece.dispose();
  return merged;
}
