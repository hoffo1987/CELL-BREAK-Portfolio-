import * as THREE from 'three/webgpu';
import {
  abs, attribute, exp, float, floor, fract, lights, max, mix, normalLocal, normalView, positionLocal, positionViewDirection, positionWorld, pow, sin,
  smoothstep, step, texture, uniform, userData, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { GOMITOLO, LUME, SALA, STUFA, TAPPETO } from './arredo';
import { distinta, TRAME } from './ferramenta';

const { terra, fondo, alto, largo } = SALA;
const TAU = Math.PI * 2;

/**
 * La materia di casa: legno con la vena, lana a maglie, carta da parati, ghisa. La luce è dipinta qui dentro, da due fonti,
 * il lume e la bocca della stufa: così la stanza è accesa anche da lontano, quando le luci vere stanno sulle candele.
 */
export function creaCasa(nuvole: THREE.Texture, tempo: THREE.UniformNode<'float', number>) {
  /** Quanta luce fa il lume, 0-1: quando se ne va resta solo la stufa. */
  const chiaro = uniform(1);
  const lume = uniform(LUME.clone());
  /** Quanto pesano a terra le ombre della sedia e del gomitolo: appese al filo non ne fanno più. */
  const posate = uniform(new THREE.Vector2(1, 1));
  const soffitto = uniform(0);
  const trema = sin(tempo.mul(5.1)).mul(0.1).add(sin(tempo.mul(8.7)).mul(0.07)).add(1);
  const bocca = vec3(...STUFA.bocca.toArray());

  /** `p` e `n` nelle misure della pietra. Vale anche per lo stipite del modello, che la stanza illumina da dentro. */
  const luce = (p: Vec3Node, n: Vec3Node): Vec3Node => {
    const a = lume.sub(p).toVar();
    const da = a.length().toVar();
    const dalLume = exp(da.mul(-2.9)).mul(2.3).mul(a.div(da).dot(n).mul(0.62).add(0.38).max(0.06));
    const b = bocca.sub(p).toVar();
    const db = b.length().toVar();
    const dalFuoco = exp(db.mul(-4.6)).mul(trema).mul(b.div(db).dot(n).mul(0.62).add(0.38).max(0.05));
    const notte = vec3(0.03, 0.055, 0.08).mul(n.z.mul(0.5).add(0.5)).mul(smoothstep(0.0, 0.42, p.z));
    return vec3(1.2, 0.72, 0.37).mul(dalLume).mul(chiaro).add(vec3(1.7, 0.52, 0.14).mul(dalFuoco)).add(notte) as unknown as Vec3Node;
  };

  /** Il buio degli angoli, e l'ombra sotto le cose che poggiano. */
  const chiuso = (p: Vec3Node): FloatNode => {
    const angoli = smoothstep(0, 0.13, float(largo).sub(abs(p.x))).mul(0.4).add(0.6)
      .mul(smoothstep(fondo, fondo + 0.13, p.z).mul(0.34).add(0.66))
      .mul(smoothstep(0, 0.1, float(alto).sub(p.y)).mul(0.45).add(0.55))
      .mul(smoothstep(0, 0.09, p.y.sub(terra)).mul(0.3).add(0.7));
    const macchia = (x: number, z: number, rx: number, rz: number): FloatNode =>
      smoothstep(1, 0.3, vec2(p.x.sub(x).div(rx), p.z.sub(z).div(rz)).length()) as unknown as FloatNode;
    const aTerra = smoothstep(terra + 0.03, terra + 0.012, p.y);
    const sotto = macchia(STUFA.x, STUFA.z, 0.175, 0.17).mul(0.8)
      .max(macchia(TAPPETO.x + 0.025, 0.2, 0.15, 0.13).mul(0.55).mul(posate.x))
      .max(macchia(GOMITOLO.centro.x + 0.004, GOMITOLO.centro.z + 0.002, 0.052, 0.042).mul(0.8).mul(posate.y))
      .max(macchia(-0.05, 0.085, 0.11, 0.11).mul(0.6));
    // La mensola fa ombra sulle perline.
    const mensola = smoothstep(-0.69, -0.588, p.y).mul(step(p.y, -0.58)).mul(smoothstep(0.17, 0.12, abs(p.x.sub(0.225))))
      .mul(step(p.z, 0.006)).mul(chiaro).mul(0.55);
    return angoli.mul(sotto.mul(aTerra).oneMinus()).mul(mensola.oneMinus()) as unknown as FloatNode;
  };

  /** `isMobile`: le cose che si possono togliere, che spariscono oltre il soffitto. */
  const materia = (isMobile: boolean): THREE.MeshStandardNodeMaterial => {
    const m = new THREE.MeshStandardNodeMaterial();
    const tinta = varying(attribute<'vec3'>('aTinta', 'vec3'));
    const dati = varying(attribute<'vec3'>('aMateria', 'vec3'));
    const trama = varying(attribute<'vec4'>('aTrama', 'vec4'));
    const p = positionLocal;
    const tipo = floor(trama.w).toVar();
    const segno = fract(trama.w).toVar();
    const e = (quale: keyof typeof TRAME): FloatNode => step(abs(tipo.sub(TRAME[quale])), 0.5) as unknown as FloatNode;

    // Lungo la fibra e di traverso.
    const lungo = p.dot(trama.xyz).toVar();
    const traverso = p.sub(trama.xyz.mul(lungo)).dot(vec3(0.83, 0.61, 1.07)).add(segno.mul(3.7)).toVar();
    const vena = texture(nuvole, vec2(traverso.mul(5.3), lungo.mul(0.62).add(segno))).r.toVar();
    const fine = texture(nuvole, vec2(traverso.mul(17), lungo.mul(1.7).add(segno.mul(5)))).r;
    const legno = smoothstep(0.15, 0.85, vena).mul(0.75).add(0.5).mul(smoothstep(0.2, 0.62, fine).mul(0.4).add(0.68)).mul(segno.mul(0.4).add(0.82));

    // Maglia rasata: colonne di V.
    const colonna = traverso.mul(96).toVar();
    const v = abs(fract(colonna).sub(0.5)).toVar();
    const punto = fract(lungo.mul(118).add(v.mul(1.15)));
    const maglia = mix(
      float(0.78),
      smoothstep(0, 0.4, punto).mul(smoothstep(1, 0.72, punto)).mul(0.65).add(0.5).mul(smoothstep(0.5, 0.36, v).mul(0.5).add(0.55)),
      distinta(colonna),
    );

    // Il gomitolo è avvolto in fasce, una sopra l'altra: quella di sopra fa ombra su quella di sotto.
    const q = p.sub(vec3(...GOMITOLO.centro.toArray())).normalize().toVar();
    let giri = q.dot(vec3(0.1, 0.97, 0.22)) as unknown as FloatNode;
    let copre = float(1) as unknown as FloatNode;
    for (const [x, y, z, larga] of [[0.86, 0.35, 0.37, 0.52], [-0.52, 0.66, 0.54, 0.4], [0.35, -0.42, 0.84, 0.3]] as const) {
      const d = q.dot(vec3(x, y, z)).toVar();
      const dentro = step(abs(d), larga).toVar();
      copre = mix(copre.mul(smoothstep(larga, larga + 0.13, abs(d)).mul(0.5).add(0.5)), float(1), dentro) as unknown as FloatNode;
      giri = mix(giri, d, dentro) as unknown as FloatNode;
    }
    const filo = abs(fract(giri.mul(7.5)).sub(0.5)).mul(2);
    const gomitolo = mix(float(0.75), smoothstep(1, 0.35, filo).mul(0.75).add(0.35), distinta(q.y.mul(7.5))).mul(copre);

    // Carta a righe, con una falce e una stella che si alternano.
    const cella = vec2(lungo.div(0.052), p.y.div(0.058)).toVar();
    const fila = floor(cella.y).mod(2).abs();
    const c = vec2(fract(cella.x.add(fila.mul(0.5))).sub(0.5).mul(0.052), fract(cella.y).sub(0.5).mul(0.058)).toVar();
    const falce = smoothstep(0.0092, 0.0078, c.length()).mul(smoothstep(0.0068, 0.0082, c.sub(vec2(0.0042, 0.0018)).length()));
    const s = vec2(abs(c.x).sub(0.026), abs(c.y).sub(0.029));
    const stella = smoothstep(0.0032, 0.0022, abs(s.x).add(abs(s.y)));
    const vicina = distinta(cella.x);
    const vecchia = texture(nuvole, vec2(lungo.mul(0.9), p.y.mul(0.9)).add(0.31)).b;
    const fuliggine = smoothstep(0.14, 0.02, abs(p.x.sub(STUFA.x + 0.01))).mul(smoothstep(-0.66, -0.3, p.y)).mul(step(p.z, 0.002));
    const righe = mix(float(1), step(0.5, fract(cella.x.add(0.25))).mul(0.24).add(0.88), vicina);
    const stampa = mix(float(0.06), max(falce, stella).mul(0.8), vicina);
    const parato = mix(tinta.mul(righe), vec3(0.5, 0.4, 0.2), stampa).mul(vecchia.mul(0.5).add(0.72)).mul(fuliggine.mul(0.55).oneMinus());

    // Il tappeto è una treccia di stracci arrotolata.
    const d = vec2(p.x.sub(TAPPETO.x), p.z.sub(TAPPETO.z).mul(TAPPETO.largo / TAPPETO.fondo));
    const giro = d.y.atan(d.x).div(TAU).toVar();
    const anello = d.length().div(TAPPETO.largo * 0.055).toVar();
    // Ogni giro è una treccia a tre capi: i capi si piegano a spina, e il giro dopo riparte sfalsato.
    const mezzo = abs(fract(anello).sub(0.5)).mul(2).toVar();
    const capo = fract(giro.mul(max(floor(anello), 1).mul(7)).add(mezzo.mul(0.7)).add(floor(anello).mul(0.37))).toVar();
    const treccia = mix(
      float(0.86),
      smoothstep(0, 0.3, capo).mul(smoothstep(1, 0.75, capo)).mul(0.42).add(0.62).mul(smoothstep(1, 0.6, mezzo).mul(0.5).add(0.55)),
      distinta(anello),
    );

    // Ghisa e ottone: opachi dove nessuno tocca.
    const grana = texture(nuvole, vec2(p.x.add(p.z.mul(0.7)), p.y.sub(p.z.mul(0.6))).mul(2.6)).r.toVar();
    const liscia = mix(float(1), grana.mul(0.7).add(0.62), max(step(0.5, dati.x), 0.25));

    const lane = maglia.mul(e('maglia')).add(gomitolo.mul(e('gomitolo'))).add(treccia.mul(e('treccia')));
    const disegno = legno.mul(e('legno')).add(lane).add(liscia.mul(e('liscia'))).add(e('fuoco').mul(0.02));
    const colore = mix(tinta.mul(disegno), parato, e('parato')).toVar();
    const ombra = chiuso(p as unknown as Vec3Node).toVar();
    // Quello che fa luce non ne riceve: accanto alla lampadina il paralume diventerebbe una macchia bianca.
    m.colorNode = vec4(colore.mul(ombra).mul(step(dati.z, 0.3)), 1) as unknown as Vec4Node;
    m.metalnessNode = dati.x as unknown as FloatNode;
    m.roughnessNode = dati.y.add(vena.sub(0.5).mul(0.3).mul(e('legno'))).add(grana.sub(0.5).mul(0.3).mul(step(0.5, dati.x))).clamp(0.08, 1) as unknown as FloatNode;

    // Dietro le sbarre il fuoco sale a lingue, bianco in basso e rosso in cima.
    const lingua = texture(nuvole, vec2(p.x.mul(2.1), p.y.mul(0.9).sub(tempo.mul(0.23)))).r.sub(0.5).mul(0.95);
    const sale = smoothstep(STUFA.bocca.y + 0.06, STUFA.bocca.y - 0.034, p.y).add(lingua).toVar();
    const rosso = mix(vec3(0.7, 0.06, 0.012), vec3(1.6, 0.6, 0.12), smoothstep(0.05, 0.7, sale));
    const brace = rosso.add(vec3(0.9, 0.75, 0.35).mul(smoothstep(0.7, 1.15, sale))).mul(trema).mul(1.25);
    // La lampadina è chiara in mezzo e ambra sull'orlo.
    const fronte = normalView.dot(positionViewDirection).clamp(0, 1).toVar();
    const acceso = tinta.mul(fronte.mul(fronte).mul(0.85).add(0.35)).add(vec3(0.5, 0.42, 0.26).mul(pow(fronte, 7))).mul(dati.z).mul(e('fuoco').oneMinus());
    const casa = colore.mul(luce(p as unknown as Vec3Node, normalLocal as unknown as Vec3Node)).mul(ombra).mul(dati.x.mul(0.45).oneMinus());
    // Quello che si può togliere si accende un po' sotto il dito.
    const dito = isMobile ? colore.mul(userData('hover', 'float') as unknown as FloatNode).mul(vec3(0.9, 0.75, 0.5)) : vec3(0);
    m.emissiveNode = casa.add(acceso).add(brace.mul(e('fuoco'))).add(dito) as unknown as Vec3Node;
    if (isMobile) {
      m.alphaTest = 0.5;
      m.opacityNode = step(positionWorld.y, soffitto) as unknown as FloatNode;
    }
    return m;
  };

  const ferma = materia(false);
  const mobile = materia(true);
  /** Qui dentro arrivano solo le luci che ci devono arrivare: la notte che c'è fuori non passa attraverso i muri. */
  const accendi = (luci: THREE.Light[]): void => {
    ferma.lightsNode = mobile.lightsNode = lights(luci);
  };

  return { ferma, mobile, chiaro, lume, posate, soffitto, luce, accendi };
}
export type Casa = ReturnType<typeof creaCasa>;
