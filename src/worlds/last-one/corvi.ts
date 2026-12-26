import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { abs, attribute, cameraPosition, distance, float, instanceIndex, mix, positionGeometry, positionView, sin, step, uniformArray, vec3, vec4 } from 'three/tsl';
import type { ArtifactEvent, ArtifactRig } from '../../engine/artifacts/types';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Partita } from './arene';
import { ANELLO, caso, type Faccia, geometria, type P3, S } from './isola';
import { dati, type Lastre, matriciDi, pezzoDi, SENZA_FILO } from './lastre';
import type { Lumi } from './lumi';

/**
 * Sette corvi. Stanno sull'anello, sugli scogli, sull'asta della bandiera; quando un lume si spegne, uno ci va a posarsi sopra.
 * A toccarli, a inciderci vicino o a ogni colpo forte prendono il volo e tornano altrove.
 */

const QUANTI = 7;
/** Più grandi del vero, come in ogni incisione che li usa per dire qualcosa. */
const GRANDE = 0.33;
/** Il filo di carta attorno, in pixel di uno schermo alto 800, e quanto è grande il bersaglio per la mano. */
const FILO = 2.5;
const PRESA = 21;
/** Da quanti pixel per unità di mondo si vedono le penne. */
const PENNE = 230;
const { sin: sen, cos, PI, max, min, hypot, abs: abs1 } = Math;

interface Corvo {
  corpo: THREE.Object3D;
  /** Da dove a dove, e a che punto del volo è: 1 = posato. */
  da: THREE.Vector3;
  su: THREE.Vector3;
  verso: number;
  q: number;
  dura: number;
  curva: THREE.Vector3;
  /** Secondi al prossimo volo e al prossimo scatto della testa. */
  riposo: number;
  scatto: number;
  yaw: number;
  guarda: number;
  fase: number;
}

/** In volo non passa mai più vicino di così all'occhio, in unità mondo: un'ala contro l'obiettivo coprirebbe tutta la stampa. */
const LARGO = 1.9;

/** Posato sta impettito, inclinato di tanto; le zampe scendono dritte sotto di lui. */
const POSA = 0.62;
const ZAMPE = 0.36;

/** Un corpo a sezioni di cinque lati, dalla punta del becco alla coda. La testa guarda in basso di quanto il corpo si alza. */
function corpo(): Faccia[] {
  const sezioni = [
    [0.76, 0.02, 0.004, 0.004], [0.63, 0.09, 0.04, 0.05], [0.52, 0.145, 0.065, 0.08], [0.45, 0.18, 0.11, 0.12], [0.3, 0.2, 0.125, 0.135], [0.19, 0.13, 0.115, 0.13],
    [0.02, 0.04, 0.175, 0.2], [-0.17, 0, 0.18, 0.18], [-0.38, 0, 0.11, 0.1], [-0.5, 0, 0.1, 0.035], [-0.88, -0.02, 0.15, 0.012],
  ] as const;
  const punto = ([z, y, rx, ry]: readonly [number, number, number, number], k: number): P3 => [sen((k / 5) * 2 * PI) * rx, y + cos((k / 5) * 2 * PI) * ry, z];
  const facce: Faccia[] = [];
  for (let n = 0; n < sezioni.length - 1; n++) {
    for (let k = 0; k < 5; k++) facce.push([punto(sezioni[n + 1]!, k), punto(sezioni[n]!, k), punto(sezioni[n]!, k + 1), punto(sezioni[n + 1]!, k + 1)]);
  }
  facce.push([4, 3, 2, 1, 0].map((k) => punto(sezioni.at(-1)!, k)));
  // Le zampe: due stecchi piatti con le dita in avanti, disegnati già dritti per quando il corpo è inclinato.
  const dritto = (x: number, y: number, z: number): P3 => [x, y * cos(POSA) - z * sen(POSA), y * sen(POSA) + z * cos(POSA)];
  for (const x of [-0.07, 0.07]) {
    for (const l of [0.03, -0.03]) facce.push([dritto(x, -0.08, -l), dritto(x, -0.08, l), dritto(x, -ZAMPE, l), dritto(x, -ZAMPE, -l)]);
    facce.push([dritto(x - 0.06, -ZAMPE, 0.12), dritto(x + 0.06, -ZAMPE, 0.12), dritto(x, -ZAMPE, -0.08)]);
  }
  return facce;
}

