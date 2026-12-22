import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  acesFilmicToneMapping,
  attribute,
  cameraPosition,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  Fn,
  floor,
  fog,
  fract,
  hash,
  instanceIndex,
  length,
  log2,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalize,
  normalLocal,
  positionLocal,
  positionWorld,
  pow,
  screenSize,
  screenUV,
  sin,
  smoothstep,
  step,
  texture,
  transformDirection,
  uniform,
  userData,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { slotIndex } from '../../engine/palette';
import { slotInputs, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { assetUrl, loadPezzi, type Pezzi } from './assets';
import { crepe, RAGGIO_CREPE } from './crepe';
import { nubi } from './nebbia';
import { ANELLI, OCCHI, SCALA, smooth, statoLuna, TAGLIO } from './luna';
import { BLOCCO, costruisciSantuario } from './santuario';

/**
 * BEYOND THE FOG, «Sotto la Luna»: il Santuario di ardesia a blocchi, la Luna Pallida appesa sopra, una luce radente.
 * Ogni rintocco cambia il posto: un cerchio di rune si accende, il cielo si crepa, il viola vira al cremisi.
 * Le ricette della pelle, degli occhi e delle vertebre sono quelle dello shader della mod.
 */
const PALETTE: WorldPalette = {
  body: '#2B303C',
  chalk: '#F2F6FF',
  accent: '#A58BFF',
  secondary: '#EFE9DC',
  steel: '#D6CFBD',
  gunmetal: '#1D212B',
  rubber: '#111318',
  copper: '#8F1D2C',
  tint1: '#A79FB0',
  tint2: '#4E121C',
  tint3: '#4B5263',
  glow: '#F2F6FF',
  signal: '#D63848',
  glass: '#0A0A10',
  cream: '#D9DCE6',
  board: '#231E1B',
};

const TERRA = -2.42;
const RADENTE = 1700;
const LUME = 11;

interface Texture {
  rilievo: THREE.Texture;
  pelle: THREE.Texture;
  vene: THREE.Texture;
  grana: THREE.Texture;
  reame: THREE.Texture;
}

export async function loadScene(): Promise<WorldFactory> {
  const immagini = new THREE.TextureLoader();
  const [pezzi, rilievo, pelle, vene, grana, reame] = await Promise.all([
    loadPezzi('reame.glb'),
    ...['luna-rilievo.webp', 'luna-pelle.webp', 'luna-vene.webp', 'luna-grana.webp', 'reame.png'].map((file) => immagini.loadAsync(assetUrl(file))),
  ] as const as [Promise<Pezzi>, ...Promise<THREE.Texture>[]]) as [Pezzi, ...THREE.Texture[]];
  return (context) => createWorld(context, pezzi, { rilievo: rilievo!, pelle: pelle!, vene: vene!, grana: grana!, reame: reame! });
}

const colore = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

function createWorld({ rig, camera, reducedMotion, signal }: WorldContext, pezzi: Pezzi, immagini: Texture): World {
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const luna = statoLuna(rig.root);

  // ---------------------------------------------------------------- stato in numeri per gli shader
  const time = uniform(0);
  /** Anelli rotti, con la virgola: le rune e le crepe crescono invece di scattare. */
  const rotti = uniform(0);
  const cremisi = uniform(0);
  const onda = uniform(9);
  /** Tensione del taglio: il filo d'argento e la cicatrice nel cielo. */
  const taglio = uniform(0);
  const scivolo = uniform(0);
  const vita = uniform(1);
  const sguardo = uniform(0);
  /** Centro della Luna sullo schermo (in altezze di schermo, dal centro) e quante unità di mondo sta in un'altezza. */
  const centro = uniform(new THREE.Vector2());
  const misura = uniform(4.9);
  /** Direzione del taglio com'è adesso sullo schermo: la cicatrice nel cielo gli sta in fila anche se la Luna gira. */
  const filo = uniform(new THREE.Vector2(Math.cos(TAGLIO), Math.sin(TAGLIO)));

  // ---------------------------------------------------------------- cielo: disegnato attorno alla Luna, in unità di mondo
  const nellaLuna = squareUv(vec2(screenUV.x, screenUV.y.oneMinus()) as unknown as Vec2Node).sub(centro).mul(misura) as unknown as Vec2Node;
  const mappaNubi = keep(nubi());
  const nebbiaCielo = Fn(([q]: [Vec2Node]) => {
    const r = length(q);
    const nubi = texture(mappaNubi, q.mul(vec2(0.055, 0.1)).add(vec2(time.mul(0.0016), 0))).r;
    const strappi = texture(mappaNubi, q.mul(vec2(0.085, 0.16)).add(nubi.mul(0.09)).add(vec2(time.mul(-0.003), time.mul(0.001)))).g;
    const notte = mix(colore('#0A0A10'), colore('#130409'), cremisi);
    const velo = mix(colore('#37343F'), colore('#5A1626'), cremisi);
    const alone = mix(colore('#8F8B9F'), colore('#C2485A'), cremisi);
    const denso = nubi.mul(0.65).add(strappi.mul(0.45));
    const c = notte.add(velo.mul(smoothstep(6.5, 0.6, r)).mul(denso).mul(0.62)).toVar();
    c.addAssign(alone.mul(exp(r.sub(1.2).max(0).mul(-1.15))).mul(denso.mul(0.5).add(0.32)).mul(vita.mul(0.6).add(0.4)).mul(0.5));
    // All'orizzonte la nebbia si fa più chiara: i colonnati vi si staccano sopra.
    c.addAssign(velo.mul(exp(abs(q.y.add(1.75)).mul(-1.7))).mul(strappi.mul(0.5).add(0.5)).mul(0.75));
    return c;
  }) as unknown as (q: Vec2Node) => Vec3Node;

  const mappaCrepe = keep(crepe());
  const cielo = Fn(() => {
    const q = nellaLuna.toVar();
    const r = length(q);
    const c = nebbiaCielo(q as unknown as Vec2Node).toVar();
    // Le crepe partono dalla Luna e arrivano più lontano a ogni rintocco: nel verde c'è la distanza lungo la crepa.
    const segno = texture(mappaCrepe, q.div(RAGGIO_CREPE * 2).add(0.5));
    const cresce = smoothstep(1.6, 7, rotti);
    const viva = smoothstep(0, 0.06, cresce.mul(1.08).sub(segno.g)).mul(step(0.001, cresce));
    const luce = mix(colore('#C9BDF2'), colore('#FF7D8C'), cremisi);
    c.addAssign(luce.mul(segno.r.mul(1.5).add(segno.b.mul(0.34))).mul(viva).mul(taglio.mul(0.5).add(0.85)));
    // La colonna di luce che scende sul cuore del Santuario.
    const fascio = exp(abs(q.x).mul(-34)).mul(0.9).add(exp(abs(q.x).mul(-3.4)).mul(0.1));
    c.addAssign(mix(colore('#C8CCF0'), colore('#E89AA4'), cremisi).mul(fascio).mul(vita).mul(scivolo.oneMinus()).mul(0.7));
    // Un rintocco: un anello di luce attraversa il cielo.
    const fronte = onda.mul(2.6).add(1.6);
    c.addAssign(luce.mul(exp(abs(r.sub(fronte)).mul(-3.2))).mul(exp(onda.mul(-1.25))).mul(0.32));
    // La cicatrice: il taglio continua oltre la Luna.
    const fianco = abs(q.x.mul(filo.y.negate()).add(q.y.mul(filo.x)));
    const lungo = abs(dot(q, filo));
    const larga = smoothstep(7, 0.5, lungo);
    c.addAssign(colore('#D5DEF7').mul(exp(fianco.mul(-60).div(larga.add(0.15))).mul(1.7).add(exp(fianco.mul(-5)).mul(0.16))).mul(larga).mul(taglio));
    return c;
  })();

  /**
   * La nebbia sta dentro i materiali e non in `World.fog`: lì il motore la rimette a null mentre gli shader si compilano
   * ancora, e ogni tanto la pietra ne resta senza.
   */
  const nebbia = ((): Vec4Node => {
    const distanza = length(positionWorld.sub(cameraPosition));
    const bassa = smoothstep(1.4, TERRA, positionWorld.y);
    const banchi = texture(mappaNubi, positionWorld.xz.mul(0.045).add(vec2(time.mul(0.006), 0))).r;
    const spessa = distanza.sub(5).max(0).mul(bassa.mul(banchi).mul(0.12).add(0.045));
    return fog(nebbiaCielo(nellaLuna), exp(spessa.negate()).oneMinus()) as unknown as Vec4Node;
  })();

  // ---------------------------------------------------------------- il Santuario
  const reame = keep(immagini.reame);
  reame.magFilter = THREE.NearestFilter;
  reame.minFilter = THREE.NearestMipmapLinearFilter;
  reame.flipY = false;
  reame.colorSpace = THREE.SRGBColorSpace;
  const segni = attribute<'vec4'>('aDato', 'vec4');
  const cerchio = attribute<'float'>('aCerchio', 'float');
  /** 0-1: quanto è accesa la runa. Il cerchio n si accende con l'n-esimo rintocco; quelle del viale con il primo. */
  const accesa = varying(
    smoothstep(0, 1, rotti.sub(cerchio.sub(1)).mul(step(cerchio, 7.5)).add(rotti.mul(step(7.5, cerchio))))
      .mul(step(0.5, cerchio))
      .mul(segni.y)
      .mul(scivolo.mul(0.75).oneMinus()),
  ) as unknown as FloatNode;
  const fotogramma = floor(fract(time.mul(1.6)).mul(4)).mul(16 / 128);
  const uvReame = uv().add(vec2(fotogramma.mul(step(0.5, segni.z)), step(0.5, accesa).mul(16 / 128)));
  // Di taglio il pavimento chiederebbe riduzioni così piccole da mescolare i blocchi dell'atlante: ci si ferma prima.
  const passoX = dFdx(uv().mul(128));
  const passoY = dFdy(uv().mul(128));
  const largo = max(length(passoX), length(passoY));
  const stretto = min(length(passoX), length(passoY));
  const riduzione = log2(max(mix(stretto, largo, 0.3), 1)).min(3.4);
  const tinta = texture(reame, uvReame).level(riduzione);
  const pietra = keep(new THREE.MeshLambertNodeMaterial());
  pietra.colorNode = vec4(tinta.rgb.mul(1.5), 1);
  pietra.outputNode = nebbia;
  pietra.maskNode = tinta.a.greaterThan(0.5) as unknown as typeof pietra.maskNode;
  const fuoco = sin(time.mul(5.1).add(positionWorld.x.mul(3))).mul(0.06).add(0.94);
  const calore = varying(segni.w) as unknown as FloatNode;
  pietra.emissiveNode = tinta.rgb
    .mul(max(max(varying(segni.x), varying(segni.z)).mul(2.1), varying(segni.y).mul(0.12)))
    .add(tinta.rgb.mul(colore('#FFE9DA')).mul(accesa).mul(mix(1.5, 2.4, sguardo)))
    .add(tinta.rgb.mul(colore('#FF5A48')).mul(calore).mul(fuoco).mul(2.6)) as unknown as Vec3Node;
  // Le ombre cadono a texel interi, come le superfici.
  const TEXEL = BLOCCO / 16;
  pietra.receivedShadowPositionNode = floor(positionWorld.div(TEXEL)).add(0.5).mul(TEXEL) as unknown as typeof pietra.receivedShadowPositionNode;
  const reameGeometria = keep(costruisciSantuario(pezzi));
  const santuario = new THREE.Mesh(reameGeometria, pietra);
  santuario.scale.setScalar(BLOCCO);
  santuario.position.y = TERRA;
  santuario.castShadow = true;
  santuario.receiveShadow = true;
  santuario.frustumCulled = false;
  environment.add(santuario);

  // ---------------------------------------------------------------- luci
  /** La luce radente: da dietro la Luna, bassa, tira ombre lunghe verso chi guarda. */
  const radente = new THREE.SpotLight('#C9CCF2', RADENTE, 0, 0.72, 0.9, 2);
  radente.position.set(-5.5, 5.2, -11);
  radente.target.position.set(0.4, TERRA, 1.2);
  radente.castShadow = true;
  radente.shadow.mapSize.set(1024, 1024);
  radente.shadow.autoUpdate = false;
  radente.shadow.camera.near = 3;
  radente.shadow.camera.far = 30;
  radente.shadow.bias = -0.0008;
  radente.shadow.normalBias = 0.02;
  environment.add(radente, radente.target);
  const lume = new THREE.PointLight('#B9B4DA', LUME, 30, 1.25);
  lume.position.set(0, 0.4, 3.2);
  environment.add(lume);
  const ambiente = new THREE.HemisphereLight('#7A7790', '#1A1420', 0.55);
  environment.add(ambiente);

  // ---------------------------------------------------------------- cenere che sale: quadratini, come i texel
  const ceneri = keep(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  const seme = (n: number): FloatNode => hash(float(instanceIndex).mul(3.71).add(n * 57.3)) as unknown as FloatNode;
  const corre = seme(1).mul(0.05).add(0.018);
  const quota = fract(seme(2).add(time.mul(corre)));
  const vagare = (n: number): FloatNode => sin(time.mul(seme(n).mul(0.5).add(0.2)).add(seme(n + 1).mul(6.28))) as unknown as FloatNode;
  ceneri.positionNode = vec3(
    seme(3).sub(0.5).mul(17).add(vagare(4).mul(0.35)),
    quota.mul(8).add(TERRA),
    seme(6).mul(13).sub(8).add(vagare(7).mul(0.3)),
  ) as unknown as Vec3Node;
  const brace = step(0.8, seme(9));
  ceneri.scaleNode = seme(8).mul(seme(8)).mul(0.035).add(0.012);
  ceneri.colorNode = vec4(
    mix(mix(colore('#8D88A0'), colore('#B08A92'), cremisi), colore('#FF5B45').mul(1.7), brace),
    smoothstep(0, 0.08, quota).mul(smoothstep(1, 0.55, quota)).mul(mix(0.55, 0.9, brace)),
  );
  ceneri.outputNode = nebbia;
  const cenere = new THREE.Sprite(ceneri);
  cenere.count = reducedMotion ? 120 : 420;
  cenere.frustumCulled = false;
  environment.add(cenere);

  // ---------------------------------------------------------------- materia della Luna
  const mappa = (map: THREE.Texture, ripete = false): THREE.Texture => {
    keep(map);
    map.flipY = false;
    map.colorSpace = THREE.NoColorSpace;
    if (ripete) map.wrapS = map.wrapT = THREE.RepeatWrapping;
    return map;
  };
  const slots = slotInputs(PALETTE);
  const slot = varying(attribute<'vec4'>('aCel', 'vec4').x) as unknown as FloatNode;
  const is = (name: keyof WorldPalette): FloatNode => step(abs(slot.sub(slotIndex(name))), 0.5) as unknown as FloatNode;
  const dato = varying(attribute<'vec4'>('aDato', 'vec4')) as unknown as Vec4Node;
  const riposo = varying(attribute<'vec2'>('aRiposo', 'vec2')) as unknown as Vec2Node;
  const caldo = userData('caldo', 'float') as unknown as FloatNode;
  const uvLuna = vec2(riposo.x.mul(0.5).add(0.5), float(0.5).sub(riposo.y.mul(0.5)));
  const rilievo = texture(mappa(immagini.rilievo), uvLuna);
  const albedo = texture(mappa(immagini.pelle), uvLuna).rgb;
  const vene = texture(mappa(immagini.vene), uvLuna);
  const mappaGrana = mappa(immagini.grana, true);
  const grana = texture(mappaGrana, uvLuna.mul(7));
  /** Pori della sezione: lì le coordinate del volto sono una riga sola, servono quelle del piano tagliato. */
  const pori = texture(mappaGrana, vec2(dot(riposo, vec2(Math.cos(TAGLIO), Math.sin(TAGLIO))), positionLocal.z).mul(2.2)).b;

  /** Direzioni della luce sulla Luna: gira con il Santuario. */
  const daSinistra = uniform(new THREE.Vector3(-0.72, 0.52, 0.46).normalize());
  const daDietro = uniform(new THREE.Vector3(-0.45, 0.42, -0.79).normalize());

  const solid = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  solid.fog = false;
  const materia = Fn(() => {
    const pelle = is('tint1').toVar();
    const inciso = rilievo.rg.mul(2).sub(1).mul(1.15).add(grana.rg.mul(2).sub(1).mul(0.24));
    const nl = normalize(normalLocal.add(vec3(inciso.x, inciso.y, 0).mul(pelle)));
    const n = transformDirection(nl, modelWorldMatrix).toVar();
    const occhio = normalize(cameraPosition.sub(positionWorld));
    const nv = dot(n, occhio).abs();
    const ndl = dot(n, daSinistra);
    const lambert = pow(ndl.mul(0.76).add(0.24).max(0), 1.6);
    const retro = pow(dot(n, daDietro).max(0), 1.4);
    const taglioLuce = pow(nv.oneMinus(), 3);
    const luce = mix(colore('#EEF0FF'), colore('#FFD7D6'), cremisi);
    const freddo = mix(colore('#5C5678'), colore('#6B2A38'), cremisi);

    // Pelle: osso livido, pieghe in ombra, vene che si arrossano con i rintocchi.
    const gola = smoothstep(0.08, 0.6, dato.y);
    const piega = mix(0.3, 1, rilievo.b).mul(mix(0.25, 1, dato.z)).mul(vene.g.mul(0.35).oneMinus());
    const osso = mix(albedo, vec3(dot(albedo, vec3(0.33))), 0.35).mul(slots.color).mul(1.75).mul(grana.b.mul(0.3).add(0.85)).toVar();
    const cuore = sin(time.mul(1.35).sub(length(riposo).mul(2.2))).mul(0.5).add(0.5);
    const rosse = vene.r.mul(cremisi.mul(0.9).add(0.12));
    // Le orbite sono livide, più scure del resto.
    const orbita = OCCHI.reduce<FloatNode>(
      (somma, { x, y, r }) => somma.add(smoothstep(1.62, 1.1, length(riposo.mul(SCALA).sub(vec2(x, y))).div(r))) as unknown as FloatNode,
      float(0) as unknown as FloatNode,
    );
    osso.assign(mix(osso, osso.mul(vec3(0.62, 0.4, 0.47)), orbita));
    const viva = mix(osso, osso.mul(vec3(0.42, 0.17, 0.22)), vene.r.mul(0.6)).toVar();
    viva.mulAssign(lambert.mul(luce).mul(1.15).add(freddo.mul(0.34)).add(luce.mul(retro).mul(0.35)));
    viva.mulAssign(piega);
    viva.addAssign(vec3(0.42, 0.05, 0.05).mul(smoothstep(0.35, -0.3, ndl)).mul(piega).mul(0.07).mul(cremisi.mul(1.5).add(0.5)));
    viva.addAssign(vec3(1, 0.09, 0.07).mul(rosse).mul(cuore.mul(0.35).add(0.65)).mul(0.42).mul(vita));
    viva.addAssign(luce.mul(taglioLuce).mul(0.16));
    const buio = mix(vec3(0.05, 0.006, 0.01), vec3(0.004, 0, 0.001), dato.y).mul(lambert.mul(0.6).add(0.6));
    // Il filo d'argento corre sulla pelle lungo il taglio, prima che ceda.
    const fianco = abs(riposo.x.mul(-Math.sin(TAGLIO)).add(riposo.y.mul(Math.cos(TAGLIO))));
    const argento = colore('#DDE5FF').mul(exp(fianco.mul(-55)).mul(1.6).add(exp(fianco.mul(-9)).mul(0.18))).mul(taglio);
    const corpo = mix(viva, buio, gola).add(argento);

    // Denti e vertebre: avorio, più scuro alla radice.
    const avorio = mix(vec3(0.42, 0.35, 0.29), vec3(0.95, 0.91, 0.83), dato.x).mul(lambert.mul(0.8).add(0.12).add(taglioLuce.mul(0.2))).mul(dato.z.mul(0.7).add(0.3));
    const vertebra = slots.color
      .mul(mix(0.16, 1, dato.z))
      .mul(lambert.mul(luce).mul(0.72).add(freddo.mul(0.4)).add(luce.mul(retro).mul(0.75)).add(luce.mul(taglioLuce).mul(0.3)))
      .add(luce.mul(caldo.mul(dato.w.mul(0.45).add(0.08))));

    // Occhi: bianchi, senza pupilla. Il centro brucia, il bordo si perde nel grigio.
    const polo = length(riposo);
    const bulbo = mix(colore('#F4F6FF').mul(1.5), colore('#8C93A8').mul(0.6), smoothstep(0.35, 1, polo))
      .mul(sguardo.mul(0.7).add(1))
      .add(vec3(0.5, 0.05, 0.08).mul(smoothstep(0.7, 1, polo)).mul(cremisi).mul(0.6));
    const spento = colore('#4A5060').mul(lambert.mul(0.7).add(0.1));

    // La sezione: midollo chiaro, orlo d'ardesia. Niente sangue.
    const dentro = length(vec2(dot(riposo, vec2(Math.cos(TAGLIO), Math.sin(TAGLIO))), positionLocal.z.sub(0.12).mul(2.1)));
    const strati = sin(dentro.mul(34).add(pori.mul(5))).mul(0.5).add(0.5);
    const midollo = mix(vec3(0.92, 0.89, 0.82), vec3(0.3, 0.32, 0.4), smoothstep(0.2, 0.95, dentro))
      .mul(strati.mul(0.3).add(0.7))
      .mul(smoothstep(0.3, 0.55, pori).mul(0.55).add(0.45))
      .mul(lambert.mul(0.6).add(0.24))
      .add(colore('#DDE5FF').mul(taglio).mul(0.12));

    const totale = corpo
      .mul(pelle)
      .add(avorio.mul(is('secondary')))
      .add(vertebra.mul(is('steel')))
      .add(mix(spento, bulbo, vita).mul(is('chalk')))
      .add(midollo.mul(is('cream')))
      .add(colore('#EEF3FF').mul(is('glow')).mul(2.2))
      .toVar();
    // Sotto il cursore il pezzo prende luce dal bordo.
    totale.addAssign(luce.mul(slots.hover).mul(taglioLuce.mul(0.55).add(0.035)));
    return vec4(totale, 1);
  });
  solid.colorNode = materia() as unknown as Vec4Node;

  rig.root.traverse((object) => {
    if (object instanceof THREE.Mesh) object.castShadow = true;
  });

  // ---------------------------------------------------------------- tempo
  let contaFotogrammi = 0;
  const punto = new THREE.Vector3();
  const asseY = new THREE.Vector3(0, 1, 0);
  const sinistra = daSinistra.value.clone();
  const dietro = daDietro.value.clone();
  const viola = new THREE.Color('#C9CCF2');
  const rosso = new THREE.Color('#F0929C');

  return {
    environment,
    background: cielo,
    solid,
    compose({ source, uv: at, texel, color }) {
      const alone = keep(bloom(source, 0.5, 0.6, 0.72)) as unknown as THREE.TextureNode;
      const q = squareUv(at);
      const lontano = length(q);
      // Una lente vecchia: ai bordi i colori si separano di un paio di pixel.
      const scarto = q.mul(lontano).mul(texel.x.mul(1.4)) as unknown as Vec2Node;
      const c = vec3(color(at.add(scarto) as unknown as Vec2Node).r, color(at).g, color(at.sub(scarto) as unknown as Vec2Node).b);
      const vignetta = smoothstep(1.35, 0.3, lontano).mul(0.6).add(0.4);
      const grigio = hash(at.x.mul(screenSize.x).floor().add(at.y.mul(screenSize.y).floor().mul(1931)).add(floor(time.mul(12)).mul(17))).sub(0.5);
      const pellicola = acesFilmicToneMapping(c.add(alone.rgb).mul(vignetta), float(1.05)) as unknown as Vec3Node;
      // Due bande nere, solo quando lo schermo è largo.
      const banda = mix(0, 0.055, step(1.05, screenSize.x.div(screenSize.y)));
      const dentro = step(banda, at.y).mul(step(at.y, float(1).sub(banda)));
      // La grana segue la luce: nel nero resta nero.
      return pellicola.mul(grigio.mul(0.09).add(1)).mul(dentro) as unknown as Vec3Node;
    },
    wipeSeconds: 0.8,
    wipe(at, progress) {
      // Due occhi si aprono sulla base e si allargano finché non resta altro; uscendo si richiudono sul mondo.
      const q = squareUv(at);
      const apre = pow(progress, 1.6);
      const larghi = mix(0.3, 3.2, pow(progress, 2.4));
      const alti = apre.mul(2.4);
      const occhio = (x: number): FloatNode => {
        const p = q.sub(vec2(x, 0));
        const lungo = p.x.div(larghi);
        return alti.mul(lungo.mul(lungo).oneMinus()).sub(abs(p.y)) as unknown as FloatNode;
      };
      const campo = max(occhio(-0.42), occhio(0.42));
      const mask = step(0.0005, campo);
      const buio = smoothstep(0, 0.22, progress).mul(mask.oneMinus()).mul(0.92);
      const orlo = exp(abs(campo).mul(-46)).mul(smoothstep(0, 0.12, progress)).mul(smoothstep(1, 0.7, progress)).mul(0.8);
      const alpha = max(buio, orlo);
      return { mask: mask as unknown as FloatNode, front: vec4(colore('#DDE2F6').mul(orlo), alpha) as unknown as Vec4Node };
    },
    view: { elevation: -0.13, distance: 1.02, yaw: 0, pitch: 0.02, isGrounded: false },
    onLeave() {
      for (const nome of ['--anelli', '--taglio', '--sguardo'] as const) signal(nome, 0);
      luna.centro.set(0, 0);
      luna.congeda();
    },
    onImpact(_origin, strength) {
      if (!reducedMotion && strength > 0.2) onda.value = 0;
    },
    update({ dt, time: now }) {
      if (!reducedMotion) time.value = now;
      const segue = (nodo: { value: number }, verso: number, rapido: number): void => {
        nodo.value = reducedMotion ? verso : nodo.value + (verso - nodo.value) * (1 - Math.exp(-dt * rapido));
      };
      segue(rotti, luna.rotti, 2.2);
      segue(cremisi, smooth(1.8, 6.6, luna.rotti) * (1 - 0.85 * luna.scivolo), 1.4);
      segue(taglio, luna.dalTaglio < 0 ? 0 : 1 - 0.55 * luna.scivolo, luna.dalTaglio < 0 ? 4 : 14);
      scivolo.value = luna.scivolo;
      vita.value = luna.occhi;
      sguardo.value = luna.sguardo;
      onda.value += dt;

      // La Luna sullo schermo: il cielo le si disegna attorno, gli occhi cercano il puntatore da lì.
      punto.setFromMatrixPosition(rig.root.matrixWorld).project(camera);
      luna.centro.set(punto.x, punto.y);
      centro.value.set((punto.x * camera.aspect) / 2, punto.y / 2);
      punto.set(Math.cos(TAGLIO), Math.sin(TAGLIO), 0).applyMatrix4(rig.root.matrixWorld).project(camera);
      filo.value.set((punto.x * camera.aspect) / 2, punto.y / 2).sub(centro.value).normalize();
      misura.value = 2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.length();

      // Il viale resta sotto la Luna anche quando la camera si sposta per fare posto alla pagina.
      const giro = Math.atan2(camera.position.x, camera.position.z);
      environment.rotation.y = giro;
      daSinistra.value.copy(sinistra).applyAxisAngle(asseY, giro);
      daDietro.value.copy(dietro).applyAxisAngle(asseY, giro);

      // Le ombre si muovono piano: basta ridisegnarle un fotogramma su tre.
      radente.shadow.needsUpdate = contaFotogrammi++ % 3 === 0;

      const colpo = Math.exp(-Math.min(luna.dallaRottura, 9) * 1.6);
      radente.color.lerpColors(viola, rosso, cremisi.value);
      radente.intensity = RADENTE * (1 + (reducedMotion ? 0 : 0.35 * colpo));
      lume.color.lerpColors(viola, rosso, cremisi.value * 0.8);
      lume.intensity = LUME * (0.25 + 0.75 * luna.occhi) * (1 + 0.8 * luna.sguardo);
      signal('--anelli', luna.rotti / ANELLI);
      signal('--taglio', luna.dalTaglio < 0 ? 0 : 1);
      signal('--sguardo', luna.sguardo);
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      radente.shadow.dispose();
    },
  };
}
