import type * as THREE from 'three/webgpu';
import type { WorldShot } from '../../engine/worlds/types';
import type { creaPostoLuna } from './luna';

/** Le parti della scheda che hanno un posto loro da cui guardare. */
type Posto = 'gesto' | 'ardere' | 'andare' | 'restare' | 'chiamare' | 'luna' | 'perche' | 'carillon' | 'sussurro' | 'citta' | 'finestre' | 'alto';

interface Vista {
  look: [x: number, y: number, z: number];
  distance: number;
  elevation: number;
  orbit: number;
  fov: number;
}

/** In raggi: quanto le si sta lontani quando la si guarda in faccia, e quanto sotto gli occhi si punta. La bocca resta sopra i comandi. */
const IN_FACCIA = { lontano: 0.247, sotto: 0.14 } as const;

/** Il carillon si guarda da ogni lato. */
const LARGO: Record<Posto, Vista> = {
  gesto: { look: [-0.2, 0.13, 0.2], distance: 0.275, elevation: 0.03, orbit: 0.2, fov: 30 },
  // La corona gira e porta davanti una maschera per volta: la camera le cambia solo faccia, e dietro resta sempre chi la porterà.
  ardere: { look: [-0.44, 0.1, 1.42], distance: 0.24, elevation: 0.1, orbit: 0.1, fov: 28 },
  andare: { look: [-0.6, 0.1, 1.42], distance: 0.255, elevation: 0.02, orbit: -0.55, fov: 34 },
  restare: { look: [-0.5, 0.08, 1.42], distance: 0.24, elevation: 0.14, orbit: -0.02, fov: 28 },
  chiamare: { look: [-0.66, 0.08, 1.42], distance: 0.235, elevation: 0.02, orbit: -0.06, fov: 38 },
  // Il punto e la distanza li dà la luna, che non sta mai ferma.
  luna: { look: [0, 0, 0], distance: 0.5, elevation: 0.3, orbit: -0.04, fov: 40 },
  // Dritti davanti alla stanza, da sotto la frangia: la luna aspetta fuori, dietro la casa.
  perche: { look: [0.02, -1.045, 0.183], distance: 0.262, elevation: 0.02, orbit: -0.38, fov: 48 },
  // Dal basso: il pettine, il cilindro e il bariletto davanti, la stanza accesa di fianco, e la luna che guarda da dietro.
  carillon: { look: [1.1, -0.98, 0.35], distance: 0.3, elevation: -0.36, orbit: 0.24, fov: 36 },
  sussurro: { look: [-0.37, 0.13, -0.7], distance: 0.3, elevation: 0.1, orbit: 0.03, fov: 34 },
  // La torre dell'orologio oltre il ponte: da sopra i tetti, tra due camini.
  citta: { look: [8.5, -2.33, -9.4], distance: 0.61, elevation: 0.03, orbit: -0.12, fov: 44 },
  // Dalla torre si scende in strada, sotto le finestre accese.
  finestre: { look: [7.9, -3.2, -7.6], distance: 0.45, elevation: 0.05, orbit: -0.6, fov: 34 },
  alto: { look: [0, -0.6, 0], distance: 0.9, elevation: 1.25, orbit: 0.1, fov: 34 },
};

/** In verticale lo spazio è quasi quadrato e la camera sta più lontana: cambia solo ciò che non ci starebbe. */
const ALTO: Partial<Record<Posto, Partial<Vista>>> = {
  // Di fronte, o una candela le passerebbe sul mantello.
  gesto: { orbit: 0 },
  ardere: { look: [-0.24, 0.1, 1.42] },
  // Di fianco come sullo schermo largo, le penne le coprirebbero la faccia.
  andare: { look: [-0.36, 0.1, 1.42], elevation: 0.06, orbit: -0.2 },
  restare: { look: [-0.28, 0.08, 1.42], orbit: 0.14 },
  chiamare: { look: [-0.3, 0.08, 1.42] },
  perche: { look: [-0.045, -1.045, 0.183], distance: 0.235 },
  // Da fuori la corona una maschera sola coprirebbe tutto: qui la camera ci sta dentro, sopra le candele.
  sussurro: { look: [-0.44, 0.32, -0.63], distance: 0.224, elevation: 0.27, orbit: -0.07, fov: 64 },
  // Di lato, o i camini la coprono.
  citta: { look: [6.3, -3, -8.1], distance: 0.45, elevation: 0.05, orbit: -0.6, fov: 45 },
  alto: { distance: 1.05 },
};

interface Piega {
  look?: Vista['look'];
  arretra?: number;
  sale?: number;
  gira?: number;
}
/**
 * Le strade tra un posto e l'altro. Dritta, la camera passerebbe dentro la corona o attraverso la figura:
 * a metà strada il punto guardato si sposta di tanto, e lei arretra, sale e gira di tanto.
 */
