import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import { attribute, exp, float, fract, int, mix, positionLocal, smoothstep, step, texture, uniformArray, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec3Node } from '../../engine/worlds/types';
import { asta, creaMetallo, fondi, type Pezzetto, posa, sposta, vite } from './ferramenta';
import { TACCA, TACCHE } from './giostra';
import { type Notte, VERBI } from './notte';
import type { Officina } from './officina';
import { angolo, PASSI, piega, RAGGIO, solidiConMisure, soloFacce, stretto } from './pezzi';

const { cos, sin, PI } = Math;

/** Dove aspettano le maschere, in angoli della corona: davanti a sinistra e a destra, poi dietro. Come nell'oggetto. */
export const FERRI = [PI - PI / 8, PI / 8, -PI + PI / 8, -PI / 8] as const;
const ALTO_FERRO = 0.5;
/** Le candele sono alte ognuna come nel gioco: si sono consumate una alla volta. */
const ALTE = [0.4, 0.49, 0.36, 0.42, 0.33, 0.46, 0.38, 0.44] as const;
const RAGGIO_CANDELE = stretto(3.9526);
/** I pioli sotto le doghe, uno per tacca: sono loro a muovere il carillon. */
export const RAGGIO_PIOLI = 1.52;
/** Le lampadine sul bordo: quattro per doga. Quelle del modello sono sei facce bianche, da vicino non reggono. */
const LAMPADINE = { quante: PASSI * 4, raggio: stretto(4.15), alta: 0.082 } as const;
const isLampadina = ({ min, max }: THREE.Box3): boolean => min.x > 4.05 && min.y > 0.03 && max.z - min.z < 0.09;
/** Quanto si volta verso il centro una maschera sul suo ferro. */
const VOLTATA = 0.24;
/** Di quanto sale il pignone, per togliersi da davanti alla stanza. */
const SALE = 0.36;
const liscia = (t: number): number => t * t * (3 - 2 * t);

/**
 * La corona è il piatto di un carillon: doghe, denti, candele e ferri girano insieme, spinti dalla mano o dalla lettura.
 * Staffa, pignoni e manovella restano al loro posto e girano su sé stessi.
 */
