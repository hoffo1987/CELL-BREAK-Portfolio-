import * as THREE from 'three/webgpu';
import { ARENE, coloreArena, type Partita, PRIMA_ARENA } from '../../worlds/last-one/arene';
import { ANELLO, blocchi, caso, COLLO, figura, FOLATA, geometria, mezzaCarta, type P3, pezzoAnello, POSTI, prisma, quota, S, Sciarpa, type Strati } from '../../worlds/last-one/isola';
import { clamp, Spring, SPRINGS } from '../physics';
import { cylinder, extrude, type SolidGroup } from './kit';
import type { ArtifactContext, ArtifactFactory, ArtifactFrame, ArtifactRig } from './types';

/**
 * LAST ONE STANDING: l'isola del marchio. La figura di spalle, la sciarpa, l'anello in otto pezzi e un lume per concorrente.
 * Le misure sono quelle del gioco (`isola.ts`); qui stanno le molle, i comandi e la partita: chi è in piedi e chi no.
 */

/** Quota che finisce al centro dell'oggetto. */
const MEZZO = 4.5;
const at: P3 = [0, -MEZZO * S, 0];
const { sin, cos, PI, pow, max, min, hypot } = Math;

/** Di quanto si allontanano dal centro i blocchi e i lumi quando l'isola si apre. */
const SI_APRE = 1.5;
/** Quanto vive un lume dopo il colpo: la fiamma guizza alta, si strozza, poi lo stelo cede. */
const GUIZZO = 0.56;
const CEDE = { dopo: 0.34, dura: 0.6 };
/** Tenendo premuto se ne spegne uno subito, poi uno dopo l'altro. */
const RAFFICA = { prima: 0.6, poi: 0.26 };

export async function load(): Promise<ArtifactFactory> {
  return createLastOne;
}

const stendi = (gruppo: SolidGroup, strati: Strati, perno: P3 = [0, 0, 0]): void => {
  for (const [slot, facce] of strati) gruppo.add(geometria(facce, perno), slot);
};

