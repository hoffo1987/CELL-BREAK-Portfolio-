import * as THREE from 'three/webgpu';
import { CADE, type Notte, quotaCaduta, VERBI } from '../../worlds/motivo/notte';
import { angolo, caricaPezzi, PASSI, perColore, type Pezzi, type Pezzo, piega, RAGGIO, stretto } from '../../worlds/motivo/pezzi';
import { clamp, Spring, SPRINGS } from '../physics';
import type { SlotName } from '../palette';
import { cylinder, hardLathe, type SolidGroup, softLathe, torus } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * MOTIVO: la corona che conta i passi, la pietra con la stanza, la figura senza volto, le quattro maschere e la luna.
 * Forme e misure sono quelle del gioco. Qui stanno i gesti: lo scambio, il passo, la caduta, la manovella.
 */

type V3 = readonly [number, number, number];
type Tavola = readonly (readonly [string, SlotName])[];

const { sin, cos, PI, min, max, pow, exp } = Math;

/** La corona del gioco si guarda dall'alto. Nella base la camera è bassa: la si inclina, altrimenti sarebbe una riga. */
const POSA = {
  hub: { y: -0.8, corona: 0.42, pietra: 0.2, figura: 0.04, schiaccia: 0.62, statura: 1.22, volta: 0.05 },
  mondo: { y: -0.62, corona: 0, pietra: 0, figura: 0, schiaccia: 1, statura: 1.12, volta: -0.52 },
} as const;
/** Quanto la faccia della pietra sta sopra la corona. */
const GRADINO = 0.2;
/** Le maschere si portano a questa scala, sul volto e sui loro ferri. */
const INDOSSATA = 0.9;
/** Dove aspettano, in angoli della corona: davanti a sinistra e a destra, poi dietro. */
const FERRI = [PI - PI / 8, PI / 8, -PI + PI / 8, -PI / 8] as const;
const ALTO_FERRO = 0.5;
/** Lo scambio nel gioco dura un terzo di secondo: qui è il gesto centrale, e lo si lascia vedere. */
const VOLO = 0.62;
/** La maschera "restare" che va dal tuo volto alla luna, all'ultimo passo. */
const DONO = 1.15;
/** La prima attesa supera la pressione simulata di chi usa solo il clic (0,6 s): un clic è un passo solo. */
const RAFFICA = { prima: 0.75, poi: 0.36 };

const FIGURA: Tavola = [
  ['#596386', 'accent'],
  ['#4a4f6e', 'accent'],
  ['#45415a', 'accent'],
  ['#2b3258', 'accent'],
  ['#2e283e', 'rubber'],
  ['#100808', 'rubber'],
  ['#482c23', 'board'],
  ['#606060', 'copper'],
  ['#787878', 'copper'],
  ['#7f7c86', 'chalk'],
  ['#988f97', 'chalk'],
  ['#887f8c', 'chalk'],
  ['#785e39', 'copper'],
];
const LEGNI = (fascia: SlotName): Tavola => [
  ['#96635f', fascia],
  ['#c69540', 'copper'],
  ['#8a7857', 'cream'],
  ['#dbccad', 'cream'],
  ['#130d0d', 'rubber'],
  ['#aa5c37', 'board'],
  ['#735a36', 'copper'],
];
const MASCHERE: readonly Tavola[] = [
  [['#783f23', 'secondary'], ['#985525', 'secondary'], ['#5d3c23', 'board'], ['#534c4b', 'rubber']],
  [['#3b7868', 'tint1'], ['#8a6d4a', 'board'], ['#afa084', 'cream']],
  [['#5964a5', 'tint2'], ['#634831', 'board'], ['#e8b963', 'copper'], ['#f2f6fa', 'chalk']],
  [['#a84764', 'tint3'], ['#b18d7c', 'tint3'], ['#7b4d32', 'board'], ['#2e0e1e', 'rubber'], ['#c79c6d', 'copper']],
];
const PIETRA: Tavola = [
  ['#414d56', 'gunmetal'],
  ['#64605a', 'steel'],
  ['#322d26', 'board'],
  ['#5b3629', 'board'],
  ['#202629', 'rubber'],
  ['#7586a3', 'steel'],
];

export async function load(): Promise<ArtifactFactory> {
  const [figura, corona, maschere, pietra, luna] = await Promise.all(['figura.glb', 'corona.glb', 'maschere.glb', 'pietra.glb', 'luna.glb'].map(caricaPezzi));
  return (context) => createMotivo(context, { figura: figura!, corona: corona!, maschere: maschere!, pietra: pietra!, luna: luna! });
}

const prendi = (pezzi: Pezzi, nome: string): Pezzo => {
  const pezzo = pezzi.get(nome);
  if (!pezzo) throw new Error(`motivo: manca il pezzo ${nome}`);
  return pezzo;
};

