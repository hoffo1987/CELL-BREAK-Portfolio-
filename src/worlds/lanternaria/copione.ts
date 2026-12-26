import type { Mood } from './luci';
import type { StationPlan } from './stations';

/**
 * Il copione: una pagina della scheda, un posto della cinepresa, una luce.
 * Le quote sono quelle del mondo, il prato sta a -1,02. In queste riprese il tavolo è dritto davanti a chi guarda.
 */
export type ShotName = 'strada' | 'confine' | 'cripta' | 'dado' | 'segreto' | 'casa' | 'fuoco' | 'gruppo' | 'vassoio' | 'master';

/**
 * Oltre questa presa dell'inquadratura le cose partono, e da lì vanno a tempo: chi si ferma a leggere fra due pagine
 * non trova una miniatura per aria né un tetto sparito a metà.
 */
export const CALL = 0.4;

export const PLANS: Readonly<Record<ShotName, StationPlan>> = {
  // Ad altezza di miniatura, dal ponticello: due che parlano sotto un lampione, dietro la piazza che si scioglie.
  strada: {
    eye: [-1.2, -0.812, 1.12], target: [-0.666, -0.872, 0.656], half: [0.27, 0.19], pivot: 0.5, aperture: 0.014,
    upright: { half: [0.24, 0.185] },
  },
  // Dall'alto, col tavolo in basso a sinistra: dal suo bordo il mondo continua.
  confine: { eye: [1.15, 4.2, 6.1], target: [2.75, -1.35, -3.3], half: [4, 3.15], pivot: 5, aperture: 0 },
  // Sotto il piano del tavolo.
  cripta: {
    eye: [-0.5, -2.05, 4.6], target: [0, -2.3, 0], half: [1.75, 1.05], pivot: 3, aperture: 0,
    upright: { eye: [-0.3, -1.95, 4.3], target: [0, -2.38, 0], half: [1.42, 1] },
  },
  dado: { eye: [0.28, 0.66, 2.2], target: [0.43, -0.76, 1.21], half: [0.53, 0.41], pivot: 1.4, aperture: 0.014 },
  // Bassi nell'erba, nel varco fra due case: il ladro alla luce, alle sue spalle il bosco.
  segreto: { eye: [-0.27, -0.885, -0.33], target: [-0.31, -0.882, -0.8], half: [0.185, 0.14], pivot: 0.5, aperture: 0.009 },
  // Di spigolo: la porta aperta non copre chi è entrato. Ci si arriva passando sopra al tetto rosso.
  casa: {
    eye: [-0.7, -0.1, 0.2], target: [-0.82, -0.97, -0.5], half: [0.35, 0.3], pivot: 0.8, aperture: 0.012, arc: 0.3, back: 0.9,
    upright: { half: [0.42, 0.34] },
  },
  fuoco: { eye: [-0.78, -0.82, 2.0], target: [-0.25, -0.93, 1.07], half: [0.36, 0.24], pivot: 0.8, aperture: 0.02 },
  // Il fuoco cade fra gli occhi e la spada, che sta più avanti: sull'asse della figura la lama si scioglierebbe.
  gruppo: { eye: [0.2, -0.88, 1.5], target: [0.06, -0.9, 1.05], half: [0.179, 0.1365], pivot: 0.5, aperture: 0.027 },
  vassoio: { eye: [1.66, -0.5, 2.62], target: [0.98, -1.53, 1.7], half: [0.35, 0.25], pivot: 1.2, aperture: 0.014, arc: 0.65, back: 2 },
  // A piombo, come una mappa: in alto c'è il nord del tavolo.
  master: { eye: [0, 6.4, 0.001], target: [0, -1, 0], half: [1.86, 1.86], pivot: 5, aperture: 0 },
};