export function creaCorona(officina: Officina, notte: Notte, nuvole: THREE.Texture) {
  const { keep, prendi, nodo, materia, gemello, environment } = officina;
  const posaCorona = nodo('ruota').parent!;
  /** Quanto è accesa ogni candela, per la cera e per il legno che ha intorno. */
  const accese = new Array<number>(PASSI).fill(1);
  const accesa = uniformArray(accese, 'float');

  // ---------------------------------------------------------------- legno e ottone del modello
  const vernice = (m: THREE.MeshStandardNodeMaterial): Vec3Node => {
    // La vernice dei pannelli è quella del carnevale. Qui è rosso vino: il rosa appartiene a "chiamare".
    const colore = texture(m.map!, uv()).rgb.toVar();
    return mix(colore, colore.mul(vec3(0.34, 1.3, 0.35)), smoothstep(0.004, 0.03, colore.b.sub(colore.g))) as unknown as Vec3Node;
  };
  const comune = materia(prendi('doga_a').material, 'corona', (m, emette) => {
    m.colorNode = vec4(vernice(m), 1);
    // I denti del modello non hanno il fondo: nessuno li aveva mai guardati da sotto.
    m.side = THREE.DoubleSide;
    return emette.mul(0.9) as unknown as Vec3Node;
  });
  const consumato = materia(prendi('doga_a').material, 'corona-piatto', (m, emette) => {
    const p = positionLocal;
    const raggio = p.xz.length().toVar();
    const giro = p.z.atan(p.x).div(PI / 4).toVar();
    // Quanto dista la candela più vicina: attorno ci sono cera caduta e nero di fumo.
    const fianco = fract(giro.add(0.5)).sub(0.5).mul(PI / 4).mul(raggio);
    const macchia = texture(nuvole, p.xz.mul(0.9)).toVar();
    const vicino = vec2(fianco, raggio.sub(RAGGIO_CANDELE)).length().add(macchia.b.sub(0.5).mul(0.13)).toVar();
    const sopra = step(0, p.y);
    const fumo = smoothstep(0.27, 0.09, vicino).mul(sopra);
    const cera = smoothstep(0.135, 0.12, vicino.add(macchia.g.sub(0.6).mul(0.05))).mul(sopra);
    const usura = smoothstep(0.2, 0.75, macchia.r.mul(0.65).add(texture(nuvole, vec2(giro.mul(1.7), raggio.mul(9))).r.mul(0.35)));
    m.colorNode = vec4(mix(vernice(m).mul(mix(0.68, 1.1, usura)).mul(float(1).sub(fumo.mul(0.72))), vec3(0.78, 0.69, 0.5), cera), 1);
    const ruvida = texture(m.roughnessMap!, uv()).g.mul(m.roughness);
    m.roughnessNode = ruvida.add(fumo.mul(0.3)).add(usura.oneMinus().mul(0.16)).sub(cera.mul(0.2)).clamp(0.08, 1) as unknown as FloatNode;
    // Ogni candela scalda le doghe che ha intorno: spenta lei, si spengono anche loro.
    const dove = giro.add(2 + PASSI).toVar();
    const scalda = (quale: THREE.Node<'float'>): FloatNode => accesa.element(int(quale.floor().mod(PASSI))) as unknown as FloatNode;
    const calore = mix(scalda(dove), scalda(dove.add(1)), smoothstep(0.2, 0.8, fract(dove)));
    return emette.mul(calore.mul(0.85).add(0.15)).mul(fumo.mul(0.5).oneMinus()) as unknown as Vec3Node;
  });

  const doga = (nome: string): THREE.BufferGeometry => {
    const { geometry } = prendi(nome);
    return piega(soloFacce(geometry, solidiConMisure(geometry).filter(({ scatola }) => !isLampadina(scatola))));
  };
  const doghe = [doga('doga_a'), doga('doga_b')] as const;
  const settore = piega(prendi('ruota_settore').geometry);
  const girate = (quale: (i: number) => THREE.BufferGeometry): THREE.BufferGeometry =>
    keep(mergeGeometries(Array.from({ length: PASSI }, (_, i) => quale(i).clone().rotateY(-(angolo(i) + PI / PASSI)))));
  gemello({ segue: posaCorona, dito: 'doga-0', inGiro: true }, girate((i) => doghe[i % 2]!), consumato);
  gemello({ segue: 'ruota', inGiro: true, ombra: false }, girate(() => settore), comune);
  for (const g of [...doghe, settore]) g.dispose();
  // Il pignone e la sua staffa stanno proprio davanti alla stanza: vedi `sgombra`.
  const davanti = [
    gemello({ segue: 'pignone_grande' }, prendi('pignone_grande').geometry, comune),
    gemello({ segue: 'staffa' }, prendi('staffa_grande').geometry, comune),
  ];
  gemello({ segue: 'pignone_piccolo' }, prendi('pignone_piccolo').geometry, comune);
  gemello({ segue: 'manovella' }, prendi('manovella').geometry, comune);
  gemello({ segue: 'manovella_perno' }, prendi('manovella_perno').geometry, comune);

  // ---------------------------------------------------------------- cera, sotto della corona, ferri
  const metallo = keep(creaMetallo(nuvole));
  gemello({ segue: posaCorona, dito: 'doga-0', inGiro: true, ombra: false }, keep(fondi(sottoLaCorona())), metallo);
  // Nel modello è crema, e tra le candele sembra cera colata: brunita si legge come una lancetta, e indica quella che si spegne adesso.
  gemello({ segue: 'lancetta', inGiro: true, ombra: false }, keep(fondi([[piega(prendi('lancetta').geometry), 'brunito']])), metallo);
  const cera = keep(materiaCera(accesa));
  gemello({ segue: posaCorona, dito: 'candela-0', inGiro: true }, keep(mergeGeometries(ALTE.map((alta, i) => candela(i, alta)))), cera);
  const ferri = new THREE.InstancedMesh(keep(fondi(ferroDaMaschera())), metallo, FERRI.length);
  ferri.frustumCulled = false;
  ferri.castShadow = ferri.receiveShadow = true;
  environment.add(ferri);

  // ---------------------------------------------------------------- pose
  const maschere = VERBI.map(nodo);
  const stoppini = Array.from({ length: PASSI }, (_, i) => nodo(`fiamma-${i}`));
  const [grande, piccolo, manovella, ruota] = ['pignone_grande', 'pignone_piccolo', 'manovella', 'ruota'].map(nodo) as [
    THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D,
  ];
  const giro = new THREE.Matrix4();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  /** Sui ferri le maschere restano indietro quando il piatto parte, e dondolano quando si ferma. */
  const dondola = new Spring({ stiffness: 60, damping: 5.2 });
  let velocitaPrima = 0;
  let donoPrima = 0;

  /** Quanto una maschera è sul suo ferro, 0-1: solo lì segue il piatto. */
  const sulFerro = (i: number): number => {
    const { volto, prima, volo, dono } = notte;
    // Verso la luna ci va dal tuo volto; quando torna, torna sul ferro.
    if (i === 2 && dono > 0) return dono < donoPrima ? 1 - liscia(dono) : 0;
    if (volto === i + 1) return volo < 1 ? 1 - liscia(volo) : 0;
    if (prima === i + 1 && volo < 1) return liscia(volo);
    return 1;
  };

  /** Prima che si calcolino le matrici: porta in giro ciò che sta sul piatto e fa girare ciò che ne è mosso. `scossa` è solo della manovella. */
  const gira = (giri: number, velocita: number, scossa: number, dt: number): void => {
    dondola.kick(clamp(velocitaPrima - velocita, -1.4, 1.4) * 0.9);
    velocitaPrima = velocita;
    const sbanda = dondola.step(dt);
    const c = cos(giri);
    const s = sin(giri);
    for (let i = 0; i < maschere.length; i++) {
      const quanto = sulFerro(i);
      if (quanto === 0) continue;
      const gruppo = maschere[i]!;
      const { x, z } = gruppo.position;
      const voltata = -VOLTATA * clamp((cos(FERRI[i]! + giri) * RAGGIO) / 0.7, -1, 1);
      gruppo.quaternion.premultiply(q.setFromEuler(euler.set(0, (voltata + VOLTATA * Math.sign(cos(FERRI[i]!))) * quanto, sbanda * quanto)));
      gruppo.position.x += (x * c - z * s - x) * quanto;
      gruppo.position.z += (x * s + z * c - z) * quanto;
    }
    donoPrima = notte.dono;
    // I pignoni stanno dentro la corona: girano dalla sua stessa parte.
    const denti = ruota.rotation.y - giri;
    grande.rotation.y = denti * 3.2;
    piccolo.rotation.y = denti * 4.4 + 0.1;
    manovella.rotation.y -= giri * 2 + scossa;
  };

  /** Dopo le matrici: la rotazione del piatto in coordinate mondo, e i ferri che restano voltati con le maschere. */
  const aggiorna = (giri: number): THREE.Matrix4 => {
    giro.copy(posaCorona.matrixWorld).multiply(m.makeRotationY(-giri)).multiply(m.copy(posaCorona.matrixWorld).invert());
    for (let i = 0; i < FERRI.length; i++) {
      const a = FERRI[i]! + giri;
      ferri.setMatrixAt(i, m.makeTranslation(cos(a) * RAGGIO, 0, sin(a) * RAGGIO).premultiply(posaCorona.matrixWorld));
    }
    ferri.instanceMatrix.needsUpdate = true;
    return giro;
  };

  /** Dopo che i gemelli hanno copiato l'oggetto: per chi guarda nella stanza il pignone sale nel vano della corona. */
  const sgombra = (quanto: number): void => {
    if (quanto > 0) for (const mesh of davanti) mesh.matrix.premultiply(m.makeTranslation(0, liscia(quanto) * SALE, 0));
  };

  /** La punta dello stoppino, in coordinate mondo. */
  const stoppino = (i: number, out: THREE.Vector3): THREE.Vector3 => out.setFromMatrixPosition(stoppini[i]!.matrixWorld).applyMatrix4(giro);
  /** Dal mondo alla corona, prima che giri: serve a chi la prende in mano. */
  const inCorona = (punto: THREE.Vector3): THREE.Vector3 => punto.applyMatrix4(m.copy(posaCorona.matrixWorld).invert());
  const raggioInCorona = (raggio: THREE.Ray): THREE.Ray => raggio.applyMatrix4(m.copy(posaCorona.matrixWorld).invert());

  return { posa: posaCorona, metallo, accese, gira, aggiorna, sgombra, stoppino, inCorona, raggioInCorona };
}
export type Corona = ReturnType<typeof creaCorona>;

