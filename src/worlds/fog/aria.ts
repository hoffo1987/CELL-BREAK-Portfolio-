import * as THREE from 'three/webgpu';
import {
  abs,
  cameraPosition,
  cross,
  dot,
  exp,
  float,
  Fn,
  fog,
  length,
  max,
  mix,
  normalize,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  uniformArray,
  vec2,
  vec3,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { crepe, RAGGIO_CREPE } from './crepe';
import { TAGLIO } from './luna';
import { BLOCCO, RAGGIO_FARO, TERRA, VOCI } from './mappa';
import { nubi } from './nebbia';

/** Quello che ogni materia del posto deve sapere: lo stato della Luna, il cielo, la nebbia e chi la scosta. */

export type Tieni = <T extends { dispose(): void }>(cosa: T) => T;

export const colore = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** La luce fredda del Faro, quella avorio del lume che porta chi guarda. */
export const LUCE_FARO = '#7FDDEB';
export const LUCE_LUME = '#F1D3A2';

export type Aria = ReturnType<typeof creaAria>;

export function creaAria(tieni: Tieni) {
  const time = uniform(0);
  /** Anelli rotti, con la virgola: le rune e le crepe crescono invece di scattare. */
  const rotti = uniform(0);
  const cremisi = uniform(0);
  /** Secondi dall'ultimo rintocco. */
  const onda = uniform(9);
  /** Tensione del taglio: il filo d'argento sulla pelle e la cicatrice nel cielo. */
  const taglio = uniform(0);
  const cicatrice = uniform(0);
  const scivolo = uniform(0);
  const vita = uniform(1);
  const sguardo = uniform(0);
  /** Dove sta la Luna, in unità di mondo, e come le corre addosso il taglio visto da qui. */
  const luna = uniform(new THREE.Vector3());
  const filo = uniform(new THREE.Vector2(Math.cos(TAGLIO), Math.sin(TAGLIO)));
  /** Quanto è fitta la nebbia e da che distanza comincia: a terra è più vicina che dall'alto. */
  const fitta = uniform(1);
  const inizio = uniform(5);
  /** Il lume di chi guarda e il Faro: posizione, e quanto sono accesi. */
  const lume = uniform(new THREE.Vector3(0, -9, 0));
  const lumeAcceso = uniform(0);
  const faro = uniform(new THREE.Vector3(0, -9, 0));
  const faroAcceso = uniform(0);
  /** Fin dove è arrivata la luce del Faro, in unità di mondo. */
  const fronte = uniform(0);
  /** Fin dove la luce ha riempito l'ametista mentre la si accende, in blocchi da terra: sotto zero è vuota. */
  const livello = uniform(-1);
  /** Quanto è accesa ogni voce del Santuario: vedi `VOCE`. */
  const voci = uniformArray(new Array<number>(VOCI).fill(0), 'float');
  /** Dove sta chi guarda, visto dall'alto: la cenere gli vola attorno. */
  const sciame = uniform(new THREE.Vector2());
  /** Di quanto è girato il Santuario attorno alla Luna: coseno e seno. */
  const giro = uniform(new THREE.Vector2(1, 0));

  const mappaNubi = tieni(nubi());
  const mappaCrepe = tieni(crepe());

  /** Una direzione portata sul piano della Luna, in unità di mondo attorno al suo centro. Il cielo le si disegna attorno da ovunque la si guardi. */
  const attornoAllaLuna = Fn(([verso]: [Vec3Node]) => {
    const linea = luna.sub(cameraPosition);
    const lontana = length(linea);
    const m = linea.div(lontana).toVar();
    const lato = normalize(vec3(m.z.negate(), 0, m.x));
    const su = cross(lato, m);
    return vec2(dot(verso, lato), dot(verso, su)).mul(lontana.mul(2).div(dot(verso, m).add(1).max(0.04)));
  }) as unknown as (verso: Vec3Node) => Vec2Node;

  const nebbiaCielo = Fn(([verso, q]: [Vec3Node, Vec2Node]) => {
    const r = length(q);
    const larghe = texture(mappaNubi, q.mul(vec2(0.055, 0.1)).add(vec2(time.mul(0.0016), 0))).r;
    const strappi = texture(mappaNubi, q.mul(vec2(0.085, 0.16)).add(larghe.mul(0.09)).add(vec2(time.mul(-0.003), time.mul(0.001)))).g;
    const notte = mix(colore('#0A0A10'), colore('#130409'), cremisi);
    const velo = mix(colore('#37343F'), colore('#5A1626'), cremisi);
    const alone = mix(colore('#8F8B9F'), colore('#C2485A'), cremisi);
    const denso = larghe.mul(0.65).add(strappi.mul(0.45));
    const c = notte.add(velo.mul(smoothstep(6.5, 0.6, r)).mul(denso).mul(0.62)).toVar();
    c.addAssign(alone.mul(exp(r.sub(1.2).max(0).mul(-1.15))).mul(denso.mul(0.5).add(0.32)).mul(vita.mul(0.6).add(0.4)).mul(0.5));
    // All'orizzonte la nebbia si fa più chiara: i colonnati vi si staccano sopra. Più si sta in alto, più sembra bassa.
    const sotto = max(cameraPosition.y.sub(TERRA), 0).div(14);
    c.addAssign(velo.mul(exp(abs(verso.y.add(sotto)).mul(-13.8))).mul(strappi.mul(0.5).add(0.5)).mul(0.75));
    // Dalla parte opposta alla Luna la nebbia ne è illuminata in pieno: un muro chiaro in fondo al viale.
    c.addAssign(velo.mul(smoothstep(8, 30, r)).mul(exp(verso.y.add(sotto).max(0).mul(-4.2))).mul(larghe.mul(0.55).add(strappi.mul(0.5)).add(0.1)).mul(0.62));
    return c;
  }) as unknown as (verso: Vec3Node, q: Vec2Node) => Vec3Node;

  /** La luce che la nebbia restituisce attorno al Faro e al lume, lungo uno sguardo lungo `lungo`. */
  const bagliore = Fn(([verso, lungo]: [Vec3Node, FloatNode]) => {
    const vicino = (p: Vec3Node): FloatNode => {
      const v = p.sub(cameraPosition);
      return length(v.sub(verso.mul(dot(v, verso).clamp(0, lungo)))) as unknown as FloatNode;
    };
    const f = vicino(faro as unknown as Vec3Node);
    const l = vicino(lume as unknown as Vec3Node);
    return colore(LUCE_FARO)
      .mul(faroAcceso)
      .mul(exp(f.mul(-5)).mul(0.34).add(exp(f.mul(-0.9)).mul(0.075)))
      .add(colore(LUCE_LUME).mul(lumeAcceso).mul(exp(l.mul(-7)).mul(0.16).add(exp(l.mul(-3.4)).mul(0.012))));
  }) as unknown as (verso: Vec3Node, lungo: FloatNode) => Vec3Node;

  const cielo = Fn(() => {
    const verso = normalize(normalWorldGeometry).toVar() as unknown as Vec3Node;
    const q = attornoAllaLuna(verso).toVar() as unknown as Vec2Node;
    const r = length(q);
    const c = nebbiaCielo(verso, q).toVar();
    // Le crepe partono dalla Luna e arrivano più lontano a ogni rintocco: nel verde c'è la distanza lungo la crepa.
    const segno = texture(mappaCrepe, q.div(RAGGIO_CREPE * 2).add(0.5));
    const cresce = smoothstep(1.6, 7, rotti);
    const viva = smoothstep(0, 0.06, cresce.mul(1.08).sub(segno.g)).mul(step(0.001, cresce));
    const luce = mix(colore('#C9BDF2'), colore('#FF7D8C'), cremisi);
    c.addAssign(luce.mul(segno.r.mul(1.5).add(segno.b.mul(0.34))).mul(viva).mul(taglio.mul(0.5).add(0.85)));
    // Un rintocco: un anello di luce attraversa il cielo.
    const giro = onda.mul(2.6).add(1.6);
    c.addAssign(luce.mul(exp(abs(r.sub(giro)).mul(-3.2))).mul(exp(onda.mul(-1.25))).mul(0.32));
    // La cicatrice: il taglio continua oltre la Luna.
    const fianco = abs(q.x.mul(filo.y.negate()).add(q.y.mul(filo.x)));
    const larga = smoothstep(7, 0.5, abs(dot(q, filo)));
    c.addAssign(colore('#D5DEF7').mul(exp(fianco.mul(-60).div(larga.add(0.15))).mul(1.7).add(exp(fianco.mul(-5)).mul(0.16))).mul(larga).mul(cicatrice));
    return c.add(bagliore(verso, float(40) as unknown as FloatNode));
  })();

  /**
   * Quanta nebbia c'è tra la camera e un punto: bassa e a banchi vicino all'acqua, più rada in alto. Dentro la luce
   * del Faro non ce n'è, e attorno al lume si apre un varco.
   */
  const spessore = Fn(([punto]: [Vec3Node]) => {
    const linea = punto.sub(cameraPosition).toVar();
    const lungo = length(linea).toVar();
    const verso = linea.div(lungo).toVar();
    const bassa = smoothstep(1.4, TERRA, punto.y);
    const banchi = texture(mappaNubi, punto.xz.mul(0.045).add(vec2(time.mul(0.006), 0))).r;
    const rada = bassa.mul(banchi).mul(0.12).add(0.045).mul(fitta);
    const versoFaro = faro.sub(cameraPosition);
    const b = dot(versoFaro, verso);
    const mezza = sqrt(fronte.mul(fronte).sub(dot(versoFaro, versoFaro).sub(b.mul(b))).max(0));
    const dentro = b.add(mezza).min(lungo).sub(b.sub(mezza).max(inizio)).max(0);
    const versoLume = lume.sub(cameraPosition);
    const passa = length(versoLume.sub(verso.mul(dot(versoLume, verso).clamp(0, lungo))));
    const varco = exp(passa.mul(passa).mul(-1.6)).mul(lumeAcceso).mul(0.4);
    return lungo.sub(inizio).sub(dentro.mul(0.92)).max(0).mul(rada).mul(varco.oneMinus());
  }) as unknown as (punto: Vec3Node) => FloatNode;

  /**
   * La nebbia sta dentro i materiali e non in `World.fog`: lì il motore la rimette a null mentre gli shader si compilano
   * ancora, e ogni tanto la pietra ne resta senza.
   */
  const verso = normalize(positionWorld.sub(cameraPosition)) as unknown as Vec3Node;
  const lungo = length(positionWorld.sub(cameraPosition)) as unknown as FloatNode;
  const nebbia = fog(
    nebbiaCielo(verso, attornoAllaLuna(verso)).add(bagliore(verso, lungo)),
    exp(spessore(positionWorld as unknown as Vec3Node).negate()).oneMinus(),
  ) as unknown as Vec4Node;

  return {
    time, rotti, cremisi, onda, taglio, cicatrice, scivolo, vita, sguardo, luna, filo, fitta, inizio,
    lume, lumeAcceso, faro, faroAcceso, fronte, livello, voci, sciame, giro, mappaNubi, cielo, nebbia, spessore,
  };
}

/** Raggio intero del Faro in unità di mondo. */
export const PORTATA_FARO = RAGGIO_FARO * BLOCCO;
