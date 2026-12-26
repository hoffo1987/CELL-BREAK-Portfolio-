import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { loadPezzi, type Pezzi } from '../../worlds/fog/assets';
import { ANELLI, anello, OCCHI, RICUCI, SCALA, smooth, type StatoLuna, TAGLIO } from '../../worlds/fog/luna';
import { slotIndex } from '../palette';
import { clamp } from '../physics';
import { softLathe, type SolidGroup } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * La Luna Pallida di Beyond the Fog: il corpo e gli anelli sono quelli fatti per la mod, già divisi lungo il taglio.
 * Ogni rintocco spezza un anello da fuori verso dentro; con la Luna nuda arriva il taglio in diagonale.
 */
export async function load(): Promise<ArtifactFactory> {
  const pezzi = await loadPezzi('luna.glb');
  return (context) => create(context, pezzi);
}

type Lato = 'A' | 'B';
const LATI: readonly Lato[] = ['A', 'B'];
/** Tempi della mod, in secondi: la Luna resta intera per 2,6 s, poi le metà scivolano per 7,9 s. */
const TENSIONE = 2.6;
const SCIVOLO = 7.9;
/** Da qui lo scoppio è finito, e dopo quest'altro tempo le vertebre superstiti non cambiano più: gira solo il loro gruppo. */
const LENTA = 3;
const DERIVA = 7;
const RINASCITA = 1.8;
const TAGLIA = 'Taglia la Luna';
const FONDO_ORBITA = 0.24 * SCALA;
const lungo = new THREE.Vector3(Math.cos(TAGLIO), Math.sin(TAGLIO), 0);
const normale = new THREE.Vector3(-Math.sin(TAGLIO), Math.cos(TAGLIO), 0);

/** Una vertebra: i suoi vertici, il suo perno, quando si stacca e come vola. */
interface Pezzo {
  /** Da dove a dove stanno i suoi vertici in `Vertebre.vertici`. */
  da: number;
  a: number;
  perno: THREE.Vector3;
  /** Direzione che la porta fuori dall'anello. */
  fuori: { readonly x: number; readonly y: number };
  asse: THREE.Vector3;
  /** Secondi dalla rottura dell'anello al suo distacco. */
  ritardo: number;
  /** Due numeri fissi, 0-1. */
  s1: number;
  s2: number;
  /** Già consumata nell'ultimo disegno: non c'è più niente da spostare. */
  isPersa: boolean;
}

/** Vertebre che si possono staccare una per una. `riposo` si misura dal perno di ciascuna. */
interface Vertebre {
  mesh: THREE.Mesh;
  riposo: Float32Array;
  normali: Float32Array;
  /** I vertici in ordine di pezzo. */
  vertici: Uint32Array;
  pezzi: Pezzo[];
  /** Età disegnata l'ultima volta: se non cambia non si riscrive nulla. */
  disegnata: number;
}

interface Anello {
  gruppo: THREE.Group;
  versioni: Vertebre[];
  /** Secondi dalla rottura, -1 se è intero. */
  eta: number;
  tremito: number;
}

interface Morbido {
  mesh: THREE.Mesh;
  riposo: Float32Array;
  apre: Float32Array;
}

interface Occhio {
  gruppo: THREE.Group;
  dove: { readonly x: number; readonly y: number; readonly r: number };
  /** Mira voluta, mira raggiunta, attesa prima di muoversi. */
  meta: THREE.Vector2;
  mira: THREE.Vector2;
  attesa: number;
  palpebra: number;
  dito: number;
}

