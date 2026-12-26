import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { abs, attribute, exp, float, length, max, mix, normalWorld, positionWorld, sin, smoothstep, texture, vec2, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { hex, K, type Light, mirror } from './luce';
import type { Enamel } from './marchio';

/** La sala del Podio del mese: tre piedistalli di marmo e le coppe. Le coccarde dietro le fanno le strisce. */

/** x, altezza del piano, lato: primo al centro, secondo a sinistra, terzo a destra. */
export const HALL_FLOOR = -2.35;
export const STANDS = [
  { x: 0, top: -0.62, side: 1.42 },
  { x: -1.7, top: -1.12, side: 1.24 },
  { x: 1.7, top: -1.42, side: 1.24 },
] as const;
export const STANDS_Z = -0.35;

const V = (n: unknown): Vec3Node => n as Vec3Node;

function standGeometry(): THREE.BufferGeometry {
  return mergeGeometries(
    STANDS.flatMap(({ x, top, side }, place) => {
      const height = top - HALL_FLOOR;
      const slab = (w: number, h: number, y: number, bevel: number): THREE.BufferGeometry => {
        const box = new RoundedBoxGeometry(w, h, w, 3, bevel).translate(x, y + h / 2, STANDS_Z);
        box.setAttribute('posto', new THREE.Float32BufferAttribute(new Float32Array(box.attributes.position!.count).fill(place), 1));
        return box;
      };
      // Zoccolo, toro, fusto, collarino e piano: le modanature danno alla luce dove fermarsi.
      return [
        slab(side + 0.16, 0.16, HALL_FLOOR, 0.02),
        slab(side + 0.06, 0.07, HALL_FLOOR + 0.16, 0.034),
        slab(side - 0.12, height - 0.42, HALL_FLOOR + 0.23, 0.02),
        slab(side + 0.02, 0.06, top - 0.19, 0.029),
        slab(side + 0.12, 0.13, top - 0.13, 0.025),
      ];
    }),
  );
}

/** Una coppa: profilo al tornio e due anse. Poggia sull'origine. */
function cupGeometry(size: number): THREE.BufferGeometry {
  const profile: [number, number][] = [
    [0, 0], [0.3, 0], [0.31, 0.03], [0.29, 0.07], [0.17, 0.1], [0.075, 0.17], [0.052, 0.27], [0.085, 0.33], [0.06, 0.37],
    [0.1, 0.42], [0.22, 0.5], [0.31, 0.62], [0.36, 0.78], [0.385, 0.95], [0.4, 0.99], [0.385, 1], [0.35, 0.96], [0.32, 0.78], [0.26, 0.63], [0.14, 0.52], [0, 0.49],
  ];
  const curve = new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(x, y)));
  const bowl = new THREE.LatheGeometry(curve.getPoints(64), 48);
  const handle = (side: number): THREE.BufferGeometry => {
    const bends = [[0.36, 0.9], [0.52, 0.93], [0.57, 0.8], [0.49, 0.64], [0.36, 0.56], [0.27, 0.57]];
    const path = new THREE.CatmullRomCurve3(bends.map(([x, y]) => new THREE.Vector3(x! * side, y!, 0)));
    return new THREE.TubeGeometry(path, 28, 0.022, 8);
  };
  return mergeGeometries([bowl, handle(1), handle(-1)]).scale(size, size, size);
}

/** L'ombra dove la pietra tocca il pavimento: x, y nella pianta e mezzo lato dello zoccolo. */
function footGeometry(): THREE.BufferGeometry {
  return mergeGeometries(
    STANDS.map(({ x, side }) => {
      const half = side / 2 + 0.08;
      const reach = half + 0.9;
      const plane = new THREE.PlaneGeometry(reach * 2, reach * 2).rotateX(-Math.PI / 2);
      const at = plane.attributes.position!;
      plane.setAttribute('pianta', new THREE.Float32BufferAttribute(Array.from({ length: at.count }, (_, i) => [at.getX(i), at.getZ(i), half]).flat(), 3));
      return plane.translate(x, HALL_FLOOR + 0.004, STANDS_Z);
    }),
  );
}

