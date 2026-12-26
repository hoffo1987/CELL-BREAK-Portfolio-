import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  dFdx,
  dFdy,
  exp,
  float,
  floor,
  fract,
  int,
  length,
  log2,
  max,
  min,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  step,
  texture,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { type Aria, colore, LUCE_LUME, type Tieni } from './aria';
import { ATLANTE, TASSELLO } from './atlante';
import { BLOCCO, PELO, TERRA, VOCE } from './mappa';
import type { Tracce } from './tracce';

/** Di quanto l'onda alza una lastra, in blocchi. */
export const ALZATA = 0.26;

/**
 * La materia dei blocchi: un atlante solo per tutto, texel netti da vicino e mai mescolati da lontano. Le rune si accendono
 * cambiando riga dell'atlante, le fiamme cambiando colonna, la luce dei bracieri è già scritta nei vertici.
 */
export function creaPietra(aria: Aria, atlante: THREE.Texture, tracce: Tracce, tieni: Tieni): THREE.MeshLambertNodeMaterial {
  const { time, voci, scivolo, sguardo, livello } = aria;
  const segni = attribute<'vec4'>('aDato', 'vec4');
  const voce = attribute<'vec4'>('aVoce', 'vec4');
  const legge = (quale: FloatNode): FloatNode => voci.element(int(quale.add(0.5))) as unknown as FloatNode;

  // Una runa si accende con la sua voce, oppure perché ci è passato sopra il lume.
  const chiamata = varying(legge(voce.x as unknown as FloatNode).mul(segni.y).mul(scivolo.mul(0.75).oneMinus())) as unknown as FloatNode;
  const isPavimento = varying(segni.y.mul(step(voce.x, VOCE.viale + 0.5)).mul(step(positionLocal.y, 0.3))) as unknown as FloatNode;
  const calda = tracce.leggi(floor(positionLocal.xz.add(0.5)) as unknown as Vec2Node).r.mul(isPavimento).mul(0.75);
  // Tenendo premuto sul Faro la luce sale dentro l'ametista una fila di texel alla volta, con l'ultima più viva.
  const isFaro = varying(segni.y.mul(step(abs(voce.x.sub(VOCE.faro)), 0.5))) as unknown as FloatNode;
  const sopra = livello.sub(floor(positionLocal.y.mul(TASSELLO)).div(TASSELLO));
  const piena = isFaro.mul(step(0, sopra)).mul(step(sopra, 1.5 / TASSELLO).mul(0.3).add(0.62));
  const accesa = max(max(chiamata, calda), piena).toVar();
  /** Le incisioni che stanno nella riga delle rune: spente si intuiscono appena, accese crescono finché bruciano. */
  const incisa = varying(segni.x.mul(segni.y)) as unknown as FloatNode;
  const isAccesa = step(0.5, accesa);
  const visibile = mix(1, mix(0.42, 1, isAccesa), incisa);
  const daSe = varying(segni.x).mul(mix(1, mix(0.04, smoothstep(0.5, 0.74, accesa).mul(0.3).add(0.2), isAccesa), incisa));
  const onda = tracce.solleva(voce.zw as unknown as Vec2Node);
  const alzata = varying(onda) as unknown as FloatNode;

  const fotogramma = floor(fract(time.mul(1.6)).mul(4)).mul(TASSELLO / ATLANTE.largo);
  const uvPezzo = uv().add(vec2(fotogramma.mul(step(0.5, segni.z)), isAccesa.mul(TASSELLO / ATLANTE.alto)));
  // Di taglio il pavimento chiederebbe riduzioni così piccole da mescolare i blocchi dell'atlante: ci si ferma prima.
  const texel = uv().mul(vec2(ATLANTE.largo, ATLANTE.alto));
  const passoX = length(dFdx(texel));
  const passoY = length(dFdy(texel));
  const riduzione = log2(max(mix(min(passoX, passoY), max(passoX, passoY), 0.3), 1)).min(3.4);
  const tinta = texture(atlante, uvPezzo).level(riduzione);

  const pietra = tieni(new THREE.MeshLambertNodeMaterial());
  pietra.positionNode = positionLocal.add(vec3(0, onda.mul(ALZATA), 0)) as unknown as Vec3Node;
  // Sotto il pelo dell'acqua la luce si perde in fretta: le lastre affondate sono ombre viola.
  const affonda = exp(positionLocal.y.sub(PELO).min(0).mul(4.2));
  pietra.colorNode = vec4(tinta.rgb.mul(1.5).mul(visibile).mul(affonda), 1);
  pietra.outputNode = aria.nebbia;
  pietra.maskNode = tinta.a.greaterThan(0.5) as unknown as typeof pietra.maskNode;
  const tremola = sin(time.mul(5.1).add(positionWorld.x.mul(3))).mul(0.06).add(0.94);
  const calore = varying(segni.w.mul(legge(voce.y as unknown as FloatNode))) as unknown as FloatNode;
  // Una fiamma senza voce brucia sempre; quella di un braciere segue il suo.
  const fiamma = varying(segni.z.mul(mix(1, legge(voce.x as unknown as FloatNode), step(0.5, voce.x)))) as unknown as FloatNode;
  // Il lume è vicino e basso: accende i bordi dei blocchi che ha davanti anche dove la luce di Three è già piena.
  const daLume = positionWorld.sub(aria.lume);
  const vicino = exp(daLume.dot(daLume).mul(-1.9)).mul(aria.lumeAcceso);
  // Una runa si scalda come un ferro: rossa quando prende o si spegne, avorio solo al culmine. Così la scia si legge e non brucia.
  const tempra = mix(1, mix(colore('#E2404C').mul(0.75), colore('#FFE9DA'), smoothstep(0.55, 0.95, accesa)), isPavimento);
  pietra.emissiveNode = tinta.rgb
    .mul(affonda)
    .mul(max(max(daSe, fiamma).mul(2.1), varying(segni.y).mul(0.12)))
    .add(tinta.rgb.mul(tempra).mul(accesa).mul(mix(1.15, 2, sguardo)))
    .add(tinta.rgb.mul(colore('#FF5A48')).mul(calore).mul(tremola).mul(2.6))
    .add(tinta.rgb.mul(colore(LUCE_LUME)).mul(vicino).mul(0.55))
    .add(tinta.rgb.mul(colore('#C4B9F0')).mul(alzata).mul(1.7)) as unknown as Vec3Node;
  pietra.receivedShadowPositionNode = ombraATexel(aria);
  return pietra;
}

