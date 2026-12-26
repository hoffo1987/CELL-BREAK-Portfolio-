import * as THREE from 'three/webgpu';
import type { ArtifactRig } from '../../engine/artifacts/types';
import type { WorldFrame } from '../../engine/worlds/types';
import type { Arcipelago } from './arcipelago';
import type { Concorrenti } from './concorrenti';
import type { Corvi } from './corvi';
import { ANELLO, S } from './isola';
import type { Lumi } from './lumi';
import type { Sgorbia } from './sgorbia';

/**
 * Le mani su chi gioca, e l'invito a incidere. I concorrenti non fanno parte dell'oggetto che il motore sa afferrare: un segnaposto nel gruppo
 * dei lumi risponde al raggio per tutti e ventiquattro. Al contrario anello, corvi e arene lontane si toccano, ma chi ci passa sopra trascinando
 * vuole incidere: per il motore lì c'è il vuoto, e decide la mano.
 */

/** Le sagome sono piccole: a parità di raggio vincono sul blocco che hanno sotto. */
const DAVANTI = 0.16;
/** Il terreno davanti ai piedi di un lume non lo copre: fin qui il puntatore è ancora su di lui. */
const AI_PIEDI = 0.3;
/** Fin dove si tocca la ruota: un dito oltre il bordo dei pezzi. */
const RUOTA = (ANELLO.raggio + 0.9) * S;

export function preparaTocchi(
  rig: ArtifactRig, concorrenti: Concorrenti, lumi: Lumi, corvi: Corvi, arcipelago: Arcipelago, camera: THREE.Camera, tela: HTMLElement,
) {
  const pezzo = (id: string): THREE.Object3D => rig.parts.find((part) => part.id === id)!.object;
  const gruppo = pezzo('lumi');
  const anello = pezzo('anello');
  const segnaposto = new THREE.Object3D();
  segnaposto.name = 'concorrenti da toccare';
  const dove = new THREE.Vector3();
  segnaposto.raycast = (raggio, trovati) => {
    const i = concorrenti.sotto(raggio.ray, dove);
    // Chi si tocca cade perché il suo lume si spegne: il punto che conta è la fiamma, non la sagoma.
    if (i >= 0) trovati.push({ distance: Math.max(0.01, raggio.ray.origin.distanceTo(dove) - DAVANTI), point: lumi.fiamma(i, new THREE.Vector3()), object: segnaposto });
  };

  // Tra un pezzo e l'altro dell'anello c'è una fessura, e gira: chi lo tocca non deve mirare.
  const ruota = new THREE.Object3D();
  ruota.name = 'ruota da toccare';
  const piano = new THREE.Plane();
  const centro = new THREE.Vector3();
  const lontano = new THREE.Vector3();
  ruota.position.set(...ANELLO.centro).multiplyScalar(S);
  ruota.raycast = (raggio, trovati) => {
    piano.setFromNormalAndCoplanarPoint(ruota.getWorldDirection(lontano), ruota.getWorldPosition(centro));
    const punto = raggio.ray.intersectPlane(piano, new THREE.Vector3());
    if (punto && punto.distanceTo(centro) < RUOTA) trovati.push({ distance: raggio.ray.origin.distanceTo(punto) + DAVANTI, point: punto, object: ruota });
  };

  const dellaRuota = new Set<THREE.Object3D>([ruota]);
  anello.traverse((object) => void dellaRuota.add(object));
  const accese = [...dellaRuota].filter((object) => 'hover' in object.userData);
  /** Dove si gioca: concorrenti, lumi e terreno. */
  const delGioco = new Set<THREE.Object3D>([segnaposto]);
  for (const parte of [gruppo, pezzo('isola')]) parte.traverse((object) => void delGioco.add(object));

  /** I pezzi dell'anello si rovesciano sotto il puntatore, come tutto ciò che si tocca. */
  const accendiRuota = (isAccesa: boolean): void => {
    for (const { userData } of accese) userData.hover = isAccesa ? 1 : 0;
  };

  /** Il lume di chi sta sotto il puntatore, o -1, e a che distanza. */
  let sfiorato = -1;
  let quanto = 0;
  /** Davanti a lui c'è altro: la figura, l'anello, un corvo, un'arena, il fianco dell'isola. */
  let isCoperto = false;
  /** Vero solo dentro il fotogramma, quando il motore chiede che nome dare a ciò che sta sotto il puntatore. */
  let isSguardo = false;
  const finisceLoSguardo = (): void => void (isSguardo = false);

  /** Cosa c'è sotto l'ultimo raggio, dove per il motore non c'è niente: un corvo o -1, un'arena da 1 a 10 o 0, la ruota, un lume o -1. */
  const vuoto = { corvo: -1, arena: 0, ruota: false, lume: -1 };
  /** «Senza 3D»: il quadro è una copia su carta, più piccola. Gli oggetti sono altrove, e non si toccano. */
  let isCarta = false;
  const setaccio = new THREE.Object3D();
  setaccio.name = 'ciò che tocca alla mano';
  setaccio.raycast = ({ ray }, trovati) => {
    if (isCarta) {
      Object.assign(vuoto, { corvo: -1, arena: 0, ruota: false, lume: -1 });
      trovati.length = 0;
      return;
    }
    let primo = Infinity;
    let isGioco = true;
    vuoto.ruota = false;
    for (const { object, distance } of trovati) {
      if (!object.visible || distance >= primo) continue;
      primo = distance;
      vuoto.ruota = dellaRuota.has(object);
      isGioco = delGioco.has(object);
    }
    const isDavanti = (): boolean => ray.origin.distanceTo(dove) - DAVANTI < primo;
    vuoto.corvo = corvi.sotto(ray, dove);
    if (vuoto.corvo >= 0 && !isDavanti()) vuoto.corvo = -1;
    vuoto.arena = vuoto.corvo < 0 ? arcipelago.sotto(ray, dove) : 0;
    if (vuoto.arena && !isDavanti()) vuoto.arena = 0;
    const isAltro = vuoto.corvo >= 0 || vuoto.arena > 0;
    if (isAltro) vuoto.ruota = false;
    isCoperto = isAltro || !isGioco || quanto > primo + AI_PIEDI;
    const suo = isCoperto ? -1 : sfiorato;
    vuoto.lume = isSguardo ? suo : -1;
    if (isAltro || vuoto.ruota || suo >= 0) trovati.length = 0;
    // Passandoci sopra un lume dice cosa fa; il gesto però resta dell'oggetto, che da lì si gira come da ogni altro punto dell'isola.
    if (suo >= 0 && !isSguardo) trovati.push({ distance: quanto, point: lumi.fiamma(suo, new THREE.Vector3()), object: segnaposto });
  };

  let isSopra = false;
  const entra = (event: PointerEvent): void => void (isSopra = event.pointerType !== 'touch');
  const esce = (): void => void (isSopra = false);
  tela.addEventListener('pointermove', entra, { passive: true });
  tela.addEventListener('pointerleave', esce);
  const raggio = new THREE.Raycaster();
  /** Il punto dell'ultimo `hand.over`, e quante volte da allora il puntatore si è mosso senza che ne arrivasse un altro. */
  const visto = new THREE.Vector2(9, 9);
  let mancate = 0;
  let nelVuoto = false;
  return {
    vuoto: vuoto as Readonly<typeof vuoto>,
    accendiRuota,
    /** Il motore chiama `hand.over` solo quando ci si muove nel vuoto: se ci si muove e non arriva, si è finiti sull'oggetto. */
    segnaVuoto(puntatore: THREE.Vector2): void {
      visto.copy(puntatore);
      mancate = 0;
      nelVuoto = true;
    },
    isNelVuoto(puntatore: THREE.Vector2): boolean {
      if (!isSopra || (!visto.equals(puntatore) && ++mancate > 1)) nelVuoto = false;
      return nelVuoto;
    },
    attacca(): void {
      gruppo.add(segnaposto);
      anello.add(ruota);
      // Per ultimo: deve vedere i colpi di tutti gli altri.
      rig.root.add(setaccio);
    },
    stacca(): void {
      for (const posto of [segnaposto, ruota, setaccio]) posto.removeFromParent();
      accendiRuota(false);
    },
    /** Il lume di chi sta sotto il puntatore, o -1. Si guarda a ogni fotogramma perché sono loro a muoversi. */
    guarda(frame: WorldFrame, siGioca: boolean, isFoglio: boolean): number {
      isCarta = isFoglio;
      isSguardo = true;
      queueMicrotask(finisceLoSguardo);
      sfiorato = -1;
      if (!isSopra || !siGioca || isFoglio) return -1;
      raggio.setFromCamera(frame.pointer, camera);
      sfiorato = concorrenti.sotto(raggio.ray, dove);
      if (sfiorato < 0) sfiorato = lumi.sotto(raggio.ray, dove);
      quanto = raggio.ray.origin.distanceTo(dove);
      return isCoperto ? -1 : sfiorato;
    },
    dispose(): void {
      this.stacca();
      tela.removeEventListener('pointermove', entra);
      tela.removeEventListener('pointerleave', esce);
    },
  };
}

