import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  dot,
  exp,
  float,
  Fn,
  length,
  mix,
  modelWorldMatrix,
  normalize,
  normalLocal,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  step,
  texture,
  transformDirection,
  uniform,
  userData,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { slotIndex } from '../../engine/palette';
import { slotInputs, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, colore, LUCE_LUME, type Tieni } from './aria';
import { OCCHI, SCALA, TAGLIO } from './luna';

const PALETTE: WorldPalette = {
  body: '#2B303C',
  chalk: '#F2F6FF',
  accent: '#A58BFF',
  secondary: '#EFE9DC',
  steel: '#D6CFBD',
  gunmetal: '#1D212B',
  rubber: '#111318',
  copper: '#8F1D2C',
  tint1: '#A79FB0',
  tint2: '#4E121C',
  tint3: '#4B5263',
  glow: '#F2F6FF',
  signal: '#D63848',
  glass: '#0A0A10',
  cream: '#D9DCE6',
  board: '#231E1B',
};

export interface ImmaginiLuna {
  rilievo: THREE.Texture;
  pelle: THREE.Texture;
  vene: THREE.Texture;
  grana: THREE.Texture;
}

const ASSE_Y = new THREE.Vector3(0, 1, 0);

/**
 * La materia della Luna: le ricette della pelle, degli occhi e delle vertebre sono quelle dello shader della mod.
 * `userData.cenno` di ogni pezzo dice quanto lo sta indicando la scheda.
 */