/** Le ombre cadono a texel interi, gli stessi del disegno: il conto si fa nelle misure del Santuario, che gira con la Luna. */
export function ombraATexel({ giro }: Aria): THREE.MeshLambertNodeMaterial['receivedShadowPositionNode'] {
  const lato = BLOCCO / TASSELLO;
  // Mezzo texel fuori dalla faccia, se no lì il conto cadrebbe ora di qua ora di là.
  const p = positionWorld.add(normalWorld.mul(lato / 2)).sub(vec3(0, TERRA, 0)).div(lato);
  const dentro = floor(vec3(p.x.mul(giro.x).sub(p.z.mul(giro.y)), p.y, p.x.mul(giro.y).add(p.z.mul(giro.x)))).add(0.5);
  return vec3(dentro.x.mul(giro.x).add(dentro.z.mul(giro.y)), dentro.y, dentro.z.mul(giro.x).sub(dentro.x.mul(giro.y)))
    .mul(lato)
    .add(vec3(0, TERRA, 0)) as unknown as THREE.MeshLambertNodeMaterial['receivedShadowPositionNode'];
}

/** Colore puro dell'atlante per gli oggetti piccoli che si illuminano da soli. */
export const tassello = (atlante: THREE.Texture, colonna: number, riga: number, at: Vec2Node): THREE.TextureNode =>
  texture(atlante, vec2(at.x.add(colonna).mul(TASSELLO / ATLANTE.largo), at.y.add(riga).mul(TASSELLO / ATLANTE.alto))).level(float(0)) as unknown as THREE.TextureNode;
