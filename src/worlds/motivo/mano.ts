import * as THREE from 'three/webgpu';
import type { WorldContext, WorldHand, WorldTarget } from '../../engine/worlds/types';
import type { Citta } from './citta';
import type { Corona } from './corona';
import type { Fili } from './fili';
import { Giostra, MELODIA, type Scatto, TACCHE } from './giostra';
import { intona, type Meccanismo } from './meccanismo';
import type { Notte } from './notte';
import { PASSI, RAGGIO } from './pezzi';
import type { Stanza } from './stanza';
import { aspetta } from './urto';

/** Il piatto, nelle sue misure: dove lo si può prendere. */
const PIATTO = { dentro: 1.3, fuori: 1.88, sopra: 0.08, sotto: -0.34 } as const;
/** Quanto larga è una candela sotto il dito, e quanto sotto una punta. */
const PRESA_CANDELA = { sopra: 0.12, tocco: 0.2 } as const;
/** Una candela torna accesa ogni tante tacche all'indietro: sono quelle di un passo della luna. */
const TACCHE_PER_PASSO = TACCHE / PASSI;
/** Quanto resta accesa la città quando la melodia è venuta intera, in secondi. */
const FESTA = 16;

type Cosa = 'corona' | 'manovella' | 'candela' | 'lamella' | 'molla' | 'filo' | 'casa' | 'stanza';

/**
 * Le mani nel carillon. La corona si fa girare come un piatto: a ogni tacca suona la lamella dopo.
 * L'oggetto sente il dito per primo, ma quello che gli sta davanti lo copre anche qui: vedi `copre`.
 */
