import type { ArtifactEvent, ArtifactRig } from '../../engine/artifacts/types';
import type { WorldFrame, WorldShot } from '../../engine/worlds/types';
import type { Partita } from './arene';
import type { Ultimo } from './concorrenti';

/** Le inquadrature e ciò che accade da solo mentre ci si sta dentro. */

/** Da che parte sta il sole basso di «Come è andata», in radianti: quasi di fianco all'anello, così il tondo chiaro resta tutto dietro alla figura. */
export const PONENTE = 1.3;

/** In orizzontale: la stampa ha più di mezzo schermo tutto suo. */
const INQUADRATURE = {
  /** Dieci arene: la figura da una parte, dall'altra la ruota che ne porta davanti una per volta. */
  arene: { look: [1.35, 0.8, -0.69], distance: 0.92, orbit: -0.12, elevation: -0.04, fov: 42 },
  /** La diretta: per terra, tra chi gioca, con la fila dei lumi che se ne va. */
  diretta: { look: [-0.2, -0.42, 0.55], distance: 0.2, orbit: -0.85, elevation: 0.06, fov: 60 },
  /** Stesso seme: dall'alto, come una mappa. */
  seme: { look: [0, -0.6, 0.44], distance: 0.84, orbit: 0.12, elevation: 1.4, fov: 26 },
  /** Memoria lunga: di spalle, da vicino e dal basso, con la sciarpa di traverso. */
  memoria: { look: [-0.18, 0.96, 0], distance: 0.45, orbit: -0.2, elevation: -0.2, fov: 42 },
  /** Tre ruoli: chi guarda da fuori segue con gli occhi il dono che ha mandato. Questa è col dono in alto. */
  ruoli: { look: [0.4, 0.72, 0.6], distance: 0.66, orbit: -0.5, elevation: 0.36, fov: 44 },
  /** La festa: in mezzo a chi salta. */
  festa: { look: [0.42, -0.3, 0.84], distance: 0.36, orbit: 0.28, elevation: 0.18, fov: 50 },
  /** Senza 3D: quasi niente prospettiva, poi resta solo il foglio. */
  senza3d: { look: [0, 0, 0], distance: 1, orbit: 0, elevation: -0.03, fov: 13 },
  /** Le stampe: l'arcipelago intero, sopra la banda nera del contatore. */
  largo: { look: [0.24, 0.28, -2], distance: 2.12, orbit: 0.1, elevation: 0.14, fov: 50 },
  /** Come è andata: contro il sole basso, che resta dietro alla figura. */
  controluce: { look: [-0.05, 0.16, 0.1], distance: 0.74, orbit: PONENTE, elevation: -0.05, fov: 30 },
  /** Pezzo per pezzo: quasi riposo, ma tutto nero. La figura resta davanti al disco: è lì che si stacca. */
  pezzi: { look: [0, 0, 0], distance: 0.93, orbit: -0.15, elevation: 0.09, fov: 34 },
  /** Chi ha fatto cosa: da sotto, coi blocchi che incombono e la figura in cima. */
  sotto: { look: [0, -0.1, 0.2], distance: 0.75, orbit: 0.4, elevation: -0.3, fov: 56 },
} satisfies Record<string, WorldShot>;

export type Nome = keyof typeof INQUADRATURE;

/** In verticale la finestra è piccola e in cima allo schermo: la camera partirebbe da due volte più lontano e da più in basso. Qui si avvicina e risale. */
const IN_VERTICALE: Readonly<Partial<Record<Nome, WorldShot>>> = {
  arene: { look: [1.2, 0.75, -0.69], distance: 0.8, elevation: 0.06 },
  diretta: { distance: 0.11, elevation: 0.22 },
  seme: { look: [0, -0.6, 0.66], distance: 0.8 },
  memoria: { distance: 0.31, elevation: -0.05 },
  ruoli: { look: [0.5, 0.62, 0.6], distance: 0.48, elevation: 0.44 },
  festa: { distance: 0.2, elevation: 0.34 },
  largo: { look: [0.2, 0.3, -2], distance: 2.3, elevation: 0.24 },
  controluce: { look: [-0.05, 0.4, 0.1], distance: 0.68 },
  sotto: { distance: 0.65, elevation: -0.16, fov: 52 },
};
/** «Tre ruoli» col dono a terra: scendendo la camera gli è venuta addosso. */
const A_TERRA = {
  largo: { look: [0.38, -0.37, 0.52], distance: 0.32 },
  alto: { look: [0.42, -0.42, 0.5], distance: 0.26 },
} as const;
/** Rimasto uno solo la partita è lui: i quadri della gente lo vanno a cercare, con la figura e l'anello alle spalle. `look` parte da lui. */
const SULL_ULTIMO = {
  diretta: { look: [-0.25, 0.2, 0], distance: 0.34, orbit: 0.5, elevation: -0.18 },
  ruoli: { look: [-0.3, 0.12, 0], distance: 0.46, orbit: 0.8, elevation: 0.32 },
  festa: { look: [-0.12, 0.1, 0], distance: 0.24, orbit: 0.1, elevation: -0.1 },
} as const;
type Mobile = keyof typeof SULL_ULTIMO;
const MOBILI = Object.keys(SULL_ULTIMO) as Mobile[];
/** In verticale la camera sta più vicina, come negli altri quadri. */
const DA_VICINO = 0.6;
const RIPOSO = { distance: 0.97, yaw: 0.02, pitch: 0.13 };
/** Da che altezza la si guarda: intera un po' dall'alto, smontata di fronte. Così è più bassa, e l'anello non esce dal quadro. */
const ALZATA = { largo: [0.14, 0.03], alto: [0.25, 0.05] } as const;
/** La camera a riposo, di lato: con un obiettivo più lungo la scheda la sposta di un angolo più stretto. */
const TAN_RIPOSO = Math.tan((19 * Math.PI) / 180);
const tra = (a: number, b: number, q: number): number => a + (b - a) * q;