function createLastOne({ kit, live, interactSfx, emit }: ArtifactContext): ArtifactRig {
  const pezzo = (id: string, explode: P3, anchor: P3): SolidGroup => {
    const part = kit.part(id, { at, explode, anchor: [anchor[0] * S, anchor[1] * S, anchor[2] * S] });
    part.group.scale.setScalar(S);
    return part;
  };

  // ---------------------------------------------------------------- isola
  const isola = pezzo('isola', [0, -0.34, 0.1], [6.2, -0.6, 4.5]);
  const rocce = blocchi().map((blocco, i) => {
    const gruppo = isola.moving(`blocco-${i}`, blocco.perno);
    stendi(gruppo, blocco.roccia, blocco.perno);
    return { ...blocco, gruppo, molla: new Spring(SPRINGS.eject), crollo: -1, y: 0 };
  });
  /** Dal punto dell'isola al punto dentro il blocco che lo regge. */
  const sopra = (i: number, x: number, z: number): P3 => [x - rocce[i]!.perno[0], quota(x, z) - rocce[i]!.perno[1], z - rocce[i]!.perno[2]];

  // I resti: la spada piantata con lo straccio e la bandiera storta.
  const spada = rocce[4]!.gruppo.moving('spada', sopra(4, 3.7, 2.7));
  spada.group.rotation.set(0.1, 0.5, -0.2);
  spada.group.scale.setScalar(1.6);
  spada
    .add(extrude([[-0.12, -0.2], [0.12, -0.2], [0.15, 1.5], [-0.15, 1.5]], 0.06, 0), 'chalk')
    .add(extrude([[-0.43, 1.5], [0.43, 1.5], [0.43, 1.64], [-0.43, 1.64]], 0.16, 0), 'body')
    .add(extrude([[-0.065, 1.64], [0.065, 1.64], [0.065, 2.2], [-0.065, 2.2]], 0.13, 0), 'rubber')
    .add(extrude([[0, 1.56], [-1.5, 1.86], [-1.0, 1.5], [-1.7, 1.2], [-0.9, 1.16], [-1.2, 0.8], [0, 1.4]], 0.05, 0), 'tint1', { at: [0, 0, 0.12] });
  const bandiera = rocce[3]!.gruppo.moving('bandiera', sopra(3, -3.4, 2.5));
  bandiera.group.rotation.set(-0.12, 0, 0.24);
  bandiera.add(cylinder(0.07, 0.07, 4.8, 5, 0), 'body', { at: [0, 2.2, 0] });
  const drappo = bandiera.moving('drappo');
  drappo.add(extrude([[0, 4.5], [-2.3, 4.3], [-1.7, 3.9], [-2.6, 3.5], [-1.5, 3.3], [-2.1, 2.8], [0, 3.0]], 0.06, 0), 'tint2');

  // Gli scogli che si sono già staccati.
  const scogli = ([[-8.2, -3.1, 4.4, 0.95, 2.4, 'chalk'], [8.3, -3.4, 4.2, 1.1, 2.6, 'tint2'], [4.4, -4.6, 1, 0.6, 1.5, 'tint2'], [-9, 1.9, -2.6, 0.5, 1.2, 'chalk']] as const).map(([x, y, z, r, h, slot], i) => {
    const scoglio = isola.moving(`scoglio-${i}`, [x, y, z]);
    scoglio.group.rotation.set(0.12 * (i % 2 ? 1 : -1), i, 0.2 * (i % 2 ? -1 : 1));
    scoglio.add(geometria(prisma(5, r, r * 0.94, 0.36)), slot).add(geometria(prisma(5, 0, r * 0.94, h, -h)), 'tint1');
    return { gruppo: scoglio.group, y };
  });

  // ---------------------------------------------------------------- figura
  const modello = figura();
  const uomo = pezzo('figura', [0.1, 0.28, 0.85], [1.6, 9.6, 0.4]).asControl('vento');
  stendi(uomo, modello.fissa);
  for (const filo of modello.fili) {
    uomo.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(filo.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0), filo.length * 2, 0.075, 4), 'secondary', { glow: 1 });
  }
  const vivi = modello.vivi.map((vivo, i) => {
    const gruppo = uomo.moving(`${vivo.tipo}-${i}`, vivo.perno);
    stendi(gruppo, vivo.strati, vivo.perno);
    const forza = vivo.tipo === 'falda' ? 0.12 : vivo.tipo === 'capo' ? 0.28 : 0.05;
    return { gruppo: gruppo.group, forza, passo: vivo.tipo === 'ciuffo' ? 5.2 : 3.1, tende: vivo.tipo === 'ciuffo' ? 0.14 : 0.3 };
  });

  // ---------------------------------------------------------------- sciarpa
  const stoffa = new Sciarpa(0.9);
  const sciarpa = pezzo('sciarpa', [-0.62, 0.62, 0.75], [COLLO[0] - 5, COLLO[1] + 1, COLLO[2] + 1.2]).asControl('vento');
  const code = sciarpa.moving('code', COLLO);
  code.add(stoffa.geometry, 'accent');

  // ---------------------------------------------------------------- anello e disco
  const anello = pezzo('anello', [0.55, 0.5, -0.7], [ANELLO.centro[0] + 4.6, ANELLO.centro[1] + 4.6, ANELLO.centro[2]]).asControl('arena');
  const ruota = anello.moving('ruota', ANELLO.centro);
  const spicchi = Array.from({ length: 8 }, (_, i) => {
    const { faccia, bordo, mezzo } = pezzoAnello(i);
    const gruppo = ruota.moving(`spicchio-${i}`);
    gruppo.add(geometria(faccia), 'secondary', { glow: 1 }).add(geometria(bordo), 'tint1');
    return { gruppo: gruppo.group, mezzo };
  });
  /** La stampa dell'arena in toni di grigio: ogni ambiente la inchiostra con la sua tavolozza. */
  const lastra = document.createElement('canvas');
  lastra.width = lastra.height = 640;
  const incisione = lastra.getContext('2d', { willReadFrequently: true })!;
  const stampa = new THREE.CanvasTexture(lastra);
  stampa.colorSpace = THREE.NoColorSpace;
  stampa.anisotropy = 8;
  const partita: Partita = { vivi: new Float32Array(24).fill(1), inPiedi: 24, arena: 0, folata: 0, corsa: 0, tempo: 0, stampa, inMondo: false, entra, ricomincia };
  kit.root.userData.partita = partita;
  /** Sulla base il disco prende la tinta vera dell'arena, il resto dell'oggetto quella del progetto. */
  const dipingi = (ctx: CanvasRenderingContext2D): void => {
    const dati = incisione.getImageData(0, 0, 640, 640);
    const toni = [coloreArena(partita.arena, 'tinta'), coloreArena(partita.arena, 'chiaro'), '#F7F5F0'].map((hex) => hexToBytes(hex));
    const carta = toni[2]!;
    for (let i = 0; i < dati.data.length; i += 4) {
      const v = dati.data[i]! / 255;
      const a = dati.data[i + 3]! / 255;
      const tono = toni[v < 0.36 ? 0 : v < 0.62 ? 1 : 2]!;
      for (let k = 0; k < 3; k++) dati.data[i + k] = carta[k]! + (tono[k]! - carta[k]!) * a;
      dati.data[i + 3] = 255;
    }
    ctx.putImageData(dati, 0, 0);
  };
  const disco = live.custom(640, 640, dipingi);
  const tondo = anello.moving('disco', [ANELLO.centro[0], ANELLO.centro[1], ANELLO.centro[2] - 0.5]);
  tondo.surface(disco.texture, [1, 1], { geometry: new THREE.CircleGeometry(ANELLO.disco, 72), printed: true });

  /** Le stampe si scaricano quando servono, e la prossima un po' prima. */
  const immagini = new Map<number, Promise<HTMLImageElement>>();
  const immagine = (i: number): Promise<HTMLImageElement> => {
    const pronta = immagini.get(i);
    if (pronta) return pronta;
    const img = new Image();
    img.src = `${import.meta.env.BASE_URL}models/last-one/arena-${i}.webp`;
    const arrivo = img.decode().then(() => img);
    arrivo.catch(() => immagini.delete(i));
    immagini.set(i, arrivo);
    return arrivo;
  };
  const inchiostra = (img?: HTMLImageElement): void => {
    incisione.clearRect(0, 0, 640, 640);
    // Un poco più grande del disco: è una finestra sull'arena, e i suoi bordi restano fuori.
    if (img) incisione.drawImage(img, -70, 0, 780, 624);
    stampa.needsUpdate = true;
    // Dentro il mondo il disco della base resta com'era: all'uscita è già in ordine.
    if (partita.inMondo) return;
    dipingi(disco.ctx);
    disco.commit();
  };

  // ---------------------------------------------------------------- lumi
  // Il cartellino indica la fiamma di un lume davanti a sinistra, dov'è quando l'isola è aperta.
  const indicato = POSTI[16]!;
  const lumi = pezzo('lumi', [0, -0.1, 0.62], [indicato.at[0] + sin(indicato.angolo) * SI_APRE, indicato.at[1] + 2.3, indicato.at[2] + cos(indicato.angolo) * SI_APRE]);
  const candele = POSTI.map((posto, i) => {
    const r = caso(`lume${i}`);
    const alto = r.tra(1.25, 1.95);
    const base = lumi.moving(`lume-${i}`, posto.at);
    const stelo = base.moving(`stelo-${i}`);
    stelo.group.rotation.order = 'YXZ';
    stelo
      .add(geometria(prisma(4, 0.24, 0.11, alto)), 'tint3')
      .add(geometria(prisma(4, 0.12, 0.36, 0.26, alto - 0.04)), 'board')
      .add(geometria(prisma(4, 0.38, 0.34, 0.14)), 'body');
    const fiamma = base.moving(`fiamma-${i}`, [0, alto + 0.24, 0]);
    fiamma.add(geometria([...prisma(4, 0.05, 0.32, 0.4), ...prisma(4, 0.32, 0, 0.98, 0.4)]), 'glow', { glow: 1 });
    return { ...posto, base: base.group, stelo: stelo.group, fiamma, alto, luce: 1, crollo: 0, eta: Infinity, torna: Infinity };
  });

  // Le sagome di carta: tre bastano, perché ognuna resta in aria meno di due secondi.
  const sagome = [0, 1, 2].map((tipo) => {
    const meta = ([1, -1] as const).map((lato) => {
      const { carta, ombra } = mezzaCarta(tipo, lato);
      const gruppo = lumi.moving(`carta-${tipo}-${lato}`);
      gruppo
        .add(extrude(carta, 0.1, 0), 'body', { at: [0.13, -0.13, -0.1] })
        .add(extrude(carta, 0.1, 0), 'chalk')
        .add(extrude(ombra, 0.08, 0), 'body', { at: [0, 0, 0.06] });
      gruppo.group.scale.setScalar(0);
      return { gruppo: gruppo.group, lato };
    });
    return { meta, eta: Infinity, da: new THREE.Vector3(), verso: 1 };
  });

  const parts = kit.finish();
  const meshDi = (gruppo: THREE.Object3D): THREE.Mesh => gruppo.children.find((child) => child instanceof THREE.Mesh)!;
  const telo = meshDi(code.group);
  const steli = candele.map((lume) => meshDi(lume.stelo));
  telo.geometry.boundingSphere!.radius *= 1.25;
  // Un lume è sottile: finché è acceso si prende anche passandogli vicino, dal piede alla punta.
  const piede = new THREE.Vector3();
  const cima = new THREE.Vector3();
  const punto = new THREE.Vector3();
  for (const lume of candele) {
    const mesh = meshDi(lume.fiamma.group);
    mesh.raycast = (raggio, colpi) => {
      if (lume.eta < Infinity) return;
      piede.set(0, 0, 0).applyMatrix4(lume.base.matrixWorld);
      cima.set(0, lume.alto + 1.5, 0).applyMatrix4(lume.base.matrixWorld);
      const presa = 0.5 * lume.base.matrixWorld.getMaxScaleOnAxis();
      if (raggio.ray.distanceSqToSegment(piede, cima, punto) < presa * presa) colpi.push({ distance: raggio.ray.origin.distanceTo(punto), point: punto.clone(), object: mesh });
    };
  }

  // ---------------------------------------------------------------- partita
  /** Stesso seme, stessa partita: se non scegli tu chi cade, l'ordine è sempre questo. */
  const ordine = (() => {
    // Con questo seme l'ultimo sta a destra, un po' indietro: il suo raggio resta solo in piena vista.
    const r = caso('partita 14');
    return POSTI.map((_, i) => ({ i, v: r() })).sort((a, b) => a.v - b.v).map((x) => x.i);
  })();
  const inPiedi = (i: number): boolean => candele[i]!.eta === Infinity;
  const giro = new Spring(SPRINGS.eject);
  const colpoDisco = new Spring(SPRINGS.squash);
  let vento = 0;
  let tieni = 0;
  let premuto = false;
  let prossimaSagoma = 0;
  let finale = Infinity;
  let isFermo = false;

  function spegni(i: number): void {
    if (!inPiedi(i) || partita.inPiedi <= 1) return;
    const lume = candele[i]!;
    lume.eta = 0;
    lume.torna = Infinity;
    partita.inPiedi--;
    const caduti = 24 - partita.inPiedi;
    emit({ type: 'sfx', id: interactSfx, rate: 1.18 - caduti * 0.017, gain: 0.8 });
    emit({ type: 'impact', strength: partita.inPiedi === 1 ? 1 : 0.32, partId: 'lumi' });
    if (!isFermo) {
      const sagoma = sagome[prossimaSagoma++ % sagome.length]!;
      sagoma.eta = 0;
      sagoma.verso = lume.at[0] < 0 ? -1 : 1;
      sagoma.da.set(lume.at[0], lume.at[1] + lume.alto + 0.6, lume.at[2] + 0.4);
    }
    if (partita.inPiedi === 1) {
      finale = 0;
      emit({ type: 'sfx', id: 'bronze_bell', gain: 0.7 });
    }
  }

  function spegniProssimo(): void {
    const i = ordine.find(inPiedi);
    if (i !== undefined) spegni(i);
  }

  /** Partita nuova: gli steli si rialzano uno dopo l'altro, i blocchi tornano su dal vuoto. */
  function rialza(): void {
    let n = 0;
    candele.forEach((lume) => {
      if (lume.eta === Infinity) return;
      lume.torna = isFermo ? 0 : 0.25 + n++ * 0.035;
    });
    partita.inPiedi = 24;
    finale = Infinity;
  }

  function riaccendi(): void {
    rialza();
    emit({ type: 'sfx', id: 'explode_close' });
    emit({ type: 'tap', strength: 1 });
  }

  function cambiaArena(): void {
    giro.target -= PI / 4;
    emit({ type: 'sfx', id: 'dial_click' });
    emit({ type: 'tap', strength: 0.7 });
    vaiIn((partita.arena + 1) % ARENE.length);
  }

  function vaiIn(questa: number): void {
    partita.arena = questa;
    const schianta = (img?: HTMLImageElement): void => {
      if (partita.arena !== questa) return;
      inchiostra(img);
      if (!isFermo) colpoDisco.kick(-5);
    };
    if (questa === 0) schianta();
    else immagine(questa).then(schianta, () => schianta());
    if (questa + 1 < ARENE.length) immagine(questa + 1).catch(() => undefined);
  }

  /** Chi ha già scelto un'arena dalla base la ritrova. */
  function entra(): void {
    partita.inMondo = true;
    if (partita.arena === 0) vaiIn(PRIMA_ARENA);
  }

  /** Tornando alla base ricomincia tutto, senza suoni: arena di casa, e chi è caduto si rialza sotto gli occhi. */
  function ricomincia(): void {
    partita.inMondo = false;
    premuto = false;
    rialza();
    if (partita.arena === 0) return;
    partita.arena = 0;
    inchiostra();
  }

  function cadeBlocco(i: number): void {
    const roccia = rocce[i]!;
    if (roccia.crollo < 0) roccia.crollo = 0;
  }

  function update({ dt, explode, reducedMotion }: ArtifactFrame): void {
    isFermo = reducedMotion;
    if (!reducedMotion) partita.tempo += dt;
    const t = partita.tempo;

    // Tenere premuto è una raffica, che si ferma da sola sull'ultimo.
    if (premuto && partita.inPiedi > 1) {
      tieni -= dt;
      if (tieni <= 0) {
        tieni += RAFFICA.poi;
        spegniProssimo();
      }
    }

    // Il vento: ogni tanto rinforza da solo, e quando glielo si chiede.
    const f = (((t - FOLATA.prima) % FOLATA.ogni) + FOLATA.ogni) % FOLATA.ogni;
    const sola = f < FOLATA.dura && !reducedMotion ? pow(sin(PI * pow(f / FOLATA.dura, 0.62)), 2) : 0;
    vento = max(0, vento - dt * 0.9);
    const voluta = max(sola, min(1, vento));
    partita.folata += (voluta - partita.folata) * min(1, dt * (voluta > partita.folata ? 9 : 3.2));
    const fo = partita.folata;
    partita.corsa += dt * fo * 0.7;
    if (telo) stoffa.muovi(telo.geometry, t, fo, partita.corsa);
    vivi.forEach(({ gruppo, forza, passo, tende }, i) => {
      const w = sin(t * passo + i * 2.3) + 0.5 * sin(t * passo * 2.3 + i);
      gruppo.rotation.set(w * forza * (1 + fo), 0, sin(t * passo * 0.8 + i * 1.7) * forza * 0.7 + fo * tende);
    });
    drappo.group.rotation.y = sin(t * 1.7) * 0.18 + fo * 0.5;

    // L'anello gira piano, ogni pezzo con la sua deriva; a ogni scatto cambia arena.
    ruota.group.rotation.z = t * 0.035 + giro.step(dt);
    spicchi.forEach(({ gruppo, mezzo }, i) => {
      const fuori = sin(t * 0.31 + i * 1.9) * 0.16 + fo * 0.3 + max(0, explode) * 1.1;
      gruppo.position.set(cos(mezzo) * fuori, sin(mezzo) * fuori, sin(t * 0.23 + i * 2.7) * 0.3);
      gruppo.rotation.z = sin(t * 0.17 + i * 1.3) * 0.022;
    });
    tondo.group.scale.setScalar(1 + colpoDisco.step(dt) * 0.5);

    // L'ultimo: i blocchi crollano tutti, tranne il suo e quello della figura.
    if (finale < Infinity) {
      const prima = finale;
      finale += dt;
      const vincitore = candele.findIndex((_, i) => inPiedi(i));
      const salvo = vincitore < 0 ? 0 : candele[vincitore]!.blocco;
      rocce.forEach((_, i) => {
        const quando = 0.75 + ((i * 5) % 11) * 0.085;
        if (i !== 0 && i !== salvo && prima < quando && finale >= quando) cadeBlocco(i);
      });
      if (prima < 0.75 && finale >= 0.75) {
        emit({ type: 'sfx', id: 'press_stamp', rate: 0.8 });
        emit({ type: 'impact', strength: 0.9, partId: 'isola' });
      }
    }
    rocce.forEach((roccia, i) => {
      const { gruppo, perno, molla } = roccia;
      if (roccia.crollo >= 0 && finale === Infinity) {
        // Risale: riparte da sotto con la molla.
        roccia.crollo = -1;
        molla.snap(max(roccia.y, -9));
        molla.target = 0;
        if (reducedMotion) molla.snap(0);
      }
      if (roccia.crollo >= 0) {
        roccia.crollo += dt;
        roccia.y = reducedMotion ? -30 : roccia.y - (2 + roccia.crollo * 26) * dt;
      } else roccia.y = molla.step(dt);
      const giu = max(0, -roccia.y);
      const l = hypot(perno[0], perno[2] - 3) || 1;
      const via = max(0, explode) * (i === 0 ? 0 : SI_APRE);
      gruppo.group.position.set(perno[0] + (perno[0] / l) * via, perno[1] + roccia.y - via * 0.25 * (i % 3), perno[2] + ((perno[2] - 3) / l) * via);
      gruppo.group.rotation.set(giu * 0.03 * (i % 2 ? 1 : -1), 0, giu * 0.035 * (i % 3 ? 1 : -1));
      gruppo.group.scale.setScalar(roccia.crollo >= 0 && roccia.y < -22 ? 0 : 1);
    });
    scogli.forEach(({ gruppo, y }, i) => {
      gruppo.position.y = y + sin(t * 0.6 + i * 2.1) * 0.35;
      gruppo.rotation.y = i + t * 0.05;
    });

    candele.forEach((lume, i) => {
      if (lume.torna < Infinity) {
        lume.torna -= dt;
        if (lume.torna <= 0) {
          lume.torna = Infinity;
          lume.eta = Infinity;
        }
      } else if (lume.eta < Infinity) lume.eta += dt;
      const q = lume.eta / GUIZZO;
      if (lume.eta === Infinity) {
        lume.luce += (1 - lume.luce) * min(1, dt * 9);
        lume.crollo = max(0, lume.crollo - dt * 3.4);
      } else {
        lume.luce = q < 0.32 ? 1 + (q / 0.32) * 0.9 : 1.9 * pow(max(0, 1 - (q - 0.32) / 0.68), 2);
        lume.crollo = pow(clamp((lume.eta - CEDE.dopo) / CEDE.dura, 0, 1), 2);
      }
      if (reducedMotion && lume.eta < Infinity) {
        lume.luce = 0;
        lume.crollo = 1;
      }
      // Il raggio di cielo di questo concorrente si chiude insieme alla fiamma.
      const acceso = lume.eta === Infinity ? 1 : 0;
      partita.vivi[i]! += (acceso - partita.vivi[i]!) * (reducedMotion ? 1 : min(1, dt * 8));
      const a = lume.luce;
      const lungo = a * (1 + 0.13 * sin(t * 9 + i * 2.1) + 0.08 * sin(t * 15.3 + i) + 0.2 * fo * sin(t * 21 + i * 2.7));
      const largo = a * (1 + 0.08 * sin(t * 11 + i * 3)) * (1 - 0.2 * fo);
      lume.fiamma.group.scale.set(largo, lungo, largo);
      lume.fiamma.group.rotation.set(0, t * 0.9 + i, fo * (0.5 + 0.2 * sin(t * 17 + i * 1.9)));
      // Attorno all'ultimo non resta che il nero: il suo stelo prende la tinta per farsi vedere.
      steli[i]!.userData.ultimo = finale < Infinity ? acceso * min(1, finale / 0.75) : 0;
      lume.stelo.rotation.set(lume.crollo * (1.2 + (i % 3) * 0.12), lume.angolo, 0);
      const terra = rocce[lume.blocco]!;
      const via = max(0, explode) * SI_APRE;
      lume.base.position.set(lume.at[0] + sin(lume.angolo) * via, lume.at[1] + terra.y - lume.crollo * 0.2, lume.at[2] + cos(lume.angolo) * via);
      lume.base.scale.setScalar(terra.crollo >= 0 && terra.y < -22 ? 0 : 1);
    });

    // Chi cade salta fuori intero, si spezza lungo un taglio e le due metà vanno giù.
    for (const sagoma of sagome) {
      if (sagoma.eta === Infinity) continue;
      sagoma.eta += dt;
      const q = min(1, sagoma.eta / 0.34);
      const giu = max(0, sagoma.eta - 0.42);
      const alto = (1 - pow(1 - q, 3)) * 2.4 - giu * giu * 17;
      for (const { gruppo, lato } of sagoma.meta) {
        gruppo.position.set(sagoma.da.x + sagoma.verso * q * 0.5 + lato * giu * -1.5, sagoma.da.y + alto + lato * min(0.35, giu * 3) + (lato > 0 ? giu * 1.2 : 0), sagoma.da.z + q * 0.8);
        gruppo.rotation.set(giu * 0.7 * lato, (1 - q) * 3 * sagoma.verso, 0.16 * sagoma.verso - lato * giu * 1.3);
        gruppo.scale.setScalar(sagoma.eta > 1.5 ? 0 : 0.3 + 0.7 * q);
      }
      if (sagoma.eta > 1.5) sagoma.eta = Infinity;
    }
  }

  function onPartClick(partId: string, local: THREE.Vector3): void {
    // Smontata l'isola, i lumi si sono spostati: il più vicino si cerca dove sono adesso.
    const qui = lumi.group.worldToLocal(kit.root.localToWorld(local.clone()));
    const p = local.divideScalar(S);
    p.y += MEZZO;
    // Finita la partita, qualunque tocco ne comincia un'altra: vale anche nella base, dove i comandi non ci sono.
    if (partita.inPiedi === 1 && (partId === 'lumi' || partId === 'isola')) {
      riaccendi();
      return;
    }
    if (partId === 'lumi' || partId === 'isola') {
      let vicino = -1;
      let meglio = partId === 'lumi' ? 9 : 1.1;
      candele.forEach((lume, i) => {
        const { x, z } = lume.base.position;
        const d = hypot(x - qui.x, z - qui.z);
        if (d < meglio && inPiedi(i)) [vicino, meglio] = [i, d];
      });
      if (vicino >= 0) {
        spegni(vicino);
        return;
      }
    }
    if (partId === 'isola' || partId === 'lumi') {
      // Il blocco cede sotto il dito e torna al suo posto.
      let i = 0;
      rocce.forEach((roccia, k) => {
        if (hypot(roccia.perno[0] - p.x, roccia.perno[2] - p.z) < hypot(rocce[i]!.perno[0] - p.x, rocce[i]!.perno[2] - p.z)) i = k;
      });
      rocce[i]!.molla.kick(-26);
      emit({ type: 'sfx', id: 'wood_block', rate: 0.7 });
      emit({ type: 'tap', strength: 0.6 });
    }
  }

  return {
    type: 'last-one',
    root: kit.root,
    parts,
    controls: [
      { id: 'spegni', partId: 'lumi', label: 'Spegni un lume', kind: 'hold' },
      { id: 'arena', partId: 'anello', label: 'Cambia arena', kind: 'press' },
      { id: 'vento', partId: 'figura', label: 'Folata', kind: 'press' },
    ],
    update,
    onControl(id, phase) {
      if (id === 'spegni') {
        premuto = phase === 'down' && partita.inPiedi > 1;
        if (phase === 'up') return;
        tieni = RAFFICA.prima;
        if (partita.inPiedi > 1) spegniProssimo();
        else riaccendi();
      } else if (phase === 'down' && id === 'arena') cambiaArena();
      else if (phase === 'down' && id === 'vento') {
        vento = 1.9;
        emit({ type: 'sfx', id: 'wind_gust' });
      }
    },
    onPartClick,
    onLeave() {
      ricomincia();
      candele.forEach((lume) => Object.assign(lume, { eta: Infinity, torna: Infinity, luce: 1, crollo: 0 }));
      rocce.forEach((roccia) => {
        roccia.crollo = -1;
        roccia.molla.snap(0);
      });
      for (const sagoma of sagome) {
        sagoma.eta = Infinity;
        for (const { gruppo } of sagoma.meta) gruppo.scale.setScalar(0);
      }
      partita.vivi.fill(1);
    },
    dispose() {
      stampa.dispose();
      stoffa.geometry.dispose();
      kit.dispose();
    },
  };
}

const hexToBytes = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
