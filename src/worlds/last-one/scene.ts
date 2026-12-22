import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  attribute,
  cross,
  dot,
  exp2,
  float,
  floor,
  Fn,
  fract,
  int,
  length,
  log2,
  max,
  mix,
  mrt,
  normalize,
  normalWorld,
  output,
  positionLocal,
  positionWorld,
  screenCoordinate,
  screenSize,
  screenUV,
  select,
  sin,
  smoothstep,
  step,
  texture,
  time,
  uniform,
  uniformArray,
  userData,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { writeCelAttribute } from '../../engine/celPipeline';
import { hexToLinear } from '../../engine/palette';
import { clamp, Spring } from '../../engine/physics';
import { slotInputs, slotValue, squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { ARENE, type Partita, PRIMA_ARENA, tavolozza, type Tono } from './arene';
import { ANELLO, caso, geometria, POSTI, prisma, S, SOLE } from './isola';

/**
 * LAST ONE STANDING: una linoleografia in tre dimensioni. Due lastre su carta, una nera e una nella tinta dell'arena.
 * Niente contorni e niente retino: i mezzi toni sono colpi di sgorbia, tagliati nel nero o nella tinta.
 * Il cielo ha un raggio per concorrente: quando uno cade il suo si riempie di nero, finché ne resta uno solo.
 */

export async function loadScene(): Promise<WorldFactory> {
  // Tre rumori in una piastrella: fibra della carta, punti dove l'inchiostro non ha preso, macchie larghe.
  const grana = await new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}models/last-one/grana.webp`);
  grana.colorSpace = THREE.NoColorSpace;
  grana.wrapS = grana.wrapT = THREE.RepeatWrapping;
  return (context) => createWorld(context, grana);
}

const RAGGI = 24;
/** Larghezza di un solco, in pixel di uno schermo alto 800. */
const LARGO = 7;

/**
 * Ogni materiale ha un tono da 0 a 4, in luce e in ombra: 0 nero pieno, 2 tinta piena, 4 carta.
 * In mezzo si scava: da 0 a 2 nel nero, da 2 a 4 nella tinta.
 */
const LUCE = { chalk: 4, secondary: 4, steel: 4, tint1: 2, tint2: 4, tint3: 1.1, glow: 4, board: 2 } as const;
const OMBRA = { chalk: 2, secondary: 2, steel: 2, tint1: 0.8, tint2: 2, tint3: 0.35, glow: 4, board: 0.5 } as const;
/** Serve solo a leggere pezzo, luce propria e puntatore: i colori vengono dalla tavolozza dell'arena. */
const MUTA = { body: '#000000', chalk: '#000000', accent: '#000000', secondary: '#000000', steel: '#000000', gunmetal: '#000000', rubber: '#000000', copper: '#000000', tint1: '#000000', tint2: '#000000', tint3: '#000000', glow: '#000000', signal: '#000000', glass: '#000000', cream: '#000000', board: '#000000' };

const sorte = (cella: FloatNode): FloatNode => fract(sin(cella.mul(12.9898)).mul(43758.5453)) as unknown as FloatNode;

/**
 * Colpi di sgorbia: strisce affiancate lungo `lungo`, a punta in cima e in fondo. Vale 0 al centro del solco, 1 sulla cresta.
 * Dove il colpo finisce resta una scheggia in rilievo, come sul linoleum vero.
 */
function solchi(largo: FloatNode, lungo: FloatNode): FloatNode {
  const u = largo.add(sin(lungo.mul(4).add(largo.mul(0.35))).mul(0.18)).toVar();
  const tratto = fract(lungo.add(sorte(floor(u) as unknown as FloatNode)));
  const punta = tratto.mul(2).sub(1);
  return abs(fract(u).sub(0.5)).mul(2).div(float(1.02).sub(punta.mul(punta))).min(1) as unknown as FloatNode;
}

function createWorld({ rig, renderer, camera, reducedMotion, signal }: WorldContext, grana: THREE.Texture): World {
  const partita = rig.root.userData.partita as Partita;
  const environment = new THREE.Group();

  // ---------------------------------------------------------------- lastre
  /** Quanto è morbido il bordo di un solco, in frazioni di solco: circa un pixel. */
  const morbido = uniform(0.12);
  /** Un tono e un disegno di solchi diventano due lastre: x è il nero, y la tinta. In z, dove il nero è pieno: lì sotto non c'è tinta. */
  const incidi = (tono: FloatNode, solco: FloatNode): Vec4Node => {
    const taglia = (v: FloatNode): FloatNode => {
      const soglia = v.clamp(0, 1).mul(morbido.mul(2).add(1));
      return smoothstep(soglia.sub(morbido.mul(2)), soglia, solco) as unknown as FloatNode;
    };
    const nero = taglia(tono.mul(0.5) as unknown as FloatNode);
    const tinta = taglia(tono.mul(0.5).sub(1) as unknown as FloatNode).mul(step(0.05, tono));
    return vec4(nero, tinta, step(tono, 0.05), 1) as unknown as Vec4Node;
  };

  /** Il soggetto sullo schermo, in pixel: i raggi sono ancorati a lui. */
  const centro = uniform(new THREE.Vector2(400, 300));
  const alone = uniform(200);
  const px = screenCoordinate.xy.sub(centro) as unknown as Vec2Node;

  // ---------------------------------------------------------------- materia
  const sole = uniform(new THREE.Vector3(...SOLE).normalize());
  /** Passo dei solchi nelle misure del gioco: sullo schermo è sempre qualche pixel. */
  const passo = uniform(0.3);
  const s = slotInputs(MUTA);
  const inLuce = slotValue(LUCE, 0);
  const inOmbra = slotValue(OMBRA, 0);
  const diSpalle = slotValue({ rubber: 1 }, 0);
  const stoffa = slotValue({ accent: 1 }, 0);
  const fiamma = slotValue({ glow: 1 }, 0);
  const ultimo = userData('ultimo', 'float') as unknown as FloatNode;
  const misura = userData('misura', 'float') as unknown as FloatNode;
  const pancia = uniform(new THREE.Vector2(-0.95, -2));
  const solid = new THREE.MeshLambertNodeMaterial({ color: '#ffffff' });
  // Bianco puro sotto un sole di forza pi greco: in uscita resta solo quanto la faccia guarda la luce, ombre comprese.
  solid.outputNode = Fn(() => {
    const d = dot(normalWorld, sole).toVar();
    const luce = step(0.5, output.r.div(max(d, 0.02))).mul(step(0.02, d)).toVar();
    // I solchi scendono lungo ogni faccia, nelle misure dell'oggetto: girandolo restano al loro posto.
    const n = attribute<'vec3'>('normal', 'vec3').toVar();
    const p = attribute<'vec3'>('position', 'vec3').mul(misura).div(passo);
    const t = normalize(mix(vec3(n.z, 0, n.x.negate()), vec3(0.93, 0, 0.36), step(0.9, abs(n.y)))).toVar();
    const solco = solchi(dot(p, t) as unknown as FloatNode, dot(p, cross(n, t)).div(11) as unknown as FloatNode).toVar();

    const tono = mix(inOmbra, inLuce, luce).toVar();
    // Facce vicine dello stesso materiale non hanno mai lo stesso tono.
    tono.assign(tono.add(sin(dot(n, vec3(9, 5, 13))).mul(0.3).mul(step(0.3, tono)).mul(step(tono, 1.9))));
    // La figura è nera: il sole la scava solo dove la guarda.
    tono.assign(mix(tono, smoothstep(0.45, 1, d).mul(2.2).mul(luce), diSpalle));
    // Sotto, la roccia affonda nel nero.
    tono.assign(tono.mul(float(1).sub(smoothstep(pancia.x, pancia.y, positionWorld.y))));
    tono.assign(mix(tono, mix(2, 3.3, luce), ultimo));
    // La sciarpa è sempre contro sole: a disegnarne le pieghe è una luce sua, radente: tinta piena o nero.
    const piega = dot(normalWorld, vec3(-0.35, 0.74, 0.57));
    tono.assign(mix(tono, select(piega.greaterThan(-0.12), float(2), float(0)), stoffa));
    // Una fiamma è metà carta e metà nera: si legge sul cielo e anche davanti alla pietra chiara.
    tono.assign(mix(tono, mix(inLuce, 0, fiamma.mul(step(0, normalWorld.x))), step(0.5, s.glow)));
    const lastre = incidi(tono as unknown as FloatNode, solco as unknown as FloatNode).toVar();
    // Sotto il puntatore carta e tinta si scambiano.
    lastre.y.assign(mix(lastre.y, float(1).sub(lastre.y), s.hover));
    return lastre;
  })() as unknown as Vec4Node;
  // Dove due neri si toccano la passata finale scava una riga: per quello serve sapere dove cambia il pezzo.
  solid.mrtNode = mrt({ partId: vec4(s.partId.xy, fract(s.partId.z.add(inLuce.mul(0.07))), 1) });

  // Il disco: carta, con l'arena incisa a righe nella sola tinta. Davanti ci stanno la figura nera e la sciarpa piena.
  const righe = uniform(60);
  const disco = new THREE.MeshBasicNodeMaterial();
  disco.colorNode = Fn(() => {
    const q = uv();
    const segno = texture(partita.stampa, q);
    const v = segno.r;
    const inciso = select(v.lessThan(0.36), float(2.9), select(v.lessThan(0.62), float(3.5), float(4)));
    const tono = mix(float(4), inciso, step(0.5, segno.a));
    return incidi(tono as unknown as FloatNode, solchi(q.y.mul(righe) as unknown as FloatNode, q.x.mul(3) as unknown as FloatNode));
  })() as unknown as Vec4Node;
  disco.mrtNode = mrt({ partId: s.partId });

  // ---------------------------------------------------------------- cielo
  /** Un raggio per lume, in ordine d'angolo: quello di destra sta a destra, quello davanti punta in basso. */
  const ordine = POSTI.map((posto, i) => ({ i, a: posto.angolo })).sort((a, b) => a.a - b.a).map((x) => x.i);
  const accesi = Array.from({ length: RAGGI }, () => 1);
  const raggi = uniformArray(accesi, 'float');
  const ondeggia = uniform(0);
  /** Quando ne restano pochi i loro raggi diventano di carta: alla fine nel nero ce n'è uno solo. */
  const restano = uniform(0);
  /** Colpi di sgorbia per raggio, vicino all'anello: allontanandosi si sdoppiano. */
  const fitti = uniform(6);
  const cielo = Fn(() => {
    // Zero in basso, cresce verso destra: lo stesso verso degli angoli in pianta.
    const angolo = fract(atan(px.x, px.y).div(Math.PI * 2).add(0.5).add(ondeggia)).toVar();
    const giro = angolo.mul(RAGGI).toVar();
    const quale = floor(giro);
    const dentro = abs(fract(giro).sub(0.5)).mul(2);
    const lontano = length(px).div(alone).toVar();
    const filo = float(1.4).div(max(length(px).mul((Math.PI * 2) / RAGGI / 2), 1));
    const vivo = float(raggi.element(int(quale)) as unknown as FloatNode);
    const aperto = float(1).sub(smoothstep(vivo.sub(filo), vivo.add(filo), dentro)).mul(step(0.01, vivo));

    // Le giunte tra una fascia e la successiva cadono a distanze diverse, altrimenti si vedrebbe un cerchio.
    const fuga = log2(lontano.div(1.45).max(0.01)).add(sorte(floor(angolo.mul(RAGGI * 3)) as unknown as FloatNode).mul(0.7)).toVar();
    const fascia = floor(fuga).max(0);
    const solco = solchi(angolo.mul(RAGGI).mul(fitti).mul(exp2(fascia)) as unknown as FloatNode, fuga.mul(2.3) as unknown as FloatNode);
    // Attorno all'anello c'è il nero; da lì si aprono i raggi, uno nella tinta e uno nel nero.
    const apre = smoothstep(1.5, 2.05, lontano);
    const chiaro = mix(3.2, 2, smoothstep(1.9, 3.2, lontano));
    const scuro = mix(1.25, 0.3, smoothstep(1.8, 4, lontano));
    const tono = mix(mix(chiaro, scuro, quale.mod(2)), 3.7, restano).mul(apre).mul(aperto);
    // La z resta a zero: contro il nero del cielo i pezzi si fondono, senza una riga attorno.
    return vec4(incidi(tono as unknown as FloatNode, solco).xy, 0, 1);
  })() as unknown as Vec4Node;

  // ---------------------------------------------------------------- luce
  const lampada = new THREE.DirectionalLight('#ffffff', Math.PI);
  lampada.position.set(...SOLE).normalize().multiplyScalar(6);
  lampada.castShadow = true;
  lampada.shadow.mapSize.set(2048, 2048);
  lampada.shadow.radius = 1;
  lampada.shadow.bias = -0.0006;
  lampada.shadow.normalBias = 0.012;
  Object.assign(lampada.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 13 });
  environment.add(lampada, lampada.target);
  rig.root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object.userData.surface) return;
    object.castShadow = object.receiveShadow = true;
    object.userData.ultimo ??= 0;
    object.userData.misura = 1;
  });
  // L'anello è un segno grafico: la sua ombra coprirebbe tutta l'isola.
  const foglio = rig.parts.find((part) => part.id === 'anello')!.object;
  foglio.traverse((object) => (object.castShadow = false));

  // ---------------------------------------------------------------- schegge che girano attorno all'isola
  const r = caso('schegge');
  const pezzi = Array.from({ length: 30 }, (_, i) => {
    const g = r.tra(0.05, 0.16) * (i % 6 ? 1 : 1.8);
    const scheggia = geometria([...prisma(3 + (i % 2), g * 0.5, 0, g * 1.5), ...prisma(3 + (i % 2), 0, g * 0.5, g * 0.7, -g * 0.7)]);
    // Solo ai lati e dietro: davanti all'isola coprirebbero i lumi.
    const a = Math.PI + ((i + 0.5) / 30 - 0.5) * 4.3 + r.tra(-0.1, 0.1);
    const raggio = r.tra(2.9, 4.6);
    scheggia.rotateX(r() * 6).rotateZ(r() * 6).translate(Math.sin(a) * raggio, r.tra(-2.4, 2), Math.cos(a) * raggio * 0.8 - 0.4);
    writeCelAttribute(scheggia, (['steel', 'board', 'chalk', 'body'] as const)[i % 4]!, 900 + i, 0);
    return scheggia;
  });
  const schegge = new THREE.Mesh(mergeGeometries(pezzi), solid);
  for (const pezzo of pezzi) pezzo.dispose();
  Object.assign(schegge.userData, { glow: 0, hover: 0, ultimo: 0, misura: 1 / S });
  schegge.frustumCulled = false;
  environment.add(schegge);

  // Altre isole, lontane: danno la misura del vuoto.
  const isolotti = ([[10.2, 3.1, -15, 0.5], [12, 0.6, -19, 0.6], [16, 4.2, -18, 0.8], [21, 1.2, -20, 1], [2.8, 5.2, -16, 0.4]] as const).map(([x, y, z, g], i) => {
    const isolotto = mergeGeometries([
      geometria([...prisma(6, g, g * 0.92, g * 0.2), ...prisma(6, 0, g, g * 1.5, -g * 1.5)]),
      geometria([...prisma(4, g * 0.12, g * 0.09, g * 0.9, g * 0.2), ...prisma(4, g * 0.2, 0, g * 0.45, g * 1.1)]),
    ]);
    isolotto.rotateY(i * 1.3).translate(x, y, z);
    writeCelAttribute(isolotto, i % 2 ? 'tint3' : 'board', 960 + i, 0);
    return isolotto;
  });
  const lontane = new THREE.Mesh(mergeGeometries(isolotti), solid);
  for (const isolotto of isolotti) isolotto.dispose();
  // Lontane come sono, con lo stesso passo i solchi sparirebbero.
  Object.assign(lontane.userData, { glow: 0, hover: 0, ultimo: 0, misura: 0.3 / S });
  environment.add(lontane);

  // Coriandoli quadrati che salgono, come nella home del gioco: niente palline, qui tutto ha gli spigoli.
  const quanti = 46;
  const coriandolo = new THREE.InstancedBufferGeometry();
  coriandolo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 0, -1, 0, 1, 0, 0, 0, 1, 0], 3));
  coriandolo.setIndex([0, 1, 2, 0, 2, 3]);
  coriandolo.instanceCount = quanti;
  coriandolo.setAttribute('seme', new THREE.InstancedBufferAttribute(Float32Array.from({ length: quanti * 4 }, () => r()), 4));
  const favilla = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const seme = attribute<'vec4'>('seme', 'vec4');
  const soffio = uniform(0);
  const passi = reducedMotion ? float(0) : time.mul(seme.w.mul(0.1).add(0.05));
  const vita = fract(seme.y.add(passi));
  const pezzetto = seme.z.mul(seme.z).mul(0.035).add(0.012).mul(sin(vita.mul(Math.PI)).mul(1.6).min(1));
  favilla.positionNode = positionLocal
    .mul(vec3(pezzetto.mul(abs(sin(passi.mul(20).add(seme.x.mul(9)))).mul(0.7).add(0.3)), pezzetto, 1))
    .add(vec3(seme.x.sub(0.5).mul(9).sub(soffio.mul(seme.w.add(0.4))), vita.mul(7).sub(3.4), seme.z.mul(5).sub(3)));
  // Uno di carta, uno di tinta, uno nero.
  favilla.colorNode = varying(select(seme.w.greaterThan(0.7), vec4(1, 0, 0, 1), select(seme.w.greaterThan(0.4), vec4(0, 0, 0, 1), vec4(0, 1, 0, 1)))) as unknown as Vec4Node;
  const faville = new THREE.Mesh(coriandolo, favilla);
  faville.frustumCulled = false;
  environment.add(faville);

  // ---------------------------------------------------------------- inchiostri
  const lastra = (): Record<'carta' | 'tinta', THREE.Vector3> => ({ carta: new THREE.Vector3(), tinta: new THREE.Vector3() });
  const prima = lastra();
  const dopo = lastra();
  const inchiostri = { carta: uniform(dopo.carta), tinta: uniform(dopo.tinta), tintaPrima: uniform(prima.tinta) };
  const nero = vec3(...hexToLinear('#0a0a0c'));
  /** Cambiando arena si ristampa la sola tinta: un rullo attraversa il foglio, davanti c'è ancora la vecchia, dietro la nuova. */
  const rullo = uniform(1);
  /** La lastra della tinta non cade mai due volte nello stesso punto: a ogni colpo cambia fuori registro. */
  const fuoriRegistro = uniform(new THREE.Vector2());
  const registro = { x: 3, y: 2.1 };
  const copia = uniform(new THREE.Vector2());
  /** Pixel veri per ogni pixel di uno schermo alto 800. */
  const grande = uniform(1);

  // ---------------------------------------------------------------- stato
  const scossa = new Spring({ stiffness: 260, damping: 15 });
  const punto = new THREE.Vector3();
  const dimensioni = new THREE.Vector2();
  /** Le due stampe di ogni arena, già in lineare: a ogni fotogramma si mescolano e basta. */
  const inLineare = ({ carta, tinta }: Record<Tono, string>) => ({ carta: new THREE.Vector3(...hexToLinear(carta)), tinta: new THREE.Vector3(...hexToLinear(tinta)) });
  const stampe = ARENE.map(({ tinta }) => {
    const { giorno, notte } = tavolozza(tinta);
    return { giorno: inLineare(giorno), notte: inLineare(notte) };
  });
  let arena = partita.arena;
  let contati = partita.inPiedi;
  /** Nomi già pronti: `update` non deve costruire stringhe a ogni fotogramma. */
  const linguette = rig.parts.map((part) => ({ x: `--x-${part.id}`, y: `--y-${part.id}` }) as const);
  let buio = 0;
  let sonoFuori = false;

  const inchiostra = (indice: number, quanto: number, dove: ReturnType<typeof lastra>): void => {
    const { giorno, notte } = stampe[indice]!;
    dove.carta.lerpVectors(giorno.carta, notte.carta, quanto);
    dove.tinta.lerpVectors(giorno.tinta, notte.tinta, quanto);
  };
  /** Più ne cadono, più la stampa scivola nella notte. */
  const oscurita = (): number => {
    const caduti = (24 - partita.inPiedi) / 23;
    return Math.min(0.88, caduti * caduti);
  };
  /** Quello che la scheda deve sapere della partita. */
  const annuncia = (): void => {
    contati = partita.inPiedi;
    signal('--tinta', ARENE[arena]!.tinta / 360);
    signal('--arena', arena / 100);
    signal('--vivi', contati / 24);
  };
  inchiostra(arena, 0, prima);
  inchiostra(arena, 0, dopo);

  return {
    environment,
    background: cielo,
    solid,
    surface: () => disco,
    wipeSeconds: 0.75,
    view: { elevation: -0.03, distance: 0.9, yaw: 0.02, pitch: 0.13 },

    compose(buffers) {
      return Fn(() => {
        const foglio = screenCoordinate.xy.div(grande).add(copia).div(256);
        const g = texture(grana, foglio).toVar();
        // La lama non va mai dritta: ogni bordo ondeggia di un pixel o due.
        const at = buffers.uv.add(texture(grana, foglio.mul(0.45)).b.sub(0.5).mul(vec2(5, -4)).mul(buffers.texel).mul(grande)).toVar() as unknown as Vec2Node;
        const pixel = buffers.texel.mul(grande);
        const lastraNera = buffers.color(at).r.toVar();
        const lastraTinta = buffers.color(at.add(pixel.mul(fuoriRegistro)) as unknown as Vec2Node).g.toVar();

        // Nero contro nero: un solco separa i pezzi, largo dove capita e a tratti niente.
        const accanto = at.add(pixel.mul(vec2(3, 2.4)).mul(g.b)) as unknown as Vec2Node;
        const stacco = step(0.04, length(buffers.partId(accanto).sub(buffers.partId(at))))
          .mul(step(1.95, buffers.color(accanto).b.add(buffers.color(at).b)));
        lastraNera.mulAssign(float(1).sub(stacco));

        // Il rullo della tinta: davanti la vecchia, sotto carta nuda, dietro la nuova.
        const lungo = screenUV.x.add(g.b.sub(0.5).mul(0.05));
        const fronte = rullo.mul(1.3).sub(0.2);
        const tinta = mix(inchiostri.tinta, inchiostri.tintaPrima, step(fronte, lungo));
        lastraTinta.mulAssign(float(1).sub(step(fronte, lungo).mul(step(lungo, fronte.add(0.13)))));

        // Il bordo dell'inchiostro è rosicchiato dalla carta, e dentro ai pieni resta qualche punto scoperto.
        const morso = g.g.sub(0.5).mul(0.16);
        const scoperto = g.b.mul(g.b).mul(0.06).add(0.008);
        const presa = smoothstep(scoperto, scoperto.add(0.025), g.g);
        const neri = smoothstep(0.2, 0.8, lastraNera.add(morso)).mul(presa);
        const tinte = smoothstep(0.2, 0.8, lastraTinta.sub(morso)).mul(float(1).sub(smoothstep(0.955, 0.975, g.g)));
        const colore = inchiostri.carta.mul(g.r.sub(0.5).mul(0.16).add(1)).toVar();
        colore.assign(mix(colore, tinta.mul(g.b.sub(0.5).mul(0.14).add(1)), tinte));
        return mix(colore, nero, neri);
      })() as unknown as Vec3Node;
    },

    wipe(at, progress) {
      // Colpi di sgorbia dal bordo del foglio verso il centro: dove passano, sotto c'è già la stampa nuova.
      const c = centro.div(screenSize);
      const p = squareUv(at).sub(vec2(c.x.sub(0.5).mul(screenSize.x.div(screenSize.y)), c.y.sub(0.5))) as unknown as Vec2Node;
      const giro = fract(atan(p.x, p.y).div(Math.PI * 2).add(0.5)).mul(RAGGI * 5);
      const avanza = progress.mul(1.35).sub(sorte(floor(giro) as unknown as FloatNode).mul(0.35)).clamp(0, 1);
      const spalla = abs(fract(giro).sub(0.5)).mul(2);
      const oltre = length(p).div(2.2).clamp(0, 0.9).sub(mix(1, -0.35, avanza)).sub(spalla.mul(spalla).mul(0.3));
      const mask = step(0, oltre) as unknown as FloatNode;
      const truciolo = mask.mul(step(oltre, 0.035)).mul(step(avanza, 0.9999));
      return { mask, front: vec4(inchiostri.carta.mul(truciolo), truciolo) as unknown as Vec4Node };
    },

    update({ dt, time: ora, explode }) {
      // Dove sta il disco, in pixel veri.
      renderer.getDrawingBufferSize(dimensioni);
      punto.set(...ANELLO.centro).multiplyScalar(S);
      foglio.localToWorld(punto);
      const distanza = punto.distanceTo(camera.position);
      punto.project(camera);
      centro.value.set((punto.x * 0.5 + 0.5) * dimensioni.x, (0.5 - punto.y * 0.5) * dimensioni.y);
      alone.value = ((ANELLO.disco * S * (camera.projectionMatrix.elements[5] ?? 1)) / distanza) * dimensioni.y * 0.5;
      grande.value = Math.max(renderer.getPixelRatio(), dimensioni.y / 800);
      // I solchi sono larghi uguali su ogni schermo. Vanno a gradini, così non scorrono mentre la camera si avvicina.
      const unita = alone.value / ANELLO.disco;
      const largo = Math.pow(1.3, Math.round(Math.log((LARGO * grande.value) / unita) / Math.log(1.3)));
      passo.value = largo;
      morbido.value = 0.9 / (largo * unita);
      fitti.value = Math.max(2, Math.round(alone.value / (24 * grande.value)));
      righe.value = Math.round((2 * alone.value) / (LARGO * grande.value));

      buio += (oscurita() - buio) * Math.min(1, dt * 5);
      if (partita.arena !== arena) {
        // La tinta vecchia resta dov'è mentre il rullo passa.
        inchiostra(arena, buio, prima);
        arena = partita.arena;
        rullo.value = reducedMotion ? 1 : 0;
        annuncia();
      }
      if (partita.inPiedi !== contati) annuncia();
      if (rullo.value < 1) rullo.value = Math.min(1, rullo.value + dt / 0.6);
      else inchiostra(arena, buio, prima);
      inchiostra(arena, buio, dopo);
      restano.value = Math.pow(buio / 0.88, 4);
      for (let k = 0; k < RAGGI; k++) accesi[k] = partita.vivi[ordine[k]!]!;

      // Smontando, la scheda punta una linguetta su ogni pezzo.
      const siSmonta = explode > 0.02;
      if (siSmonta || sonoFuori) {
        sonoFuori = siSmonta;
        signal('--smontato', siSmonta ? clamp(explode * 1.6 - 0.6, 0, 1) : 0);
        linguette.forEach((linguetta, i) => {
          const pezzo = rig.parts[i]!;
          pezzo.object.localToWorld(punto.copy(pezzo.anchor)).project(camera);
          signal(linguetta.x, punto.x * 0.5 + 0.5);
          signal(linguetta.y, 0.5 - punto.y * 0.5);
        });
      }

      const colpo = scossa.step(dt);
      fuoriRegistro.value.set(registro.x + colpo * 9, registro.y - colpo * 5);
      if (!reducedMotion) {
        ondeggia.value = Math.sin(ora * 0.13) * 0.006;
        schegge.rotation.y = Math.sin(partita.tempo * 0.06) * 0.22 - soffio.value * 0.16;
        schegge.position.y = Math.sin(partita.tempo * 0.21) * 0.1;
      }
      soffio.value += (partita.folata * 1.4 - soffio.value) * Math.min(1, dt * 2);
    },

    onEnter() {
      partita.entra();
      arena = partita.arena;
      rullo.value = 1;
      buio = oscurita();
      annuncia();
    },
    onLeave() {
      partita.ricomincia();
      // I segnali restano scritti sulla scheda: alla prossima apertura, anche senza 3D, deve trovare una partita nuova.
      arena = PRIMA_ARENA;
      annuncia();
      signal('--smontato', 0);
    },
    onImpact(_origine, forza) {
      scossa.kick(clamp(forza, 0, 1) * 16);
      // Ogni caduto è una copia nuova: la tinta cade un poco più in là e i punti scoperti cambiano posto.
      Object.assign(registro, { x: r.tra(2.2, 4), y: r.tra(1.4, 3) });
      copia.value.set(r.tra(0, 256), r.tra(0, 256));
    },

    dispose() {
      environment.removeFromParent();
      schegge.geometry.dispose();
      lontane.geometry.dispose();
      coriandolo.dispose();
      for (const material of [solid, disco, favilla]) material.dispose();
      grana.dispose();
      lampada.shadow.dispose();
      lampada.dispose();
    },
  };
}