/** Un'ala aperta: due pezzi e le penne separate in fondo. Va guardata da sopra e da sotto. */
function ala(lato: 1 | -1): Faccia[] {
  const p = (x: number, z: number): P3 => [x * lato, 0.09, z];
  const pezzi = [
    [p(0.1, 0.22), p(0.5, 0.3), p(0.52, -0.2), p(0.1, -0.2)],
    [p(0.5, 0.3), p(0.98, 0.1), p(0.8, -0.08), p(0.52, -0.2)],
    [p(0.98, 0.1), p(1.34, -0.22), p(0.86, -0.06)],
    [p(0.86, -0.06), p(1.12, -0.38), p(0.74, -0.12)],
    [p(0.74, -0.12), p(0.86, -0.46), p(0.6, -0.18)],
    [p(0.6, -0.18), p(0.6, -0.46), p(0.44, -0.2)],
    [p(0.44, -0.2), p(0.36, -0.42), p(0.22, -0.2)],
  ];
  return pezzi.flatMap((f): Faccia[] => [f, [...f].reverse().map(([x, y, z]): P3 => [x, y - 0.012, z])]);
}

/** Da che parte cresce il contorno: attorno all'asse per il corpo, dal centro della penna in fuori per le ali. */
function conContorno(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const [posti, normali, ali] = [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getAttribute('ala')];
  const fuori = new Float32Array(posti.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < posti.count; i++) {
    v.fromBufferAttribute(posti, i);
    if (ali.getX(i)) v.set((abs1(v.x) - 0.6) / 0.74, normali.getY(i) * 0.35, (v.z + 0.06) / 0.36);
    else v.set(v.x, v.y - 0.1, abs1(v.z) > 0.5 ? Math.sign(v.z) * 0.2 : 0);
    v.normalize().toArray(fuori, i * 3);
  }
  geometry.setAttribute('fuori', new THREE.BufferAttribute(fuori, 3));
  return geometry;
}

export type Corvi = ReturnType<typeof preparaCorvi>;