export function creaPelle(aria: Aria, immagini: ImmaginiLuna, tieni: Tieni): { solid: THREE.MeshBasicNodeMaterial; gira(giro: number): void } {
  const { time, cremisi, taglio, vita, sguardo } = aria;
  const mappa = (map: THREE.Texture, ripete = false): THREE.Texture => {
    tieni(map);
    map.flipY = false;
    map.colorSpace = THREE.NoColorSpace;
    if (ripete) map.wrapS = map.wrapT = THREE.RepeatWrapping;
    return map;
  };
  const slots = slotInputs(PALETTE);
  const slot = varying(attribute<'vec4'>('aCel', 'vec4').x) as unknown as FloatNode;
  const is = (name: keyof WorldPalette): FloatNode => step(abs(slot.sub(slotIndex(name))), 0.5) as unknown as FloatNode;
  const dato = varying(attribute<'vec4'>('aDato', 'vec4')) as unknown as Vec4Node;
  const riposo = varying(attribute<'vec2'>('aRiposo', 'vec2')) as unknown as Vec2Node;
  const caldo = userData('caldo', 'float') as unknown as FloatNode;
  const cenno = userData('cenno', 'float') as unknown as FloatNode;
  const uvLuna = vec2(riposo.x.mul(0.5).add(0.5), float(0.5).sub(riposo.y.mul(0.5)));
  const rilievo = texture(mappa(immagini.rilievo), uvLuna);
  const albedo = texture(mappa(immagini.pelle), uvLuna).rgb;
  const vene = texture(mappa(immagini.vene), uvLuna);
  const mappaGrana = mappa(immagini.grana, true);
  const grana = texture(mappaGrana, uvLuna.mul(7));
  const lungoTaglio = vec2(Math.cos(TAGLIO), Math.sin(TAGLIO));
  /** Pori della sezione: lì le coordinate del volto sono una riga sola, servono quelle del piano tagliato. */
  const pori = texture(mappaGrana, vec2(dot(riposo, lungoTaglio), positionLocal.z).mul(2.2)).b;

  /** Direzioni della luce sulla Luna: gira con il Santuario. */
  const daSinistra = uniform(new THREE.Vector3(-0.72, 0.52, 0.46).normalize());
  const daDietro = uniform(new THREE.Vector3(-0.45, 0.42, -0.79).normalize());
  const sinistra = daSinistra.value.clone();
  const dietro = daDietro.value.clone();

  const solid = tieni(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  solid.fog = false;
  const materia = Fn(() => {
    const pelle = is('tint1').toVar();
    const inciso = rilievo.rg.mul(2).sub(1).mul(1.15).add(grana.rg.mul(2).sub(1).mul(0.24));
    const nl = normalize(normalLocal.add(vec3(inciso.x, inciso.y, 0).mul(pelle)));
    const n = transformDirection(nl, modelWorldMatrix).toVar();
    const occhio = normalize(cameraPosition.sub(positionWorld));
    const nv = dot(n, occhio).abs();
    const ndl = dot(n, daSinistra);
    const lambert = pow(ndl.mul(0.76).add(0.24).max(0), 1.6);
    const retro = pow(dot(n, daDietro).max(0), 1.4);
    const taglioLuce = pow(nv.oneMinus(), 3);
    const luce = mix(colore('#EEF0FF'), colore('#FFD7D6'), cremisi);
    const freddo = mix(colore('#5C5678'), colore('#6B2A38'), cremisi);
    // Il lume che porta chi guarda: radente, scopre pieghe e pori dove passa.
    const alLume = aria.lume.sub(positionWorld);
    const lontano = length(alLume);
    const daVicino = dot(n, alLume.div(lontano.max(0.05))).mul(0.85).add(0.15).max(0).div(lontano.mul(lontano).mul(1.5).add(0.6)).mul(aria.lumeAcceso);
    const lume = colore(LUCE_LUME).mul(daVicino);

    // Pelle: osso livido, pieghe in ombra, vene che si arrossano con i rintocchi.
    const gola = smoothstep(0.08, 0.6, dato.y);
    const piega = mix(0.3, 1, rilievo.b).mul(mix(0.25, 1, dato.z)).mul(vene.g.mul(0.35).oneMinus());
    const osso = mix(albedo, vec3(dot(albedo, vec3(0.33))), 0.35).mul(slots.color).mul(1.75).mul(grana.b.mul(0.3).add(0.85)).toVar();
    const cuore = sin(time.mul(1.35).sub(length(riposo).mul(2.2))).mul(0.5).add(0.5);
    const rosse = vene.r.mul(cremisi.mul(0.9).add(0.12));
    // Le orbite sono livide, più scure del resto.
    const orbita = OCCHI.reduce<FloatNode>(
      (somma, { x, y, r }) => somma.add(smoothstep(1.62, 1.1, length(riposo.mul(SCALA).sub(vec2(x, y))).div(r))) as unknown as FloatNode,
      float(0) as unknown as FloatNode,
    );
    osso.assign(mix(osso, osso.mul(vec3(0.62, 0.4, 0.47)), orbita));
    const viva = mix(osso, osso.mul(vec3(0.42, 0.17, 0.22)), vene.r.mul(0.6)).toVar();
    viva.mulAssign(lambert.mul(luce).mul(1.15).add(freddo.mul(0.34)).add(luce.mul(retro).mul(0.35)).add(lume.mul(1.5)));
    viva.mulAssign(piega);
    viva.addAssign(vec3(0.42, 0.05, 0.05).mul(smoothstep(0.35, -0.3, ndl)).mul(piega).mul(0.07).mul(cremisi.mul(1.5).add(0.5)));
    viva.addAssign(vec3(1, 0.09, 0.07).mul(rosse).mul(cuore.mul(0.35).add(0.65)).mul(0.42).mul(vita));
    viva.addAssign(luce.mul(taglioLuce).mul(0.16));
    const buio = mix(vec3(0.05, 0.006, 0.01), vec3(0.004, 0, 0.001), dato.y).mul(lambert.mul(0.6).add(0.6));
    // Il filo d'argento corre sulla pelle lungo il taglio, prima che ceda.
    const fianco = abs(riposo.x.mul(-Math.sin(TAGLIO)).add(riposo.y.mul(Math.cos(TAGLIO))));
    const argento = colore('#DDE5FF').mul(exp(fianco.mul(-55)).mul(1.6).add(exp(fianco.mul(-9)).mul(0.18))).mul(taglio);
    const corpo = mix(viva, buio, gola).add(argento);

    // Denti e vertebre: avorio, più scuro alla radice.
    const avorio = mix(vec3(0.42, 0.35, 0.29), vec3(0.95, 0.91, 0.83), dato.x)
      .mul(lambert.mul(0.8).add(0.12).add(taglioLuce.mul(0.2)).add(lume.mul(1.2)).add(cenno.mul(0.7)))
      .mul(dato.z.mul(0.7).add(0.3));
    const vertebra = slots.color
      .mul(mix(0.16, 1, dato.z))
      .mul(lambert.mul(luce).mul(0.72).add(freddo.mul(0.4)).add(luce.mul(retro).mul(0.75)).add(luce.mul(taglioLuce).mul(0.3)).add(lume.mul(1.4)))
      .add(luce.mul(caldo.add(cenno.mul(0.7)).mul(dato.w.mul(0.45).add(0.08))));

    // Occhi: bianchi, senza pupilla. Il centro brucia, il bordo si perde nel grigio.
    const polo = length(riposo);
    const bulbo = mix(colore('#F4F6FF').mul(1.5), colore('#8C93A8').mul(0.6), smoothstep(0.35, 1, polo))
      .mul(sguardo.add(cenno).mul(0.7).add(1))
      .add(vec3(0.5, 0.05, 0.08).mul(smoothstep(0.7, 1, polo)).mul(cremisi).mul(0.6));
    const spento = colore('#4A5060').mul(lambert.mul(0.7).add(0.1));

    // La sezione: midollo chiaro, orlo d'ardesia. Niente sangue.
    const dentro = length(vec2(dot(riposo, lungoTaglio), positionLocal.z.sub(0.12).mul(2.1)));
    const strati = sin(dentro.mul(34).add(pori.mul(5))).mul(0.5).add(0.5);
    const midollo = mix(vec3(0.92, 0.89, 0.82), vec3(0.3, 0.32, 0.4), smoothstep(0.2, 0.95, dentro))
      .mul(strati.mul(0.3).add(0.7))
      .mul(smoothstep(0.3, 0.55, pori).mul(0.55).add(0.45))
      .mul(lambert.mul(0.6).add(0.24).add(lume))
      .add(colore('#DDE5FF').mul(taglio).mul(0.12));

    const totale = corpo
      .mul(pelle)
      .add(avorio.mul(is('secondary')))
      .add(vertebra.mul(is('steel')))
      .add(mix(spento, bulbo, vita).mul(is('chalk')))
      .add(midollo.mul(is('cream')))
      .add(colore('#EEF3FF').mul(is('glow')).mul(2.2))
      .toVar();
    // Sotto il cursore, o quando la scheda lo nomina, il pezzo prende luce dal bordo.
    totale.addAssign(luce.mul(slots.hover.max(cenno)).mul(taglioLuce.mul(0.55).add(0.035)));
    return vec4(totale, 1);
  });
  solid.colorNode = materia() as unknown as Vec4Node;

  return {
    solid,
    gira(giro) {
      daSinistra.value.copy(sinistra).applyAxisAngle(ASSE_Y, giro);
      daDietro.value.copy(dietro).applyAxisAngle(ASSE_Y, giro);
    },
  };
}