export function creaMano(
  { rig, reducedMotion, emit }: WorldContext, notte: Notte, corona: Corona, meccanismo: Meccanismo, fili: Fili, citta: Citta, stanza: Stanza,
) {
  /** Le candele soffiate: quelle spente dai passi della luna le sa già la notte. */
  const soffiate = new Array<boolean>(PASSI).fill(false);
  /** Quanto è accesa ognuna davvero, 0-1, e da quanti secondi è spenta. */
  const accese = new Float32Array(PASSI).fill(1);
  const spente = new Float32Array(PASSI).fill(99);
  /** `note`: quante tacche di fila, con il meno davanti se le suona la molla. `nota`: l'ultima, 0-23. */
  const stato = { festa: 0, note: 0, nota: 0, fuma: false };
  let restaFesta = 0;
  let indietro = 0;
  /** Quanto si è dentro il primo piano del meccanismo: solo lì le lamelle sono a portata di dito. */
  let vicinoAlPettine = 0;
  let vicinoAllaStanza = 0;

  const soffia = (i: number): void => {
    if (soffiate[i]) return;
    soffiate[i] = true;
    emit({ type: 'sfx', id: 'wind_gust', gain: 0.22, rate: 2.3 });
  };
  const riaccendi = (i: number): void => {
    soffiate[i] = false;
    emit({ type: 'sfx', id: 'lantern_door', gain: 0.22, rate: 1.9 });
  };

  /** Ogni tacca è un passo del carillon: in avanti la melodia, all'indietro il tempo. */
  const suScatto = ({ nota, avanti, voce, fila, molla, isGuidata }: Scatto): void => {
    const lamella = MELODIA[nota]!;
    const isNota = lamella >= 0;
    const altezza = isNota ? intona(lamella) : 0.5;
    emit({ type: 'sfx', id: 'crown_tick', gain: isGuidata ? 0.1 : isNota ? 0.34 : 0.2, rate: isNota ? 0.72 + altezza * 0.62 : 0.7 });
    if (isNota) meccanismo.pizzica(lamella, 0.45 + voce * 0.55);
    stato.nota = nota;
    stato.note = isGuidata || !avanti ? 0 : molla > 0 ? -molla : Math.min(TACCHE, fila);
    if (isGuidata) return;
    if (avanti) {
      indietro = 0;
      if (isNota && voce > 0.12) emit({ type: 'sfx', id: 'bronze_bell', gain: 0.1 + 0.34 * voce, rate: altezza });
      // A strappi la melodia si perde: il piatto fa vento e le candele si spengono.
      if (giostra.faVento && !reducedMotion && nota % 2 === 0) {
        const prima = soffiate.findIndex((s, i) => !s && accese[i]! > 0.5);
        if (prima >= 0) soffia(prima);
      }
      if (fila >= TACCHE && restaFesta === 0) {
        restaFesta = FESTA;
        soffiate.fill(false);
        emit({ type: 'sfx', id: 'bronze_bell', gain: 0.4, rate: intona(2) });
      }
      return;
    }
    if (isNota) emit({ type: 'sfx', id: 'bronze_bell', gain: 0.07, rate: altezza * 0.5 });
    if (++indietro % TACCHE_PER_PASSO !== 0) return;
    const soffiata = soffiate.lastIndexOf(true);
    if (soffiata >= 0) riaccendi(soffiata);
    else if (notte.passi > 0) rig.onControl('manovella', 'down');
  };
  const giostra = new Giostra(suScatto);

  // ---------------------------------------------------------------- cosa c'è sotto il dito
  const colpo = { cosa: 'corona' as Cosa, quale: 0, dove: 0, lontano: Infinity };
  const raggio = new THREE.Ray();
  const p = new THREE.Vector3();
  const su = new THREE.Vector3();
  const giu = new THREE.Vector3();
  const sulRaggio = new THREE.Vector3();
  const trova = (cosa: Cosa, quale: number, lontano: number, dove = 0): void => {
    if (lontano >= colpo.lontano) return;
    colpo.cosa = cosa;
    colpo.quale = quale;
    colpo.lontano = lontano;
    colpo.dove = dove;
  };

  /** La manovella è della mano, non dell'oggetto: un tocco torna indietro, ma chi ci comincia sopra una strisciata vuole girare la corona. */
  const manico = rig.root.getObjectByName('presa-manovella')!.children[0] as THREE.Mesh;
  manico.geometry.computeBoundingSphere();
  const pomello = new THREE.Sphere();

  /** Quanto lontano, lungo il raggio, si tocca il piatto: sopra, sotto o di fianco. Lascia in `presa` il punto, nelle misure della corona. */
  const presa = new THREE.Vector3();
  const suPiatto = (ray: THREE.Ray): number => {
    const { origin: o, direction: d } = corona.raggioInCorona(raggio.copy(ray));
    let t = Infinity;
    for (let i = 0; i < 2; i++) {
      const qui = ((i === 0 ? PIATTO.sopra : PIATTO.sotto * 0.3) - o.y) / d.y;
      const r = Math.hypot(o.x + d.x * qui, o.z + d.z * qui);
      if (qui > 0 && qui < t && r > PIATTO.dentro && r < PIATTO.fuori) t = qui;
    }
    const a = d.x * d.x + d.z * d.z;
    const b = o.x * d.x + o.z * d.z;
    const disco = b * b - a * (o.x * o.x + o.z * o.z - PIATTO.fuori ** 2);
    if (disco > 0) {
      const qui = (-b - Math.sqrt(disco)) / a;
      const y = o.y + d.y * qui;
      if (qui > 0 && qui < t && y > PIATTO.sotto && y < PIATTO.sopra) t = qui;
    }
    if (t < Infinity) presa.copy(o).addScaledVector(d, t);
    return t;
  };

  const cerca = (ray: THREE.Ray, isTocco: boolean): boolean => {
    colpo.lontano = Infinity;
    const piatto = suPiatto(ray);
    if (piatto < Infinity) trova('corona', 0, piatto);
    pomello.copy(manico.geometry.boundingSphere!).applyMatrix4(manico.matrixWorld);
    if (ray.intersectSphere(pomello, sulRaggio)) trova('manovella', 0, sulRaggio.distanceTo(ray.origin));
    const larga = isTocco ? PRESA_CANDELA.tocco : PRESA_CANDELA.sopra;
    let isCandela = false;
    for (let i = 0; i < PASSI; i++) {
      corona.stoppino(i, su).y += 0.12;
      giu.copy(su).y -= 0.44;
      if (ray.distanceSqToSegment(giu, su, sulRaggio) >= larga * larga) continue;
      isCandela = true;
      trova('candela', i, sulRaggio.distanceTo(ray.origin) - 0.12);
    }
    if (vicinoAlPettine > 0.5) {
      const lamella = meccanismo.lamellaSotto(ray);
      if (lamella >= 0) trova('lamella', lamella, meccanismo.quantoLontano(ray));
      if (meccanismo.isSullaMolla(ray)) trova('molla', 0, meccanismo.quantoLontano(ray));
    }
    // Un filo che passa davanti a una candela non la copre: è troppo sottile per cercarlo proprio lì.
    const filo = fili.sotto(ray);
    if (filo.quale >= 0 && !isCandela) trova('filo', filo.quale, filo.lontano, filo.dove);
    const casa = citta.sotto(ray);
    if (casa.quale >= 0) trova('casa', casa.quale, casa.lontano);
    if (vicinoAllaStanza > 0.5) {
      const cosa = stanza.sotto(ray, isTocco);
      if (cosa.quale >= 0) trova('stanza', cosa.quale, cosa.lontano);
    }
    return colpo.lontano < Infinity;
  };

  /**
   * La corona e la manovella le sente la mano, non più le loro forme invisibili. Se quello che si cerca qui sta davanti
   * a ogni altro pezzo dell'oggetto, l'oggetto non sente il dito: altrimenti dietro la corona si toccherebbe sempre la luna.
   */
  const prese: THREE.Object3D[] = [];
  rig.root.traverse((oggetto) => {
    if (oggetto instanceof THREE.Mesh && oggetto.parent && /^presa(?!-corona|-manovella)/.test(oggetto.parent.name)) prese.push(oggetto);
  });
  const radice = rig.root;
  const raggioDiPrima = radice.raycast;
  const colpi: THREE.Intersection[] = [];
  const copre = (raycaster: THREE.Raycaster): boolean => {
    if (!notte.inMondo || !cerca(raycaster.ray, false)) return false;
    colpi.length = 0;
    raycaster.intersectObjects(prese, false, colpi);
    // La forma della pietra è piena, ma davanti alla stanza non c'è muro: quello che si vede dentro si può toccare.
    const davanti = colpi.find(({ object }) => colpo.cosa !== 'stanza' || object.parent!.name !== 'presa-pietra');
    return !davanti || davanti.distance > colpo.lontano;
  };

  // ---------------------------------------------------------------- gesti
  let inMano: Cosa | null = null;
  const prima = new THREE.Vector3();
  const tangente = new THREE.Vector3();
  let ultima = -1;
  const bersaglio: { id: string; label: string; kind: WorldTarget['kind'] } = { id: '', label: '', kind: 'press' };
  const nome = (): string => {
    const { cosa, quale } = colpo;
    if (cosa === 'corona') return 'Gira la corona';
    if (cosa === 'manovella') return rig.controls.find(({ id }) => id === 'manovella')!.label;
    if (cosa === 'candela') return accese[quale]! > 0.5 ? 'Soffia la candela' : 'Riaccendi la candela';
    if (cosa === 'lamella') return 'Pizzica le lamelle';
    if (cosa === 'molla') return 'Dai la carica';
    if (cosa === 'filo') return 'Pizzica il filo';
    if (cosa === 'stanza') return stanza.etichetta(quale);
    return citta.etichetta(quale);
  };
  /** Prese queste, il gesto gira il piatto. */
  const giraIlPiatto = (cosa: Cosa | null): boolean => cosa === 'corona' || cosa === 'candela' || cosa === 'manovella';
  const suona = (lamella: number): void => {
    meccanismo.pizzica(lamella, 1);
    emit({ type: 'sfx', id: 'bronze_bell', gain: 0.34, rate: intona(lamella) });
  };

  const hand: WorldHand = {
    over({ ray }) {
      if (!cerca(ray, false)) return null;
      bersaglio.id = `${colpo.cosa}-${colpo.cosa === 'corona' || colpo.cosa === 'lamella' ? '' : colpo.quale}`;
      bersaglio.label = nome();
      bersaglio.kind = colpo.cosa === 'corona' || colpo.cosa === 'lamella' ? 'hold' : 'press';
      return bersaglio;
    },
    down({ ray }) {
      if (!cerca(ray, false)) return false;
      inMano = colpo.cosa;
      ultima = colpo.quale;
      if (giraIlPiatto(inMano)) {
        if (suPiatto(ray) === Infinity) corona.inCorona(presa.copy(ray.origin).addScaledVector(ray.direction, colpo.lontano));
        prima.copy(presa);
        giostra.prendi();
      } else if (inMano === 'lamella') suona(ultima);
      else if (inMano === 'filo') tocca(ultima, colpo.dove);
      else if (inMano === 'molla') {
        giostra.daiCarica();
        emit({ type: 'sfx', id: 'dial_click', gain: 0.7, rate: 0.7 });
      }
      return true;
    },
    move({ ray }, dx) {
      if (inMano === 'lamella') {
        const lamella = meccanismo.lamellaSotto(ray);
        if (lamella >= 0 && lamella !== ultima) suona((ultima = lamella));
      } else if (inMano === 'filo') {
        const { quale, dove } = fili.sotto(ray);
        if (quale >= 0 && quale !== ultima) tocca((ultima = quale), dove);
      }
      if (!giraIlPiatto(inMano)) return;
      // Sul piano del piatto, all'altezza presa: conta solo la parte del gesto che va lungo il bordo.
      const { origin: o, direction: d } = corona.raggioInCorona(raggio.copy(ray));
      const t = (prima.y - o.y) / d.y;
      p.copy(o).addScaledVector(d, t);
      const r = Math.hypot(p.x, p.z);
      if (t > 0 && r < 12) {
        if (r > 0.6 && r < 2.5) tangente.set(-p.z / r, 0, p.x / r);
        else if (tangente.lengthSq() === 0) tangente.set(-prima.z, 0, prima.x).normalize();
        giostra.trascina(THREE.MathUtils.clamp((p.x - prima.x) * tangente.x + (p.z - prima.z) * tangente.z, -0.5, 0.5) / RAGGIO);
        prima.x = p.x;
        prima.z = p.z;
      } else giostra.trascina(-dx * 3);
    },
    up({ ray }, isTap) {
      const cosa = inMano;
      inMano = null;
      tangente.set(0, 0, 0);
      if (giraIlPiatto(cosa)) giostra.lascia();
      if (!isTap || !cerca(ray, true)) return;
      if (cosa === 'manovella') rig.onControl('manovella', 'down');
      else if (cosa === 'stanza' && colpo.cosa === 'stanza') stanza.togli(colpo.quale);
      else if (cosa === 'casa' && colpo.cosa === 'casa') {
        const isAccesa = citta.bussa(colpo.quale);
        emit({ type: 'sfx', id: 'lantern_door', gain: 0.4, rate: isAccesa ? 1.35 : 0.85 });
      } else if (colpo.cosa === 'candela') {
        if (accese[colpo.quale]! > 0.5) soffia(colpo.quale);
        // Quelle spente dalla luna tornano solo con la manovella: è il tempo che deve tornare indietro.
        else if (soffiate[colpo.quale]) riaccendi(colpo.quale);
        else rig.onControl('manovella', 'down');
      } else if (cosa === 'corona') {
        rig.onPartClick('corona', p.set(0, 0, 0));
        giostra.spingi(0.9);
      }
    },
  };
  function tocca(filo: number, dove: number): void {
    fili.pizzica(filo, dove);
    // Più vicino all'attacco, più acuto.
    emit({ type: 'sfx', id: 'bronze_bell', gain: 0.24, rate: 0.25 * 2 ** ((filo * 3 + (1 - dove) * 5) / 12) });
  }

  // ---------------------------------------------------------------- tempo
  const avanza = (dt: number, guida: number, forza: number, pettine: number, dentro: number): void => {
    vicinoAlPettine = pettine;
    vicinoAllaStanza = dentro;
    giostra.avanza(dt, guida, forza);
    stato.fuma = false;
    for (let i = 0; i < PASSI; i++) {
      const voluta = soffiate[i] || (!reducedMotion && aspetta(i, notte.caduta)) ? 0 : 1;
      const prima = accese[i]!;
      const adesso = Math.min(notte.fiamme[i]!, reducedMotion ? voluta : prima + (voluta - prima) * (1 - Math.exp(-dt * 11)));
      accese[i] = adesso < 0.004 ? 0 : adesso;
      if (adesso > 0.5) spente[i] = 99;
      else if (prima > 0.5) spente[i] = 0;
      else spente[i]! += dt;
      if (spente[i]! < 6) stato.fuma = true;
    }
    restaFesta = Math.max(0, restaFesta - dt);
    if (giostra.tace && restaFesta === 0) stato.note = 0;
    // La città si sveglia per chi gira la corona, non per la molla.
    const festa = restaFesta > 0 ? 1 : (Math.max(0, stato.note) / TACCHE) * 0.8;
    stato.festa += (festa - stato.festa) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 1.6));
  };
  const entra = (): void => {
    radice.raycast = (raycaster, trovati) => (copre(raycaster) ? (false as unknown as void) : raggioDiPrima.call(radice, raycaster, trovati));
    azzera();
  };
  const azzera = (): void => {
    giostra.azzera();
    soffiate.fill(false);
    accese.fill(1);
    spente.fill(99);
    Object.assign(stato, { festa: 0, note: 0, nota: 0, fuma: false });
    restaFesta = indietro = 0;
    inMano = null;
  };
  const esci = (): void => {
    radice.raycast = raggioDiPrima;
    azzera();
  };

  return { hand, giostra, accese, spente, stato, avanza, entra, esci };
}