export function preparaCorvi(
  rig: ArtifactRig, lastre: Lastre, lumi: Lumi, partita: Partita, camera: THREE.Camera, reducedMotion: boolean, emit: (event: ArtifactEvent) => void,
) {
  const r = caso('corvi');
  const pezzi = [
    pezzoDi(geometria(corpo()), 'rubber', 880, { ala: 0 }),
    pezzoDi(geometria(ala(1)), 'rubber', 881, { ala: 1 }),
    pezzoDi(geometria(ala(-1)), 'rubber', 881, { ala: -1 }),
  ];
  const unita = conContorno(mergeGeometries(pezzi));
  for (const pezzo of pezzi) pezzo.dispose();
  const geometry = new THREE.InstancedBufferGeometry();
  for (const [nome, valori] of Object.entries(unita.attributes)) geometry.setAttribute(nome, valori);
  geometry.instanceCount = QUANTI;

  // ---------------------------------------------------------------- dove ci si posa
  /** La cima di un pezzo, misurata la prima volta che serve: il mondo può nascere a partita finita, col blocco della bandiera ancora a scala zero. */
  const cimaDi = (nome: string, fuori = 0): (() => THREE.Vector3) => {
    const gruppo = rig.root.getObjectByName(nome)!;
    const misura = (): THREE.Vector3 => {
      const scatola = new THREE.Box3();
      const parziale = new THREE.Box3();
      gruppo.updateWorldMatrix(true, true);
      const inversa = gruppo.matrixWorld.clone().invert();
      gruppo.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        parziale.setFromBufferAttribute(o.geometry.getAttribute('position') as THREE.BufferAttribute);
        scatola.union(parziale.applyMatrix4(o.matrixWorld).applyMatrix4(inversa));
      });
      return new THREE.Vector3((scatola.min.x + scatola.max.x) / 2, scatola.max.y + fuori, (scatola.min.z + scatola.max.z) / 2);
    };
    let punto: THREE.Vector3 | undefined;
    const mondo = new THREE.Vector3();
    return () => gruppo.localToWorld(mondo.copy((punto ??= misura())));
  };
  const anello = rig.parts.find((part) => part.id === 'anello')!.object;
  const sullAnello = (a: number): (() => THREE.Vector3) => {
    const punto = new THREE.Vector3(ANELLO.centro[0] + sen(a) * 7.28, ANELLO.centro[1] + cos(a) * 7.28, ANELLO.centro[2]).multiplyScalar(S);
    const mondo = new THREE.Vector3();
    return () => anello.localToWorld(mondo.copy(punto));
  };
  const fuori = [...[-0.62, 0.34, 0.52, 1.02].map(sullAnello), ...[0, 1, 2, 3].map((n) => cimaDi(`scoglio-${n}`))];
  const posatoi = [...fuori, cimaDi('bandiera', 0.1)];
  /** Dopo i posatoi fissi, uno per ogni lume spento. */
  const candela = new THREE.Vector3();
  const punto = (n: number): THREE.Vector3 => (n < posatoi.length ? posatoi[n]!() : lumi.posa(n - posatoi.length, candela));
  /** A partita finita sull'isola non ci si posa più: i blocchi cadono, e chi è rimasto in piedi dev'essere solo. */
  const regge = (n: number): boolean => n < fuori.length || (partita.inPiedi > 1 && (n < posatoi.length || partita.vivi[n - posatoi.length]! < 0.05));
  const libero = (n: number): boolean => regge(n) && !corvi.some((c) => c.verso === n);

  const corpi = Array.from({ length: QUANTI }, () => {
    const o = new THREE.Object3D();
    o.rotation.order = 'YXZ';
    return o;
  });
  const corvi: Corvo[] = [];
  /** Posati si mettono di profilo, dalla parte da cui arrivavano: di fronte un corvo nero è una macchia. */
  const diProfilo = (yaw: number): number => (sen(yaw) < 0 ? -1 : 1) * r.tra(1.05, 1.75);
  corpi.forEach((o, i) => {
    const n = [1, 3, 0, 4, 8, 6, 7][i]!;
    const yaw = diProfilo(r() - 0.5);
    corvi.push({
      corpo: o, da: new THREE.Vector3(), su: new THREE.Vector3(), curva: new THREE.Vector3(), verso: n, q: 1, dura: 1,
      riposo: r.tra(4, 16), scatto: r(), yaw, guarda: yaw, fase: r() * 6,
    });
  });

  // ---------------------------------------------------------------- materia
  /** Apertura delle ali e battito. */
  const stati = corpi.map(() => new THREE.Vector4());
  const stato = uniformArray(stati, 'vec4').element(instanceIndex) as unknown as Vec4Node;
  const qualeAla = attribute<'float'>('ala', 'float');
  const p = positionGeometry;
  const lungo = abs(p.x).sub(0.1).max(0);
  const battito = sin(stato.y).mul(0.75).add(0.16).mul(stato.x);
  const punta = sin(stato.y.sub(0.9)).mul(0.6).mul(stato.x);
  const oltre = lungo.sub(0.4).max(0);
  const aperta = vec3(qualeAla.mul(float(0.1).add(lungo.mul(battito.cos()))), p.y.add(lungo.mul(battito.sin())).add(oltre.mul(punta)), p.z);
  // Chiusa si ripiega contro il fianco: la corda diventa altezza e la punta va verso la coda.
  const chiusa = vec3(qualeAla.mul(float(0.185).sub(lungo.mul(0.07))), p.z.mul(0.42).sub(lungo.mul(0.1)).add(0.12), p.z.mul(0.1).sub(lungo.mul(0.78)).add(0.16));
  const segue = matriciDi(corpi, float(instanceIndex) as unknown as FloatNode);
  // In volo le zampe si ritirano sotto la pancia.
  const corpoVivo = vec3(p.x, mix(p.y, p.y.max(-0.16), stato.x), p.z);
  const posizione = mix(corpoVivo, mix(chiusa, aperta, stato.x), abs(qualeAla)) as unknown as Vec3Node;
  const { focale, grande } = lastre.u;
  // Da lontano le penne sarebbero solo rumore: resta la sagoma piena, con il filo di carta attorno.
  const vicini = step(PENNE, focale.div(grande).div(positionView.z.negate()));
  const material = lastre.materia({ segue, posizione, ritocca: (tono) => mix(float(SENZA_FILO), tono, vicini) as unknown as FloatNode });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'corvi';
  mesh.castShadow = true;

  // Neri su raggi neri non si vedrebbero: chi incide lascia attorno all'animale un filo di carta, sempre dello stesso spessore.
  const f = attribute<'vec3'>('fuori', 'vec3');
  const filoAperta = vec3(qualeAla.mul(f.x.mul(battito.cos()).sub(f.y.mul(battito.sin()))), f.x.mul(battito.sin()).add(f.y.mul(battito.cos())), f.z);
  const filoChiusa = vec3(qualeAla.mul(f.y.negate()), f.z, f.x.negate());
  const conAla = mix(f, mix(filoChiusa, filoAperta, stato.x), abs(qualeAla));
  const spesso = distance(cameraPosition, segue.mul(vec4(0, 0, 0, 1)).xyz).mul(grande).mul(FILO / GRANDE).div(focale);
  // Il filo di un'ala chiusa sta in mezzo al corpo: ne esce solo dove finisce la sagoma, non attorno a ogni penna.
  const dentro = vec3(qualeAla.mul(step(0, f.y)).mul(float(1).sub(stato.x)).mul(-0.17), 0, 0);
  const carta = lastre.materia({
    segue,
    posizione: posizione.add(conAla.mul(spesso)).add(dentro) as unknown as Vec3Node,
    ritocca: () => float(4.6) as unknown as FloatNode,
    buio: float(SENZA_FILO) as unknown as FloatNode,
  });
  carta.side = THREE.BackSide;
  const contorno = new THREE.Mesh(geometry, carta);
  contorno.name = 'filo dei corvi';
  for (const cosa of [mesh, contorno]) {
    cosa.frustumCulled = false;
    Object.assign(cosa.userData, dati(GRANDE));
  }
  const group = new THREE.Group().add(mesh, contorno);

  const via = new THREE.Vector3();
  const prima = new THREE.Vector3();
  /** Un posatoio libero a caso; i lumi spenti piacciono di più. */
  function altrove(c: Corvo): number {
    const scelte: number[] = [];
    for (let n = 0; n < posatoi.length + 24; n++) if (libero(n)) scelte.push(n, ...(n >= posatoi.length ? [n, n] : []));
    return scelte[Math.floor(r() * scelte.length)] ?? c.verso;
  }
  function vola(c: Corvo, forte: number): void {
    if (reducedMotion) {
      // Senza volo: al prossimo fotogramma è già là.
      c.verso = altrove(c);
      return;
    }
    c.da.copy(c.corpo.position);
    c.verso = altrove(c);
    c.su.copy(punto(c.verso));
    // Si allontana dall'isola, gira largo e scende: più è spaventato più va lontano.
    via.set(c.da.x + c.su.x, 0, c.da.z + c.su.z + 0.6).normalize();
    c.curva.set((c.da.x + c.su.x) / 2 + via.x * (0.9 + forte * 1.5), max(c.da.y, c.su.y) + 0.9 + forte * 0.7, (c.da.z + c.su.z) / 2 + via.z * (0.8 + forte));
    c.dura = 1.25 + c.da.distanceTo(c.curva) * 0.36 + c.su.distanceTo(c.curva) * 0.3;
    c.q = 0;
    c.riposo = r.tra(7, 20);
  }

  const vicino = new THREE.Vector3();
  /** Quello sotto il puntatore: apre un poco le ali, pronto a scappare. */
  let allerta = -1;
  return {
    group,
    /** Il corvo posato sotto il raggio, o -1. `dove` riceve il suo posto. */
    sotto(raggio: THREE.Ray, dove = vicino): number {
      for (let i = 0; i < QUANTI; i++) {
        const c = corvi[i]!;
        if (c.q < 1) continue;
        const presa = max(0.15, (PRESA * grande.value * raggio.origin.distanceTo(c.corpo.position)) / focale.value);
        if (raggio.distanceSqToPoint(dove.copy(c.corpo.position)) < presa * presa) return i;
      }
      return -1;
    },
    guarda: (i: number): void => void (allerta = i),
    tocca(i: number): void {
      if (corvi[i]!.q >= 1) vola(corvi[i]!, 1);
      emit({ type: 'sfx', id: 'paper_slide', gain: 0.4, rate: 1.9 });
    },
    /** Tutti quelli entro `raggio` da un punto del mondo se ne vanno. */
    spaventa(dove: THREE.Vector3, raggio: number): void {
      for (const c of corvi) if (c.q >= 1 && c.corpo.position.distanceToSquared(dove) < raggio * raggio) vola(c, 0.8);
    },
    /** La sgorbia ci è passata vicino: `x` e `y` in pixel di uno schermo alto 800, dal centro. */
    sfiora(x: number, y: number, aspect: number): void {
      for (const c of corvi) {
        if (c.q < 1) continue;
        vicino.copy(c.corpo.position).project(camera);
        if (hypot(vicino.x * aspect * 400 - x, vicino.y * 400 - y) < 60) vola(c, 1);
      }
    },
    update(dt: number, time: number): void {
      for (let i = 0; i < QUANTI; i++) {
        const c = corvi[i]!;
        const { corpo: o } = c;
        const posato = c.q >= 1;
        if (posato) {
          c.riposo -= dt;
          c.scatto -= dt;
          const perso = !regge(c.verso);
          if (perso && reducedMotion) c.verso = altrove(c);
          if (!reducedMotion && (c.riposo < 0 || perso)) vola(c, perso ? 0.8 : 0.25);
          else o.position.copy(punto(c.verso));
          if (c.scatto < 0) {
            c.scatto = r.tra(0.5, 2.6);
            if (!reducedMotion) c.guarda = c.yaw + r.tra(-0.5, 0.5);
          }
          // Gli uccelli non girano piano: scattano.
          const posa = -POSA * (i === allerta ? 0.4 : 1) + (reducedMotion ? 0 : sen(time * 1.3 + i) * 0.04);
          o.rotation.set(o.rotation.x + (posa - o.rotation.x) * min(1, dt * 11), o.rotation.y + (c.guarda - o.rotation.y) * min(1, dt * 22), 0);
          o.position.y += ZAMPE * GRANDE;
          stati[i]!.x += ((i === allerta ? 0.42 : 0) - stati[i]!.x) * min(1, dt * 12);
        } else {
          // Il posto dove andava non c'è più: scarta a mezz'aria.
          if (!regge(c.verso)) vola(c, 0.4);
          c.q = min(1, c.q + dt / c.dura);
          const q = c.q < 0.5 ? 2 * c.q * c.q * 0.6 + c.q * 0.4 : 1 - ((1 - c.q) ** 2 * 1.2 + (1 - c.q) * 0.4);
          c.su.copy(punto(c.verso));
          prima.copy(o.position);
          const u = 1 - q;
          o.position.set(
            u * u * c.da.x + 2 * u * q * c.curva.x + q * q * c.su.x,
            u * u * c.da.y + 2 * u * q * c.curva.y + q * q * (c.su.y + ZAMPE * GRANDE),
            u * u * c.da.z + 2 * u * q * c.curva.z + q * q * c.su.z,
          );
          const occhio = camera.position;
          const lontano = max(0.001, o.position.distanceTo(occhio));
          o.position.sub(occhio).multiplyScalar(hypot(lontano, LARGO * sen(PI * q)) / lontano).add(occhio);
          via.subVectors(o.position, prima);
          const d = hypot(via.x, via.z);
          if (d > 1e-5) {
            const yaw = Math.atan2(via.x, via.z);
            const storto = ((yaw - o.rotation.y + PI * 3) % (2 * PI)) - PI;
            o.rotation.set(-Math.atan2(via.y, d) * 0.7, o.rotation.y + storto * min(1, dt * 9), max(-0.9, min(0.9, -storto * 1.6)));
          }
          // Batte forte in salita e plana in discesa.
          c.fase += dt * (via.y > 0 ? 23 : 9);
          stati[i]!.x += (1 - stati[i]!.x) * min(1, dt * 16);
          if (c.q === 1) {
            c.yaw = c.guarda = diProfilo(o.rotation.y);
            c.scatto = 0.6;
          }
        }
        stati[i]!.y = c.fase;
        o.scale.setScalar(GRANDE);
        o.updateMatrixWorld();
      }
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      carta.dispose();
    },
  };
}