export const MOODS: Readonly<Record<ShotName, Mood>> = {
  strada: {
    lamp: [2.4, 5], spill: [0.3, 0.6], bounce: [0.2, 0.5], sky: 1.4, moon: 1.7, panes: 1, halo: 0, exposure: 1.22,
    // Più alta del solito: se no l'ombra della casa gialla taglia il prato con una riga dritta fra i due.
    moonFrom: [-3.2, 7.6, -2.9],
    // Il lampione dietro ai due: ne disegna i bordi e stende le ombre verso chi guarda. Appena sotto la gabbia, che se no la chiuderebbe.
    key: { from: [-0.499, -0.785, 0.51], to: [-0.72, -1.02, 0.69], angle: 1.25, power: 0.9 },
    // La finestra della casa gialla, dal lato di chi guarda.
    guest: { at: [-0.98, -0.8, 0.62], color: '#FFC27A', power: 0.16 },
  },
  confine: {
    lamp: [4, 9], spill: [0.6, 1.6], bounce: [0.3, 0.8], sky: 2.1, moon: 2.7, panes: 1, halo: 0.6, exposure: 1.22,
    // Di fianco: dei due tagli in primo piano uno prende la luna e l'altro no, e si vede che è terra spessa.
    moonFrom: [-7, 6, 1.5],
    // Il villaggio del primo pezzo ha i suoi lumi.
    guest: { at: [3.64, -0.6, -3.0], color: '#FFB066', power: 1.6 },
  },
  cripta: {
    lamp: [1, 1], spill: [0, 0], bounce: [0, 0], sky: 1.3, moon: 0.6, panes: 0.6, halo: 0, exposure: 1.22,
    // Dentro al mobile, davanti: il legno vuoto si vede prima che arrivino le pietre, poi è la luce delle torce che esce.
    key: { from: [0, -1.8, 0.95], to: [0, -2.95, 0.35], angle: 1.25, power: 2.4 },
  },
  dado: { lamp: [9, 16], spill: [0.9, 1.6], bounce: [0.8, 1.4], sky: 1.5, moon: 1.7, panes: 1, halo: 0, exposure: 1.1 },
  segreto: {
    lamp: [0.8, 1.6], spill: [0.1, 0.3], bounce: [0, 0], sky: 1, moon: 2.2, panes: 0.7, halo: 0, exposure: 1.3,
    // Il cerchio della lanterna arriva fin qui e finisce: dietro è bosco.
    key: { from: [0.02, -0.6, -0.22], to: [-0.36, -0.98, -0.8], angle: 0.25, power: 4.4 },
    // Si accende solo per il master.
    guest: { at: [-0.4, -0.6, -0.74], color: '#FFB27A', power: 0.34 },
  },
  casa: {
    lamp: [2.6, 5], spill: [0.3, 0.6], bounce: [0.2, 0.4], sky: 1.2, moon: 1.4, panes: 1, halo: 0, exposure: 1.2,
    guest: { at: [-0.96, -0.86, -0.58], color: '#FF9A4A', power: 0.3 },
  },
  fuoco: {
    lamp: [2, 3], spill: [0.2, 0.4], bounce: [0, 0], sky: 1.1, moon: 1.3, panes: 0.8, halo: 0, exposure: 1.2,
    key: { from: [-0.24, -0.72, 1.07], to: [-0.24, -1.02, 1.07], angle: 1.3, power: 1.6 },
  },
  gruppo: {
    lamp: [2, 3], spill: [0.2, 0.4], bounce: [0.3, 0.5], sky: 1.1, moon: 1.4, panes: 0.9, halo: 0, exposure: 1.2,
    key: { from: [-0.75, -0.62, 0.35], to: [0.05, -0.95, 1.02], angle: 0.6, power: 3.4 },
    guest: { at: [0.42, -0.74, 1.6], color: '#FFC58E', power: 0.42 },
  },
  vassoio: {
    lamp: [2, 3], spill: [0.4, 0.8], bounce: [0, 0], sky: 1.5, moon: 0.7, panes: 0.8, halo: 0, exposure: 1.2,
    // Stretta e bassa: il cerchio finisce prima dell'ottone del bordo, che se no abbaglia.
    key: { from: [2.3, -0.5, 2.6], to: [1.05, -1.75, 1.85], angle: 0.34, power: 12 },
  },
  master: {
    lamp: [6, 9], spill: [0.5, 1], bounce: [0, 0], sky: 2.2, moon: 1.9, panes: 1, halo: 0, exposure: 1.25,
    // Una lampada larga sopra la mappa, come sul tavolo di chi conduce.
    key: { from: [0.5, 3.6, 0.9], to: [0, -1, 0], angle: 0.5, power: 30 },
    guest: { at: [-0.13, -0.62, -0.98], color: '#FF8A5C', power: 0.5 },
  },
};
