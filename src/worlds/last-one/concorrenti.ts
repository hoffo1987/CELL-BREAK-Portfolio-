import * as THREE from 'three/webgpu';
import { attribute, float, mix, positionLocal, positionView, select, uniform, varying, vec3 } from 'three/tsl';
import type { ArtifactRig } from '../../engine/artifacts/types';
import { clamp } from '../../engine/physics';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import type { Partita } from './arene';
import type { Arrivo } from './dono';
import { blocchi, bloccoDi, caso, POSTI, quota, S, sullIsola } from './isola';
import { dati, type Lastre, SENZA_FILO } from './lastre';
import { BALZO, percorso } from './percorsi';
import { preparaRibalta } from './ribalta';
import { LAMA, sagome, TAGLIO, TIPI } from './sagome';

/**
 * La partita succede davvero: 24 sagome di carta, una per lume, saltellano da un blocco all'altro lungo giri già scritti.
 * Quando un lume si spegne la sua sagoma salta su, una lama la taglia in diagonale e le due metà cadono: sull'isola restano, dal bordo volano giù.
 */

const TUTTI = 24;
const TAGLI = 4;
/** Piccoli apposta: accanto a loro i lumi sono lampioni e la figura è un colosso. */
const STATURA = 0.72;
const PESO = 17;
/** Il centro di ogni metà, sopra il piede. */
const FULCRO = [1.45 * STATURA, 0.55 * STATURA] as const;
/** Oltre questo tempo chi è caduto dal bordo non si vede più. */
const PERSO = 1.5;
const { sin, cos, PI, max, min, hypot, atan2, floor } = Math;

/** Quanti accorrono quando scende un dono, e quanto ci mettono. */
const ACCORRONO = 5;
const CORSA = 0.85;
/** Rimasto solo ha poco tempo per tornare sul suo blocco: gli altri stanno per crollare. */
const RITORNO = 0.6;
/** La camera gli va incontro dopo: prima guarda cadere il penultimo e i blocchi che cedono, o ci passerebbe in mezzo. */
const INCONTRO = { attesa: 0.95, dura: 2.1 };

/** Una metà che cade: il suo centro parte da qui, vola e dopo `tocca` secondi è a terra. Oltre il bordo non tocca mai. */
interface Meta {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  giro: number;
  tocca: number;
  /** Il blocco su cui resta: se trema o crolla, lei con lui. */
  blocco: number;
}

interface Concorrente {
  tipo: number;
  /** A che punto del suo giro è. */
  balzo: number;
  vivo: boolean;
  /** Secondi da quando è caduto, o da quando si sta ricomponendo. */
  eta: number;
  /** Quanto salta su chi viene colpito, prima della lama. */
  lancio: number;
  torna: number;
  prima: number;
  x: number;
  y: number;
  z: number;
  blocco: number;
  /** 0 guarda a destra e mostra la carta, 1 guarda a sinistra e mostra il retro in tinta. */
  gira: number;
  verso: number;
  /** Un salto in più, per chi viene toccato o festeggia. */
  scatto: number;
  /** 0-1: ha il puntatore addosso. */
  tocco: number;
  /** 0-1: quanto è in primo piano, nella «Diretta». */
  scena: number;
  /** Corre al dono, o c'è già: `corsa` 0-1 dice quanto ha lasciato il suo giro, `posto` dove si mette. */
  accorre: boolean;
  corsa: number;
  posto: number;
  meta: [Meta, Meta];
}

export type Concorrenti = ReturnType<typeof preparaConcorrenti>;
/** L'ultimo in piedi: chi è, dove lo si guarda, in unità mondo; quanto la camera è già da lui e quanto già lo guarda, 0-1. */
export interface Ultimo {
  chi: number;
  quanto: number;
  sguardo: number;
  dove: THREE.Vector3;
}

