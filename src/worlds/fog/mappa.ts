import type * as THREE from 'three/webgpu';

/** Lato di un blocco in unità di mondo e quota del pavimento: la Luna sta nell'origine, il Santuario sotto. */
export const BLOCCO = 0.34;
export const TERRA = -2.42;
/** Il pelo dell'acqua, poco sotto le lastre: in blocchi dal pavimento. */
export const PELO = -1.5 / 16;

export type Terna = readonly [x: number, y: number, z: number];

/**
 * Dove stanno le cose, in blocchi: x di lato, y dal pavimento, z verso chi guarda a riposo. Il viale arriva dalla
 * camera alla Luna; dietro la Luna c'è il recinto dei tre altari; a destra, oltre la riva, l'acqua senza fondo del Teatro.
 */
export const CARTELLO: Terna = [-2, 0, 14];
export const FARO: Terna = [8, 0, -5];
/** Voltandosi di spalle alla Luna: dove cadono i piedi di chi guarda, e dove si ferma chi gli arriva accanto. */
export const MIEI_PIEDI: Terna = [0.5, 0, 17.6];
export const SUOI_PIEDI: Terna = [-1, 0, 17.6];
/** Il testo dice venti blocchi: la luce del Faro arriva fin lì. */
export const RAGGIO_FARO = 20;
export const ALTARI = [
  { nome: 'sguardo', stele: 'steleSguardo', x: -6, z: -23 },
  { nome: 'ombre', stele: 'steleOmbre', x: 0, z: -29 },
  { nome: 'risonanza', stele: 'steleRisonanza', x: 6, z: -23 },
] as const;

/**
 * Gruppi che si accendono da soli o a comando: il numero sta nei vertici, la luce la decide il mondo. Dalla 16 ce n'è una per
 * braciere, che oggi sono 17. Scrivere oltre `VOCI` allunga la tabella dopo che la GPU l'ha misurata: WebGPU rifiuta ogni
 * aggiornamento e le luci si fermano, mentre WebGL non dice niente.
 */
export const VOCE = { niente: 0, viale: 8, faro: 9, altari: 10, bracieri: 16 } as const;
export const VOCI = 40;

/** Dai blocchi alle unità del mondo, dentro il gruppo del Santuario. */
export const inUnita = (out: THREE.Vector3, [x, y, z]: Terna): THREE.Vector3 => out.set(x * BLOCCO, y * BLOCCO + TERRA, z * BLOCCO);

/** Stesso seme, stesso posto a ogni visita. */
export function generatore(seme: number): () => number {
  let stato = seme;
  return () => {
    stato ^= stato << 13;
    stato ^= stato >>> 17;
    stato ^= stato << 5;
    return (stato >>> 0) / 0x1_0000_0000;
  };
}