function create({ kit, project, interactSfx, emit }: ArtifactContext, pezzi: Pezzi): ArtifactRig {
  const get = (name: string): THREE.BufferGeometry => {
    const geometry = pezzi.get(name);
    if (!geometry) throw new Error(`luna.glb: manca ${name}`);
    return geometry;
  };

  // ---------------------------------------------------------------- corpo, denti e occhi, divisi nelle due metà
  const luna = kit.part('luna', { explode: [0, 0, -0.35], anchor: [-0.62, -0.5, 0.42] });
  const denti = kit.part('denti', { explode: [0, -0.5, 1.5], anchor: [0, -0.62, 0.5] });
  const occhi = kit.part('occhi', { explode: [0, 0.75, 1.3], anchor: [OCCHI[1].x, OCCHI[1].y + 0.12, 0.36] });
  const meta = (part: SolidGroup, lato: Lato): SolidGroup => part.moving(`meta${lato}`);
  const metaLuna = { A: meta(luna, 'A'), B: meta(luna, 'B') };
  const metaDenti = { A: meta(denti, 'A'), B: meta(denti, 'B') };
  const metaOcchi = { A: meta(occhi, 'A'), B: meta(occhi, 'B') };
  /** Le geometrie passano dal kit, che ne tiene solo il minimo: i dati in più si riattaccano alla fine, per nome. */
  const sorgenti = new Map<string, THREE.BufferGeometry>();
  const posa = (group: SolidGroup, name: string, slot: Parameters<SolidGroup['add']>[1], source: THREE.BufferGeometry): void => {
    group.group.name = name;
    group.add(source.clone(), slot);
    sorgenti.set(`${name}:solid`, source);
  };
  for (const lato of LATI) {
    posa(metaLuna[lato].moving('pelle'), `pelle${lato}`, 'tint1', get(`corpo${lato}`));
    posa(metaLuna[lato].moving('sezione'), `sezione${lato}`, 'cream', get(`sezione${lato}`));
    posa(metaDenti[lato].moving('dentatura').onlyIn('world'), `denti${lato}`, 'secondary', get(`denti${lato}`));
  }
  // A china i denti veri sono un groviglio: ne bastano pochi e grossi, su due file che si allontanano.
  const file = LATI.flatMap((lato) =>
    [-1, 1].map((verso) => {
      const fila = metaDenti[lato].moving(`fila${lato}${verso}`).onlyIn('hub');
      for (let y = 0.24; y > -0.72; y -= 0.105) {
        const sfasato = y - (verso > 0 ? 0.05 : 0);
        if ((normale.y * sfasato > 0 ? 'A' : 'B') !== lato) continue;
        fila.add(new THREE.ConeGeometry(0.03, 0.1, 5, 1), 'cream', { at: [verso * 0.045, sfasato * SCALA, 0.46], rot: [0, 0, (verso * Math.PI) / 2] });
      }
      return { gruppo: fila.group, verso };
    }),
  );

  const eyes = OCCHI.map((dove, i) => {
    // L'occhio sinistro sta tutto sopra il taglio, il destro tutto sotto.
    const solid = metaOcchi[i === 0 ? 'A' : 'B'].moving(`occhio${i}`, [dove.x, dove.y, FONDO_ORBITA]);
    const bulbo = bulboOculare(dove.r);
    posa(solid, `occhio${i}`, 'chalk', bulbo);
    return { solid, dove };
  });

  // ---------------------------------------------------------------- i sette anelli
  const esterni = kit.part('esterni', { explode: [-0.62, 0.1, -1.2], explodeRot: [0, 0.55, 0], anchor: [-1.45, 0.72, 0] });
  const interni = kit.part('interni', { explode: [0.75, -0.1, 0.35], explodeRot: [0, -0.5, 0], anchor: [1.12, -0.5, 0] });
  const solidi = Array.from({ length: ANELLI }, (_, k) => {
    const group = (k < 4 ? esterni : interni).moving(`anello${k}`);
    const vero = group.moving(`vertebre${k}`).onlyIn('world');
    posa(vero, `vertebre${k}`, 'steel', get(`anello${k}`));
    const semplice = group.moving(`grani${k}`).onlyIn('hub');
    const grani = graniAnello(k);
    for (const grano of grani) semplice.add(grano, 'cream');
    return { group, vero, semplice, grani: grani.length };
  });

  // ---------------------------------------------------------------- il filo d'argento del taglio
  // Nel mondo lo disegnano la pelle e il cielo.
  const filo = luna.moving('filo').onlyIn('hub');
  filo.add(new THREE.OctahedronGeometry(1, 0), 'glow', { scale: [1.75, 0.012, 0.012], glow: 1 });

  kit.finish();

  // ---------------------------------------------------------------- dati per vertice e copie a riposo
  const solidOf = (group: SolidGroup): THREE.Mesh => group.group.children.find((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.userData.isSolid === true)!;
  const array = (geometry: THREE.BufferGeometry, name: string): Float32Array => geometry.getAttribute(name).array as Float32Array;
  kit.root.traverse((object) => {
    if (object instanceof THREE.Mesh) vesti(object, sorgenti.get(object.name));
  });
  const morbidi: Morbido[] = [];
  for (const lato of LATI) {
    const [pelle, sezione] = metaLuna[lato].group.children.map((g) => g.children[0] as THREE.Mesh);
    for (const mesh of [pelle!, sezione!, metaDenti[lato].group.children[0]!.children[0] as THREE.Mesh]) {
      morbidi.push({ mesh, riposo: array(mesh.geometry, 'position').slice(), apre: array(sorgenti.get(mesh.name)!, 'apre') });
    }
    // Un solo numero per le due pelli: finché la Luna è intera l'inchiostro non svela dove verrà divisa.
    const cel = array(pelle!.geometry, 'aCel');
    const seme = array((metaLuna.A.group.children[0]!.children[0] as THREE.Mesh).geometry, 'aCel')[1]!;
    const dato = array(sorgenti.get(pelle!.name)!, 'dato');
    const posto = array(pelle!.geometry, 'position');
    for (let i = 0; i < cel.length; i += 4) {
      cel[i + 1] = seme;
      if (dato[i + 1]! > 0.1) cel[i] = slotIndex('tint2');
      else if (OCCHI.some((o) => Math.hypot(posto[(i / 4) * 3]! - o.x, posto[(i / 4) * 3 + 1]! - o.y) < o.r * 1.32)) cel[i] = slotIndex('gunmetal');
    }
  }
  const anelli = solidi.map(({ group, vero, semplice, grani }, k): Anello => {
    const mesh = solidOf(vero);
    const perVertice = array(sorgenti.get(mesh.name)!, 'dato');
    const facile = solidOf(semplice);
    const quanti = facile.geometry.getAttribute('position').count / grani;
    const versioni = [
      vertebre(mesh, (v) => Math.round(perVertice[v * 4]! * 255)),
      vertebre(facile, (v) => Math.floor(v / quanti)),
    ];
    const { raggio, inclinazione, asse } = anello(k);
    const presa = new THREE.Mesh(new THREE.TorusGeometry(raggio, 0.06, 5, 40));
    presa.geometry.applyMatrix4(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(Math.cos(asse), Math.sin(asse), 0), inclinazione));
    for (const versione of versioni) afferra(versione.mesh, presa.geometry);
    return { gruppo: group.group, versioni, eta: -1, tremito: 0 };
  });
  const lente = new THREE.SphereGeometry(SCALA, 24, 12).scale(1, 1, 0.42);
  for (const { mesh } of morbidi) if (mesh.name.startsWith('pelle')) afferra(mesh, lente);

  const sguardi: Occhio[] = eyes.map(({ solid, dove }) => ({
    gruppo: solid.group,
    dove,
    meta: new THREE.Vector2(),
    mira: new THREE.Vector2(),
    attesa: 0,
    palpebra: 1,
    dito: -1,
  }));

  // ---------------------------------------------------------------- stato
  const stato: StatoLuna = { rotti: 0, dallaRottura: 99, bocca: 0, dalTaglio: -1, scivolo: 0, occhi: 1, sguardo: 0, mira: new THREE.Vector4(), centro: new THREE.Vector2(), congeda: () => congeda() };
  kit.root.userData.luna = stato;
  /** Puntatore in -1..1 e secondi da quando non si muove. */
  const puntatore = { x: 0, y: 0, fermo: 99 };
  const seguiPuntatore = (event: PointerEvent): void => {
    puntatore.x = (event.clientX / innerWidth) * 2 - 1;
    puntatore.y = 1 - (event.clientY / innerHeight) * 2;
    puntatore.fermo = 0;
  };
  addEventListener('pointermove', seguiPuntatore, { passive: true });

  let fissa = false;
  /** Rintocchi ancora da suonare prima del taglio, quando lo si chiede in anticipo. */
  let inCoda = false;
  let prossimo = 0;
  /** Ottavo rintocco: nessuno ha tagliato, la bocca si spalanca e poi tutto torna. -1 = no. */
  let urlo = -1;
  /** Secondi dall'inizio della ricomposizione, -1 = ferma. */
  let rinasce = -1;
  let boccaScritta = -1;
  let morso = 0;
  let vaga = 0;
  let battito = 4;
  let isRidotto = false;
  let turno = 0;

  const aggiornaComandi = (): void => {
    anelli.forEach(({ gruppo }, k) => {
      gruppo.userData.controlId = k === stato.rotti && rinasce < 0 ? 'rintocco' : undefined;
    });
    const isNuda = stato.rotti === ANELLI && stato.dalTaglio < 0;
    for (const lato of LATI) metaLuna[lato].group.userData.controlId = isNuda ? 'taglio' : undefined;
  };
  aggiornaComandi();
  /** Dopo il taglio lo stesso bottone rimette insieme la Luna, e lo dice. */
  const aggiornaEtichetta = (): void => emit({ type: 'control', id: 'taglio', label: stato.dalTaglio < 0 ? TAGLIA : RICUCI });

  const spezza = (): void => {
    const k = stato.rotti;
    if (k >= ANELLI) return;
    anelli[k]!.eta = 0;
    stato.rotti = k + 1;
    stato.dallaRottura = 0;
    // Più l'anello è vicino al corpo, più lo schiocco è grave.
    emit({ type: 'sfx', id: interactSfx, rate: 1.12 - k * 0.06, gain: 1 });
    emit({ type: 'sfx', id: 'bronze_bell', rate: 0.62, gain: 0.5 });
    emit({ type: 'impact', strength: 0.35 + k * 0.05, partId: k < 4 ? 'esterni' : 'interni' });
    emit({ type: 'spin', yaw: k % 2 === 0 ? 0.5 : -0.5 });
    aggiornaComandi();
  };
  const taglia = (): void => {
    inCoda = false;
    urlo = -1;
    stato.dalTaglio = 0;
    emit({ type: 'sfx', id: 'impact_cut', rate: 0.8, gain: 1 });
    emit({ type: 'impact', strength: 1, partId: 'luna' });
    aggiornaComandi();
    aggiornaEtichetta();
  };
  /** La campana suona solo quando è la persona a rimettere insieme la Luna. */
  const ricomponi = (isMuta = false): void => {
    if (rinasce >= 0 || (stato.rotti === 0 && !inCoda)) return;
    rinasce = 0;
    inCoda = false;
    urlo = -1;
    if (!isMuta) emit({ type: 'sfx', id: 'bronze_bell', rate: 0.5, gain: 0.8 });
  };
  const guarda = (isFissa: boolean): void => {
    if (fissa === isFissa) return;
    fissa = isFissa;
    emit({ type: 'rim', power: fissa ? 1.2 : 0.75 });
  };
  const congeda = (): void => {
    guarda(false);
    ricomponi(true);
  };

  /** Quando si passa a un altro progetto la Luna torna intera subito, senza farsi sentire. */
  const azzera = (): void => {
    inCoda = false;
    urlo = rinasce = stato.dalTaglio = -1;
    stato.rotti = 0;
    stato.dallaRottura = 99;
    for (const ring of anelli) ring.eta = -1;
    aggiornaComandi();
    aggiornaEtichetta();
  };

  // ---------------------------------------------------------------- movimenti
  const muoviOcchi = (dt: number): void => {
    puntatore.fermo += dt;
    const isGuardata = fissa || puntatore.fermo < 5;
    vaga -= dt;
    if (stato.dalTaglio >= 0) {
      // Dopo il taglio niente li guida più: vanno ognuno per conto suo.
      sguardi[0]!.meta.set(-0.38, 0.22);
      sguardi[1]!.meta.set(0.18, -0.34);
    } else if (isGuardata) {
      const x = fissa ? 0 : clamp((puntatore.x - stato.centro.x) * 1.5, -1, 1);
      const y = fissa ? 0 : clamp((puntatore.y - stato.centro.y) * 1.5, -1, 1);
      for (const o of sguardi) o.meta.set(x * 0.62, y * 0.46);
    } else if (vaga <= 0 && !isRidotto) {
      vaga = 2.5 + Math.random() * 5;
      const quale = Math.random() < 0.35 ? 2 : Math.random() < 0.5 ? 0 : 1;
      sguardi.forEach((o, i) => {
        if (quale === 2 || quale === i) o.meta.set((Math.random() - 0.5) * 0.85, (Math.random() - 0.5) * 0.55);
      });
    }
    sguardi.forEach((o, i) => {
      // L'occhio più grande arriva subito, l'altro lo segue in ritardo.
      const lontano = o.mira.distanceTo(o.meta);
      const tau = stato.dalTaglio >= 0 ? 1.4 : lontano > 0.06 ? (i === 0 ? 0.07 : 0.3) : 0.6;
      o.mira.lerp(o.meta, 1 - Math.exp(-dt / tau));
      if (o.dito >= 0) o.dito += dt;
      if (o.dito > 0.95) o.dito = -1;
      const chiusa = o.dito < 0 ? 0 : o.dito < 0.3 ? smooth(0, 0.3, o.dito) : 1 - smooth(0.45, 0.9, o.dito);
      const stretta = 1 - 0.2 * smooth(2.6, 6.5, stato.rotti) + 0.3 * stato.sguardo;
      const spenta = 1 - smooth(TENSIONE + 1.6, TENSIONE + 5.4, stato.dalTaglio - i * 0.5);
      o.palpebra = Math.min(1.12, stretta) * (1 - chiusa) * (0.05 + 0.95 * spenta);
      o.gruppo.scale.y = Math.max(0.04, o.palpebra);
      // Non hanno pupilla: lo sguardo si legge da dove il bulbo si sposta nell'orbita.
      o.gruppo.position.set(o.dove.x + Math.sin(o.mira.x) * o.dove.r * 0.62, o.dove.y + Math.sin(o.mira.y) * o.dove.r * 0.6, FONDO_ORBITA);
      o.gruppo.rotation.set(-o.mira.y * 0.6, o.mira.x * 0.6, 0);
    });
    stato.mira.set(sguardi[0]!.mira.x, sguardi[0]!.mira.y, sguardi[1]!.mira.x, sguardi[1]!.mira.y);
    stato.occhi = 1 - smooth(TENSIONE + 0.6, TENSIONE + 5, stato.dalTaglio);
    battito -= dt;
    if (battito <= 0 && !fissa && !isRidotto && stato.dalTaglio < 0) {
      battito = 6 + Math.random() * 7;
      batti();
    }
  };
  /** Una palpebra scende, poi l'altra. */
  const batti = (): void => {
    sguardi[0]!.dito = 0;
    sguardi[1]!.dito = -0.15;
  };

  const apriBocca = (dt: number, time: number): void => {
    const conto = (stato.rotti / ANELLI) ** 1.5;
    let voluta = 0.1 + 0.46 * conto;
    if (urlo >= 0) voluta = 1;
    if (stato.dalTaglio >= 0) voluta = 0.7 * (1 - 0.6 * stato.scivolo);
    if (morso > 0) {
      morso -= dt;
      voluta = morso > 0.45 ? 0.8 : 0;
    }
    if (isRidotto) stato.bocca = voluta;
    else stato.bocca += (voluta - stato.bocca) * (1 - Math.exp(-dt * (morso > 0 ? 16 : 2.4)));
    const respiro = isRidotto ? 0 : Math.sin(time * 0.9) * 0.012;
    const adesso = clamp(stato.bocca + respiro, 0, 1);
    if (Math.abs(adesso - boccaScritta) < 0.0015) return;
    boccaScritta = adesso;
    for (const { gruppo, verso } of file) gruppo.position.x = verso * adesso * 0.13;
    for (const { mesh, riposo, apre } of morbidi) {
      const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const out = position.array as Float32Array;
      for (let v = 0, m = 0; v < out.length; v += 3, m += 4) {
        out[v] = riposo[v]! + apre[m]! * adesso;
        out[v + 1] = riposo[v + 1]! + apre[m + 1]! * adesso;
        out[v + 2] = riposo[v + 2]! + apre[m + 2]! * adesso;
      }
      position.needsUpdate = true;
    }
  };

  const scivola = (dt: number): void => {
    if (stato.dalTaglio >= 0 && rinasce < 0) stato.dalTaglio += dt;
    const eta = stato.dalTaglio;
    const corsa = eta < 0 ? 0 : isRidotto ? 1 : smooth(0, 1, clamp((eta - TENSIONE) / SCIVOLO, 0, 1) ** 1.35);
    stato.scivolo = corsa;
    // Prima di cedere, un brivido lungo il taglio.
    const brivido = eta > 0.24 && eta < TENSIONE && !isRidotto ? Math.sin(eta * 31) * 0.003 * smooth(0.6, TENSIONE, eta) : 0;
    for (const lato of LATI) {
      const verso = lato === 'A' ? 1 : -1;
      for (const { group } of [metaLuna[lato], metaDenti[lato], metaOcchi[lato]]) {
        group.position.copy(lungo).multiplyScalar(-verso * 0.3 * corsa + verso * brivido).addScaledVector(normale, verso * (0.2 * corsa + 0.004 * smooth(0.1, 0.3, eta)));
        // Le metà si aprono un poco verso chi guarda: si vede dentro.
        group.quaternion.setFromAxisAngle(lungo, -verso * 0.5 * corsa);
      }
    }
    const luce = eta < 0 ? 0 : isRidotto ? 0 : smooth(0, 0.12, eta) * (1 - smooth(TENSIONE - 0.2, TENSIONE + 1.4, eta));
    // Finché la Luna è intera la sezione non deve affacciarsi dalla fessura.
    for (const lato of LATI) metaLuna[lato].group.children[1]!.visible = eta >= 0;
    filo.group.visible = luce > 0.01;
    filo.group.scale.set(smooth(0, 0.12, eta), 0.35 + 1.4 * (1 - smooth(0.1, 0.5, eta)) * luce + 0.4 * luce, 1);
  };
  filo.group.rotation.z = TAGLIO;
  filo.group.position.z = 0.56;
  filo.group.visible = false;

  const ricresci = (dt: number): void => {
    if (rinasce < 0) return;
    rinasce += dt;
    const t = isRidotto ? 1 : clamp(rinasce / RINASCITA, 0, 1);
    if (stato.dalTaglio >= 0) {
      // Il taglio si richiude all'indietro, senza ripassare dalla tensione.
      const indietro = (TENSIONE + SCIVOLO) * (1 - smooth(0, 0.8, t));
      stato.dalTaglio = Math.min(stato.dalTaglio, indietro);
      if (t > 0.8) stato.dalTaglio = -1;
    }
    anelli.forEach((ring, k) => {
      if (ring.eta < 0) return;
      const inizio = ((ANELLI - 1 - k) / ANELLI) * 0.45;
      const quota = clamp((t - inizio) / 0.5, 0, 1);
      ring.eta = Math.min(ring.eta, 2.4 * (1 - quota) ** 2);
      if (quota >= 1) ring.eta = -1;
    });
    stato.rotti = Math.min(stato.rotti, Math.ceil(ANELLI * (1 - t)));
    if (t < 1) return;
    rinasce = -1;
    stato.rotti = 0;
    stato.dalTaglio = -1;
    stato.dallaRottura = 99;
    emit({ type: 'tap', strength: 0.6 });
    aggiornaComandi();
    aggiornaEtichetta();
  };

  const update = ({ dt, time, reducedMotion }: ArtifactFrame): void => {
    isRidotto = reducedMotion;
    turno++;
    stato.dallaRottura += dt;
    const verso = fissa ? 1 : 0;
    stato.sguardo += (verso - stato.sguardo) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 5));
    // Un residuo invisibile terrebbe gli anelli a tremare, e il processore a riscriverli, per minuti.
    if (Math.abs(verso - stato.sguardo) < 0.004) stato.sguardo = verso;
    if (inCoda) {
      prossimo -= dt;
      if (prossimo <= 0) {
        prossimo = 0.42;
        if (stato.rotti < ANELLI) spezza();
        else taglia();
      }
    }
    if (urlo >= 0) {
      urlo += dt;
      if (urlo > 2.2) ricomponi();
    }
    ricresci(dt);
    scivola(dt);
    apriBocca(dt, time);
    muoviOcchi(dt);
    anelli.forEach((ring, k) => {
      if (ring.eta >= 0 && rinasce < 0) ring.eta += dt;
      ring.tremito = Math.max(0, ring.tremito - dt * 1.4);
      if (!reducedMotion) ring.gruppo.rotation.z += dt * (ring.eta >= 0 ? 0.02 : 0.012) * (k % 2 === 0 ? 1 : -1);
      const scossa = ring.eta < 0 ? Math.max(ring.tremito, stato.sguardo * 0.8, k === stato.rotti && stato.rotti > 0 ? 0.35 : 0) : 0;
      // Passato lo scoppio le vertebre vanno alla deriva così piano che basta un fotogramma sì e uno no, metà anelli per volta.
      const isLenta = rinasce < 0 && ring.eta > LENTA && ring.eta < DERIVA;
      if (!isLenta || (turno + k) % 2 === 0) disponi(ring, reducedMotion ? 0 : scossa, time, reducedMotion);
      const caldo = ring.eta < 0 ? 0 : Math.exp(-ring.eta * 1.6);
      for (const { mesh } of ring.versioni) mesh.userData.caldo = caldo;
    });
    // Tutto il volto respira, piano.
    const respiro = reducedMotion ? 0 : Math.sin(time * 0.9);
    for (const { group } of [luna, denti, occhi]) group.scale.set(1 + 0.008 * respiro, 1 + 0.008 * respiro, 1 + 0.04 * respiro);
  };

  return {
    type: project.artifact,
    root: kit.root,
    parts: kit.parts,
    controls: [
      { id: 'rintocco', partId: 'esterni', label: 'Suona un rintocco', kind: 'press' },
      { id: 'taglio', partId: 'luna', label: TAGLIA, kind: 'press' },
      { id: 'sguardo', partId: 'occhi', label: 'Reggi lo sguardo', kind: 'hold' },
    ],
    update,
    onControl(id, phase) {
      if (id === 'sguardo') {
        if (fissa === (phase === 'down')) return;
        guarda(phase === 'down');
        if (fissa) emit({ type: 'sfx', id: 'wind_gust', rate: 0.6, gain: 0.5 });
        else batti();
        return;
      }
      if (phase !== 'down' || rinasce >= 0 || inCoda) return;
      if (id === 'rintocco') {
        if (stato.rotti < ANELLI) spezza();
        else if (urlo < 0) {
          emit({ type: 'sfx', id: 'bronze_bell', rate: 0.5, gain: 0.9 });
          // Tra le due metà non resta niente da spezzare: il rintocco attraversa solo il cielo.
          if (stato.dalTaglio >= 0) emit({ type: 'impact', strength: 0.4, partId: 'luna' });
          else urlo = 0;
        }
      } else if (stato.dalTaglio >= 0) ricomponi();
      else if (stato.rotti === ANELLI) taglia();
      else {
        inCoda = true;
        prossimo = 0;
      }
    },
    onPartClick(partId) {
      emit({ type: 'sfx', id: 'part_tap', rate: 0.7, gain: 0.7 });
      emit({ type: 'tap', strength: 0.5 });
      if (partId === 'denti') morso = 0.9;
      else if (partId === 'esterni' || partId === 'interni') for (const ring of anelli) ring.tremito = 1;
      else batti();
    },
    onLeave() {
      guarda(false);
      azzera();
    },
    dispose() {
      removeEventListener('pointermove', seguiPuntatore);
      lente.dispose();
      kit.dispose();
    },
  };
}

