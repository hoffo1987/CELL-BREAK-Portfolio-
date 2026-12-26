import * as THREE from 'three/webgpu';
import {
  abs, acos, attribute, cameraPosition, dot, exp, float, Fn, fract, int, mix, normalize, positionLocal, positionWorldDirection, pow, sin, smoothstep, step,
  texture, uniform, type uniformArray, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { creaQuadri, type Vista } from './lumi';
import type { Tinte } from './tinte';

/** Il centro del quartiere che si va a vedere da vicino. */
const QUARTIERE = { x: 7.6, z: -10.5 } as const;
/** Il fondo del mare di nuvole. */
export const LIVELLO = -4.9;

export function creaCielo(tinte: Tinte, nuvole: THREE.Texture) {
  const tempo = uniform(0);
  /** Metri fatti dalle nuvole: corre con "andare", si ferma con "restare". */
  const vento = uniform(0);
  /** Verso la luna, dal punto di vista della camera. */
  const versoLuna = uniform(new THREE.Vector3(0, 0.1, -1));
  const largaLuna = uniform(0.4);
  const luna = uniform(new THREE.Vector3());
  /** La luce della maschera, e quanto è forte. */
  const maschera = uniform(new THREE.Vector3());
  /** Un cerchio che si allarga nel mare quando qualcuno chiama; la x è il raggio, la y la forza. */
  const richiamo = uniform(new THREE.Vector2(0, 0));
  const onda = uniform(new THREE.Vector2(0, 0));
  const apre = uniform(0);
  /** 0-1: guardando giù dalla corona il mare si apre su una piazza. */
  const piazza = uniform(0);
  /** 0-1: quando la luna si ferma, dietro di lei sorge il sole. */
  const giorno = uniform(0);
  /** 0-1: quanto si vedono le cuciture. Da vicino ne resterebbe qualche punto sparso, che non si capisce cosa sia. */
  const cucito = uniform(1);

  // ---------------------------------------------------------------- cielo di tela
  const cielo = Fn(() => {
    const dir = normalize(positionWorldDirection).toVar();
    const alto = dir.y.toVar();
    const versoLei = acos(dot(dir, versoLuna).clamp(-1, 1)).toVar();
    // Le pennellate girano attorno alla luna; lontano da lei seguono l'orizzonte.
    const destra = normalize(vec3(versoLuna.z.negate(), 0, versoLuna.x)).toVar();
    const giro = vec2(dot(dir, destra), alto.sub(versoLuna.y)).toVar();
    const angolo = giro.y.atan(giro.x);
    const mano = texture(nuvole, vec2(angolo.mul(0.32), versoLei.mul(1.9).sub(tempo.mul(0.002)))).toVar();
    const lunga = texture(nuvole, vec2(dir.x.mul(0.35).add(vento.mul(0.0016)), alto.mul(1.1))).b;
    const c = mix(tinte.orizzonte, tinte.mezzo, smoothstep(-0.02, 0.16, alto.add(lunga.sub(0.5).mul(0.1)))).toVar();
    c.assign(mix(c, tinte.alto, smoothstep(0.12, 0.52, alto.add(lunga.sub(0.5).mul(0.16)))));
    c.mulAssign(mano.g.sub(0.6).mul(0.55).add(lunga.sub(0.5).mul(0.45)).add(1.02));
    // Aloni sfrangiati, come cerchi dati a pennello.
    const fuori = versoLei.sub(largaLuna).max(0).toVar();
    const sporca = mano.b.mul(0.6).add(mano.g.mul(0.5));
    c.addAssign(tinte.alone.mul(exp(fuori.mul(-7)).mul(0.55).add(exp(fuori.mul(-2.4)).mul(0.24)).mul(sporca.mul(0.7).add(0.55))).mul(giorno.mul(-0.6).add(1)));
    const anello = fuori.sub(0.2).add(mano.b.sub(0.5).mul(0.05)).div(0.03);
    c.addAssign(tinte.alone.mul(exp(anello.mul(anello).negate())).mul(0.12).mul(sporca));
    // Il sole le spunta da dietro, a destra: un punto che abbaglia sul bordo, e raggi dati a pennello tutt'attorno a lei.
    const raggio = smoothstep(0.2, 0.9, sin(angolo.mul(9).add(mano.g.mul(4))).mul(0.5).add(0.5)).mul(exp(fuori.mul(-1.9))).mul(sporca);
    const spunta = giro.sub(vec2(1.02, 0.3).mul(largaLuna.sin())).length();
    const sole = vec3(1, 0.6, 0.26).mul(raggio.mul(0.4).add(exp(spunta.mul(-6)).mul(0.3))).add(vec3(1, 0.86, 0.6).mul(exp(spunta.mul(-30)).mul(3.4)));
    c.addAssign(sole.mul(giorno));
    // Il cielo è cucito a teli: le cuciture tirano verso la luna. `lato` è la distanza dalla piega, in radianti.
    const lato = fract(angolo.mul(1.43).add(0.13)).sub(0.5).div(1.43).mul(versoLei).toVar();
    const lontana = smoothstep(0.12, 0.42, fuori).mul(cucito).toVar();
    const piega = smoothstep(0.0042, 0.0006, abs(lato)).mul(0.42).add(smoothstep(0.03, 0, lato).mul(step(0, lato)).mul(0.13));
    c.mulAssign(float(1).sub(piega.mul(lontana)));
    // Un punto di spago ogni due gradi, di sbieco.
    const punto = abs(fract(versoLei.div(0.036).add(lato.mul(26))).sub(0.5));
    const spago = smoothstep(0.075, 0.035, punto).mul(smoothstep(0.0105, 0.0085, abs(lato))).mul(lontana);
    c.assign(mix(c, tinte.alone.mul(0.62).add(c.mul(0.5)), spago.mul(0.7)));
    return vec4(c, 1);
  })() as unknown as Vec4Node;

  // ---------------------------------------------------------------- mare di nuvole
  const LARGA = 0.021;
  const FITTA = 0.042;
  const soffia = (p: THREE.Node<'vec2'>): THREE.Node<'vec2'> => p.add(vec2(vento.mul(0.9), vento.mul(0.25))) as unknown as THREE.Node<'vec2'>;
  /** La mappa dei cumuli: `r` quanto sporge ogni palla di cotone, `g` il buio delle pieghe tra l'una e l'altra. */
  const cumuli = (p: THREE.Node<'vec2'>): THREE.TextureNode<'vec4'> => texture(nuvole, soffia(p).mul(FITTA).add(vec2(0.31, 0.17)) as unknown as THREE.Node<'vec2'>);
  /** Le masse larghe in un punto della pianta: x = quota senza i cumuli, y = quanto vale lì un cumulo. Sotto l'isola c'è una conca calma. */
  const masse = (p: THREE.Node<'vec2'>): THREE.Node<'vec2'> => {
    // Letta a un livello preciso e senza spigoli: tra un texel e l'altro si passa con una curva dolce, o da vicino sembra carta stropicciata.
    const q = soffia(p).mul(LARGA * 64).add(0.5).toVar();
    const f = q.fract().toVar();
    const massa = texture(
      nuvole,
      q.floor().add(f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10))).sub(0.5).div(64) as unknown as THREE.Node<'vec2'>,
    ).level(float(4)).b.toVar();
    const lontano = p.sub(vec2(0, 0.5)).length();
    // Fra chi guarda e la luna il mare si abbassa: una valle, così nessuna gobba le copre la faccia.
    const verso = p.y.div(luna.z.min(-1)).toVar();
    const fianco = abs(p.x.sub(luna.x.mul(verso)));
    const valle = mix(float(1), smoothstep(2.2, 6.5, fianco).mul(0.82).add(0.18), smoothstep(0.05, 0.3, verso));
    // Attorno alle case il mare è più basso, o qualche onda le ingoia. Quando si va a trovarle, o la melodia è venuta intera,
    // si apre del tutto e anche davanti: chi guarda col telefono sta più indietro, e un'onda gli chiuderebbe la vista.
    const quartiere = p.sub(vec2(QUARTIERE.x, QUARTIERE.z)).mul(vec2(mix(1.25, 0.8, apre), 0.72)).length();
    const strade = smoothstep(7.4, 2.6, quartiere.sub(apre.mul(3.4))).toVar();
    const conca = smoothstep(2.2, 8, lontano).mul(valle).mul(float(1).sub(strade.mul(mix(0.4, 0.9, apre)))).toVar();
    const cresta = p.length().sub(richiamo.x).div(0.8);
    const cerchio = p.length().sub(onda.x).div(1.6);
    const chiusa = float(1).sub(smoothstep(7.6, 5.4, p.length().add(massa.mul(1.6))).mul(piazza)).toVar();
    const quota = massa.mul(2.5).mul(conca).mul(chiusa).sub(float(1).sub(chiusa).mul(1.3)).sub(strade.mul(apre).mul(0.55))
      .add(exp(cresta.mul(cresta).negate()).mul(richiamo.y).mul(0.55))
      .add(exp(cerchio.mul(cerchio).negate()).mul(onda.y).mul(1.5));
    return vec2(quota, conca.mul(2.7).add(0.9).mul(chiusa)) as unknown as THREE.Node<'vec2'>;
  };
  const mare = new THREE.MeshBasicNodeMaterial({ transparent: true });
  const pianta = varying(positionLocal.xz) as unknown as THREE.Node<'vec2'>;
  /** Quota del mare, coi cumuli letti al livello dato: serve a chi ci galleggia sopra. */
  const quota = (p: THREE.Node<'vec2'>, livello: number): THREE.Node<'float'> => {
    const qui = masse(p).toVar();
    return cumuli(p).level(float(livello)).r.mul(qui.y).add(qui.x) as unknown as THREE.Node<'float'>;
  };
  mare.positionNode = Fn(() => vec3(positionLocal.x, quota(positionLocal.xz as unknown as THREE.Node<'vec2'>, 4).add(LIVELLO), positionLocal.z))() as unknown as Vec3Node;
  mare.colorNode = Fn(() => {
    const p = pianta;
    const e = 0.34;
    const largo = masse(p).toVar();
    // Morbido: da vicino è bambagia, e di spigoli non ne ha. Il disegno dei cumuli lo fanno i ciuffi.
    const soffice = (dove: THREE.Node<'vec2'>): THREE.TextureNode<'vec4'> => cumuli(dove).level(float(3.4)) as unknown as THREE.TextureNode<'vec4'>;
    const fine = soffice(p).toVar();
    const h = fine.r.mul(largo.y).add(largo.x).toVar();
    const inLa = p.add(vec2(e, 0)) as unknown as THREE.Node<'vec2'>;
    const inSu = p.add(vec2(0, e)) as unknown as THREE.Node<'vec2'>;
    const pendenza = vec2(masse(inLa).x, masse(inSu).x).sub(largo.x)
      .add(vec2(soffice(inLa).r, soffice(inSu).r).sub(fine.r).mul(largo.y).mul(0.75)).div(e).toVar();
    const n = normalize(vec3(pendenza.x.negate(), 1, pendenza.y.negate())).toVar();
    const versoLei = luna.sub(vec3(p.x, h.add(LIVELLO), p.y)).toVar();
    const lontana = versoLei.length().toVar();
    const L = normalize(versoLei.div(lontana).add(vec3(-0.35, 0.5, 0.15)));
    const k = dot(n, L).add(0.6).div(1.6).clamp(0, 1).toVar();
    const quanto = smoothstep(0.35, 3.4, h).toVar();
    // Cavi scuri, corpo della tinta della notte, creste chiare dove la luna arriva.
    const c = mix(tinte.cavo, tinte.mare.mul(1.45), smoothstep(0.12, 0.75, quanto.mul(0.55).add(fine.g.mul(0.5)))).toVar();
    c.assign(mix(c, tinte.fondo.mul(1.25), smoothstep(0.55, 0.1, k).mul(0.55)));
    const vicina = exp(lontana.mul(-0.055)).mul(1.5).add(0.25);
    c.addAssign(tinte.cresta.mul(pow(k, 2.2)).mul(quanto.mul(0.8).add(0.12)).mul(vicina).mul(0.9));
    // I bordi delle nuvole si accendono contro la luna, come cotone in controluce.
    c.addAssign(tinte.alone.mul(pow(float(1).sub(n.y).mul(2.2).clamp(0, 1), 1.6)).mul(quanto).mul(vicina).mul(0.2));
    c.mulAssign(fine.g.mul(0.42).add(0.74));
    // La luce calda della corona e quella della maschera macchiano le nuvole qui sotto.
    const sotto = p.length();
    c.addAssign(vec3(1.35, 0.66, 0.21).mul(exp(sotto.sub(1.7).mul(sotto.sub(1.7)).mul(-0.42))).mul(0.055).mul(fine.g.add(0.3)));
    c.addAssign(maschera.mul(exp(sotto.mul(-0.36))).mul(0.4).mul(k.add(0.25)));
    const cresta = sotto.sub(richiamo.x).div(0.55);
    c.addAssign(maschera.mul(exp(cresta.mul(cresta).negate())).mul(richiamo.y).mul(0.5));
    // In fondo il mare diventa cielo: sfuma, così non resta la riga dell'orizzonte.
    const lontano = p.sub(vec2(0, 4)).length();
    return vec4(mix(c, tinte.orizzonte.mul(1.15), smoothstep(11, 34, lontano).mul(0.72)), smoothstep(37, 23, lontano));
  })() as unknown as Vec4Node;

  // Fitta vicino, larga lontano: i quadretti dietro la luna non li vede nessuno.
  const [colonne, righe] = [260, 200];
  const griglia = new THREE.PlaneGeometry(1, 1, colonne, righe).rotateX(-Math.PI / 2);
  const p = griglia.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2;
    const v = p.getZ(i) + 0.5;
    // Comincia dietro la camera, anche col telefono, che sta più indietro.
    const z = 12 - 77 * Math.pow(1 - v, 1.9);
    const largo = 15 + (9 - z) * 0.95;
    p.setXYZ(i, Math.sign(u) * Math.pow(Math.abs(u), 1.25) * largo, 0, z);
  }
  const acqua = new THREE.Mesh(griglia, mare);
  acqua.frustumCulled = false;

  return { cielo, acqua, quota, uniformi: { tempo, vento, versoLuna, largaLuna, luna, maschera, richiamo, onda, apre, piazza, giorno, cucito } };
}