/** Assi, due cerchi di ferro e un piolo per tacca: quello che la corona tiene nascosto sotto le doghe. E le lampadine sul bordo. */
function sottoLaCorona(): Pezzetto[] {
  const pezzetti: Pezzetto[] = [];
  const settore = (r1: number, r2: number, apre: number, spesso: number): THREE.BufferGeometry => {
    const sagoma = new THREE.Shape();
    sagoma.absarc(0, 0, r2, -apre / 2, apre / 2, false);
    sagoma.absarc(0, 0, r1, apre / 2, -apre / 2, true);
    return new THREE.ExtrudeGeometry(sagoma, { depth: spesso, bevelEnabled: false, curveSegments: 4 }).rotateX(PI / 2);
  };
  for (let i = 0; i < TACCHE; i++) {
    const a = i * TACCA;
    pezzetti.push([settore(1.385, 1.775, TACCA - 0.014, 0.022), i % 3 === 1 ? 'asse' : 'legno', posa(0, -0.052, 0, 0, -a, 0)]);
    const piolo = posa(cos(a) * RAGGIO_PIOLI, -0.074, sin(a) * RAGGIO_PIOLI);
    pezzetti.push(
      [new THREE.CylinderGeometry(0.017, 0.014, 0.105, 8).translate(0, -0.052, 0), 'ottone', piolo],
      [new THREE.CylinderGeometry(0.03, 0.034, 0.012, 10), 'ottoneVecchio', piolo],
    );
  }
  for (const [r, largo] of [[1.415, 0.022], [1.735, 0.03]] as const) {
    const profilo = [
      [r - largo, 0], [r - largo, -0.016], [r - largo * 0.6, -0.022], [r + largo * 0.6, -0.022], [r + largo, -0.016], [r + largo, 0],
    ].map(([x, y]) => new THREE.Vector2(x, y! - 0.074));
    pezzetti.push([new THREE.LatheGeometry(profilo.reverse(), 72), 'ottoneVecchio']);
  }
  // Una traversa sotto ogni candela, coi suoi bulloni.
  for (let i = 0; i < PASSI; i++) {
    const a = angolo(i) + TACCA / 2;
    const traversa = posa(cos(a) * 1.575, -0.086, sin(a) * 1.575, 0, -a, 0);
    pezzetti.push([new THREE.BoxGeometry(0.36, 0.026, 0.062), 'brunito', traversa]);
    for (const x of [-0.15, 0.15]) pezzetti.push(...sposta(vite(0.02), traversa.clone().multiply(posa(x, -0.017, 0, PI, x * 9))));
  }
  for (let i = 0; i < LAMPADINE.quante; i++) {
    const a = (i / LAMPADINE.quante) * PI * 2;
    const dove = posa(cos(a) * LAMPADINE.raggio, LAMPADINE.alta, sin(a) * LAMPADINE.raggio);
    pezzetti.push([new THREE.SphereGeometry(0.026, 12, 8), 'goccia', dove]);
    pezzetti.push([new THREE.CylinderGeometry(0.018, 0.022, 0.03, 10).translate(0, -0.03, 0), 'ottoneVecchio', dove]);
  }
  return pezzetti;
}