// ------------------------------------------------------------------ geometrie

/** Il bulbo bianco, schiacciato: la calotta che sporge dall'orbita. In `riposo` tiene le sue coordinate, -1..1. */
function bulboOculare(r: number): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, Math.PI * 0.5).rotateX(Math.PI / 2);
  const position = geometry.getAttribute('position');
  const riposo = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    riposo[i * 2] = position.getX(i);
    riposo[i * 2 + 1] = position.getY(i);
  }
  geometry.setAttribute('riposo', new THREE.BufferAttribute(riposo, 2));
  return geometry.scale(r * 0.94, r * 0.94, 0.17 * SCALA);
}

/** Per la china: meno vertebre e più grosse, le spine solo sull'anello esterno. */
function graniAnello(k: number): THREE.BufferGeometry[] {
  const { raggio, inclinazione, asse, spessore } = anello(k);
  const quanti = Math.round(raggio * (k === 0 ? 15 : 12));
  const passo = (Math.PI * 2) / quanti;
  const lungo = raggio * passo;
  const s = spessore * 1.5;
  const inclina = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(Math.cos(asse), Math.sin(asse), 0), inclinazione);
  return Array.from({ length: quanti }, (_, i) => {
    // Un rocchetto: largo alle teste, stretto in mezzo.
    const corpo = softLathe([[0.001, -lungo * 0.46], [s * 1.15, -lungo * 0.44], [s * 1.25, -lungo * 0.3], [s * 0.72, 0], [s * 1.25, lungo * 0.3], [s * 1.15, lungo * 0.44], [0.001, lungo * 0.46]], 9);
    if (k > 0) return corpo.translate(raggio, 0, 0).rotateZ(i * passo).applyMatrix4(inclina);
    const lunga = i % 2 === 0 ? 0.17 : 0.09;
    const spina = new THREE.ConeGeometry(s * 0.72, lunga, 6, 1).rotateZ(-Math.PI / 2).translate(s + lunga * 0.42, 0, 0);
    const grano = mergeGeometries([corpo, spina])!;
    return grano.translate(raggio, 0, 0).rotateZ(i * passo).applyMatrix4(inclina);
  });
}