/** Dove passano i banchi bassi: x, y, z, larghezza; poi quanto sono densi. Gli ultimi si vedono solo guardando giù. */
const BANCHI: readonly (readonly [number, number, number, number, number])[] = [
  [7.3, -4.02, -6.5, 3.2, 0.75],
  [9.3, -3.75, -9.3, 3.6, 0.7],
  [6.7, -3.5, -12.2, 4.4, 0.65],
  [9.7, -3.2, -16.4, 5, 0.6],
  [8.1, -2.5, -21, 6.4, 0.55],
  [-3.4, -4.1, -8.8, 3.6, 0.5],
  [-5.4, -2.9, -15.4, 5.4, 0.5],
  [-1.6, -4, -5.6, 4.2, 0.34],
  [3.6, -3.9, -5.4, 4.2, 0.34],
  [-3.1, -3.3, 1.8, 3.1, 0.55],
  [3.3, -3, 2.3, 3.3, 0.5],
  [0.6, -2.7, -3.3, 3.4, 0.45],
  [-4.4, -2.6, -2.1, 3.6, 0.55],
  [4.7, -2.9, -0.9, 3.4, 0.5],
];
const SOPRA_LA_PIAZZA = 5;

/** Banchi di nuvole leggere che scorrono tra le case, più in fretta del mare: danno la distanza tra una cosa e l'altra. */
export function creaBanchi(
  tinte: Tinte,
  nuvole: THREE.Texture,
  { destra, alto }: Vista,
  { quota, uniformi: { vento, piazza } }: ReturnType<typeof creaCielo>,
): THREE.Mesh {
  const quadri = creaQuadri(BANCHI.length);
  quadri.setAttribute('dove', new THREE.InstancedBufferAttribute(new Float32Array(BANCHI.flatMap(([x, y, z, largo]) => [x, y, z, largo])), 4));
  const semi = BANCHI.flatMap(([, , , , denso], i) => [(i * 0.618) % 1, denso, i < BANCHI.length - SOPRA_LA_PIAZZA ? 0 : 1]);
  quadri.setAttribute('seme', new THREE.InstancedBufferAttribute(new Float32Array(semi), 3));
  const dove = attribute<'vec4'>('dove', 'vec4');
  const seme = attribute<'vec3'>('seme', 'vec3');
  const via = fract(vento.mul(seme.x.mul(0.03).add(0.045)).add(seme.x));
  const materiale = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  materiale.fog = false;
  const angolo = destra.mul(positionLocal.x.mul(dove.w).mul(0.5)).add(alto.mul(positionLocal.y.mul(dove.w).mul(0.17)));
  const punto = dove.xyz.add(vec3(via.sub(0.5).mul(dove.w).mul(1.5), 0, 0)).add(angolo).toVar();
  materiale.positionNode = punto as unknown as Vec3Node;
  const qui = varying(punto);
  const caso = varying(seme.x);
  const quanto = varying(seme.y.mul(smoothstep(0, 0.22, via)).mul(smoothstep(1, 0.78, via)).mul(mix(float(1), piazza, seme.z)));
  materiale.colorNode = Fn(() => {
    const q = uv().mul(2).sub(1).toVar();
    const trama = texture(nuvole, uv().mul(vec2(0.34, 0.12)).add(vec2(caso.mul(3.1).sub(vento.mul(0.006)), caso.mul(7.3)))).toVar();
    // Il disegno arriverebbe fino al bordo del foglio, e tra le case se ne vedrebbe la riga dritta.
    const orlo = smoothstep(1, 0.55, abs(q.y)).mul(smoothstep(1, 0.8, abs(q.x)));
    // E dove entra nel mare si scioglie prima di toccarlo, o l'acqua piatta lo taglierebbe con un'altra riga.
    const affiora = smoothstep(0.02, 0.4, qui.y.sub(quota(qui.xz as unknown as THREE.Node<'vec2'>, 4)).sub(LIVELLO));
    const denso = smoothstep(1, 0.1, q.length().add(trama.r.sub(0.55).mul(1.1))).mul(orlo).mul(affiora).toVar();
    const luce = smoothstep(-0.7, 0.9, q.y.add(trama.g.sub(0.6).mul(1.2)));
    return vec4(mix(tinte.mare.mul(1.35), tinte.cresta.mul(0.62).add(tinte.mare.mul(0.4)), luce), denso.mul(denso).mul(quanto));
  })() as unknown as Vec4Node;
  const mesh = new THREE.Mesh(quadri, materiale);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

interface Cumulo {
  caso: THREE.Node<'float'>;
  taglia: THREE.Node<'float'>;
  /** 0-1: quanto sta alto sul mare. In alto prende la luna, in basso è già ombra. */
  gonfio: THREE.Node<'float'>;
  quanto: THREE.Node<'float'>;
  lontano: THREE.Node<'float'>;
  versoLei: THREE.Node<'vec3'>;
}
/** Come è dipinto un cumulo: bambagia tonda, la cresta chiara dove arriva la luna, il ventre scuro. */
const cumulo = (
  tinte: Tinte,
  nuvole: THREE.Texture,
  destra: Vista['destra'],
  alto: Vista['alto'],
  { caso, taglia, gonfio, quanto, lontano, versoLei }: Cumulo,
): Vec4Node => Fn(() => {
  const q = uv().mul(2).sub(1).toVar();
  const dove = uv().mul(vec2(0.13, 0.08)).mul(taglia).add(vec2(caso.mul(5.3), caso.mul(9.1))).toVar();
  // Un livello sfocato: a piena misura si vedrebbero i quadretti della compressione.
  const leggi = (x: number, y: number): THREE.Node<'vec4'> =>
    texture(nuvole, dove.add(vec2(x, y)) as unknown as THREE.Node<'vec2'>).level(float(2)) as unknown as THREE.Node<'vec4'>;
  const d = 0.0065;
  const palla = leggi(0, 0).toVar();
  const gobba = vec2(leggi(d, 0).r, leggi(0, d).r).sub(palla.r).div(d).mul(0.05);
  const forma = float(1).sub(vec2(q.x.mul(1.12), mix(q.y.mul(1.5), q.y.mul(1.16), step(0, q.y))).length()).add(palla.r.sub(0.55).mul(0.8)).toVar();
  const pieno = smoothstep(0.02, 0.2, forma).mul(smoothstep(-0.95, -0.2, q.y)).mul(smoothstep(1, 0.82, abs(q.x))).mul(smoothstep(1, 0.86, q.y)).toVar();
  const n = normalize(vec3(q.x.mul(0.75).sub(gobba.x), q.y.mul(0.8).add(0.25).sub(gobba.y), 0.62));
  const luce = normalize(normalize(versoLei).add(vec3(-0.35, 0.5, 0.15)));
  const k = dot(n, normalize(vec3(dot(luce, destra), dot(luce, alto), 0.25))).add(0.35).div(1.35).clamp(0, 1).toVar();
  const vicina = exp(versoLei.length().mul(-0.055)).mul(1.5).add(0.25);
  const c = mix(tinte.cavo, tinte.mare.mul(1.45), smoothstep(0.1, 0.8, gonfio.mul(0.35).add(palla.g.mul(0.35)).add(q.y.mul(0.22)).add(0.2))).toVar();
  c.addAssign(tinte.cresta.mul(pow(k, 2)).mul(gonfio.mul(0.6).add(0.2)).mul(vicina).mul(0.85));
  c.addAssign(tinte.alone.mul(smoothstep(0.3, 0.02, forma)).mul(smoothstep(0, 0.7, q.y)).mul(vicina).mul(0.16));
  c.mulAssign(palla.g.mul(0.42).add(0.74));
  return vec4(mix(c, tinte.orizzonte.mul(1.15), smoothstep(11, 34, lontano).mul(0.72)), pieno.mul(quanto));
})() as unknown as Vec4Node;

const CIUFFI = 420;
/** I ciuffi del mare: cumuli dipinti che stanno a galla sulle onde e vanno col vento. Senza, da lontano il mare sembra neve. */
export function creaCiuffi(
  tinte: Tinte,
  nuvole: THREE.Texture,
  { destra, alto }: Vista,
  { quota, uniformi: { vento, luna } }: ReturnType<typeof creaCielo>,
): THREE.Mesh {
  const quadri = creaQuadri(CIUFFI);
  // Dal più lontano al più vicino: chi viene dopo copre chi viene prima.
  const posti = Array.from({ length: CIUFFI }, (_, i) => {
    const caso = (i * 0.7549) % 1;
    const z = 2.5 - 36 * Math.pow(1 - (i + 0.5) / CIUFFI, 1.2);
    return [(i * 0.618) % 1, z, 1.3 - z * 0.08 + caso * 1.2, caso];
  });
  quadri.setAttribute('posto', new THREE.InstancedBufferAttribute(new Float32Array(posti.flat()), 4));
  const posto = attribute<'vec4'>('posto', 'vec4');
  const corsia = float(15).sub(posto.y.mul(0.62));
  const via = fract(posto.x.sub(vento.mul(0.9).div(corsia.mul(2)))).toVar();
  const pianta = vec2(via.sub(0.5).mul(corsia).mul(2), posto.y).toVar() as unknown as THREE.Node<'vec2'>;
  const alta = quota(pianta, 5).toVar();
  // Tra le case i ciuffi sono più bassi: le finestre e l'orologio devono restare fuori.
  const traLeCase = smoothstep(8, 3, pianta.sub(vec2(QUARTIERE.x + 0.6, QUARTIERE.z - 3)).mul(vec2(1.1, 0.62)).length()).toVar();
  // Da su si vedrebbe che sono fogli, e così a un passo dalla camera.
  const daPari = smoothstep(0.45, 0.8, alto.y).mul(smoothstep(1.4, 3.4, cameraPosition.sub(vec3(pianta.x, alta.add(LIVELLO), pianta.y)).length()));
  const visto = smoothstep(1, 2.4, alta).mul(daPari).mul(smoothstep(0, 0.08, via)).mul(smoothstep(1, 0.92, via)).mul(smoothstep(-35, -27, posto.y)).toVar();
  // Chi sta in un cavo non si vede: chiuso in un punto, non costa neanche un pixel.
  const largo = posto.z.mul(traLeCase.mul(-0.22).add(1)).mul(step(0.004, visto)).toVar();
  const materiale = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  materiale.fog = false;
  const punto = vec3(pianta.x, alta.add(LIVELLO).add(largo.mul(traLeCase.mul(-0.24).add(0.09))), pianta.y)
    .add(destra.mul(positionLocal.x.mul(largo).mul(0.5))).add(alto.mul(positionLocal.y.mul(largo).mul(0.31))).toVar();
  // In fondo l'acqua sfuma, ma taglia ancora chi le sta dietro, e dal taglio si vedrebbe il cielo: chi è laggiù viene avanti fin dove è piena.
  const avanti = posto.y.negate().sub(26).max(0).div(cameraPosition.z.sub(posto.y));
  materiale.positionNode = mix(punto, cameraPosition, avanti) as unknown as Vec3Node;
  // Sulle onde la base sta nascosta; dove l'acqua è piatta sarebbe una riga, e allora si scioglie.
  const affiora = varying(punto.y.sub(quota(punto.xz as unknown as THREE.Node<'vec2'>, 5)).sub(LIVELLO));
  const caso = varying(posto.w);
  const taglia = varying(posto.z.mul(0.3).add(0.6));
  const gonfio = varying(smoothstep(0.35, 3.4, alta));
  const quanto = varying(visto).mul(smoothstep(-0.02, 0.24, affiora));
  const lontano = varying(vec2(pianta.x, pianta.y.sub(4)).length());
  const versoLei = varying(luna.sub(vec3(pianta.x, alta.add(LIVELLO), pianta.y)));
  materiale.colorNode = cumulo(tinte, nuvole, destra, alto, { caso, taglia, gonfio, quanto, lontano, versoLei });
  const mesh = new THREE.Mesh(quadri, materiale);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

/** Ai piedi di ogni casa il mare si ammucchia: senza, le basi finirebbero a mezz'aria, tagliate dritte. `piedi`: centro della base e misura, e in che quadro sta. */
export function creaCuscini(
  tinte: Tinte,
  nuvole: THREE.Texture,
  { destra, alto }: Vista,
  { quota, uniformi: { tempo, luna } }: ReturnType<typeof creaCielo>,
  piedi: readonly { dove: THREE.Vector4; quadro: number }[],
  mostrati: ReturnType<typeof uniformArray>,
): THREE.Mesh {
  // Sei per casa, da un lato all'altro; quelli in mezzo più bassi, o coprirebbero la porta.
  const LATI = [-2.7, 2.7, -1.6, 1.7, -0.5, 0.6] as const;
  const quadri = creaQuadri(piedi.length * LATI.length);
  quadri.setAttribute('piede', new THREE.InstancedBufferAttribute(new Float32Array(piedi.flatMap(({ dove }) => LATI.flatMap(() => dove.toArray()))), 4));
  quadri.setAttribute(
    'seme',
    new THREE.InstancedBufferAttribute(
      new Float32Array(piedi.flatMap(({ quadro }, i) => LATI.flatMap((lato, k) => [((i * LATI.length + k) * 0.618) % 1, lato, quadro]))),
      3,
    ),
  );
  const piede = attribute<'vec4'>('piede', 'vec4');
  const seme = attribute<'vec3'>('seme', 'vec3');
  const materiale = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  materiale.fog = false;
  const dallaCamera = cameraPosition.sub(piede.xyz).mul(vec3(1, 0, 1)).normalize();
  const largo = piede.w.mul(seme.x.mul(0.6).add(1.8)).toVar();
  const culla = sin(tempo.mul(0.21).add(seme.x.mul(30))).mul(0.06);
  const base = piede.xyz.add(dallaCamera.mul(piede.w).mul(abs(seme.y).mul(-0.08).add(1.75))).add(destra.mul(seme.y.add(culla).mul(piede.w))).toVar();
  const pelo = quota(base.xz as unknown as THREE.Node<'vec2'>, 5).add(LIVELLO).toVar();
  // Dove l'onda è più alta della base il cumulo ne esce per metà: intero coprirebbe le finestre.
  const centro = vec3(base.x, base.y.add(abs(seme.y).mul(0.07).add(culla.mul(0.4)).mul(piede.w)).max(pelo.sub(largo.mul(0.08))), base.z).toVar();
  const punto = centro.add(destra.mul(positionLocal.x.mul(largo).mul(0.5))).add(alto.mul(positionLocal.y.mul(largo).mul(0.3))).toVar();
  materiale.positionNode = punto as unknown as Vec3Node;
  // Guardato da su o da troppo vicino si vedrebbe che è un foglio.
  const siCrede = smoothstep(0.45, 0.8, alto.y).mul(smoothstep(1.4, 3.4, cameraPosition.sub(centro).length()));
  const affiora = varying(punto.y.sub(quota(punto.xz as unknown as THREE.Node<'vec2'>, 5)).sub(LIVELLO));
  materiale.colorNode = cumulo(tinte, nuvole, destra, alto, {
    caso: varying(seme.x),
    taglia: float(1.15),
    gonfio: float(0.6),
    quanto: varying((mostrati.element(int(seme.z.add(0.5))) as unknown as FloatNode).mul(siCrede)).mul(smoothstep(0, 0.22, affiora)),
    lontano: varying(vec2(centro.x, centro.z.sub(4)).length()),
    versoLei: varying(luna.sub(centro)),
  });
  const mesh = new THREE.Mesh(quadri, materiale);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}
