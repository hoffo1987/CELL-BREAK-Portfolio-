import * as THREE from 'three/webgpu';
import {
  abs,
  float,
  fract,
  fwidth,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  normalLocal,
  positionLocal,
  pow,
  screenCoordinate,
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
import { hexToLinear } from '../../engine/palette';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';

/**
 * TODAY SAVER, tavolo luminoso da fotolito: nessuna ombra e nessun contorno, solo luce che passa attraverso.
 * Ogni cosa trasparente moltiplica ciò che ha sotto; gli inchiostri coprono, come i livelli dell'app.
 */

const PAGE = '#F2F7F8';
const PETROL = '#173D52';
const MINT = '#79E5C1';

/** Di ogni materiale conta quanta luce lascia passare: bianco = invisibile. */
const PALETTE: WorldPalette = {
  body: PETROL,
  chalk: '#F4F9F9',
  accent: MINT,
  secondary: '#B9D3DC',
  steel: '#CFE0E5',
  gunmetal: '#9FBCC8',
  rubber: PETROL,
  copper: '#CFE0E5',
  tint1: '#CFDFE6',
  tint2: '#CDF3E6',
  tint3: '#6F9DB0',
  glow: MINT,
  signal: PETROL,
  glass: '#EAF4F4',
  cream: PAGE,
  board: PETROL,
};

const YAW = -0.4;
const TABLE = -1.6;
/** Smontando, il vassoio scende di tanto: il tavolo lo segue. */
const DROP = 0.42;
const CHADS = 34;

const col = (hex: string): Vec3Node => vec3(...hexToLinear(hex)) as unknown as Vec3Node;

export async function loadScene(): Promise<WorldFactory> {
  return createWorld;
}

/** Il colore uscente moltiplica ciò che c'è già, come una gelatina sul tavolo. */
function gel(material: THREE.NodeMaterial): THREE.NodeMaterial {
  material.transparent = true;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.ZeroFactor;
  material.blendDst = THREE.SrcColorFactor;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  return material;
}

/** Riga sottile e sempre nitida: 1 sulla linea, 0 fuori. */
const stroke = (distance: FloatNode, width: number): FloatNode => {
  const aa = fwidth(distance).max(0.0005);
  return smoothstep(float(width).add(aa), float(width), abs(distance)) as unknown as FloatNode;
};

function createWorld({ rig, reducedMotion, signal }: WorldContext): World {
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- il tavolo, orientato come il vassoio
  const bench = new THREE.Group();
  bench.rotation.y = YAW;
  environment.add(bench);

  /** 1 quando i fogli sono a registro: la luce sotto il vassoio diventa piena. */
  const register = uniform(0);

  const tableMaterial = keep(new THREE.MeshBasicNodeMaterial());
  const at = vec2(positionLocal.x, positionLocal.y.negate()) as unknown as Vec2Node;
  const petrolLine = (amount: FloatNode | number, below: Vec3Node): Vec3Node => mix(below, col(PETROL), amount) as unknown as Vec3Node;
  const far = smoothstep(2, 14, length(at.add(vec2(0, 1))));
  let table = mix(col('#FFFFFF'), col('#EDF4F6'), far) as unknown as Vec3Node;
  // Quadrettatura stampata sul vetro, come sui tavoli da montaggio.
  const lattice = (size: number, width: number): FloatNode => {
    const cell = at.div(size);
    const toLine = abs(fract(cell.sub(0.5)).sub(0.5)).mul(size);
    return max(stroke(toLine.x as unknown as FloatNode, width), stroke(toLine.y as unknown as FloatNode, width)) as unknown as FloatNode;
  };
  table = petrolLine(lattice(0.4, 0.001).mul(0.07), table);
  table = petrolLine(lattice(2, 0.003).mul(0.11), table);
  // Crocini di registro, uno ogni due quadri grandi; attorno al vassoio no, bastano quelli dei fogli.
  const mark = fract(at.div(4)).sub(0.5).mul(4) as unknown as Vec2Node;
  const reach = max(abs(mark.x), abs(mark.y));
  const arms = max(stroke(mark.x as unknown as FloatNode, 0.007), stroke(mark.y as unknown as FloatNode, 0.007)).mul(step(reach, 0.27));
  table = petrolLine(max(arms, stroke(length(mark).sub(0.15) as unknown as FloatNode, 0.007)).mul(0.62).mul(step(4, length(at))), table);
  // Un filo di grana: su un bianco così ampio la sfumatura farebbe le strisce.
  tableMaterial.colorNode = vec4(table.add(hash(screenCoordinate.x.add(screenCoordinate.y.mul(4096))).sub(0.5).mul(0.006)), 1);
  const top = new THREE.Mesh(keep(new THREE.PlaneGeometry(90, 90)), tableMaterial);
  top.rotation.x = -Math.PI / 2;
  bench.add(top);

  // ---------------------------------------------------------------- pellicole lasciate sul tavolo
  const loose = (hex: string, w: number, h: number, x: number, z: number, turn: number, paint?: (p: Vec2Node) => FloatNode): void => {
    const material = keep(gel(new THREE.MeshBasicNodeMaterial()));
    const p = uv().sub(0.5).mul(vec2(w, h)) as unknown as Vec2Node;
    const edge = max(abs(p.x).sub(w / 2 - 0.012), abs(p.y).sub(h / 2 - 0.012));
    const line = smoothstep(0, 0.004, edge).mul(0.5);
    const inked = paint ? max(line, paint(p)) : line;
    // L'inchiostro su pellicola è una densità: si moltiplica, così i mezzi toni restano petrolio invece di ingrigire.
    material.colorNode = vec4(col(hex).mul(pow(col(PETROL), vec3(inked))), 1);
    const sheet = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, h)), material);
    sheet.position.set(x, 0.004, z);
    sheet.rotation.set(-Math.PI / 2, 0, turn);
    sheet.renderOrder = 2;
    bench.add(sheet);
  };
  /** Scaletta di controllo: dodici tacche dal chiaro allo scuro, quanti sono i livelli dell'app. */
  const wedge = (p: Vec2Node): FloatNode => {
    const along = p.x.div(4.1).add(0.5);
    const inside = step(abs(p.x), 2.05).mul(step(abs(p.y), 0.16));
    const level = along.mul(12).floor().add(1).div(12);
    const tooth = step(0.03, fract(along.mul(12)));
    return inside.mul(tooth).mul(level.mul(level)) as unknown as FloatNode;
  };
  /** Retino a punti, che si infittisce verso un angolo: è così che un grigio passa su pellicola. */
  const halftone = (p: Vec2Node): FloatNode => {
    const turned = vec2(p.x.add(p.y), p.y.sub(p.x)).div(Math.SQRT2 * 0.15);
    const tone = smoothstep(-2.6, 3.4, p.y.sub(p.x.mul(0.35))).oneMinus();
    const dot = length(fract(turned).sub(0.5)).sub(tone.mul(0.46));
    const aa = fwidth(dot);
    const inside = step(abs(p.x), 2.3).mul(step(abs(p.y), 3.4));
    return smoothstep(aa, aa.negate(), dot).mul(inside).mul(step(0.04, tone)).mul(0.8) as unknown as FloatNode;
  };
  loose('#8FE6C9', 5.8, 4.2, 2.7, -5.1, -0.22);
  loose('#A9C8D4', 5.2, 7.4, 5.1, -1.7, 0.1, halftone);
  loose('#A9C8D4', 3.4, 4.6, -6.4, -3.2, 0.32);
  loose('#8FE6C9', 4.4, 3.4, -5.5, 1.5, -0.3);
  loose('#8FE6C9', 5.2, 4.4, 5.6, 4.6, 0.3);
  loose('#EAF3F4', 4.6, 0.62, -0.6, 2.02, 0, wedge);

  // ---------------------------------------------------------------- dischetti di perforazione
  const burst = uniform(9);
  const chadMaterial = keep(gel(new THREE.MeshBasicNodeMaterial()));
  const seed = (n: number): FloatNode => hash(float(instanceIndex).mul(3.71).add(n * 57.3)) as unknown as FloatNode;
  const angle = seed(1).mul(Math.PI * 2);
  const flight = burst.mul(seed(2).mul(0.5).add(0.75));
  const spread = flight.min(1).oneMinus().pow(2).oneMinus().mul(seed(3).mul(1.7).add(1.35));
  const rise = flight.mul(3.4).sub(flight.mul(flight).mul(4.6)).mul(seed(4).mul(0.6).add(0.5)).max(0.012);
  chadMaterial.positionNode = positionLocal
    .mul(smoothstep(0, 0.06, burst).mul(smoothstep(2.6, 1.7, burst)))
    .add(vec3(angle.cos().mul(spread), rise.add(0.3), angle.sin().mul(spread))) as unknown as Vec3Node;
  chadMaterial.colorNode = vec4(mix(col(MINT), col(PETROL), step(0.55, seed(5))), 1);
  const disc = keep(new THREE.CircleGeometry(0.05, 18));
  disc.rotateX(-Math.PI / 2);
  const chads = new THREE.InstancedMesh(disc, chadMaterial, CHADS);
  chads.frustumCulled = false;
  chads.renderOrder = 60;
  chads.visible = false;
  environment.add(chads);

  // ---------------------------------------------------------------- materia dell'oggetto
  const slots = slotInputs(PALETTE);
  const facing = abs(normalLocal);
  /** Le pellicole contano una volta sola, e quelle assorbite dalla pressa spariscono. */
  const isFilm = slotValue({ tint1: 1, tint2: 1, glass: 1 }, 0);
  // Tre toni secondo il verso della faccia, come il plexiglas: sopra passa più luce, di taglio meno.
  const lit = mix(slots.color, vec3(1), facing.y.mul(0.34)).mul(mix(vec3(1), col('#7FA9B4'), facing.x.mul(0.62)));
  const film = mix(vec3(1), slots.color, slots.glow.mul(0.62));
  const solid = keep(gel(new THREE.MeshBasicNodeMaterial()));
  solid.side = THREE.FrontSide;
  solid.colorNode = vec4(mix(lit, film, isFilm).mul(mix(vec3(1), col(MINT), slots.hover.mul(0.3))), 1);

  // ---------------------------------------------------------------- tempo
  let elapsed = 9;
  let sent = 0;

  return {
    environment,
    background: new THREE.Color(PAGE),
    solid,
    surface({ map, printed }) {
      const material = new THREE.MeshBasicNodeMaterial();
      const texel = texture(map);
      if (!printed) {
        // Il piano del vassoio: la scacchiera schiarisce quando i fogli sono a posto.
        material.colorNode = vec4(mix(texel.rgb, vec3(1), register.mul(0.35)), 1);
        return material;
      }
      const merged = userData('glow', 'float') as unknown as FloatNode;
      const hover = userData('hover', 'float') as unknown as FloatNode;
      const margin = texel.b.mul(merged.oneMinus()).mul(0.85);
      const cover = max(max(texel.r, texel.g), margin);
      const ink = mix(col(MINT), col(PETROL), step(texel.r, max(texel.g, margin)));
      material.colorNode = vec4(mix(ink, vec3(1), hover.mul(0.12)), cover);
      material.transparent = true;
      material.alphaTest = 0.02;
      return material;
    },
    wipeSeconds: 0.75,
    wipe(p, progress) {
      // Quattro lastre arrivano a registro da quattro lati; l'ultima è il tavolo.
      const plate = (axis: FloatNode, lean: FloatNode, from: number, to: number): FloatNode =>
        step(axis.add(lean.sub(0.5).mul(0.07)), smoothstep(from, to, progress).mul(1.1).sub(0.05)) as unknown as FloatNode;
      const petrol = plate(p.y as unknown as FloatNode, p.x as unknown as FloatNode, 0, 0.45);
      const mint = plate(p.x.oneMinus() as unknown as FloatNode, p.y as unknown as FloatNode, 0.16, 0.62);
      const pale = plate(p.x as unknown as FloatNode, p.y as unknown as FloatNode, 0.34, 0.8);
      const mask = plate(p.y.oneMinus() as unknown as FloatNode, p.x as unknown as FloatNode, 0.52, 1);
      const alpha = max(max(petrol, mint), pale).mul(mask.oneMinus());
      const color = mix(mix(col(PETROL), col(MINT), mint), col(PAGE), pale);
      return { mask, front: vec4(color.mul(alpha), alpha) as unknown as Vec4Node };
    },
    view: { elevation: 0.8, distance: 1.1, yaw: YAW, pitch: 0, isGrounded: true },
    onImpact(origin, strength) {
      if (strength < 0.55 || reducedMotion) return;
      chads.position.x = origin.x;
      chads.position.z = origin.z;
      elapsed = 0;
      chads.visible = true;
    },
    onLeave() {
      chads.visible = false;
      signal('--registro', 0);
      sent = 0;
    },
    update({ dt, explode }) {
      bench.position.y = chads.position.y = TABLE - DROP * Math.max(0, explode);
      elapsed = Math.min(9, elapsed + dt);
      burst.value = elapsed;
      if (elapsed > 2.6) chads.visible = false;
      const value = Number(rig.root.userData.registro ?? 0);
      register.value = value;
      if (Math.abs(value - sent) > 0.004 || (value !== sent && (value === 0 || value === 1))) {
        sent = value;
        signal('--registro', value);
      }
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      chads.dispose();
    },
  };
}