/** Un'asta e un cerchio: tengono in piedi le maschere che nessuno porta. */
function ferroDaMaschera(): Pezzetto[] {
  const tornito = [[0.06, 0], [0.052, 0.03], [0.022, 0.05], [0.016, 0.07], [0.014, 0.42], [0.024, 0.44], [0.024, 0.455], [0.012, 0.47], [0.012, 0.5], [0, 0.505]];
  return [
    [new THREE.LatheGeometry(tornito.map(([x, y]) => new THREE.Vector2(x, y)), 14), 'ottoneVecchio', posa(0, 0, -0.05)],
    [new THREE.TorusGeometry(0.075, 0.009, 6, 22), 'ottoneVecchio', posa(0, ALTO_FERRO + 0.05, -0.05)],
    [asta([0, ALTO_FERRO + 0.02, -0.05], [0, ALTO_FERRO + 0.02, 0.01], 0.008, 6), 'brunito'],
  ];
}

/**
 * Una candela consumata davvero: il bordo sciolto, le colate che si fermano a mezza strada, la pozza alla base.
 * `aCera` = quale candela, quanto si è sotto l'orlo, e 1 sullo stoppino.
 */
function candela(quale: number, alta: number): THREE.BufferGeometry {
  const LATI = 26;
  let s = 11 + quale * 37;
  const caso = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
  const colate = Array.from(
    { length: 4 + (quale % 3) },
    () => ({ a: caso() * PI * 2, fino: 0.18 + caso() * 0.72, larga: 0.16 + caso() * 0.16, grossa: 0.008 + caso() * 0.009 }),
  );
  const alto = alta - 0.105;
  const punti: number[] = [];
  const dati: number[] = [];
  const indici: number[] = [];
  const anello = (y: number, r: number, sotto: number, tipo: number, storto: (a: number) => number): void => {
    for (let k = 0; k < LATI; k++) {
      const a = (k / LATI) * PI * 2;
      const largo = r + storto(a);
      punti.push(cos(a) * largo, y, sin(a) * largo);
      dati.push(quale, sotto, tipo);
    }
  };
  /** Quanto due angoli sono lontani, per la via più corta. */
  const scarto = (a: number, b: number): number => Math.atan2(sin(a - b), cos(a - b));
  const colata = (a: number, giu: number): number => {
    let cresce = 0;
    for (const { a: dove, fino, larga, grossa } of colate) {
      const d = scarto(a, dove) / larga;
      const dentro = Math.exp(-d * d);
      const goccia = Math.exp(-(((giu - fino) / 0.045) ** 2)) * 0.6;
      cresce += dentro * grossa * ((giu < fino ? 1 : Math.max(0, 1 - (giu - fino) / 0.05)) + goccia);
    }
    return cresce;
  };
  const pozza = (a: number): number => colate.reduce(
    (somma, { a: dove, fino }) => somma + Math.exp(-((scarto(a, dove) / 0.4) ** 2)) * 0.03 * fino,
    0.006 * sin(a * 5 + quale),
  );
  anello(0.066, 0.1, alto, 0, pozza);
  anello(0.082, 0.093, alto, 0, pozza);
  anello(0.092, 0.078, alto, 0, () => 0);
  const righe = 15;
  for (let j = 0; j <= righe; j++) {
    const giu = 1 - j / righe;
    const y = 0.1 + (alto - 0.034) * (j / righe);
    anello(y, 0.064 + giu * 0.006, giu * alto, 0, (a) => colata(a, giu) + 0.0016 * sin(a * 3 + y * 31 + quale));
  }
  // L'orlo si è sciolto più da una parte che dall'altra: dentro c'è la cera liquida.
  const orlo = 0.066 + alto;
  anello(orlo + 0.006, 0.057, 0, 0, (a) => colata(a, 0) * 0.7);
  anello(orlo - 0.002, 0.046, 0.004, 0, () => 0);
  anello(orlo - 0.012, 0.026, 0.004, 0, () => 0);
  anello(orlo - 0.014, 0.0045, 0.004, 0, () => 0);
  anello(orlo + 0.012, 0.0048, 0, 1, () => 0);
  anello(orlo + 0.036, 0.004, 0, 1, () => 0);
  anello(orlo + 0.046, 0.0003, 0, 1, () => 0);
  const quanti = punti.length / 3 / LATI;
  for (let j = 0; j < quanti - 1; j++) {
    for (let k = 0; k < LATI; k++) {
      const [a, b] = [j * LATI + k, j * LATI + ((k + 1) % LATI)];
      indici.push(a, a + LATI, b, b, a + LATI, b + LATI);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(punti, 3));
  geometry.setAttribute('aCera', new THREE.Float32BufferAttribute(dati, 3));
  geometry.setIndex(indici);
  geometry.computeVertexNormals();
  const a = angolo(quale);
  return geometry.translate(cos(a) * RAGGIO_CANDELE, 0, sin(a) * RAGGIO_CANDELE);
}

/** La cera lascia passare la luce: vicino alla fiamma si accende da dentro. */
function materiaCera(accesa: ReturnType<typeof uniformArray>): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.42 });
  const dati = attribute<'vec3'>('aCera', 'vec3');
  const sotto = varying(dati.y);
  const stoppino = smoothstep(0.4, 0.6, varying(dati.z));
  const fiamma = varying(accesa.element(int(dati.x.add(0.5))) as unknown as FloatNode);
  m.colorNode = vec4(mix(mix(vec3(0.86, 0.76, 0.55), vec3(0.62, 0.49, 0.32), smoothstep(0.12, 0.5, sotto)), vec3(0.012, 0.01, 0.01), stoppino), 1);
  const dentro = exp(sotto.mul(-11)).mul(0.62).add(exp(sotto.mul(-3)).mul(0.13)).mul(vec3(1, 0.47, 0.14));
  m.emissiveNode = mix(dentro, vec3(2.2, 0.5, 0.08), stoppino).mul(fiamma) as unknown as Vec3Node;
  return m;
}
