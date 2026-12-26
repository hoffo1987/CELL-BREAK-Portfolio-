import { float, mix, mx_noise_float, positionLocal, texture, uniform, uv, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { slotInputs, slotValue, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, WorldSurface } from '../../engine/worlds/types';
import { linear } from './film';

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

/** Di che cosa è fatto l'oggetto in sala: smalto, ferro e pelle in un materiale solo, il velo dell'antipop, i fogli. */
export class Gear {
  readonly solid = new THREE.MeshStandardNodeMaterial();
  /** 0-1: quanto il velo dell'antipop è fuori fuoco davanti alla capsula. */
  readonly haze = uniform(0);
  private readonly slots = slotInputs(PALETTE);
  private readonly paints: THREE.Material[] = [this.solid];

  constructor() {
    const { slots, solid } = this;
    const is = (name: keyof WorldPalette): FloatNode => slotValue({ [name]: 1 }, 0);
    const wood = is('tint1');
    const glass = is('signal');
    const local = positionLocal;
    // Coordinate in metri del modello: la grana ha la misura di quella vera.
    const grain = mx_noise_float(vec3(local.x.mul(6), local.y.mul(60), local.z.mul(60).add(slots.seed.mul(5)))).mul(0.4).add(0.95);
    const hide = mx_noise_float(local.mul(420)).mul(0.22).add(1);
    const tone = slots.color.mul(mix(1, grain, wood)).mul(mix(1, hide, is('body')));
    // A lampada spenta il vetro rosso della spia è bruno scuro.
    const unlit = mix(tone, linear('#3A120C'), glass.mul(slots.glow.oneMinus()));
    solid.colorNode = vec4(unlit.mul(slots.glow.mul(0.4).oneMinus()), 1);
    const rough = { steel: 0.34, gunmetal: 0.5, copper: 0.3, rubber: 0.78, tint1: 0.42, tint2: 0.3, tint3: 0.35, cream: 0.9, chalk: 0.35, body: 0.62, signal: 0.24 };
    solid.roughnessNode = slotValue(rough, 0.6);
    solid.metalnessNode = slotValue({ steel: 0.86, gunmetal: 0.4, copper: 0.88 }, 0);
    solid.emissiveNode = slots.color.mul(slots.glow.mul(mix(3.6, 2.2, glass))).add(slots.color.mul(slots.hover).mul(0.42)) as unknown as Vec3Node;
  }

  /** Le superfici con una stampa. Le butta via il motore, insieme al mondo. */
  surface({ map, printed }: WorldSurface): THREE.NodeMaterial {
    const paint = printed ? this.paper(map) : this.nylon(map);
    this.paints.push(paint);
    return paint;
  }

  private paper(map: THREE.Texture): THREE.NodeMaterial {
    const sheet = new THREE.MeshStandardNodeMaterial({ roughness: 0.93 });
    sheet.colorNode = vec4(texture(map).rgb.mul(mx_noise_float(uv().mul(90)).mul(0.05).add(0.98)), 1);
    sheet.emissiveNode = texture(map).rgb.mul(this.slots.hover).mul(0.22) as unknown as Vec3Node;
    return sheet;
  }

  /** Il velo dell'antipop è nylon nero: conta solo quanta trama c'è, il resto è aria. */
  private nylon(map: THREE.Texture): THREE.NodeMaterial {
    const veil = new THREE.MeshStandardNodeMaterial({ color: PALETTE.glass, roughness: 0.95, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    // Da vicino la trama è fuori fuoco: resta un'ombra uniforme, se no copre la capsula di righe e fa l'effetto moiré.
    veil.opacityNode = mix(texture(map).r, texture(map, uv(), float(6) as unknown as FloatNode).r.mul(0.8), this.haze) as unknown as FloatNode;
    return veil;
  }

  /** Da platea e cabina l'oggetto sta fuori quadro: spegnere le vernici toglie anche la sua ombra, e all'uscita la base ha le sue. */
  show(isVisible: boolean): void {
    for (const paint of this.paints) paint.visible = isVisible;
  }

  dispose(): void {
    this.solid.dispose();
  }
}