/** Quando parte il colpo dell'invito dopo l'entrata, e quanto dura. */
const INVITO = { dopo: 2.3, dura: 0.95 };

/** Una volta sola, appena entrati, la sgorbia fa un colpo da sé sotto l'isola: si capisce senza leggere che la lastra si può incidere. */
export function preparaInvito(sgorbia: Sgorbia, camera: THREE.Camera, dimensioni: THREE.Vector2, finestra: THREE.Vector4) {
  const raggio = new THREE.Raycaster();
  const punto = new THREE.Vector2();
  let ora = 0;
  let isFatto = false;
  const mira = (q: number): THREE.Ray => {
    // Una sottolineatura: quasi dritta, poi scappa in su.
    const x = finestra.x + finestra.z * (-0.86 + 1.72 * q);
    const y = finestra.y + finestra.w * (0.98 + 0.07 * Math.sin(q * 5.2) - 0.42 * q ** 5);
    raggio.setFromCamera(punto.set((x / dimensioni.x) * 2 - 1, 1 - (y / dimensioni.y) * 2), camera);
    return raggio.ray;
  };
  return {
    /** Il colpo è in corso: la mano di chi guarda lo interrompe. */
    get isAttivo(): boolean {
      return !isFatto && ora > INVITO.dopo;
    },
    prepara(): void {
      ora = 0;
    },
    annulla(): void {
      if (this.isAttivo) sgorbia.su(false);
      isFatto = true;
    },
    /** `libero` = si è a riposo e nessuno sta facendo altro. Restituisce vero nel fotogramma in cui ha inciso. */
    update(dt: number, libero: boolean): boolean {
      if (isFatto) return false;
      const prima = ora;
      ora += dt;
      if (ora < INVITO.dopo) return false;
      if (!libero) {
        if (prima >= INVITO.dopo) sgorbia.su(false);
        isFatto = true;
        return false;
      }
      if (prima < INVITO.dopo) sgorbia.giu(mira(0));
      const q = Math.min(1, (ora - INVITO.dopo) / INVITO.dura);
      sgorbia.muovi(mira(q * q * (1.7 - 0.7 * q)));
      if (q === 1) {
        sgorbia.su(false);
        isFatto = true;
      }
      return true;
    },
  };
}