function createMotivo({ kit, interactSfx, emit }: ArtifactContext, pezzi: Record<'figura' | 'corona' | 'maschere' | 'pietra' | 'luna', Pezzi>): ArtifactRig {
  const nodi = new Map<string, THREE.Object3D>();
  /** Un gruppo che si muove: il mondo lo ritrova per nome. */
  const nodo = (padre: SolidGroup, nome: string, at: V3 = [0, 0, 0]): SolidGroup => {
    const gruppo = padre.moving(nome, at).onlyIn('hub');
    nodi.set(nome, gruppo.group);
    return gruppo;
  };
  const vesti = (gruppo: SolidGroup, pezzo: Pezzo, tavola: Tavola, minimo = 14, geometry = pezzo.geometry): SolidGroup => {
    for (const [slot, solido] of perColore({ ...pezzo, geometry }, tavola, minimo)) gruppo.add(solido, slot);
    return gruppo;
  };
  const perno = (pezzo: Pezzo): V3 => {
    const e = pezzo.perno.elements;
    return [e[12], e[13], e[14]];
  };

  // ---------------------------------------------------------------- luna
  const parteLuna = kit.part('luna', { at: [0, 0, 0], explode: [0, 0.5, -0.5], anchor: [-0.7, 1.3, -0.2] });
  const luna = nodo(parteLuna, 'luna').asControl('luna');
  luna.add(prendi(pezzi.luna, 'luna_pelle').geometry.clone(), 'cream');
  for (const [slot, denti] of perColore(prendi(pezzi.luna, 'luna_denti'), [['#150e14', 'rubber'], ['#857b6d', 'chalk']])) luna.add(denti, slot);
  /** Nel mondo la luna è un'altra mesh, molto più grande: questa sfera serve solo a sentire il dito. */
  luna.moving('presa').onlyIn('world').add(new THREE.SphereGeometry(1, 20, 14), 'cream');
  const occhi = (['sx', 'dx'] as const).map((lato) => {
    const globo = prendi(pezzi.luna, `luna_occhio_${lato}`);
    const orbita = nodo(luna, `orbita-${lato}`);
    globo.perno.decompose(orbita.group.position, orbita.group.quaternion, orbita.group.scale);
    const occhio = nodo(orbita, `occhio-${lato}`);
    occhio.add(globo.geometry.clone(), 'chalk');
    // L'iride è dipinta sul bulbo: a china serve una calotta vera, un filo più in fuori.
    const calotta = (raggio: number, apertura: number): THREE.BufferGeometry => new THREE.SphereGeometry(raggio, 28, 5, 0, PI * 2, 0, apertura).rotateX(PI / 2);
    occhio.add(calotta(0.1645, 0.47), 'gunmetal').add(calotta(0.1665, 0.2), 'rubber');
    const palpebre = (['aperta', 'chiusa'] as const).map((come) => {
      const gruppo = luna.moving(`palpebre-${lato}-${come}`).onlyIn('hub');
      for (const dove of ['sopra', 'sotto']) {
        const palpebra = prendi(pezzi.luna, `luna_palpebra_${lato}_${dove}`);
        const forma = palpebra.geometry.clone();
        if (come === 'chiusa') {
          const p = forma.getAttribute('position');
          const chiave = forma.morphAttributes.position![0]!;
          for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + chiave.getX(i), p.getY(i) + chiave.getY(i), p.getZ(i) + chiave.getZ(i));
        }
        forma.morphAttributes = {};
        gruppo.add(forma.applyMatrix4(palpebra.perno), 'cream');
      }
      return gruppo.group;
    });
    return { occhio: occhio.group, aperta: palpebre[0]!, chiusa: palpebre[1]! };
  });

  // ---------------------------------------------------------------- corona
  const parteCorona = kit.part('corona', { at: [0, 0, 0], explode: [0, 0, 0], anchor: [0, 0, 0] });
  const corona = parteCorona.moving('posa-corona');
  const doghe = (['doga_a', 'doga_b'] as const).map((nome) => piega(prendi(pezzi.corona, nome).geometry));
  const dente = piega(prendi(pezzi.corona, 'ruota_settore').geometry);
  const ruota = nodo(corona, 'ruota');
  for (let i = 0; i < PASSI; i++) {
    const giro = -(angolo(i) + PI / PASSI);
    const doga = nodo(corona, `doga-${i}`);
    doga.group.rotation.y = giro;
    vesti(doga, prendi(pezzi.corona, i % 2 ? 'doga_b' : 'doga_a'), LEGNI(i % 2 ? 'cream' : 'board'), 40, doghe[i % 2]!);
    ruota.add(dente.clone(), 'copper', { rot: [0, giro, 0] });
  }
  const pignoni = [
    { nome: 'pignone_grande', a: PI * 0.84, rapporto: 4.31 },
    { nome: 'pignone_piccolo', a: PI * 1.3, rapporto: 6.22 },
  ].map(({ nome, a, rapporto }) => {
    const pezzo = prendi(pezzi.corona, nome);
    const e = pezzo.perno.elements;
    const r = stretto(Math.hypot(e[12], e[14]));
    const pignone = nodo(corona, nome, [cos(a) * r, -0.05, sin(a) * r]);
    vesti(pignone, pezzo, [['#987233', 'copper'], ['#967a4e', 'copper']], 30);
    return { gruppo: pignone.group, rapporto };
  });
  const staffa = nodo(corona, 'staffa', [pignoni[0]!.gruppo.position.x, -0.05, pignoni[0]!.gruppo.position.z]);
  vesti(staffa, prendi(pezzi.corona, 'staffa_grande'), [['#c39647', 'copper']], 100);
  const lancetta = nodo(corona, 'lancetta');
  vesti(lancetta, prendi(pezzi.corona, 'lancetta'), LEGNI('cream'), 40, piega(prendi(pezzi.corona, 'lancetta').geometry));

  // Le candele sono alte ognuna come nel gioco: si sono consumate una alla volta.
  const ALTE = [0.4, 0.49, 0.36, 0.42, 0.33, 0.46, 0.38, 0.44];
  const cera = prendi(pezzi.corona, 'candela');
  const raggioCandela = stretto(3.9526);
  const candele = ALTE.map((alta, i) => {
    const a = angolo(i);
    const candela = nodo(corona, `candela-${i}`, [cos(a) * raggioCandela, 0.066, sin(a) * raggioCandela]);
    const allunga = (alta - 0.07) / (0.398 - 0.07);
    candela.group.scale.set(1.25, allunga, 1.25);
    candela.add(cera.geometry.clone(), 'cream');
    const fiamma = nodo(corona, `fiamma-${i}`, [cos(a) * raggioCandela, 0.07 + 0.33 * allunga, sin(a) * raggioCandela]);
    fiamma.add(softLathe([[0, 0], [0.05, 0.04], [0.062, 0.09], [0.035, 0.17], [0, 0.27]], 12), 'secondary', { glow: 1 });
    return { candela: candela.group, fiamma: fiamma.group };
  });
  FERRI.forEach((a, i) => {
    const ferro = nodo(corona, `ferro-${i}`, [cos(a) * RAGGIO, 0, sin(a) * RAGGIO]);
    ferro.add(cylinder(0.022, 0.03, ALTO_FERRO, 8, 0), 'copper', { at: [0, ALTO_FERRO / 2, -0.05] }).add(torus(0.07, 0.016, PI * 2, 18), 'copper', { at: [0, ALTO_FERRO + 0.05, -0.05] });
  });

  // Nel mondo i solidi a china sono spenti e il dito li attraversa: ogni pezzo ha una forma semplice che lo sente.
  const presaCorona = corona.moving('presa-corona').onlyIn('world');
  presaCorona.add(hardLathe([[RAGGIO - 0.3, -0.12], [RAGGIO + 0.24, -0.42], [RAGGIO + 0.24, 0.07], [RAGGIO - 0.3, 0.07], [RAGGIO - 0.3, -0.12]], 40), 'copper');
  for (const { candela } of candele) presaCorona.add(new THREE.CylinderGeometry(0.09, 0.1, 0.6, 8), 'cream', { at: [candela.position.x, 0.3, candela.position.z] });

  // ---------------------------------------------------------------- manovella
  const manico = prendi(pezzi.corona, 'manovella');
  const braccio = Math.atan2(manico.perno.elements[14], manico.perno.elements[12]);
  const lontana = stretto(Math.hypot(manico.perno.elements[12], manico.perno.elements[14]));
  const doveManovella: V3 = [cos(braccio) * lontana, 0, sin(braccio) * lontana];
  const parteManovella = kit.part('manovella', { at: [0, 0, 0], explode: [0.95, -0.12, 0.35], anchor: [doveManovella[0] + 0.2, -0.95, doveManovella[2]] });
  const posaManovella = parteManovella.moving('posa-manovella').asControl('manovella');
  vesti(nodo(posaManovella, 'manovella_perno', doveManovella), prendi(pezzi.corona, 'manovella_perno'), LEGNI('copper'), 20);
  const manovella = nodo(posaManovella, 'manovella', doveManovella);
  vesti(manovella, manico, LEGNI('copper'), 20);
  // Il pomo è piccolo: il dito può sbagliare di un po'.
  posaManovella.moving('presa-manovella').onlyIn('world').add(new THREE.SphereGeometry(0.3, 10, 8), 'copper', { at: [doveManovella[0] + 0.12, 0.1, doveManovella[2] + 0.05] });

  // ---------------------------------------------------------------- pietra
  const partePietra = kit.part('pietra', { at: [0, 0, 0], explode: [0, -0.98, 0.25], anchor: [-0.42, -1.15, 0.4] });
  const pietra = nodo(partePietra, 'pietra');
  vesti(pietra, prendi(pezzi.pietra, 'pietra_stanza'), PIETRA, 60);
  pietra.add(prendi(pezzi.pietra, 'pietra_stanza_sopra').geometry.clone(), 'steel');
  // La stanza accesa: a china basta una lastra calda in fondo.
  pietra.add(new THREE.BoxGeometry(0.7, 0.66, 0.02), 'secondary', { at: [0, -0.6, 0.3], glow: 0.7 });
  pietra.moving('presa-pietra').onlyIn('world').add(new THREE.BoxGeometry(1, 1.2, 1), 'steel', { at: [0, -0.6, 0] });

  // ---------------------------------------------------------------- figura
  const parteFigura = kit.part('figura', { at: [0, 0, 0], explode: [0, 0.16, 0.35], anchor: [0.34, -0.3, 0.2] });
  const figura = nodo(parteFigura, 'figura').asControl('maschera');
  const arto = (nome: string): THREE.Group => {
    const pezzo = prendi(pezzi.figura, `figura_${nome}`);
    return vesti(nodo(figura, nome, perno(pezzo)), pezzo, FIGURA, 24).group;
  };
  arto('corpo');
  const testa = arto('testa');
  const braccia = [arto('braccio_dx'), arto('braccio_sx')] as const;
  const gambe = [arto('gamba_dx'), arto('gamba_sx')] as const;
  figura.moving('presa-figura').onlyIn('world').add(new THREE.CapsuleGeometry(0.23, 0.5, 4, 10), 'accent', { at: [0, 0.46, 0] });
  /** Dove si posa una maschera: segue la testa. */
  const viso = new THREE.Object3D();
  viso.position.set(0.0031 - testa.position.x, 0.6124 - testa.position.y, 0.178 - testa.position.z);
  viso.quaternion.set(-0.05, -0.0008, -0.0016, 0.9987);
  testa.add(viso);
  nodi.set('viso', viso);

  // ---------------------------------------------------------------- maschere
  const parteMaschere = kit.part('maschere', { at: [0, 0, 0], explode: [0, 0.3, 1.05], anchor: [0, 0, 0] });
  const maschere = VERBI.map((verbo, i) => {
    const gruppo = nodo(parteMaschere, verbo);
    vesti(gruppo, prendi(pezzi.maschere, verbo), MASCHERE[i]!, 16);
    gruppo.moving('presa').onlyIn('world').add(new THREE.SphereGeometry(0.3, 10, 8), 'cream');
    return gruppo.group;
  });

  const parts = kit.finish();
  const parte = (id: string) => parts.find((p) => p.id === id)!;
  const [pLuna, pCorona, pManovella, pPietra, pFigura, pMaschere] = [parte('luna'), parte('corona'), parte('manovella'), parte('pietra'), parte('figura'), parte('maschere')];

  // ---------------------------------------------------------------- stato
  const notte: Notte = {
    volto: 0,
    prima: 0,
    volo: 1,
    posato: 9,
    dono: 0,
    verbi: new Float32Array(4),
    passi: 0,
    vicina: 0,
    caduta: Infinity,
    alba: 0,
    tempo: 0,
    fiamme: new Float32Array(PASSI).fill(1),
    sguardo: { x: 0, y: 0 },
    palpebre: 0,
    inMondo: false,
    palco: null,
    nodi,
    entra,
    esci,
  };
  kit.root.userData.notte = notte;

  const giro = new Spring({ stiffness: 210, damping: 13 });
  const leva = new Spring({ stiffness: 120, damping: 14 });
  const urto = new Spring({ stiffness: 160, damping: 12 });
  const schiaccia = new Spring({ stiffness: 260, damping: 15 });
  const pende = new Spring({ stiffness: 88, damping: 11 });
  const capo = new Spring({ stiffness: 88, damping: 9 });
  const accenna = new Spring(SPRINGS.eject);
  const scosse = FERRI.map(() => new Spring({ stiffness: 95, damping: 5.5 }));
  let isFermo = false;
  let premuta = false;
  let ripete = 0;
  let finita = false;
  let hasUrtato = false;
  let battito = 2.4;
  /** Il volto chiesto mentre un altro è ancora in volo; 0 = nessuno. */
  let coda = 0;
  /** Da dove parte, o dove torna, la maschera della luna. */
  let donata = false;

  // ---------------------------------------------------------------- gesti
  function scambia(quale: number): void {
    // Quella maschera adesso è della luna.
    if (quale === 3 && notte.dono > 0) return;
    if (notte.volo < 1) {
      // Chi ha fretta non va ignorato: il gesto dopo parte appena questo si posa.
      coda = quale;
      return;
    }
    if (quale === notte.volto || donata) return;
    notte.prima = notte.volto;
    notte.volto = quale;
    notte.volo = isFermo ? 1 : 0;
    notte.posato = isFermo ? 9 : 0;
    emit({ type: 'sfx', id: interactSfx, rate: [1, 1.04, 1.1, 0.9, 1][quale]! });
    if (isFermo) return;
    // Il vecchio volto si stacca: la testa va indietro con lui.
    capo.kick(-1.6);
    schiaccia.kick(-0.9);
  }

  /** L'arrivo ha una firma per verbo: uno si gonfia, uno quasi parte, uno si siede, uno butta la testa indietro. */
  function firma(): void {
    notte.posato = 0;
    emit({ type: 'tap', strength: 0.5 });
    if (notte.volto === 1) schiaccia.kick(3.4);
    else if (notte.volto === 2) pende.kick(3.6);
    else if (notte.volto === 3) schiaccia.kick(-4.6);
    else capo.kick(-5.5);
  }

  function passo(): void {
    if (notte.caduta < Infinity || donata) return;
    if (finita) {
      ricomincia();
      premuta = false;
      emit({ type: 'sfx', id: 'explode_close' });
      return;
    }
    notte.passi++;
    giro.target -= (PI * 2) / PASSI;
    accenna.kick(2.2);
    emit({ type: 'sfx', id: 'crown_tick', rate: 1.12 - notte.passi * 0.045 });
    if (notte.passi < PASSI) {
      emit({ type: 'tap', strength: 0.25 + notte.passi * 0.05 });
      return;
    }
    premuta = false;
    if (notte.volto === 3) {
      // All'ultimo passo "restare" va alla luna: è così che finisce il gioco. Appena lo porta lei, si ferma.
      finita = donata = true;
      coda = 0;
      notte.volo = 1;
      emit({ type: 'sfx', id: interactSfx, rate: 0.8 });
      return;
    }
    notte.caduta = 0;
    hasUrtato = false;
  }

  function indietro(): void {
    if (notte.caduta < Infinity || donata) return;
    leva.target += PI * 2;
    if (notte.passi === 0) {
      accenna.kick(1.4);
      emit({ type: 'sfx', id: 'dial_click', rate: 0.8 });
      return;
    }
    if (finita) {
      finita = false;
      emit({ type: 'control', id: 'luna', label: 'Un passo della luna' });
    }
    notte.passi--;
    giro.target += (PI * 2) / PASSI;
    emit({ type: 'sfx', id: 'crown_tick', rate: 1.35 });
    emit({ type: 'tap', strength: 0.3 });
  }

  /** I luoghi tornano com'erano, il volto resta dov'è. */
  function ricomincia(): void {
    notte.passi = 0;
    giro.target = 0;
    leva.target = 0;
    if (finita) emit({ type: 'control', id: 'luna', label: 'Un passo della luna' });
    finita = false;
  }

  /** Una notte da capo, senza che si veda girare niente. Il volto resta quello che si porta. */
  function daCapo(): void {
    if (donata) notte.volto = 0;
    ricomincia();
    giro.snap(0);
    leva.snap(0);
    premuta = donata = false;
    coda = notte.prima = notte.dono = notte.vicina = notte.alba = 0;
    notte.volo = 1;
    notte.caduta = Infinity;
    notte.fiamme.fill(1);
  }

  /** Chi entra comincia una notte: i comandi toccati mentre il mondo arrivava non contano. */
  function entra(): void {
    notte.inMondo = true;
    daCapo();
  }

  function esci(): void {
    notte.inMondo = false;
    daCapo();
  }

  // ---------------------------------------------------------------- pose
  const m = new THREE.Matrix4();
  const m2 = new THREE.Matrix4();
  const uno = new THREE.Vector3(1, 1, 1);
  const euler = new THREE.Euler();
  const diFronte = new THREE.Quaternion();
  const giraPolso = new THREE.Quaternion();
  const asseZ = new THREE.Vector3(0, 0, 1);
  const posa = () => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), s: 1 });
  const sulViso = posa();
  const sulFerro = FERRI.map(posa);
  const sullaLuna = posa();

  function misuraPose(): void {
    const { y, corona: inclina, statura } = notte.inMondo ? POSA.mondo : POSA.hub;
    const c = cos(inclina);
    const s = sin(inclina);
    const h = ALTO_FERRO + 0.02;
    for (let i = 0; i < 4; i++) {
      const x = cos(FERRI[i]!) * RAGGIO;
      const z = sin(FERRI[i]!) * RAGGIO;
      const oscilla = scosse[i]!.value;
      const { p, q } = sulFerro[i]!;
      p.set(x, y + h * c - z * s, h * s + z * c + 0.02);
      // Quasi di fronte, ognuna appena voltata verso il centro: ascoltano chi sta in mezzo.
      q.setFromEuler(euler.set(oscilla * 0.5 - 0.04, x > 0 ? -0.24 : 0.24, oscilla + (i % 2 ? -0.05 : 0.06)));
      sulFerro[i]!.s = INDOSSATA * 0.95;
    }
    parteFigura.group.updateWorldMatrix(true, true);
    m2.copy(parteFigura.group.matrixWorld).invert();
    m.multiplyMatrices(m2, viso.matrixWorld).decompose(sulViso.p, sulViso.q, uno);
    sulViso.s = INDOSSATA * statura;
    if (notte.dono === 0) return;
    // In mezzo alla fronte, dove passa la crepa. Lì sparisce: la luna la tiene per sé.
    m2.copy(parteMaschere.group.matrixWorld).invert();
    sullaLuna.p.set(0, 0.22, 0.98).applyMatrix4(luna.group.matrixWorld).applyMatrix4(m2);
    sullaLuna.s = 0.001;
  }

  /** Sale dritta, passa sopra la testa voltata verso chi guarda, scende al suo posto. */
  function vola(gruppo: THREE.Object3D, da: ReturnType<typeof posa>, a: ReturnType<typeof posa>, t: number, lato: number): void {
    const e = t * t * (3 - 2 * t);
    const arco = sin(PI * t);
    gruppo.position.lerpVectors(da.p, a.p, e);
    gruppo.position.y += arco * 0.42 + sin(PI * min(1, t * 1.6)) * 0.16;
    gruppo.position.z += arco * 0.72;
    gruppo.position.x += arco * 0.16 * lato;
    gruppo.quaternion.slerpQuaternions(da.q, a.q, e).slerp(diFronte, min(1, arco * 1.25) * 0.9).multiply(giraPolso.setFromAxisAngle(asseZ, sin(PI * 2 * t) * 0.3 * lato));
    gruppo.scale.setScalar(da.s + (a.s - da.s) * e + pow(arco, 1.4) * 0.38);
  }

  function update({ dt, time, reducedMotion }: ArtifactFrame): void {
    isFermo = reducedMotion;
    ora = time;
    if (!reducedMotion) notte.tempo += dt;
    const t = notte.tempo;
    const { inMondo } = notte;
    const P = inMondo ? POSA.mondo : POSA.hub;

    if (premuta && (ripete -= dt) <= 0) {
      ripete += RAFFICA.poi;
      passo();
    }

    // ------------------------------------------------ scambio
    if (notte.volo < 1) {
      notte.volo = min(1, notte.volo + dt / VOLO);
      if (notte.volo === 1) firma();
    } else {
      notte.posato += dt;
      if (coda && notte.posato > 0.12) {
        const quale = coda;
        coda = 0;
        scambia(quale);
      }
    }
    notte.dono = finita ? min(1, notte.dono + (reducedMotion ? 1 : dt / DONO)) : reducedMotion ? 0 : max(0, notte.dono - dt / VOLO);
    if (donata && notte.dono === 1) {
      donata = false;
      notte.volto = 0;
      notte.posato = 9;
      emit({ type: 'sfx', id: 'bronze_bell', gain: 0.6, rate: 0.75 });
      emit({ type: 'control', id: 'luna', label: "Un'altra notte" });
    }
    for (let i = 0; i < 4; i++) {
      const voluto = notte.volto === i + 1 && notte.volo > 0.82 ? 1 : notte.volo < 0.3 && notte.prima === i + 1 ? 1 : 0;
      notte.verbi[i]! += (voluto - notte.verbi[i]!) * (reducedMotion ? 1 : 1 - exp(-dt * 4.2));
    }
    const arde = notte.verbi[0]!;
    const va = notte.verbi[1]!;
    const resta = notte.verbi[2]!;
    const chiama = notte.verbi[3]!;

    // ------------------------------------------------ luna
    let f = 0;
    if (notte.caduta < Infinity) {
      notte.caduta += dt;
      f = reducedMotion ? 0 : quotaCaduta(notte.caduta);
      if (!hasUrtato && notte.caduta >= CADE.urto) {
        hasUrtato = true;
        emit({ type: 'sfx', id: 'moon_fall' });
        emit({ type: 'impact', strength: reducedMotion ? 0.3 : 1, partId: 'corona' });
        if (!reducedMotion) urto.kick(-5);
      }
      if (notte.caduta >= 1.02 && notte.passi > 0) ricomincia();
      if (notte.caduta >= CADE.fine) notte.caduta = Infinity;
    }
    notte.vicina += (notte.passi / PASSI - notte.vicina) * (reducedMotion || (notte.caduta > 1 && notte.caduta < Infinity) ? 1 : 1 - exp(-dt * 2.6));
    notte.alba += ((finita && !donata ? 1 : 0) - notte.alba) * (reducedMotion ? 1 : 1 - exp(-dt * 1.1));
    const cenno = accenna.step(dt);
    if (!inMondo) {
      const k = pow(notte.vicina, 1.25);
      luna.group.position.set(-0.62, 0.92 - k * 0.26 - f * 0.55 + sin(t * 0.5) * 0.02 - cenno * 0.05, -1.3 + k * 0.25 + f * 0.8);
      luna.group.rotation.set(0.06 + f * 0.1, 0.12, 0.05 + sin(t * 0.23) * 0.03 + cenno * 0.03);
      luna.group.scale.setScalar(1.08 + k * 0.06);
      notte.sguardo.x = sin(t * 0.37) * 0.2 + sin(t * 0.83) * 0.08;
      notte.sguardo.y = 0.16 + k * 0.1;
    }
    // Battito: chiude in fretta, riapre piano. A intervalli diversi, come chiunque.
    battito -= dt;
    if (battito < -0.52) battito = 2.2 + 8 * pow(Math.abs(sin(t * 91.7)), 2.6);
    const giu = battito < 0 && !reducedMotion ? (-battito < 0.17 ? pow(-battito / 0.17, 1.7) : -battito < 0.24 ? 1 : 1 - (-battito - 0.24) / 0.28) : 0;
    // Assonnata finché è lontana; quando ha paura spalanca gli occhi; alla fine si riposa.
    const assonnata = inMondo ? 0.24 * (1 - clamp(notte.vicina * 1.6 - 0.5, 0, 1)) : 0;
    notte.palpebre = max(clamp(giu, 0, 1), assonnata, notte.alba * 0.46);
    for (const { occhio, aperta, chiusa } of occhi) {
      occhio.rotation.set(notte.sguardo.y, notte.sguardo.x, 0);
      aperta.visible = notte.palpebre < 0.6;
      chiusa.visible = !aperta.visible;
    }

    // ------------------------------------------------ corona
    const scossa = urto.step(dt);
    const gira = giro.step(dt);
    corona.group.position.y = P.y + scossa * 0.35;
    // Negli ultimi tre passi si inclina verso di lei.
    const attratta = max(0, notte.vicina * PASSI - 5) / 3;
    corona.group.rotation.set(P.corona - attratta * 0.07 - scossa * 0.3, 0, scossa * 0.12);
    posaManovella.group.position.copy(corona.group.position);
    posaManovella.group.rotation.copy(corona.group.rotation);
    ruota.group.rotation.y = gira;
    for (const { gruppo, rapporto } of pignoni) gruppo.rotation.y = -gira * rapporto + (reducedMotion ? 0 : t * 0.12);
    manovella.group.rotation.y = leva.step(dt) + gira * 2;
    lancetta.group.rotation.y = -angolo(0) + gira;
    for (let i = 0; i < PASSI; i++) {
      const { candela, fiamma } = candele[i]!;
      const accesa = i >= notte.passi || finita ? 1 : 0;
      notte.fiamme[i]! += (accesa - notte.fiamme[i]!) * (reducedMotion ? 1 : 1 - exp(-dt * 9));
      const a = notte.fiamme[i]!;
      const guizzo = reducedMotion ? 1 : 1 + 0.1 * sin(time * 9 + i * 2.1) + 0.07 * sin(time * 15.3 + i);
      fiamma.scale.set(a, a * guizzo, a);
      fiamma.rotation.z = (va * 0.5 + 0.06 * sin(time * 5 + i * 1.7)) * (reducedMotion ? 0 : 1);
      candela.rotation.x = scossa * 0.5 * sin(i * 2);
    }

    // ------------------------------------------------ pietra e figura
    const sobbalzo = scossa * 0.2;
    pietra.group.position.y = P.y + GRADINO + sobbalzo;
    pietra.group.rotation.set(P.pietra, P.volta, 0.015);
    pietra.group.scale.set(1, P.schiaccia, 1);
    schiaccia.target = arde * 0.05 - resta * 0.09;
    pende.target = va * 0.2 - chiama * 0.05;
    capo.target = resta * 0.1 - chiama * 0.3 - arde * 0.06;
    const alto = schiaccia.step(dt) + (reducedMotion ? 0 : sin(t * 1.5) * 0.008 + arde * sin(t * 2.4) * 0.014);
    const avanti = pende.step(dt);
    const vuoto = 1 - min(1, arde + va + resta + chiama);
    const dondola = reducedMotion ? 0 : chiama * sin(t * 2.7) * 0.07;
    const leggera = reducedMotion ? 0 : (0.02 + 0.03 * sin(t * 1.3)) * vuoto;
    figura.group.position.set(0, P.y + GRADINO + sobbalzo + leggera, 0);
    figura.group.rotation.set(P.figura + avanti, 0.1, dondola);
    figura.group.scale.set(P.statura * (1 - alto * 0.6), P.statura * (1 + alto), P.statura * (1 - alto * 0.6));
    testa.rotation.set(capo.step(dt) - avanti * 0.5, reducedMotion ? 0 : sin(t * 0.6) * 0.06, -dondola * 1.2);
    // Chi va non sta mai fermo del tutto; chi chiama apre le braccia.
    const marcia = reducedMotion ? 0 : va * sin(t * 5.2);
    gambe[0].rotation.x = marcia * 0.35;
    gambe[1].rotation.x = -marcia * 0.35;
    braccia[0].rotation.set(-marcia * 0.3 - avanti * 0.7 - arde * 0.12, 0, -chiama * 0.42 - arde * 0.18);
    braccia[1].rotation.set(marcia * 0.3 - avanti * 0.7 - arde * 0.12, 0, chiama * 0.42 + arde * 0.18);

    // ------------------------------------------------ maschere
    for (const scossaFerro of scosse) scossaFerro.step(dt);
    misuraPose();
    for (let i = 0; i < 4; i++) {
      const gruppo = maschere[i]!;
      const ferro = sulFerro[i]!;
      if (i === 2 && notte.dono > 0) vola(gruppo, finita ? sulViso : ferro, sullaLuna, notte.dono, -1);
      else if (notte.volto === i + 1 && notte.volo < 1) vola(gruppo, ferro, sulViso, notte.volo, FERRI[i]! > -PI / 2 && FERRI[i]! < PI / 2 ? 1 : -1);
      else if (notte.prima === i + 1 && notte.volo < 1) vola(gruppo, sulViso, ferro, notte.volo, cos(FERRI[i]!) > 0 ? 1 : -1);
      else {
        const dove = notte.volto === i + 1 ? sulViso : ferro;
        gruppo.position.copy(dove.p);
        gruppo.quaternion.copy(dove.q);
        gruppo.scale.setScalar(dove.s);
      }
    }

    // I cartellini seguono la posa: la corona nella base è inclinata, nel mondo no.
    const c = cos(P.corona);
    const s = sin(P.corona);
    pCorona.anchor.set(-RAGGIO * 0.72, P.y - s * RAGGIO * 0.72, c * RAGGIO * 0.72);
    pManovella.anchor.set(doveManovella[0] + 0.02, P.y + 0.04 - s * doveManovella[2], c * doveManovella[2]);
    pMaschere.anchor.copy(sulFerro[notte.volto === 4 ? 1 : 3]!.p).y += 0.2;
    pPietra.anchor.set(-0.3, P.y - (inMondo ? 0.35 : 0.52), 0.42);
    pFigura.anchor.set(0.02, P.y + (P.schiaccia * P.statura) * 0.98, 0.05);
    if (!inMondo) pLuna.anchor.set(-1.3, luna.group.position.y + 0.62, -0.1);
  }

  /**
   * Uscendo, la base viene disegnata una volta mentre il mondo è ancora in scena: quell'immagine deve già avere
   * la posa della base. Qui la si prende in prestito per un disegno solo, senza toccare la notte in corso.
   */
  let ora = 0;
  const fiammeVere = new Float32Array(PASSI);
  const cima = (da: THREE.Object3D): THREE.Object3D => (da.parent ? cima(da.parent) : da);
  function posaDiBase(): void {
    const { volto, prima, volo, posato, dono, passi, vicina, caduta, alba, palpebre } = notte;
    const inMano = { premuta, coda, finita, donata };
    const molle = [giro, leva].map(({ value, target, velocity }) => ({ value, target, velocity }));
    fiammeVere.set(notte.fiamme);
    premuta = finita = donata = false;
    coda = 0;
    giro.snap(0);
    leva.snap(0);
    Object.assign(notte, { inMondo: false, volto: inMano.donata ? 0 : volto, volo: 1, dono: 0, passi: 0, vicina: 0, caduta: Infinity, alba: 0 });
    notte.fiamme.fill(1);
    update({ dt: 0, time: ora, reducedMotion: isFermo } as ArtifactFrame);
    Object.assign(notte, { inMondo: true, volto, prima, volo, posato, dono, passi, vicina, caduta, alba, palpebre });
    ({ premuta, coda, finita, donata } = inMano);
    Object.assign(giro, molle[0]);
    Object.assign(leva, molle[1]);
    notte.fiamme.set(fiammeVere);
  }
  const aggiornaMatrici = kit.root.updateMatrixWorld.bind(kit.root);
  kit.root.updateMatrixWorld = (force) => {
    if (notte.inMondo && notte.palco && cima(kit.root) !== cima(notte.palco)) posaDiBase();
    aggiornaMatrici(force);
  };

  function onPartClick(partId: string, local: THREE.Vector3): void {
    if (partId === 'maschere') {
      // Si può anche scegliere: il dito su una maschera chiama quella.
      let vicina = 0;
      maschere.forEach((gruppo, i) => {
        if (gruppo.position.distanceTo(local) < maschere[vicina]!.position.distanceTo(local)) vicina = i;
      });
      scambia(vicina + 1 === notte.volto ? prossima() : vicina + 1);
    } else if (partId === 'pietra') {
      emit({ type: 'sfx', id: 'wood_block', rate: 0.6 });
      emit({ type: 'tap', strength: 0.5 });
      urto.kick(-0.7);
    } else if (partId === 'corona') {
      scosse.forEach((molla, i) => molla.kick(i % 2 ? 1.4 : -1.4));
      emit({ type: 'sfx', id: 'crown_tick', rate: 0.8, gain: 0.7 });
    }
  }
  const prossima = (): number => {
    const quale = (notte.volto % 4) + 1;
    return quale === 3 && notte.dono > 0 ? 4 : quale;
  };

  return {
    type: 'motivo',
    root: kit.root,
    parts,
    controls: [
      { id: 'maschera', partId: 'figura', label: 'Scambia il volto', kind: 'press' },
      { id: 'luna', partId: 'luna', label: 'Un passo della luna', kind: 'hold' },
      { id: 'manovella', partId: 'manovella', label: 'Torna indietro', kind: 'press' },
    ],
    update,
    onControl(id, phase) {
      if (id === 'luna') {
        premuta = phase === 'down' && !donata && notte.caduta === Infinity;
        if (!premuta) return;
        ripete = RAFFICA.prima;
        passo();
      } else if (phase === 'down' && id === 'maschera') scambia(prossima());
      else if (phase === 'down' && id === 'manovella') indietro();
    },
    onPartClick,
    onLeave() {
      esci();
      notte.volto = 0;
      notte.verbi.fill(0);
    },
    dispose() {
      kit.dispose();
    },
  };
}