/** Le inquadrature di adesso: secondo la forma dello schermo, e alcune seguono ciò che succede in scena. */
export function preparaQuadri(isVerticale: () => boolean) {
  const riposo = { ...RIPOSO, elevation: 0 };
  const quadri = Object.fromEntries(NOMI.map((nome) => [nome, {}])) as Record<Nome, { -readonly [K in keyof WorldShot]: WorldShot[K] }>;
  /** I quadri mobili come sono scritti qui sopra, e il punto che guardano adesso. */
  const scritti: Record<Mobile, WorldShot> = { diretta: {}, ruoli: {}, festa: {} };
  const mire: Record<Mobile, [number, number, number]> = { diretta: [0, 0, 0], ruoli: [0, 0, 0], festa: [0, 0, 0] };
  let prima: boolean | null = null;
  return {
    riposo,
    quadri,
    /** `traverso`: la tangente dell'angolo di cui la scheda sposta il quadro. `smontato` 0-1. `dono`: quanto è in alto, da 1 a 0. */
    update(traverso: number, smontato: number, dono: number, { quanto, sguardo, dove }: Ultimo): void {
      const isOra = isVerticale();
      const [intera, aperta] = isOra ? ALZATA.alto : ALZATA.largo;
      riposo.elevation = tra(intera, aperta, smontato);
      if (isOra !== prima) {
        prima = isOra;
        for (const nome of NOMI) Object.assign(quadri[nome], INQUADRATURE[nome], isOra ? IN_VERTICALE[nome] : null);
        for (const nome of MOBILI) {
          scritti[nome] = { ...quadri[nome] };
          quadri[nome].look = mire[nome];
        }
      }
      const aTerra = isOra ? A_TERRA.alto : A_TERRA.largo;
      for (const nome of MOBILI) {
        const { look, distance, orbit, elevation } = scritti[nome] as Required<WorldShot>;
        const suo = SULL_ULTIMO[nome];
        const giu = nome === 'ruoli' ? 1 - dono : 0;
        for (let k = 0; k < 3; k++) mire[nome][k] = tra(tra(look[k]!, aTerra.look[k]!, giu), dove.getComponent(k) + suo.look[k]!, sguardo);
        quadri[nome].distance = tra(tra(distance, aTerra.distance, giu), suo.distance * (isOra ? DA_VICINO : 1), quanto);
        quadri[nome].orbit = tra(orbit, suo.orbit, quanto);
        quadri[nome].elevation = tra(elevation, suo.elevation, quanto);
      }
      // Il sole è all'infinito e non si sposta con la scheda: per tenerlo dietro alla figura è la camera a girare.
      const { orbit, fov } = INQUADRATURE.controluce;
      quadri.controluce.orbit = orbit - Math.atan((traverso * Math.tan((fov * Math.PI) / 360)) / TAN_RIPOSO);
    },
  };
}

export type Pesi = Record<Nome, number>;
const NOMI = Object.keys(INQUADRATURE) as Nome[];

export const nessuno = (): Pesi => Object.fromEntries(NOMI.map((nome) => [nome, 0])) as Pesi;

/**
 * Quanto si è dentro ogni inquadratura, letto una volta sola per fotogramma. Smontando la camera torna a riposo, e la scena con lei:
 * davanti ai pezzi non resta niente. Solo «Pezzo per pezzo» continua, che dei pezzi parla.
 */
export function leggi(frame: WorldFrame, pesi: Pesi): void {
  const intero = 1 - Math.min(1, Math.max(0, frame.explode));
  for (const nome of NOMI) pesi[nome] = frame.shot(nome) * (nome === 'pezzi' ? 1 : intero);
}

/** I quattro numeri della scheda: indicandone uno, della stampa resta solo ciò che conta. */
export const NUMERI = ['arene', 'meteo', 'armi', 'trofei'] as const;

