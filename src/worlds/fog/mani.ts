import * as THREE from 'three/webgpu';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import type { WorldHand, WorldTarget } from '../../engine/worlds/types';
import type { Acqua } from './acqua';
import type { Altari } from './altari';
import type { Cartello } from './cartello';
import type { Faro } from './faro';
import { BLOCCO } from './mappa';
import type { Teatro } from './teatro';
import type { Tracce } from './tracce';

/** Oltre questa distanza, in blocchi, le cose sono troppo piccole per il dito. */
const ARRIVA = 17;
/** Gli altari sono grandi: si toccano anche dal belvedere, non da oltre la Luna. */
const ARRIVA_ALTARI = 34;
const FUOCO = 0.85;
/** Dove si cerca una runa attorno al punto toccato, in blocchi: tanto alla massima distanza, da vicino meno. */
const ORLO = [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]] as const;
/** Guardate più di taglio di così le lastre sono una riga: niente da toccare. */
const DI_TAGLIO = 0.1;

type Cosa = 'finestra' | 'cartello' | 'faro' | 'altare' | 'braciere' | 'runa';
/** Senza un puntatore che gira da solo, la candela si porta trascinandola col dito. */
const COL_DITO = matchMedia('(hover: none)');
interface Trovata {
  cosa: Cosa | null;
  quale: number;
  distanza: number;
  x: number;
  z: number;
}

interface Cose {
  terra: THREE.Object3D;
  faro: Faro;
  altari: Altari;
  cartello: Cartello;
  teatro: Teatro;
  tracce: Tracce;
  acqua: Acqua;
  bracieri: readonly THREE.Vector3[];
  fusti: readonly THREE.Box3[];
  incise: ReadonlySet<string>;
  asciutte: ReadonlySet<string>;
  attizza(quale: number): void;
  emit(event: ArtifactEvent): void;
}

interface Mani {
  hand: WorldHand;
  onTap(ray: THREE.Raycaster): void;
  davanti: number;
  siPorta: boolean;
}

