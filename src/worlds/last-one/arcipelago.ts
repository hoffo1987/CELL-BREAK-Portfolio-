import * as THREE from 'three/webgpu';
import { attribute, cameraWorldMatrix, float, Fn, max, mix, smoothstep, step, uniform, uniformArray, varying, vec4 } from 'three/tsl';
import { clamp, SPRINGS, Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { ARENE, type Partita } from './arene';
import { ANELLO, S } from './isola';
import { incidi, type Lastre, solchi } from './lastre';
import type { Pesi } from './regia';
import { type P2, ritagli } from './ritagli';

/**
 * Le altre arene del gioco, ritagliate nel cielo. A riposo stanno lontane; nella voce «Dieci arene» si dispongono in ruota attorno
 * all'anello, e a ogni scatto quella scelta passa davanti; nel quadro largo si vede la ruota intera; contandole si mettono in cerchio.
 */

const QUANTE = ARENE.length - 1;
/** Quante unità di disegno sta larga un'isola, e a che altezza ha il suo centro. */
const MISURA = 11;
const MEZZO = 0.7;
/** Un pezzo sta davanti al precedente di tanto così, in unità mondo. */
const STRATO = 0.0012;

/** Dove stanno a riposo: x, y, z e larghezza. Le prime sei si vedono attorno all'isola, le altre quando la scheda non copre. */
const LONTANE: readonly (readonly [number, number, number, number])[] = [
  [-1.5, 4.3, -14, 1.7],
  [11.6, 3.1, -20, 2.4],
  [-1, 1.2, -18, 2],
  [8.2, -0.4, -13, 2.1],
  [9.6, -3.7, -15, 1.9],
  [-1.2, -3.5, -16, 1.9],
  [-6.6, 3.6, -15, 2.4],
  [-10.4, 0.2, -18, 2.8],
  [-5, -1.8, -13, 1.8],
  [-13.5, 5.4, -20, 2.6],
];
/** Con lo schermo in piedi, ai lati dell'anello restano due strisce di cielo: tre ci stanno intere, e quella che il bordo taglierebbe esce. */
const IN_PIEDI: Readonly<Record<number, (typeof LONTANE)[number]>> = {
  1: [3.87, 1.45, -17, 1.6],
  2: [-3.96, -0.12, -15, 1.72],
  3: [3.44, -1.18, -13, 1.81],
  8: [-9, -1.8, -13, 1.8],
};
/** Dove passa l'arena scelta, in radianti da mezzogiorno in senso orario: di fianco alla figura, a destra, dove il seno vale 1. */
const SCELTA = Math.PI / 2;
const PASSO = (Math.PI * 2) / QUANTE;
/** A che distanza dalla camera si mettono in cerchio quando le si conta: davanti a tutto. */
const CONTA = 3.2;

const area = (p: readonly P2[]): number => p.reduce((s, q, i) => s + q[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * q[1], 0);

/** Di quanto si sposta ogni vertice perché il pezzo cresca di uno tutto attorno. */
function versoFuori(p: readonly P2[]): P2[] {
  const n = p.length;
  return p.map((q, i): P2 => {
    const [a, b] = [p[(i + n - 1) % n]!, p[(i + 1) % n]!];
    const [la, lb] = [Math.hypot(q[0] - a[0], q[1] - a[1]) || 1, Math.hypot(b[0] - q[0], b[1] - q[1]) || 1];
    const [x, y] = [(q[1] - a[1]) / la + (b[1] - q[1]) / lb, (a[0] - q[0]) / la + (q[0] - b[0]) / lb];
    // Agli spigoli vivi il contorno sporgerebbe come una spina: oltre un certo punto si taglia.
    const k = Math.min(2 / Math.max(0.2, x * x + y * y), 1.6 / Math.max(0.2, Math.hypot(x, y)));
    return [x * k, y * k];
  });
}

/** Tutti i ritagli in una geometria sola. Ogni pezzo c'è due volte: allargato e di carta, dietro a tutti, e poi al suo posto. */
function disegni(): THREE.BufferGeometry {
  const dati = { position: [] as number[], fuori: [] as number[], tono: [] as number[], quale: [] as number[] };
  ritagli().forEach((pezzi, quale) => {
    const dritti = pezzi.map(({ punti, tono }) => ({ tono, punti: area(punti) < 0 ? [...punti].reverse() : punti }));
    const triangoli = dritti.map(({ punti }) => THREE.ShapeUtils.triangulateShape(punti.map(([x, y]) => new THREE.Vector2(x, y)), []));
    for (const orlo of [true, false]) {
      dritti.forEach(({ punti, tono }, k) => {
        const spinta = versoFuori(punti);
        for (const i of triangoli[k]!.flat()) {
          dati.position.push(punti[i]![0], punti[i]![1] - MEZZO, orlo ? 0 : k + 1);
          dati.fuori.push(...(orlo ? spinta[i]! : [0, 0]));
          dati.tono.push(orlo ? 5 : tono);
          dati.quale.push(quale);
        }
      });
    }
  });
  const geometry = new THREE.BufferGeometry();
  for (const [nome, passo] of [['position', 3], ['fuori', 2], ['tono', 1], ['quale', 1]] as const) {
    geometry.setAttribute(nome, new THREE.Float32BufferAttribute(dati[nome], passo));
  }
  return geometry;
}

export type Arcipelago = ReturnType<typeof preparaArcipelago>;

export function preparaArcipelago(lastre: Lastre, partita: Partita, camera: THREE.PerspectiveCamera, reducedMotion: boolean) {
  const geometry = disegni();
  const quale = attribute<'float'>('quale', 'float');
  /** x, y, z e larghezza di ognuna. */
  const posti = Array.from({ length: QUANTE }, (_, i) => new THREE.Vector4(...LONTANE[i]!));
  /** Quanto è scelta, e di quanto dondola. */
  const stati = Array.from({ length: QUANTE }, () => new THREE.Vector2());
  const posto = uniformArray(posti, 'vec4').element(quale.toInt()) as unknown as Vec4Node;
  const stato = uniformArray(stati, 'vec2').element(quale.toInt()) as unknown as Vec2Node;
  /** 0 = lontane, 1 = in ruota: il filo attorno si fa più grosso. */
  const vicine = uniform(0);
  const spente = uniform(1);

  const centro = posto.xyz;
  const asse = (x: number, y: number, z: number): Vec3Node => cameraWorldMatrix.mul(vec4(x, y, z, 0)).xyz as unknown as Vec3Node;
  const lontano = cameraWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz.distance(centro) as unknown as FloatNode;
  const unPixel = lontano.div(lastre.u.focale).mul(lastre.u.grande);
  const scala = posto.w.div(MISURA);
  const p = attribute<'vec3'>('position', 'vec3');
  const largo = scala.mul(MISURA).div(unPixel).mul(0.03).clamp(0, mix(2.1, 3, vicine)).add(stato.x.mul(1.6));
  const piatto = p.xy.mul(scala).add(attribute<'vec2'>('fuori', 'vec2').mul(unPixel).mul(largo));
  const [c, s] = [stato.y.cos(), stato.y.sin()];
  const material = new THREE.MeshBasicNodeMaterial();
  material.positionNode = centro
    .add(asse(1, 0, 0).mul(piatto.x.mul(c).sub(piatto.y.mul(s))))
    .add(asse(0, 1, 0).mul(piatto.x.mul(s).add(piatto.y.mul(c))))
    .add(asse(0, 0, 1).mul(p.z.mul(STRATO))) as unknown as Vec3Node;

  const tono = varying(float(attribute<'float'>('tono', 'float'))) as unknown as FloatNode;
  const riga = varying(p.xy.mul(scala).div(lastre.passoA(lontano))) as unknown as Vec2Node;
  const chi = varying(quale) as unknown as FloatNode;
  // Quante unità di schermo è larga: piccole piccole, le facce tratteggiate della roccia restano nere.
  const grandezza = varying(scala.mul(MISURA).div(unPixel)) as unknown as FloatNode;
  material.outputNode = Fn(() => {
    const { solco } = solchi(riga.x.mul(0.94).add(riga.y.mul(0.34)) as unknown as FloatNode, riga.y.mul(0.94).sub(riga.x.mul(0.34)).div(9) as unknown as FloatNode);
    const misto = step(0.5, tono).mul(step(tono, 1.9));
    const scavo = tono.mul(mix(1, smoothstep(70, 130, grandezza), misto));
    const lastra = incidi(scavo.min(4) as unknown as FloatNode, solco, float(0.14) as unknown as FloatNode).toVar();
    // Zero in z: contro il cielo nero basta il filo attorno.
    const buie = step(0.5, spente);
    return vec4(max(lastra.x, buie), lastra.y.mul(float(1).sub(buie)), buie.mul(float(1).sub(lastre.u.spoglio)), float(0.2).add(chi.mul(0.05)));
  })() as unknown as Vec4Node;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'arcipelago';
  mesh.frustumCulled = false;

  /** Di quanti scatti ha girato la ruota: cresce sempre, così dalla decima alla prima non torna indietro. */
  const ruota = new Spring(SPRINGS.rotation, 0);
  let arena = 0;
  const meta = new THREE.Vector4();
  const anello = new THREE.Vector3(...ANELLO.centro);
  anello.y -= 4.5;
  anello.multiplyScalar(S);

  const punto = new THREE.Vector3();
  const trovata = new THREE.Vector3();
  let siTocca = false;
  const sporte = new Float32Array(QUANTE);
  /** 1 = è l'arena in cui si gioca: sta nel disco, non anche nel cielo. */
  const presenti = new Float32Array(QUANTE);
  return {
    mesh,
    spente,
    /** L'arena sotto il raggio (da 1 a 10), o 0. `dove` riceve il suo posto. */
    sotto(raggio: THREE.Ray, dove = trovata): number {
      if (!siTocca) return 0;
      let numero = 0;
      let vicina = Infinity;
      for (let i = 0; i < QUANTE; i++) {
        const { x, y, z, w: larga } = posti[i]!;
        if (arena === i + 1) continue;
        const d = raggio.origin.distanceTo(punto.set(x, y, z));
        if (d > vicina || raggio.distanceSqToPoint(punto) > (larga * 0.46) ** 2) continue;
        [numero, vicina] = [i + 1, d];
        dove.copy(punto);
      }
      return numero;
    },
    /**
     * `chiamate` 0-1: qualcuno le sta contando, e si mettono in cerchio nella `finestra` libera (pixel veri), una dopo l'altra.
     * `puntata` (da 1 a 10, o 0): quella sotto la mano. `via` 0-1: si fanno da parte, c'è altro da guardare.
     */
    update(dt: number, time: number, w: Pesi, chiamate: number, puntata: number, via: number, finestra: THREE.Vector4, dimensioni: THREE.Vector2): void {
      if (partita.arena !== arena) {
        // La home non è un'arena: la ruota resta dov'è.
        if (partita.arena > 0) {
          const salto = arena === 0 ? partita.arena - 1 - (Math.round(ruota.target) % QUANTE) : partita.arena - arena;
          ruota.target += ((salto % QUANTE) + QUANTE) % QUANTE;
        }
        arena = partita.arena;
        if (reducedMotion) ruota.snap(ruota.target);
      }
      const giro = ruota.step(dt);
      const inRuota = Math.min(1, w.arene + w.largo);
      const quantoLargo = inRuota > 0.001 ? w.largo / inRuota : 0;
      const sfuma = inRuota * inRuota * (3 - 2 * inRuota);
      siTocca = w.senza3d + w.seme + w.pezzi < 0.4;
      // Da vicino, tra i piedi di chi sta in primo piano, un'isola lontana sarebbe solo una macchia; dal basso finirebbe nei denti della carta.
      // Sulla stampa ferma basta l'emblema, e nominando i pezzi deve vedersi solo l'oggetto.
      const vanno = 1 - Math.min(1, via + w.memoria + w.festa + w.diretta + w.ruoli + w.senza3d + w.sotto + w.pezzi);
      const isInPiedi = camera.aspect < 1;
      vicine.value = Math.max(inRuota, chiamate);
      const raggio = 2.62 + 1.18 * quantoLargo;
      const passo = (k: number): number => (reducedMotion ? 1 : Math.min(1, dt * k));
      /** Unità mondo per pixel, dove stanno in cerchio. */
      const perPixel = (2 * CONTA) / (camera.projectionMatrix.elements[5]! * dimensioni.y);
      for (let i = 0; i < QUANTE; i++) {
        const dove = posti[i]!;
        const [x, y, z, larga] = (isInPiedi && IN_PIEDI[i]) || LONTANE[i]!;
        const ferma = reducedMotion ? 0 : Math.sin(time * 0.35 + i * 1.7);
        const qui = arena === i + 1 ? 1 : 0;
        const sporge = puntata === i + 1 ? 1 : 0;
        sporte[i]! += (sporge - sporte[i]!) * passo(14);
        presenti[i]! += (qui - presenti[i]!) * passo(7);
        const stato = stati[i]!;
        stato.x += (Math.max(sporge, qui * inRuota) - stato.x) * passo(12);
        stato.y = reducedMotion ? 0 : Math.sin(time * 0.5 + i * 2.3) * 0.035 + Math.sin(time * 9) * 0.05 * sporte[i]!;
        dove.set(x, y + ferma * 0.12, z, larga * vanno * (1 - presenti[i]!) * (1 + 0.16 * sporte[i]!));
        if (inRuota > 0.001) {
          const a = SCELTA + (i - giro) * PASSO;
          // Chi passa davanti cresce e viene avanti; chi gira sotto sparisce, o finirebbe tra i lumi dell'isola.
          const fianco = Math.sin(a);
          const davanti = Math.max(0, fianco) ** 6;
          const sotto = Math.cos(a) > 0 ? 1 : clamp(fianco * 3 - 0.8, 0, 1);
          meta.set(
            // Nel quadro largo quella scelta, che è la più grande, rientra: a raggio pieno uscirebbe dal bordo.
            anello.x + fianco * raggio * (1 + (0.06 - 0.2 * davanti) * quantoLargo),
            anello.y + Math.cos(a) * raggio * (0.86 + 0.04 * quantoLargo) + 0.2 - 0.55 * quantoLargo + ferma * 0.03,
            anello.z - 0.55 + davanti * 0.5 - Math.cos(a) * 1.6 * quantoLargo,
            (1.2 + davanti * 0.95 + 0.35 * quantoLargo) * (1 + 0.12 * sporte[i]!) * (sotto + (1 - sotto) * quantoLargo),
          );
          dove.lerp(meta, sfuma);
          // Stessa grandezza e stesso posto sullo schermo, ma più vicine: passano davanti ai lumi dell'isola.
          const accosta = 1 - 0.55 * w.arene;
          punto.set(dove.x, dove.y, dove.z).sub(camera.position).multiplyScalar(accosta).add(camera.position);
          dove.set(punto.x, punto.y, punto.z, dove.w * accosta);
        }
        const viene = chiamate > 0.001 ? Math.min(1, Math.max(0, chiamate * 1.9 - i * 0.09)) : 0;
        if (viene === 0) continue;
        const a = i * PASSO;
        const raggioX = finestra.z * 0.78;
        const raggioY = finestra.w * 0.76;
        punto.set(
          (finestra.x + Math.sin(a) * raggioX - dimensioni.x / 2) * perPixel,
          (dimensioni.y / 2 - finestra.y + Math.cos(a) * raggioY + ferma * 3) * perPixel,
          -CONTA,
        ).applyMatrix4(camera.matrixWorld);
        // Un filo più grandi del giusto quando arrivano, poi si assestano.
        const colpo = 1 + 0.35 * Math.sin(Math.PI * viene) * (1 - viene);
        meta.set(punto.x, punto.y, punto.z, Math.min(raggioX, raggioY) * 0.56 * perPixel * colpo);
        dove.lerp(meta, viene * viene * (3 - 2 * viene));
      }
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