/** Il bottone al centro di una coccarda: avorio col bordo di rame, e il segno del circuito inciso. Raggio uno, rivolto a chi guarda. */
function studGeometry(): THREE.BufferGeometry {
  const tinted = (geometry: THREE.BufferGeometry, copper: number): THREE.BufferGeometry => {
    geometry.setAttribute('rame', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position!.count).fill(copper), 1));
    return geometry;
  };
  const dome = new THREE.LatheGeometry([[0, 0.24], [0.45, 0.22], [0.8, 0.13], [0.95, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 48).rotateX(Math.PI / 2);
  const rim = new THREE.TorusGeometry(0.95, 0.085, 10, 56);
  const letter = new THREE.TorusGeometry(0.42, 0.075, 8, 40, Math.PI * 2 - 1.4).rotateZ(0.7).translate(0, 0, 0.21);
  const node = new THREE.SphereGeometry(0.13, 14, 10).translate(0.33, -0.27, 0.22);
  return mergeGeometries([tinted(dome, 0), tinted(rim, 1), tinted(letter, 1), tinted(node, 1)]);
}

/** I bottoni delle tre coccarde: stanno dove le strisce fanno le coccarde, nella sala e a riposo. */
export function createStuds(light: Light, { polished }: Enamel) {
  const copper = attribute<'float'>('rame', 'float') as unknown as FloatNode;
  const material = polished(V(mix(light.day(hex('#F6F3E9'), hex('#41695F')), light.day(hex('#D98A48'), hex('#E39A5E')), copper)), 0.25, 0);
  material.metalnessNode = copper.mul(0.95) as unknown as FloatNode;
  material.emissiveNode = V(light.ambient(V(normalWorld)).mul(copper.oneMinus()).mul(0.42).mul(light.day(hex('#F6F3E9'), hex('#41695F'))));
  const geometry = studGeometry();
  const mesh = new THREE.InstancedMesh(geometry, material, 3);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const matrix = new THREE.Matrix4();
  return {
    mesh,
    /** `medals`: centro e raggio delle coccarde, in unità del sito. `amount`: quanto sono formate. */
    update(medals: readonly { value: THREE.Vector4 }[], amount: number): void {
      mesh.visible = amount > 0.001;
      if (!mesh.visible) return;
      for (let k = 0; k < medals.length; k++) {
        const { x, y, z, w } = medals[k]!.value;
        const size = w * K * 0.145 * amount;
        mesh.setMatrixAt(k, matrix.makeScale(size, size, size).setPosition(x * K, y * K, z * K + size * 0.35));
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose: () => (geometry.dispose(), material.dispose(), mesh.dispose()),
  };
}

export function createHall(light: Light, { polished }: Enamel, words: THREE.Texture) {
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => (trash.push(thing), thing);

  // Marmo: vene larghe piegate da un'onda, e la nuvola della fibra per sporcarle.
  const at = positionWorld;
  const place = attribute<'float'>('posto', 'float');
  const cloud = texture(words, vec2(at.x.add(at.z.mul(0.7)).add(place.mul(3.1)), at.y.add(at.z.mul(0.3))).mul(0.16)).b;
  const bend = sin(at.y.mul(2.3).add(place.mul(2))).mul(0.42).add(sin(at.x.mul(3.1).sub(at.z.mul(2.2)).add(at.y)).mul(0.3)).add(cloud.mul(1.3));
  const vein = (scale: number, thin: number): FloatNode =>
    smoothstep(thin, 0, abs(sin(at.x.mul(0.9).add(at.y.mul(1.4)).add(at.z.mul(0.8)).add(bend).mul(scale)))) as unknown as FloatNode;
  const veins = vein(2.1, 0.16).mul(0.52).add(vein(5.3, 0.1).mul(0.3));
  // Verso il pavimento la pietra si spegne: con una luce uguale dappertutto i piedistalli sarebbero sagome.
  const low = smoothstep(HALL_FLOOR, HALL_FLOOR + 1.5, at.y).mul(0.3).add(0.7);
  const marble = keep(polished(V(mix(light.day(hex('#F1EFE6'), hex('#6F8983')), light.day(hex('#7F968C'), hex('#1D3B35')), veins).mul(low)), 0.24, 0));
  marble.clearcoatNode = float(0.5) as unknown as FloatNode;
  const bounce = smoothstep(HALL_FLOOR, HALL_FLOOR + 1.2, at.y).mul(0.35).add(0.12);
  marble.emissiveNode = V(light.ambient(V(normalWorld)).mul(marble.colorNode as unknown as Vec3Node).mul(bounce));
  const stands = new THREE.Mesh(keep(standGeometry()), marble);

  // La pancia di una coppa guarda in giù, dove la finestra non si specchia: con la sola stanza chiara il rame sembrerebbe terracotta.
  // Le due righe di luce e la fascia scura che ha ogni metallo tornito si disegnano attorno all'asse.
  const copper = light.day(hex('#D98A48'), hex('#E39A5E'));
  const upright = length(normalWorld.xz);
  const turn = normalWorld.x.div(max(upright, 0.001));
  const stripe = (where: number, wide: number) => exp(turn.sub(where).div(wide).pow2().negate());
  const band = smoothstep(0, 0.42, turn).mul(smoothstep(0.98, 0.8, turn)).mul(smoothstep(0.25, 0.6, upright));
  const gold = keep(polished(V(copper.mul(mix(1, 0.36, band))), 0.16, 0.96));
  gold.emissiveNode = V(
    light
      .studio(mirror(V(normalWorld)), 0.05)
      .mul(band.mul(-0.7).add(0.62))
      .add(light.key.mul(stripe(-0.6, 0.12).add(stripe(-0.3, 0.05).mul(0.8)).mul(smoothstep(0.25, 0.6, upright))).mul(0.7))
      .mul(copper),
  );
  const cups = new THREE.InstancedMesh(keep(cupGeometry(1)), gold, 2);
  const matrix = new THREE.Matrix4();
  [1, 2].forEach((stand, i) => {
    const { x, top } = STANDS[stand]!;
    const size = i === 0 ? 0.92 : 0.78;
    cups.setMatrixAt(i, matrix.makeScale(size, size, size).setPosition(x, top, STANDS_Z));
  });
  const shade = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  const plan = attribute<'vec3'>('pianta', 'vec3');
  const off = length(max(abs(plan.xy).sub(plan.z), 0));
  shade.colorNode = vec4(light.day(hex('#1B2C24'), hex('#020505')), exp(off.mul(-3.4)).mul(smoothstep(0.88, 0.3, off)).mul(0.62));
  const feet = new THREE.Mesh(keep(footGeometry()), shade);
  group.add(feet);
  for (const mesh of [stands, cups]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return {
    group,
    update(amount: number): void {
      group.visible = amount > 0.004;
      // I piedistalli salgono dal pavimento mentre si arriva.
      const up = Math.min(1, Math.max(0, amount * 1.25 - 0.1));
      group.position.y = (1 - up * up * (3 - 2 * up)) * -3.4;
      feet.visible = up > 0.98;
    },
    dispose: () => (trash.forEach((thing) => thing.dispose()), cups.dispose()),
  };
}