/** Riattacca alla mesh i dati per vertice che servono al mondo. Tutte li hanno, anche vuoti: il materiale è uno solo. */
function vesti(mesh: THREE.Mesh, source: THREE.BufferGeometry | undefined): void {
  const { count } = mesh.geometry.getAttribute('position');
  const dato = source?.getAttribute('dato')?.array ?? new Float32Array(count * 4);
  const bytes = new Uint8Array(count * 4);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(dato[i]! * 255);
  mesh.geometry.setAttribute('aDato', new THREE.BufferAttribute(bytes, 4, true));
  const riposo = new Float32Array(count * 2);
  const proprio = source?.getAttribute('riposo');
  const position = mesh.geometry.getAttribute('position');
  for (let i = 0; i < count; i++) {
    riposo[i * 2] = proprio ? proprio.getX(i) : position.getX(i) / SCALA;
    riposo[i * 2 + 1] = proprio ? proprio.getY(i) : position.getY(i) / SCALA;
  }
  mesh.geometry.setAttribute('aRiposo', new THREE.BufferAttribute(riposo, 2));
  mesh.userData.caldo = 0;
}

/** Per afferrare un pezzo basta la sua forma semplice: decine di migliaia di triangoli in meno a ogni mossa del puntatore. */
function afferra(mesh: THREE.Mesh, presa: THREE.BufferGeometry): void {
  const proxy = new THREE.Mesh(presa);
  mesh.raycast = (raycaster, intersects) => {
    if (!mesh.visible) return;
    proxy.matrixWorld = mesh.matrixWorld;
    const found: THREE.Intersection[] = [];
    proxy.raycast(raycaster, found);
    for (const hit of found) intersects.push({ ...hit, object: mesh });
  };
}

