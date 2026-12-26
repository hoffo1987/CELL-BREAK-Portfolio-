import * as THREE from 'three/webgpu';
import { abs, exp, floor, max, mix, mod, sign, smoothstep, step, uniform, userData, uv, vec2, vec3, vec4 } from 'three/tsl';
import { Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { ICON, mintShapes, toIcon } from './icona';
import { col, FILM, gel, ink, type Lume, MINT, PETROL, slab } from './luce';
import type { Lucido } from './lucidi';
import type { Cosa } from './mani';
import { bend, newton, type Sheets, sheen } from './pellicole';
import type { Scritte } from './scritte';

/**
 * La pellicola col retino: la stessa icona da una parte è fatta di punti, dall'altra è il PNG pulito, e attorno si vede la scacchiera
 * della trasparenza. In mezzo c'è una bacchetta di vetro: spostandola si sposta il confine.
 */

export const RETINO = { w: 3.6, h: 4.4, icon: 2.3, area: 3.1, cell: 2.3 / 8 } as const;
const PITCH = 0.074;
/** Fin dove arriva la bacchetta, dal centro. */
const REACH = RETINO.area / 2;

export function createRetino(lume: Lume, sheets: Sheets, words: Scritte) {
  const front = uniform(-REACH);
  const film = gel(new THREE.MeshBasicNodeMaterial());
  {
    const { p, rise, slope, position } = bend();
    const size = userData('size', 'vec2') as unknown as Vec2Node;
    film.positionNode = position;
    const outline = slab(p, size.x as unknown as FloatNode, size.y as unknown as FloatNode, 0.05).toVar();
    const body = lume.inside(outline).toVar();
    // Il filetto attorno è una microscrittura: a occhio nudo è una riga grigia, sotto il lentino è il titolo.
    const inset = vec2(abs(p.x).sub(size.x.mul(0.5)), abs(p.y).sub(size.y.mul(0.5))).add(0.085).toVar();
    const isAcross = step(inset.x, inset.y);
    const strip = mix(vec2(p.y, inset.x.mul(sign(p.x)).negate()), vec2(p.x, inset.y.mul(sign(p.y))), isAcross) as unknown as Vec2Node;
    const micro = words.repeat('titolo', strip, 0.034);
    const hem = max(lume.line(outline.add(0.008) as unknown as FloatNode, 0.007), micro.mul(0.8));
    const q = p.sub(vec2(0, -0.2)).toVar() as unknown as Vec2Node;
    const area = lume.inside(slab(q, RETINO.area, RETINO.area)).toVar();
    const field = lume.inside(slab(q, RETINO.icon, RETINO.icon)).toVar();
    const shapes = lume.inside(mintShapes(toIcon(q, RETINO.icon)).mul(RETINO.icon / ICON) as unknown as FloatNode).toVar();
    // Il PNG: tinte piatte. L'altra parte: due retini girati uno rispetto all'altro, che incrociandosi fanno la rosetta.
    const shade = smoothstep(-1.35, 1.25, q.x.mul(0.45).add(q.y)).toVar();
    const petrolTone = field.mul(shapes.oneMinus()).mul(mix(0.34, 0.9, shade)).add(shapes.mul(field).mul(shade.mul(shade)).mul(0.3));
    const mintTone = shapes.mul(field).mul(mix(0.94, 0.6, shade.oneMinus())).add(field.mul(shapes.oneMinus()).mul(0.24));
    const petrolDots = lume.halftone(p, PITCH, 0.26, petrolTone as unknown as FloatNode).mul(field);
    const mintDots = lume.halftone(p, PITCH, 1.31, mintTone as unknown as FloatNode).mul(field);
    /** 1 dalla parte già convertita. */
    const clean = lume.inside(q.x.sub(front) as unknown as FloatNode).toVar();
    const petrol = mix(petrolDots.mul(0.97), field.mul(shapes.oneMinus()), clean);
    const mint = mix(mintDots, field.mul(shapes), clean);
    const cell = floor(q.div(RETINO.cell));
    const checker = step(0.5, mod(cell.x.add(cell.y), 2)).mul(area).mul(field.oneMinus());
    const picture = ink(petrol as unknown as FloatNode).mul(mix(vec3(1), col(MINT), mint)).mul(mix(vec3(1), col('#B7CDD6'), checker));
    // Vicino alla bacchetta passa la luce.
    const glow = exp(abs(q.x.sub(front)).mul(-7)).mul(area).mul(0.22);
    const marks = vec2(abs(q.x).sub(1.62), abs(q.y).sub(1.3)) as unknown as Vec2Node;
    const crosses = lume.cross(marks, 0.06, 0.0045).mul(0.8);
    const foot = vec2(p.x.div(RETINO.area).add(0.5), p.y.sub(size.y.mul(0.5).sub(0.34))) as unknown as Vec2Node;
    const isFoot = step(abs(foot.y), 0.13).mul(step(0, foot.x)).mul(step(foot.x, 1));
    const wedge = lume.halftone(p, PITCH, 0.26, floor(foot.x.mul(12)).add(0.7).div(12) as unknown as FloatNode).mul(isFoot).mul(0.9);
    const ground = mix(col(FILM.blue), vec3(1), area.mul(0.86));
    const inked = ground.mul(ink(max(max(hem.mul(0.55), crosses), wedge) as unknown as FloatNode)).mul(picture);
    const lit = mix(mix(inked, vec3(1), glow), vec3(1), sheen(slope).mul(field.mul(0.7).oneMinus()));
    const holes = slab(vec2(abs(p.x).sub(0.7), p.y.add(size.y.mul(0.5)).sub(0.22)) as unknown as Vec2Node, 0.13, 0.13, 0.065);
    const solid = body.mul(lume.inside(holes).oneMinus()).mul(lume.veil.mul(0.86).oneMinus());
    film.colorNode = vec4(mix(vec3(1), lit.mul(newton(p, rise)).mul(lume.rim(max(hem, crosses.mul(0.5)) as unknown as FloatNode)), solid), 1);
  }
  const mesh = sheets.make(film, RETINO.w, RETINO.h, FILM.blue, { seed: 11, curl: new THREE.Vector4(-1, 1, 0.2, 1.5) });

  // ---------------------------------------------------------------- bacchetta di vetro
  const rodMaterial = gel(new THREE.MeshBasicNodeMaterial());
  {
    const across = abs(uv().y.sub(0.5)).mul(2);
    const ends = smoothstep(0.94, 0.985, abs(uv().x.sub(0.5)).mul(2));
    // Un cilindro di vetro concentra la luce in mezzo e la nega ai lati.
    const glass = mix(mix(vec3(1.25), col('#6FC9B4'), smoothstep(0.25, 0.8, across)), col('#2C7F80'), smoothstep(0.78, 1, across));
    const rod = mix(glass, col(PETROL), ends).mul(lume.rim(smoothstep(0.5, 0, across) as unknown as FloatNode, MINT, 20));
    rodMaterial.colorNode = vec4(mix(rod, vec3(1), lume.veil.mul(0.9)) as unknown as Vec3Node, 1);
  }
  const rodGeometry = new THREE.PlaneGeometry(RETINO.area + 0.5, 0.13);
  rodGeometry.rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
  const rod = new THREE.Mesh(rodGeometry, rodMaterial);
  rod.renderOrder = 12;
  rod.position.set(0, 0.07, -0.2);
  /** La bacchetta sta sul foglio e lo segue, ma senza la scala del foglio. */
  const rider = new THREE.Group();
  rider.add(rod);

  const slide = new Spring({ stiffness: 70, damping: 15 }, -REACH);
  let sheet: Lucido | null = null;
  let sent = -1;
  const local = (x: number, z: number): [number, number] => {
    const { x: cx, z: cz, turn } = sheet!;
    return [(x - cx) * Math.cos(turn) - (z - cz) * Math.sin(turn), (x - cx) * Math.sin(turn) + (z - cz) * Math.cos(turn)];
  };

  return {
    mesh,
    rider,
    /** Dopo aver costruito il foglio che scivola. */
    bind(body: Lucido) {
      sheet = body;
    },
    /** Manda la bacchetta a un punto della figura: -1 tutto punti, 1 tutto pulito. Lo dice una volta sola, poi decide la mano. */
    sweep(to: number) {
      if (to === sent) return;
      sent = to;
      slide.target = to * REACH;
    },
    thing: {
      id: 'bacchetta',
      label: 'Sposta il confine',
      hit(at) {
        const [u, v] = local(at.x, at.z);
        return Math.abs(u - front.value) < 0.2 && Math.abs(v + 0.2) < REACH + 0.3;
      },
      drag(at) {
        const [u] = local(at.x, at.z);
        slide.target = Math.max(-REACH, Math.min(REACH, u));
        slide.value += (slide.target - slide.value) * 0.6;
      },
    } satisfies Cosa,
    update(dt: number, isCalm: boolean) {
      if (isCalm) slide.snap(slide.target);
      front.value = slide.step(dt);
      rider.position.copy(mesh.position);
      rider.rotation.y = mesh.rotation.y;
      rod.position.x = front.value;
    },
    reset() {
      sent = -1;
      slide.snap(-REACH);
    },
    dispose() {
      for (const thing of [film, rodMaterial, rodGeometry]) thing.dispose();
    },
  };
}