/** I pezzi dell'oggetto, nell'ordine in cui la scheda li nomina. */
export const PEZZI = ['isola', 'figura', 'sciarpa', 'anello', 'lumi'] as const;
/** Quanto resta acceso ognuno quando nessuno sta indicando niente. */
const GIRO = 2.3;

/** Chi resta stampato quando si conta qualcosa: i trofei li alza chi è rimasto in piedi. */
const DI_CHI: Readonly<Record<string, readonly (typeof PEZZI)[number][]>> = { trofei: ['figura', 'sciarpa', 'anello'] };

/**
 * «Pezzo per pezzo»: tutto nero, e si stampa solo quello che si nomina. Lo stesso indicando uno dei quattro numeri.
 * `update` restituisce quale pezzo tocca, da 0, o -1.
 */
export function preparaPezzi(rig: ArtifactRig, altri: Readonly<Partial<Record<(typeof PEZZI)[number], readonly { userData: Record<string, unknown> }[]>>>) {
  const mesh = PEZZI.map((id) => {
    const suoi: { userData: Record<string, unknown> }[] = [...(altri[id] ?? [])];
    rig.parts.find((part) => part.id === id)!.object.traverse((object) => 'acceso' in object.userData && suoi.push(object));
    return suoi;
  });
  const luce = PEZZI.map(() => 0);
  /** Quanto si sta guardando ognuno dei numeri. */
  const conta = { arene: 0, meteo: 0, armi: 0, trofei: 0 };
  let ora = 0;
  let indugio = 0;
  let buio = 0;
  let ultimo = '';
  return {
    luce,
    conta,
    /** Quanto è nero tutto il resto. */
    nero: 0,
    /** `isSmontato`: ci sono i pezzi con i loro nomi da guardare, e i numeri della scheda tacciono. */
    update(dt: number, w: number, cue: string | null, isSmontato: boolean, isCalma: boolean): number {
      const numero = !isSmontato && (NUMERI as readonly (string | null)[]).includes(cue) ? cue! : '';
      // Passando da un numero all'altro il buio non se ne va.
      indugio = numero ? 0.16 : Math.max(0, indugio - dt);
      if (numero) ultimo = numero;
      const conto = numero || (indugio > 0 ? ultimo : '');
      const passo = isCalma ? 1 : Math.min(1, dt * 9);
      buio += ((conto ? 1 : 0) - buio) * passo;
      for (const nome of NUMERI) conta[nome] += ((conto === nome ? 1 : 0) - conta[nome]) * passo;
      this.nero = Math.max(w * w * (3 - 2 * w), buio < 0.002 ? 0 : buio);

      ora = w < 0.02 ? 0 : ora + dt;
      const detto = PEZZI.indexOf(cue as (typeof PEZZI)[number]);
      const quale = w < 0.02 ? -1 : detto >= 0 ? detto : Math.floor(ora / GIRO) % PEZZI.length;
      if (this.nero === 0) return quale;
      const suoi = DI_CHI[conto];
      for (let i = 0; i < PEZZI.length; i++) {
        // Si accende in un colpo, si spegne con calma.
        const prima = luce[i]!;
        const dopo = i === quale || suoi?.includes(PEZZI[i]!) ? Math.min(1, prima + dt / 0.16) : Math.max(0, prima - dt / 0.42);
        luce[i] = dopo;
        for (const { userData } of mesh[i]!) userData.acceso = dopo;
      }
      return quale;
    },
  };
}

export type Copione = ReturnType<typeof preparaCopione>;

/** Sotto questo numero nessuno cade da solo: gli ultimi li decide chi guarda. */
const RESTANO = 12;

/** `elimina` fa cadere chi si vede meglio dall'inquadratura. */
export function preparaCopione(rig: ArtifactRig, partita: Partita, elimina: () => void, emit: (event: ArtifactEvent) => void) {
  /** Secondi al prossimo evento di ogni inquadratura; riparte quando si arriva. */
  const attesa = nessuno();
  const dopo = (nome: Nome, w: number, dt: number, primo: number, ogni: number): boolean => {
    if (w < 0.8) {
      attesa[nome] = primo;
      return false;
    }
    attesa[nome] -= dt;
    if (attesa[nome] > 0) return false;
    attesa[nome] = ogni;
    return true;
  };
  return {
    update(dt: number, w: Pesi): void {
      if (dopo('arene', w.arene, dt, 1.6, 3.4)) rig.onControl('arena', 'down');
      if (dopo('diretta', w.diretta, dt, 1.3, 5.2) && partita.inPiedi > RESTANO) elimina();
      if (dopo('memoria', w.memoria, dt, 0.5, 6.4)) rig.onControl('vento', 'down');
      if (dopo('festa', w.festa, dt, 0.7, 2.6)) emit({ type: 'tap', strength: 0.3 });
    },
  };
}