const STRADE: readonly (Piega & { da: Posto; a: Posto; inPiedi?: Piega })[] = [
  { da: 'chiamare', a: 'luna', sale: 0.25 },
  { da: 'luna', a: 'perche', look: [-0.5, 0, 0], arretra: 0.4 },
  { da: 'perche', a: 'carillon', arretra: 0.12 },
  { da: 'carillon', a: 'sussurro', look: [0, 0.37, 0], arretra: 0.16, sale: 0.2 },
  // La luna e l'orologio insieme: chi si ferma qui vede da dove viene e dove va.
  { da: 'sussurro', a: 'citta', look: [-3, 1.5, -0.8], arretra: 0.65, sale: 0.28, gira: -0.19 },
  // La città resta in vista finché arriva la luna, e solo allora si sale: di mezzo resterebbe un quadro di sole nuvole.
  // In verticale la camera sta molto più indietro: per la stessa strada finirebbe sotto le onde e dentro una casa della piazza.
  {
    da: 'finestre',
    a: 'alto',
    look: [-3.87, 2.24, 2.82],
    arretra: 0.4,
    sale: -0.3,
    gira: 0.86,
    inPiedi: { look: [-3.2, 3.45, 4.05], arretra: 0, sale: -0.05, gira: 0.79 },
  },
];
const STRADE_IN_PIEDI = STRADE.map((strada) => ({ ...strada, ...strada.inPiedi }));
/**
 * Chi salta in cima, o smonta, sullo schermo largo taglierebbe dritto: dalla stanza contro la frangia, dalla città attraverso la corona.
 * La posa di riposo è del motore, quindi qui la piega sta tutta dalla parte di chi parte.
 */
const AL_RIPOSO: readonly (Piega & { da: Posto })[] = [
  { da: 'perche', look: [0, -0.5, 0], sale: -0.15 },
  { da: 'citta', look: [-2.55, 0.86, 3.1], gira: 0.23 },
  { da: 'finestre', look: [-2.43, 1.4, 2.75], gira: 0.58 },
];

export function creaInquadrature(camera: THREE.PerspectiveCamera, posto: ReturnType<typeof creaPostoLuna>['posto']): {
  shots: Record<Posto, WorldShot>;
  /** `smontato` 0-1: aprendo il carillon il motore riporta la camera alla posa di riposo. */
  segui(shot: (nome: string) => number, smontato: number): void;
} {
  const nomi = Object.keys(LARGO) as Posto[];
  const copia = (vista: Vista): Vista => ({ ...vista, look: [...vista.look] });
  const shots = Object.fromEntries(nomi.map((nome) => [nome, copia(LARGO[nome])])) as Record<Posto, Vista>;
  const inPiedi = Object.fromEntries(nomi.map((nome) => [nome, copia({ ...LARGO[nome], ...ALTO[nome] })])) as Record<Posto, Vista>;

  const piega = (vista: Vista, { look, arretra = 0, sale = 0, gira = 0 }: Piega, quanto: number): void => {
    if (look) for (let i = 0; i < 3; i++) vista.look[i]! += look[i]! * quanto;
    vista.distance += arretra * quanto;
    vista.elevation += sale * quanto;
    vista.orbit += gira * quanto;
  };

  return {
    shots,
    segui(shot, smontato) {
      // Lo schermo si può girare in ogni momento, e la luna si muove: le pose si riscrivono ogni volta.
      const isInPiedi = camera.aspect < 1;
      const scelte = isInPiedi ? inPiedi : LARGO;
      for (const nome of nomi) {
        const { look, distance, elevation, orbit, fov } = scelte[nome];
        const vista = shots[nome];
        for (let i = 0; i < 3; i++) vista.look[i] = look[i]!;
        vista.distance = distance;
        vista.elevation = elevation;
        vista.orbit = orbit;
        vista.fov = fov;
      }
      // Il punto sta tra gli occhi, sulla pelle: visto da così vicino il centro della sfera la porterebbe fuori quadro.
      const { centro, raggio, verso } = posto;
      shots.luna.look[0] = centro.x + raggio * 0.02;
      shots.luna.look[1] = centro.y + raggio * (verso.y * 0.85 - IN_FACCIA.sotto);
      shots.luna.look[2] = centro.z + raggio * verso.z * 0.85;
      shots.luna.distance = raggio * IN_FACCIA.lontano;
      // Il motore somma le inquadrature secondo il peso: una piega pari al doppio del peso dell'altra vale intera a metà strada e niente alle due estremità.
      for (const strada of isInPiedi ? STRADE_IN_PIEDI : STRADE) {
        piega(shots[strada.da], strada, shot(strada.a) * 2);
        piega(shots[strada.a], strada, shot(strada.da) * 2);
      }
      if (isInPiedi) return;
      const riposo = 1 - (1 - shot('')) * (1 - smontato);
      for (const strada of AL_RIPOSO) piega(shots[strada.da], strada, riposo * 4);
    },
  };
}
