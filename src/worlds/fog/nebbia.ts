import * as THREE from 'three/webgpu';

const LATO = 256;

/** Nubi che si ripetono senza giunte: una texture costa molto meno del rumore calcolato a ogni pixel. Rosso = larghe, verde = strappate. */
export function nubi(): THREE.DataTexture {
  const data = new Uint8Array(LATO * LATO * 4);
  const larghe = somma(4, 4, 11);
  const strappate = somma(9, 4, 47);
  for (let i = 0; i < LATO * LATO; i++) {
    data[i * 4] = larghe[i]! * 255;
    data[i * 4 + 1] = strappate[i]! * 255;
    data[i * 4 + 3] = 255;
  }
  const map = new THREE.DataTexture(data, LATO, LATO);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

function somma(celle: number, ottave: number, seme: number): Float32Array {
  const out = new Float32Array(LATO * LATO);
  let peso = 0.55;
  for (let o = 0; o < ottave; o++, celle *= 2, peso *= 0.52) {
    const nodi = Float32Array.from({ length: celle * celle }, (_, i) => {
      const v = Math.sin(i * 127.1 + (seme + o) * 311.7) * 43758.5453;
      return v - Math.floor(v);
    });
    for (let y = 0; y < LATO; y++) {
      for (let x = 0; x < LATO; x++) {
        const u = (x / LATO) * celle;
        const v = (y / LATO) * celle;
        const i = Math.floor(u);
        const j = Math.floor(v);
        const a = liscia(u - i);
        const b = liscia(v - j);
        const n = (p: number, q: number): number => nodi[((j + q) % celle) * celle + ((i + p) % celle)]!;
        out[y * LATO + x]! += peso * ((n(0, 0) * (1 - a) + n(1, 0) * a) * (1 - b) + (n(0, 1) * (1 - a) + n(1, 1) * a) * b);
      }
    }
  }
  // Riportate su tutta la scala: servono neri veri tra una nube e l'altra.
  let lo = 1;
  let hi = 0;
  for (const v of out) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return out.map((v) => (v - lo) / (hi - lo));
}

const liscia = (t: number): number => t * t * (3 - 2 * t);