/** Ciò che si può toccare nel Santuario, contro poche scatole e sfere: mai contro i blocchi veri. */
export function creaMani({ terra, faro, altari, cartello, teatro, tracce, acqua, bracieri, fusti, incise, asciutte, attizza, emit }: Cose): Mani {
  const inversa = new THREE.Matrix4();
  const raggio = new THREE.Ray();
  const girato = new THREE.Ray();
  const punto = new THREE.Vector3();
  const sfera = new THREE.Sphere(new THREE.Vector3(), FUOCO);
  const pavimento = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const trovata: Trovata = { cosa: null, quale: -1, distanza: 0, x: 0, z: 0 };
  let presa: Cosa | 'lume' | null = null;

  const segna = (cosa: Cosa, quale: number, distanza: number): void => {
    if (distanza >= trovata.distanza) return;
    trovata.cosa = cosa;
    trovata.quale = quale;
    trovata.distanza = distanza;
  };
  /** A che distanza un raggio entra in una scatola, Infinity se la manca. */
  const entra = (quale: THREE.Ray, scatola: THREE.Box3): number => (quale.intersectBox(scatola, punto) ? punto.distanceTo(quale.origin) : Infinity);
  /** In blocchi, dentro il gruppo del Santuario. */
  const cerca = ({ ray }: THREE.Raycaster): Trovata => {
    raggio.copy(ray).applyMatrix4(inversa.copy(terra.matrixWorld).invert());
    raggio.direction.normalize();
    trovata.cosa = null;
    trovata.distanza = Infinity;
    const finestra = teatro.colpita(raggio);
    if (finestra.quale >= 0) segna('finestra', finestra.quale, finestra.distanza);
    if (cartello.perno.visible) {
      girato.copy(raggio).applyMatrix4(inversa.copy(cartello.perno.matrix).invert());
      for (const scatola of cartello.scatole) segna('cartello', 0, entra(girato, scatola));
    }
    for (const scatola of faro.scatole) segna('faro', 0, entra(raggio, scatola));
    for (let i = 0; i < altari.scatole.length; i++) {
      const distanza = altari.isPronto(i) ? entra(raggio, altari.scatole[i]!) : Infinity;
      if (distanza < ARRIVA_ALTARI) segna('altare', i, distanza);
    }
    for (let i = 0; i < bracieri.length; i++) {
      sfera.center.copy(bracieri[i]!);
      if (raggio.intersectSphere(sfera, punto)) segna('braciere', i, punto.distanceTo(raggio.origin));
    }
    if (raggio.direction.y < -DI_TAGLIO && raggio.intersectPlane(pavimento, punto)) {
      const distanza = punto.distanceTo(raggio.origin);
      if (distanza < ARRIVA && runaVicina(punto.x, punto.z, distanza / ARRIVA)) segna('runa', 0, distanza);
    }
    if (trovata.cosa !== null && fusti.some((fusto) => entra(raggio, fusto) < trovata.distanza)) trovata.cosa = null;
    return trovata;
  };
  /** La runa sotto il dito, o quella accanto se si è toccato poco oltre il bordo: la camera non sta mai del tutto ferma. */
  const runaVicina = (x: number, z: number, orlo: number): boolean => {
    for (const [dx, dz] of ORLO) {
      const i = Math.round(x + dx * orlo);
      const j = Math.round(z + dz * orlo);
      if (!incise.has(`${i},${j}`)) continue;
      trovata.x = i;
      trovata.z = j;
      return true;
    }
    return false;
  };

  const BERSAGLI: Record<Exclude<Cosa, 'altare'>, WorldTarget> = {
    finestra: { id: 'finestra', label: 'Chiudi la finestra' },
    cartello: { id: 'cartello', label: 'Gira il cartello' },
    faro: { id: 'faro', label: 'Tieni per accendere', kind: 'hold' },
    braciere: { id: 'braciere', label: 'Attizza il fuoco' },
    runa: { id: 'runa', label: 'Tocca la runa' },
  };
  /** Nell'ordine di `ALTARI`. */
  const PROVE: readonly WorldTarget[] = ['lo Sguardo', 'le Ombre', 'la Risonanza'].map((nome, i) => ({ id: `altare-${i}`, label: `Accendi ${nome}` }));

  const mani = {
    /** A che distanza sta la cosa sotto il puntatore che la candela nasconderebbe, in unità di mondo; 0 se non ce n'è. */
    davanti: 0,
    /** In questo posto un dito sul pavimento porta la candela, invece di cambiare progetto. */
    siPorta: false,
    hand: {
      over(ray: THREE.Raycaster): WorldTarget | null {
        const { cosa, quale, distanza } = cerca(ray);
        mani.davanti = cosa === 'faro' || cosa === 'cartello' || cosa === 'altare' ? distanza * BLOCCO : 0;
        if (cosa === null || (cosa === 'faro' && faro.isAcceso)) return null;
        return cosa === 'altare' ? PROVE[quale]! : BERSAGLI[cosa];
      },
      down(ray: THREE.Raycaster): boolean {
        const { cosa, quale, x, z } = cerca(ray);
        if (cosa === null && mani.siPorta && COL_DITO.matches) {
          presa = 'lume';
          return true;
        }
        if (cosa === null || (cosa === 'faro' && faro.isAcceso)) return false;
        presa = cosa;
        if (cosa === 'faro') faro.premi();
        else if (cosa === 'cartello') cartello.prendi();
        else if (cosa === 'altare') altari.accendi(quale);
        else if (cosa === 'finestra') teatro.chiudi(quale);
        else if (cosa === 'braciere') attizza(quale);
        else {
          tracce.tocca(x, z, true);
          acqua.tocca(x, z, 0.8);
          emit({ type: 'sfx', id: 'crown_tick', gain: 0.6, rate: 0.5 });
          emit({ type: 'sfx', id: 'wood_block', gain: 0.4, rate: 0.4 });
        }
        return true;
      },
      move(_ray: THREE.Raycaster, dx: number): void {
        if (presa === 'cartello') cartello.trascina(dx);
      },
      up(ray: THREE.Raycaster, isTap: boolean): void {
        if (presa === 'faro') faro.lascia();
        else if (presa === 'cartello') cartello.lascia(isTap);
        else if (presa === 'lume' && isTap) mani.onTap(ray);
        presa = null;
      },
    },
    /** Un tocco a vuoto: un cerchio nell'acqua, oppure la lastra sobbalza e scuote le vicine. */
    onTap(ray: THREE.Raycaster): void {
      cerca(ray);
      if (!raggio.intersectPlane(pavimento, punto) || punto.distanceTo(raggio.origin) > ARRIVA * 2.4) return;
      const x = Math.round(punto.x);
      const z = Math.round(punto.z);
      if (asciutte.has(`${x},${z}`)) {
        tracce.tocca(x, z, false);
        emit({ type: 'sfx', id: 'wood_block', gain: 0.35, rate: 0.42 });
      } else {
        acqua.tocca(punto.x, punto.z, 1);
        emit({ type: 'sfx', id: 'glass_clink', gain: 0.16, rate: 0.42 });
      }
    },
  };
  return mani;
}