// ------------------------------------------------------------------ vertebre

/** Due numeri fissi per ogni pezzo, 0-1. */
const seme = (pezzo: number, n: number): number => {
  const x = Math.sin(pezzo * 12.9898 + n * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

function vertebre(mesh: THREE.Mesh, pezzoDi: (vertice: number) => number): Vertebre {
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pezzo = Uint16Array.from({ length: position.count }, (_, v) => pezzoDi(v));
  const vertici = Uint32Array.from(pezzo.keys()).sort((a, b) => pezzo[a]! - pezzo[b]! || a - b);
  const riposo = (position.array as Float32Array).slice();
  const pezzi: Pezzo[] = [];
  for (let da = 0; da < vertici.length; ) {
    const p = pezzo[vertici[da]!]!;
    const perno = new THREE.Vector3();
    let a = da;
    for (; a < vertici.length && pezzo[vertici[a]!] === p; a++) perno.add(punto.fromArray(riposo, vertici[a]! * 3));
    perno.divideScalar(a - da);
    for (let i = da; i < a; i++) punto.fromArray(riposo, vertici[i]! * 3).sub(perno).toArray(riposo, vertici[i]! * 3);
    const r = Math.hypot(perno.x, perno.y) || 1;
    const [s1, s2] = [seme(p, 1), seme(p, 2)];
    pezzi.push({
      da,
      a,
      perno,
      fuori: { x: perno.x / r, y: perno.y / r },
      asse: new THREE.Vector3(s1 - 0.5, s2 - 0.5, 0.35).normalize(),
      // Il distacco parte da un punto e fa il giro dai due lati.
      ritardo: (Math.acos(clamp((perno.x * 0.7 + perno.y * 0.714) / r, -1, 1)) / Math.PI) * 0.55,
      s1,
      s2,
      isPersa: false,
    });
    da = a;
  }
  return { mesh, riposo, normali: (mesh.geometry.getAttribute('normal').array as Float32Array).slice(), vertici, pezzi, disegnata: -1 };
}

const punto = new THREE.Vector3();
const giro = new THREE.Matrix4();

/**
 * Le vertebre sono pezzi rigidi. Alla rottura il distacco corre lungo l'anello, ognuna parte verso fuori girando su sé
 * stessa; tre su dieci restano alla deriva, le altre si consumano. Con `eta` che torna a zero si ricompone tutto.
 */
function disponi(ring: Anello, scossa: number, time: number, isFermo: boolean): void {
  const eta = ring.eta < 0 ? -1 : isFermo ? DERIVA : Math.min(DERIVA, ring.eta);
  for (const versione of ring.versioni) {
    const { mesh, riposo, normali, vertici, pezzi } = versione;
    if (!mesh.visible || (eta === versione.disegnata && scossa === 0)) continue;
    versione.disegnata = scossa > 0 ? Number.NaN : eta;
    const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const P = position.array as Float32Array;
    const N = normal.array as Float32Array;
    for (const pezzo of pezzi) {
      const { perno, fuori, s1, s2 } = pezzo;
      const a = eta < 0 ? 0 : Math.max(0, eta - pezzo.ritardo);
      const resta = s2 < 0.3;
      const k = 1 - (resta ? 0.25 * smooth(2, 6, a) : smooth(1.6, 5.5, a + s1 * 0.8));
      if (k <= 0 && pezzo.isPersa) continue;
      pezzo.isPersa = k <= 0;
      const scoppio = 1 - Math.exp(-a * 1.5);
      const via = scoppio * (0.1 + 0.3 * s1) + a * 0.012;
      const vortice = (s2 - 0.5) * 0.45 * scoppio;
      const nx = perno.x + fuori.x * via;
      const ny = perno.y + fuori.y * via;
      const c = Math.cos(vortice);
      const s = Math.sin(vortice);
      const t = scossa * 0.012;
      const tx = nx * c - ny * s + Math.sin(time * 7.1 + s1 * 40) * t;
      const ty = nx * s + ny * c + Math.sin(time * 6.3 + s2 * 50) * t;
      const tz = perno.z + (s1 - 0.5) * 0.7 * scoppio + Math.sin(time * 5.6 + s1 * 17) * t;
      const e = giro.makeRotationAxis(pezzo.asse, scoppio * (1.6 + 4 * s2) + a * 0.1 * (s1 - 0.3)).elements;
      const [xx, xy, xz] = [e[0]! * k, e[1]! * k, e[2]! * k];
      const [yx, yy, yz] = [e[4]! * k, e[5]! * k, e[6]! * k];
      const [zx, zy, zz] = [e[8]! * k, e[9]! * k, e[10]! * k];
      // Decine di migliaia di vertici a ogni fotogramma: qui i conti sono scritti per esteso.
      for (let v = pezzo.da; v < pezzo.a; v++) {
        const i = vertici[v]! * 3;
        const x = riposo[i]!;
        const y = riposo[i + 1]!;
        const z = riposo[i + 2]!;
        P[i] = xx * x + yx * y + zx * z + tx;
        P[i + 1] = xy * x + yy * y + zy * z + ty;
        P[i + 2] = xz * x + yz * y + zz * z + tz;
        const l = normali[i]!;
        const m = normali[i + 1]!;
        const n = normali[i + 2]!;
        N[i] = xx * l + yx * m + zx * n;
        N[i + 1] = xy * l + yy * m + zy * n;
        N[i + 2] = xz * l + yz * m + zz * n;
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }
}