export function preparaConcorrenti(rig: ArtifactRig, lastre: Lastre, partita: Partita, camera: THREE.Camera, reducedMotion: boolean) {
  const giri = Array.from({ length: TUTTI }, (_, i) => percorso(i));
  const perni = blocchi().map(({ perno }) => perno);
  const gruppi = perni.map((_, i) => rig.root.getObjectByName(`blocco-${i}`)!);
  const isola = rig.parts.find((part) => part.id === 'isola')!.object.children[0]!;

  // ---------------------------------------------------------------- una mesh sola, due metà per sagoma
  const geometry = sagome();
  const quante = TUTTI * 2 + TAGLI;
  const r = caso('concorrenti');
  const tipi = Array.from({ length: TUTTI }, (_, i) => (i + floor(r() * 2)) % TIPI);
  const mie = Float32Array.from({ length: quante }, (_, k) => (k < TUTTI * 2 ? tipi[k >> 1]! * 2 + (k % 2) : TAGLIO));
  geometry.setAttribute('mia', new THREE.InstancedBufferAttribute(mie, 1));
  /** 1 = si stampa intera anche da lontano: chi cade, chi è sotto il puntatore, i tagli. */
  const evidenti = new THREE.InstancedBufferAttribute(new Float32Array(quante).fill(1, TUTTI * 2), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('evidente', evidenti);
  const mia = attribute<'float'>('mia', 'float');
  const sua = attribute<'float'>('variante', 'float');
  /** L'ultimo in piedi gioca di notte: nero sul nero non si vedrebbe, e si stampa in negativo. */
  const negativo = uniform(0);
  const material = lastre.materia({
    // Ogni copia porta tutte le figure e ne tiene una: le altre si chiudono in un punto.
    posizione: select(mia.sub(sua).abs().lessThan(0.5), positionLocal, vec3(0, -60, 0)) as unknown as Vec3Node,
    // In ombra la carta si prende due colpi di tinta, l'inchiostro resta inchiostro.
    // Quando l'orlo di carta scende sotto il pixel e mezzo sarebbe solo rumore: restano omini neri.
    ritocca: (_, luce) => {
      const carta = varying(attribute<'float'>('carta', 'float'));
      const vicino = lastre.daVicino(positionView.z.negate() as unknown as FloatNode, 24).max(varying(attribute<'float'>('evidente', 'float')));
      const tono = mix(SENZA_FILO, carta.sub(float(1).sub(luce).mul(select(carta.greaterThan(2.1), float(0.45), float(0)))), vicino);
      // Rovesciata, l'orlo è nero da tutte e due le parti: stacca chi ha vinto dal disco di carta e dallo stelo in tinta che ha accanto.
      const rovescio = mix(float(4 - SENZA_FILO), select(carta.greaterThan(1), float(SENZA_FILO), float(4)), vicino);
      return mix(tono, rovescio, negativo) as unknown as FloatNode;
    },
    buio: float(SENZA_FILO),
  });
  const mesh = new THREE.InstancedMesh(geometry, material, quante);
  mesh.name = 'concorrenti';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  Object.assign(mesh.userData, dati(S));
  // Stanno nelle misure dell'isola e la seguono, anche quando gira sotto la mano.
  mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
  mesh.matrixWorld = isola.matrixWorld;

  // ---------------------------------------------------------------- stato
  const nuovaMeta = (): Meta => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, giro: 0, tocca: 0, blocco: 0 });
  const gente: Concorrente[] = Array.from({ length: TUTTI }, (_, i) => ({
    tipo: tipi[i]!, balzo: 0, vivo: true, eta: 0, lancio: 0, torna: 9, prima: 1, x: 0, y: 0, z: 0, blocco: 0,
    gira: i % 2, verso: i % 2, scatto: 0, tocco: 0, scena: 0, accorre: false, corsa: 0, posto: 0, meta: [nuovaMeta(), nuovaMeta()],
  }));
  /** Il posto di ognuno quando si fa festa: attorno a chi guarda, sui blocchi davanti. */
  const festa = gente.map((_, i) => {
    const a = i * 2.399;
    const d = 0.5 + 2.7 * Math.sqrt((i + 0.5) / TUTTI);
    const [x, z] = [2.7 + sin(a) * d * 1.25, 5 + cos(a) * d];
    return { x, z, y: quota(x, z) };
  });
  /** Dove esulta ognuno, se resta solo: sul suo blocco, ma dalla parte sgombra e non sotto al lume. */
  const podio = POSTI.map(({ at: [lx, , lz], blocco }) => {
    const [cx, , cz] = perni[blocco]!;
    const oltre = blocco === 0 ? 0.3 : 1.5;
    const [x, z] = [lx + (cx - lx) * oltre, lz + (cz - lz) * oltre];
    return { x, y: quota(x, z), z, blocco };
  });
  const ribalta = preparaRibalta();
  /** I posti attorno alla cassa, col loro blocco in w: in giro, ma mai tra lei e chi guarda. */
  const attorno = Array.from({ length: ACCORRONO }, () => new THREE.Vector4());
  let isChiamata = false;
  /** Quanto è tornato a casa l'ultimo, 0-1, e da quanti secondi la camera sa di dover andare da lui. */
  let vittoria = 0;
  let incontro = 0;
  const ultimo: Ultimo = { chi: 0, quanto: 0, sguardo: 0, dove: new THREE.Vector3() };
  /** Chi è caduto resta in scena finché le due metà non hanno toccato terra. */
  const esce = (i: number): boolean => !gente[i]!.vivo && gente[i]!.eta > 1.4;
  const tagli = Array.from({ length: TAGLI }, () => ({ eta: 9, x: 0, y: 0, z: 0, verso: 0 }));
  let prossimoTaglio = 0;
  let ora = 0;

  const occhio = new THREE.Vector3();
  const matrice = new THREE.Matrix4();
  const posa = new THREE.Object3D();
  posa.rotation.order = 'YXZ';
  const base = new THREE.Vector3();
  const cima = new THREE.Vector3();
  const vicino = new THREE.Vector3();
  const segno = new THREE.Vector3();

  /** Dove si trova un concorrente se niente lo disturba: si legge dal giro, non si simula. */
  function cammina(c: Concorrente, i: number): void {
    const giro = giri[i]!;
    const t = ora % giro.dura;
    if (t < giro.parte[c.balzo]!) while (c.balzo > 0 && giro.parte[c.balzo - 1]! > t) c.balzo--;
    while (c.balzo < giro.quanti - 1 && giro.parte[c.balzo]! + BALZO.dura <= t) c.balzo++;
    const a = c.balzo;
    const b = (a + 1) % giro.quanti;
    const p = giro.punti;
    const q = clamp((t - giro.parte[a]!) / BALZO.dura, 0, 1);
    const ax = p[a * 3]!;
    const ay = p[a * 3 + 1]!;
    const az = p[a * 3 + 2]!;
    const bx = p[b * 3]!;
    const bz = p[b * 3 + 2]!;
    c.x = ax + (bx - ax) * q;
    c.z = az + (bz - az) * q;
    c.y = ay + (p[b * 3 + 1]! - ay) * q + BALZO.alto * 4 * q * (1 - q);
    c.blocco = giro.blocco[q < 0.5 ? a : b]!;
    c.verso = bx + (bz - az) * 0.2 >= ax ? 0 : 1;
    c.scatto = max(c.scatto, 4 * q * (1 - q) * 0.5);
  }

  /** Quanto si è spostato un blocco dal suo posto: trema, cade, si allontana quando l'isola si apre. */
  const spostato = (b: number, k: 0 | 1 | 2): number => {
    const p = gruppi[b]!.position;
    return (k === 0 ? p.x : k === 1 ? p.y : p.z) - perni[b]![k];
  };

  /** Ogni posto attorno al dono va a chi in quel momento gli è più vicino. */
  function chiama({ x, z }: Arrivo): void {
    const dietro = atan2(x - occhio.x, z - occhio.z);
    attorno.forEach((posto, k) => {
      const a = dietro + (k - (ACCORRONO - 1) / 2) * 0.8;
      const [px, pz] = [x + sin(a) * 1.3, z + cos(a) * 1.3];
      posto.set(px, quota(px, pz), pz, bloccoDi(px, pz));
      let scelto: Concorrente | null = null;
      let meglio = Infinity;
      for (const c of gente) {
        const d = hypot(c.x - posto.x, c.z - posto.z);
        if (c.vivo && !c.accorre && d < meglio) [scelto, meglio] = [c, d];
      }
      if (scelto) Object.assign(scelto, { accorre: true, posto: k });
    });
  }

  function cade(c: Concorrente): void {
    // Visto da lontano salta alto, o non se ne accorge nessuno; da vicino le due metà devono restare nel quadro.
    const lontano = lontananza(occhio.x - c.x, occhio.z - c.z);
    const foga = 0.6 + 0.4 * lontano;
    c.vivo = false;
    c.eta = 0;
    c.lancio = 0.35 + 0.75 * lontano;
    const lato = c.x < 0.3 ? -1 : 1;
    c.meta.forEach((m, k) => {
      const su = k === 0;
      m.vx = lato * (su ? r.tra(1.5, 2.6) : r.tra(-1.4, -0.4));
      m.vz = (su ? r.tra(0.2, 1.4) : r.tra(-0.9, 0.5)) * foga;
      m.vy = (su ? r.tra(3.2, 4.6) : r.tra(0.8, 1.8)) * foga;
      m.giro = (su ? -1 : 1) * lato * r.tra(1.1, 2.4);
      Object.assign(m, { x: c.x, y: c.y + c.lancio + FULCRO[k]!, z: c.z });
      // Dove atterra dipende da quanto vola, e quanto vola da dove atterra: due giri bastano.
      let t = 0.8;
      for (let n = 0; n < 2; n++) {
        const suolo = quota(c.x + m.vx * t, c.z + m.vz * t) + 0.08 + k * 0.03;
        t = (m.vy + Math.sqrt(m.vy * m.vy + 2 * PESO * (m.y - suolo))) / PESO;
      }
      const [x, z] = [c.x + m.vx * t, c.z + m.vz * t];
      m.tocca = sullIsola(x, z) ? t : Infinity;
      m.blocco = bloccoDi(x, z);
    });
    if (reducedMotion) return;
    Object.assign(tagli[prossimoTaglio++ % TAGLI]!, { eta: -0.07, x: c.x, y: c.y + c.lancio, z: c.z, verso: c.gira });
  }

  /** 0 quando gli si sta addosso, 1 dal quadro di riposo: da lontano la caduta si disegna più grande, o non la vede nessuno. */
  const lontananza = (dx: number, dz: number): number => clamp((hypot(dx, dz) - 12) / 22, 0, 1);

  /** Una metà di chi è caduto, o di chi si sta ricomponendo (`q` 0-1). */
  function posaCaduta(c: Concorrente, k: 0 | 1, yaw: number, chino: number, q: number, lontano: number): void {
    const m = c.meta[k]!;
    const eta = reducedMotion ? 9 : c.vivo ? 9 : c.eta;
    // Prima della lama la sagoma si stira verso l'alto e cresce: così si vede chi sta cadendo.
    const lancio = min(1, eta / 0.13);
    const volo = max(0, eta - 0.15);
    const t = min(volo, m.tocca, PERSO);
    const steso = m.tocca === Infinity ? 0 : clamp((volo - m.tocca) / 0.14 + 1, 0, 1);
    const b = steso > 0 ? m.blocco : c.blocco;
    const x = m.x + m.vx * t;
    const y = m.y - c.lancio * (1 - lancio) + m.vy * t - (PESO / 2) * t * t;
    const z = m.z + m.vz * t;
    const fulcro = FULCRO[k]!;
    posa.rotation.set((-0.5 * t * (1 - steso) - (PI / 2) * steso) * (1 - q) - chino * q, yaw + c.gira * PI, m.giro * t * (1 - q));
    const isPerso = m.tocca === Infinity && volo > PERSO;
    /** Quanto è in scena: tutto alla lama, niente quando tocca terra. Intanto passa davanti ai lumi, che da lontano lo coprirebbero. */
    const scena = lancio * (1 - clamp(volo / 0.7, 0, 1));
    posa.scale.setScalar(isPerso && q === 0 ? 0 : STATURA * ((1 + scena * (0.2 + 2.25 * lontano)) * (1 - q) + q));
    // La carta gira attorno al suo centro, non attorno al piede.
    base.set(0, -fulcro, 0).applyEuler(posa.rotation).multiplyScalar(posa.scale.x / STATURA);
    posa.position.set(x + (c.x - x) * q + spostato(b, 0), y + (c.y + fulcro - y) * q + sin(q * PI) * 1.4 + spostato(b, 1), z + (c.z - z) * q + spostato(b, 2)).add(base);
    const avanti = 5 * scena * lontano * (1 - q);
    posa.position.x += sin(yaw) * avanti;
    posa.position.z += cos(yaw) * avanti;
  }

  function posaIntera(c: Concorrente, i: number, yaw: number, chino: number, lontano: number): void {
    const molle = c.scatto;
    // Da lontano sono un poco più alti del vero: devono restare omini, non puntini.
    const s = STATURA * (1 + 0.16 * lontano + c.tocco * (0.15 + 0.7 * lontano) + vittoria * 0.9 * lontano);
    posa.position.set(c.x + spostato(c.blocco, 0), c.y + spostato(c.blocco, 1), c.z + spostato(c.blocco, 2));
    posa.rotation.set(-chino, yaw + c.gira * PI, (reducedMotion ? 0 : sin(ora * 7 + i) * 0.05) + (c.verso ? 1 : -1) * molle * 0.34);
    posa.scale.set(s * (1 - molle * 0.08), s * (1 + molle * 0.16), s);
  }

  return {
    mesh,
    ultimo,
    /** Il concorrente sotto il raggio, o -1; `dove` riceve il punto toccato. */
    sotto(raggio: THREE.Ray, dove: THREE.Vector3): number {
      let scelto = -1;
      let meglio = Infinity;
      for (let i = 0; i < TUTTI; i++) {
        const c = gente[i]!;
        if (!c.vivo) continue;
        mesh.getMatrixAt(i * 2, matrice);
        base.set(0, 0.2, 0).applyMatrix4(matrice).applyMatrix4(isola.matrixWorld);
        cima.set(0, 1.75, 0).applyMatrix4(matrice).applyMatrix4(isola.matrixWorld);
        const presa = 0.36 * S;
        if (raggio.distanceSqToSegment(base, cima, vicino) > presa * presa) continue;
        const d = raggio.origin.distanceTo(vicino);
        if (d < meglio) {
          [scelto, meglio] = [i, d];
          dove.copy(vicino);
        }
      }
      return scelto;
    },
    /** Tutti sobbalzano: più forte chi è vicino al punto dato, in unità mondo. */
    sussulta(dove: THREE.Vector3, forza: number): void {
      if (reducedMotion) return;
      isola.worldToLocal(base.copy(dove));
      for (const c of gente) c.scatto = max(c.scatto, forza * max(0.2, 1 - hypot(c.x - base.x, c.z - base.z) / 6));
    },
    /** Dove sta adesso un concorrente, nelle misure del gioco. */
    dove: (i: number, qui: THREE.Vector3): THREE.Vector3 => qui.set(gente[i]!.x, gente[i]!.y, gente[i]!.z),
    /** Chi tra i vivi si vede meglio adesso: il più vicino alla camera tra quelli attorno a un punto dello schermo (NDC), o -1. */
    inVista(x: number, y: number): number {
      let scelto = -1;
      let meglio = Infinity;
      for (let i = 0; i < TUTTI; i++) {
        const c = gente[i]!;
        if (!c.vivo) continue;
        isola.localToWorld(base.set(c.x, c.y + STATURA, c.z));
        const lontano = base.distanceTo(camera.position);
        base.project(camera);
        if (base.z > 1 || hypot(base.x - x, base.y - y) > 0.42) continue;
        const voto = lontano + hypot(base.x - x, base.y - y) * 1.6;
        if (voto < meglio) {
          scelto = i;
          meglio = voto;
        }
      }
      return scelto;
    },
    azzera(): void {
      for (const c of gente) Object.assign(c, { vivo: true, torna: 9, prima: 1, eta: 0, scatto: 0, accorre: false, corsa: 0 });
      for (const taglio of tagli) taglio.eta = 9;
      vittoria = incontro = ultimo.quanto = ultimo.sguardo = 0;
      ribalta.azzera();
    },
    /** `inMappa` 0-1: visti dall'alto lasciano il posto ai loro giri disegnati. */
    update(dt: number, inDiretta: number, inFesta: number, inMappa: number, toccato: number, arrivo: Arrivo): void {
      if (!reducedMotion) ora += dt;
      if (inDiretta > 0.01) ribalta.update(reducedMotion ? 0 : dt, esce, TUTTI);
      isola.worldToLocal(occhio.copy(camera.position));
      const solo = partita.inPiedi === 1;
      vittoria = reducedMotion ? Number(solo) : clamp(vittoria + (solo ? dt : -dt) / RITORNO, 0, 1);
      incontro = clamp(incontro + (solo ? dt : -dt), 0, INCONTRO.attesa + INCONTRO.dura);
      const strada = reducedMotion ? Number(solo) : max(0, incontro - INCONTRO.attesa) / INCONTRO.dura;
      ultimo.quanto = strada * strada * (3 - 2 * strada);
      // Prima lo sguardo, poi il viaggio: nel quadro stretto del telefono lui uscirebbe di lato per un secondo.
      const volto = min(1, strada * 1.9);
      ultimo.sguardo = volto * volto * (3 - 2 * volto);
      negativo.value = vittoria;
      if (arrivo.chiama && !isChiamata) chiama(arrivo);
      else if (isChiamata && !arrivo.chiama) for (const c of gente) c.accorre = false;
      isChiamata = arrivo.chiama;
      for (let i = 0; i < TUTTI; i++) {
        const c = gente[i]!;
        const v = partita.vivi[i]!;
        // Rientrando in fretta la partita è già nuova, ma i lumi di prima si stanno ancora riaccendendo: non è caduto nessuno.
        if (c.vivo && v < c.prima - 1e-4 && partita.inPiedi < TUTTI) cade(c);
        else if (!c.vivo && v > c.prima + 1e-4) Object.assign(c, { vivo: true, torna: 0 });
        c.prima = v;
        c.eta += dt;
        c.torna = reducedMotion ? 9 : c.torna + dt;
        c.scatto = max(0, c.scatto - dt * 3.2);
        if (c.vivo) {
          cammina(c, i);
          // Chi vince lascia la scena e la festa man mano che va al suo posto; riaccendendo ci rientra allo stesso modo.
          const via = solo || i === ultimo.chi ? vittoria : 0;
          const aria = inDiretta > 0.01 && via < 1 ? ribalta.posto(i, segno) : -1;
          c.scena += ((aria < 0 ? 0 : inDiretta) - c.scena) * (reducedMotion ? 1 : min(1, dt * 5));
          if (aria >= 0) {
            const q = c.scena * (1 - via);
            if (Math.abs(segno.z - c.z) > 0.02 && q > 0.9 && aria > 0) c.verso = segno.z > c.z ? 0 : 1;
            c.x += (segno.x - c.x) * q;
            c.z += (segno.z - c.z) * q;
            c.y += (segno.y - c.y) * q + sin(q * PI) * 0.9;
            c.scatto = max(c.scatto, aria * 0.5);
          }
          c.corsa = clamp(c.corsa + (c.accorre ? dt : -dt) / CORSA, 0, 1);
          if (c.corsa > 0) {
            const { x, y, z, w: blocco } = attorno[c.posto]!;
            const q = c.corsa * c.corsa * (3 - 2 * c.corsa);
            // Tre balzi per arrivare, poi non stanno fermi.
            const salto = c.corsa < 1 ? Math.abs(sin(c.corsa * PI * 3)) * 0.75 : max(0, sin(ora * 8 + i * 1.9)) ** 2 * 0.4;
            c.x += (x - c.x) * q;
            c.z += (z - c.z) * q;
            c.y += (y - c.y) * q + salto;
            c.scatto = max(c.scatto, salto * 0.8);
            c.verso = x < arrivo.x ? 0 : 1;
            if (q > 0.5) c.blocco = blocco;
          }
          const w = inFesta * (1 - via);
          if (w > 0.002) {
            const { x, y, z } = festa[i]!;
            // Ci arrivano saltellando, poi saltano a onda, sempre sullo stesso tempo.
            const onda = reducedMotion ? 0 : max(0, sin(ora * 7.6 - i * 0.42));
            const salto = onda * onda * (0.45 + 1.1 * w);
            c.x += (x - c.x) * w;
            c.z += (z - c.z) * w;
            c.y += (y - c.y) * w + salto * min(1, w * 3);
            c.scatto = max(c.scatto, salto * 0.55 * w);
            if (w > 0.5) c.verso = x > 2.7 ? 1 : 0;
          }
          if (solo || via > 0) {
            const { x, y, z, blocco } = podio[i]!;
            c.x += (x - c.x) * vittoria;
            c.y += (y - c.y) * vittoria;
            c.z += (z - c.z) * vittoria;
            if (vittoria > 0.5) c.blocco = blocco;
            if (solo) {
              ultimo.chi = i;
              ultimo.dove.set(c.x + spostato(c.blocco, 0), c.y + spostato(c.blocco, 1) + STATURA, c.z + spostato(c.blocco, 2));
              isola.localToWorld(ultimo.dove);
            }
            const onda = reducedMotion ? 0 : Math.abs(sin(ora * 5)) * vittoria;
            c.y += onda * 1.1;
            c.scatto = max(c.scatto, onda * 0.5);
          }
          if (i === toccato && !reducedMotion) c.scatto = max(c.scatto, 0.35 + 0.25 * sin(ora * 22));
          c.gira += (c.verso - c.gira) * (reducedMotion ? 1 : min(1, dt * 11));
        }
        c.tocco += ((i === toccato && c.vivo ? 1 : 0) - c.tocco) * (reducedMotion ? 1 : min(1, dt * 14));
        const evidente = c.tocco > 0.1 || (!c.vivo && c.eta < 2.6) ? 1 : 0;
        if (evidenti.getX(i * 2) !== evidente) {
          evidenti.setX(i * 2, evidente);
          evidenti.setX(i * 2 + 1, evidente);
          evidenti.needsUpdate = true;
        }
        const dx = occhio.x - c.x;
        const dz = occhio.z - c.z;
        // Dall'alto le sagome si sdraiano verso chi guarda, come pedine su una mappa.
        const chino = max(0, atan2(occhio.y - c.y, hypot(dx, dz)) - 0.42) * 0.95;
        const yaw = atan2(dx, dz);
        const lontano = lontananza(dx, dz);
        for (let k: 0 | 1 = 0; k < 2; k++) {
          const q = c.vivo ? clamp((c.torna - k * 0.06) / 0.42, 0, 1) : 0;
          if (q === 1) posaIntera(c, i, yaw, chino, lontano);
          else posaCaduta(c, k as 0 | 1, yaw, chino, q * q * (3 - 2 * q), lontano);
          posa.scale.multiplyScalar(1 - inMappa);
          posa.updateMatrix();
          mesh.setMatrixAt(i * 2 + k, posa.matrix);
        }
      }
      for (let k = 0; k < TAGLI; k++) {
        const taglio = tagli[k]!;
        taglio.eta += dt;
        const dx = occhio.x - taglio.x;
        const dz = occhio.z - taglio.z;
        const lontano = lontananza(dx, dz);
        const q = taglio.eta / (0.2 + 0.1 * lontano);
        const lungo = q > 0 && q < 1 ? 1 - (1 - q) ** 3 : 0;
        // Viene avanti verso chi guarda: davanti a chi cade c'è sempre un lume.
        const avanti = (0.5 + 3 * lontano) / hypot(dx, dz);
        posa.position.set(taglio.x + dx * avanti, taglio.y + LAMA.alta, taglio.z + dz * avanti);
        posa.rotation.set(0, atan2(dx, dz), Math.atan(LAMA.pende) * (taglio.verso > 0.5 ? -1 : 1));
        posa.scale.set(lungo * (1.5 + 2.2 * lontano), (1 - q) * (2.4 + 6 * lontano) * (q < 1 ? 1 : 0), 1);
        posa.updateMatrix();
        mesh.setMatrixAt(TUTTI * 2 + k, posa.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
