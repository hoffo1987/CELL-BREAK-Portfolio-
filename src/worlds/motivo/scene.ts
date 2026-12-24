import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import { abs, acesFilmicToneMapping, exp, float, Fn, floor, fog, fract, hash, length, max, mix, normalMap, pow, positionLocal, positionView, positionWorld, screenSize, smoothstep, step, texture, uniform, userData, uv, vec2, vec3, vec4 } from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { creaCielo, creaFiamme, creaPolvere } from './cielo';
import { creaLuna } from './luna';
import { nero, type Notte, quotaCaduta, VERBI } from './notte';
import { angolo, caricaPezzi, indirizzo, PASSI, type Pezzi, type Pezzo, piega } from './pezzi';
import { creaTinte, LUCI } from './tinte';

/**
 * MOTIVO, «Terza notte»: la corona sospesa sul mare di nuvole, la città storta che affiora e la luna che guarda.
 * I pezzi sono quelli del gioco con la loro materia. Si muovono perché seguono i gruppi dell'oggetto.
 */

const INCLINA = 0.36;
/**
 * La luna, in unità dell'oggetto viste dalla camera: a riposo e all'ultimo passo. Sta di lato alla figura, come nel gioco:
 * si devono vedere il cerchio intero e la bocca, che dicono tutto quello che pensa.
 */
const LUNA = {
  largo: { lontana: { x: -1.1, y: 1, raggio: 1.22 }, addosso: { x: -1, y: 1.2, raggio: 1.88 } },
  alto: { lontana: { x: -0.62, y: 1.2, raggio: 1.5 }, addosso: { x: -0.6, y: 1.3, raggio: 2.15 } },
} as const;
const DIETRO = 9;

interface Casa {
  readonly nome: string;
  readonly at: readonly [number, number, number];
  readonly giro: number;
  readonly storta: number;
  readonly scala: number;
}
/**
 * Niente è dritto: ogni casa pende verso la luna, e il mare se ne mangia una parte. Piccole e lontane, con le finestre accese:
 * dietro la corona resta solo mare, o la manovella si perde. In verticale lo spazio libero è un altro e la città è un'altra.
 */
const CITTA: Readonly<Record<'largo' | 'alto', readonly Casa[]>> = {
  largo: [
    { nome: 'torre_orologio', at: [9.1, -3.6, -14], giro: -0.34, storta: 0.1, scala: 0.7 },
    { nome: 'casa_nonna', at: [7.9, -3.2, -18], giro: -0.4, storta: 0.12, scala: 0.62 },
    { nome: 'isolato_arco', at: [9, -2.6, -25], giro: -0.35, storta: 0.08, scala: 0.95 },
    { nome: 'isolato_lampione', at: [7.9, -4.2, -7.6], giro: -0.62, storta: 0.13, scala: 0.66 },
    { nome: 'casa_nonna', at: [-2.9, -4.85, -9.6], giro: 0.5, storta: -0.12, scala: 0.6 },
    { nome: 'isolato_lampione', at: [-4.6, -3.4, -17], giro: 0.4, storta: -0.09, scala: 0.8 },
    // Dietro la scheda: si indovinano appena.
    { nome: 'casa_nonna', at: [-7.6, -4.1, -4.9], giro: 0.5, storta: -0.11, scala: 0.98 },
    { nome: 'isolato_lampione', at: [-10.4, -3.1, -8.6], giro: 0.72, storta: -0.12, scala: 1.4 },
    { nome: 'torre_orologio', at: [-14.4, -3.6, -14.5], giro: 0.4, storta: -0.1, scala: 1.35 },
    { nome: 'isolato_arco', at: [-6.5, -3.45, -0.9], giro: 0.95, storta: -0.2, scala: 0.86 },
  ],
  alto: [
    { nome: 'torre_orologio', at: [4.3, -3.2, -18], giro: -0.3, storta: 0.1, scala: 0.62 },
    { nome: 'casa_nonna', at: [3.2, -2.6, -25], giro: -0.35, storta: 0.1, scala: 0.62 },
    { nome: 'isolato_lampione', at: [4.2, -4.4, -9], giro: -0.6, storta: 0.14, scala: 0.56 },
    { nome: 'casa_nonna', at: [-4.4, -4.9, -8.6], giro: 0.55, storta: -0.13, scala: 0.6 },
    { nome: 'isolato_arco', at: [-5.6, -3, -20], giro: 0.4, storta: -0.08, scala: 0.8 },
  ],
};

let nuvoleLette: Promise<THREE.Texture> | null = null;

export async function loadScene(): Promise<WorldFactory> {
  // Una volta sola: il mondo può essere buttato e rifatto molte volte.
  nuvoleLette ??= new THREE.TextureLoader().loadAsync(indirizzo('nuvole.webp'));
  nuvoleLette.catch(() => (nuvoleLette = null));
  const [nuvole, ...file] = await Promise.all([
    nuvoleLette,
    ...['figura.glb', 'corona.glb', 'maschere.glb', 'pietra.glb', 'luna.glb', 'citta.glb'].map(caricaPezzi),
  ] as const);
  nuvole.wrapS = nuvole.wrapT = THREE.RepeatWrapping;
  nuvole.generateMipmaps = true;
  nuvole.anisotropy = 4;
  const pezzi: Pezzi = new Map(file.flatMap((mappa) => [...mappa]));
  return (context) => createWorld(context, pezzi, nuvole);
}

function createWorld({ rig, camera, reducedMotion, signal }: WorldContext, pezzi: Pezzi, nuvole: THREE.Texture): World {
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(cosa: T): T => {
    disposables.push(cosa);
    return cosa;
  };
  const prendi = (nome: string): Pezzo => {
    const pezzo = pezzi.get(nome);
    if (!pezzo) throw new Error(`motivo: manca il pezzo ${nome}`);
    return pezzo;
  };
  const notte = rig.root.userData.notte as Notte;
  notte.palco = environment;
  const tinte = creaTinte();
  const { cielo, acqua, uniformi: mare } = creaCielo(tinte, nuvole);
  environment.add(acqua);
  keep(acqua.geometry);
  keep(acqua.material);

  // ---------------------------------------------------------------- materie
  /** La luce della maschera sul mantello: scende piano, dall'alto. */
  const luceVolto = uniform(new THREE.Vector3());
  const scende = uniform(1);
  const candele = uniform(1);
  const sotto = userData('hover', 'float') as unknown as FloatNode;

  type Extra = (m: THREE.MeshStandardNodeMaterial, emette: Vec3Node) => Vec3Node;
  const materie = new Map<string, THREE.MeshStandardNodeMaterial>();
  const materia = (da: THREE.MeshStandardMaterial, nome: string, extra?: Extra): THREE.MeshStandardNodeMaterial => {
    const nota = materie.get(nome);
    if (nota) return nota;
    const m = keep(new THREE.MeshStandardNodeMaterial());
    m.map = da.map;
    m.roughnessMap = da.roughnessMap;
    m.metalnessMap = da.metalnessMap;
    m.roughness = da.roughness;
    m.metalness = da.metalnessMap ? da.metalness : 0;
    m.side = da.side;
    if (da.normalMap) m.normalNode = normalMap(texture(da.normalMap, uv()), vec2(1.1));
    const emette = (da.emissiveMap ? texture(da.emissiveMap, uv()).rgb.mul(da.emissiveIntensity) : vec3(0)) as unknown as Vec3Node;
    const tutto = extra ? extra(m, emette) : emette;
    // Sotto il dito il pezzo prende un po' di luce di luna.
    m.emissiveNode = tutto.add(vec3(0.05, 0.05, 0.045).mul(sotto)) as unknown as Vec3Node;
    materie.set(nome, m);
    return m;
  };

  // ---------------------------------------------------------------- gemelli
  interface Gemello {
    mesh: THREE.Mesh;
    segue: THREE.Object3D;
    fonte: THREE.Mesh | null;
  }
  const gemelli: Gemello[] = [];
  const gemello = (nodo: string, geometry: THREE.BufferGeometry, material: THREE.Material, ombra = true): THREE.Mesh => {
    const segue = notte.nodi.get(nodo);
    if (!segue) throw new Error(`motivo: manca il nodo ${nodo}`);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = mesh.receiveShadow = ombra;
    mesh.frustumCulled = false;
    mesh.userData.hover = 0;
    let fonte: THREE.Mesh | null = null;
    segue.traverse((figlio) => {
      if (!fonte && figlio instanceof THREE.Mesh && 'hover' in figlio.userData) fonte = figlio;
    });
    environment.add(mesh);
    gemelli.push({ mesh, segue, fonte });
    return mesh;
  };

  const legno = materia(prendi('doga_a').material, 'corona', (m, emette) => {
    // La vernice dei pannelli è quella del carnevale. Qui è rosso vino: il rosa appartiene a "chiamare".
    const vernice = texture(prendi('doga_a').material.map!, uv()).rgb.toVar();
    m.colorNode = vec4(mix(vernice, vernice.mul(vec3(0.34, 1.3, 0.35)), smoothstep(0.004, 0.03, vernice.b.sub(vernice.g))), 1);
    // Ogni candela scalda le doghe che ha intorno.
    return emette.mul(candele.mul(0.85).add(0.15)) as unknown as Vec3Node;
  });
  const doghe = [keep(piega(prendi('doga_a').geometry)), keep(piega(prendi('doga_b').geometry))] as const;
  const settore = piega(prendi('ruota_settore').geometry);
  for (let i = 0; i < PASSI; i++) {
    gemello(`doga-${i}`, doghe[i % 2]!, legno);
    const dente = gemello('ruota', keep(settore.clone().rotateY(-(angolo(i) + Math.PI / PASSI))), legno);
    dente.castShadow = false;
    gemello(`candela-${i}`, prendi('candela').geometry, legno, false);
  }
  settore.dispose();
  gemello('pignone_grande', prendi('pignone_grande').geometry, legno);
  gemello('pignone_piccolo', prendi('pignone_piccolo').geometry, legno);
  gemello('staffa', prendi('staffa_grande').geometry, legno);
  gemello('lancetta', keep(piega(prendi('lancetta').geometry)), legno, false);
  gemello('manovella', prendi('manovella').geometry, legno);
  gemello('manovella_perno', prendi('manovella_perno').geometry, legno);
  const ottone = keep(new THREE.MeshStandardNodeMaterial({ color: '#8a5f2c', metalness: 0.85, roughness: 0.42 }));
  const ferro = keep(ferroDaMaschera());
  for (let i = 0; i < 4; i++) gemello(`ferro-${i}`, ferro, ottone);

  const pietra = prendi('pietra_stanza');
  gemello('pietra', pietra.geometry, materia(pietra.material, 'pietra', (_, emette) => emette.mul(0.42) as unknown as Vec3Node));
  const faccia = prendi('pietra_stanza_sopra');
  gemello('pietra', faccia.geometry, materia(faccia.material, 'pietra-sopra', (_, emette) => emette.mul(0.1) as unknown as Vec3Node));

  const stoffa = materia(prendi('figura_corpo').material, 'figura', (m) => {
    // Blu notte: sotto le candele la stoffa sbiadirebbe.
    m.colorNode = vec4(pow(texture(prendi('figura_corpo').material.map!, uv()).rgb, vec3(1.25)).mul(0.82), 1);
    // In coordinate del pezzo: il colore cola dall'orlo del cappuccio in giù.
    const quanto = smoothstep(scende.mul(0.9).oneMinus().sub(0.45), scende.mul(0.9).oneMinus().sub(0.2), positionLocal.y);
    return luceVolto.mul(quanto).mul(texture(prendi('figura_corpo').material.map!, uv()).rgb).mul(0.85) as unknown as Vec3Node;
  });
  for (const nome of ['corpo', 'testa', 'braccio_dx', 'braccio_sx', 'gamba_dx', 'gamba_sx']) gemello(nome, prendi(`figura_${nome}`).geometry, stoffa);
  /** Quanto ogni maschera è accesa: quella indossata brucia, le altre ascoltano. */
  const accese = VERBI.map(() => uniform(0));
  VERBI.forEach((verbo, i) => {
    const pezzo = prendi(verbo);
    const colore = texture(pezzo.material.map!, uv()).rgb;
    const m = materia(pezzo.material, verbo, (_, emette) => emette.mul(accese[i]!.mul(0.4).add(0.3)).add(colore.mul(accese[i]!.mul(0.26).add(0.08))) as unknown as Vec3Node);
    gemello(verbo, pezzo.geometry, m);
  });

  // ---------------------------------------------------------------- luna
  const pelle = prendi('luna_pelle').material;
  // La mappa delle crepe sono numeri, non un colore: niente conversione.
  pelle.emissiveMap!.colorSpace = THREE.NoColorSpace;
  const luna = creaLuna({ pelle, palpebre: prendi('luna_palpebra_sx_sopra').material, occhio: prendi('luna_occhio_sx').material }, tinte);
  for (const m of Object.values(luna.materiali)) {
    m.fog = false;
    keep(m);
  }
  luna.materiali.palpebre.side = THREE.DoubleSide;
  const fisso = (nome: string): THREE.BufferGeometry => keep(prendi(nome).geometry.clone().applyMatrix4(prendi(nome).perno));
  const nodoLuna = notte.nodi.get('luna')!;
  gemello('luna', prendi('luna_pelle').geometry, luna.materiali.pelle, false);
  gemello('luna', fisso('luna_denti'), luna.materiali.denti, false);
  gemello('luna', fisso('luna_cantiere'), luna.materiali.cantiere, false);
  for (const i of [1, 2, 3]) gemello('luna', fisso(`luna_lume_${i}`), luna.materiali.lume, false);
  const palpebre = ['sx', 'dx'].flatMap((lato) => {
    gemello(`occhio-${lato}`, prendi(`luna_occhio_${lato}`).geometry, luna.materiali.occhi, false);
    return ['sopra', 'sotto'].map((dove) => {
      const nome = `luna_palpebra_${lato}_${dove}`;
      const forma = fisso(nome);
      forma.morphTargetsRelative = true;
      return gemello('luna', forma, luna.materiali.palpebre, false);
    });
  });

  // ---------------------------------------------------------------- città
  const muri = new Map<string, THREE.MeshStandardNodeMaterial>();
  const citta = { largo: new THREE.Group(), alto: new THREE.Group() } as const;
  environment.add(citta.largo, citta.alto);
  const tutte = (['largo', 'alto'] as const).flatMap((quadro) => CITTA[quadro].map((casa) => ({ ...casa, quadro })));
  for (const { nome, at, giro, storta, scala, quadro } of tutte) {
    const { geometry, material } = prendi(nome);
    let m = muri.get(material.name);
    if (!m) {
      m = materia(material, material.name, (nodo, emette) => {
        // Il gioco le tiene scure; qui il mare è più chiaro e devono staccarsi.
        nodo.colorNode = vec4(texture(material.map!, uv()).rgb.mul(1.7), 1);
        return emette.mul(0.62) as unknown as Vec3Node;
      });
      m.roughness = 0.92;
      m.metalness = 0;
      muri.set(material.name, m);
    }
    const casa = new THREE.Mesh(geometry, m);
    casa.position.set(...at);
    casa.rotation.set(0.03, giro, storta);
    casa.scale.setScalar(scala);
    casa.userData.hover = 0;
    citta[quadro].add(casa);
  }

  // ---------------------------------------------------------------- luci
  const chiave = new THREE.DirectionalLight(0xffffff, 1);
  chiave.position.set(-5.2, 7.4, 3.6);
  chiave.castShadow = true;
  chiave.shadow.mapSize.set(1536, 1536);
  Object.assign(chiave.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 18 });
  chiave.shadow.bias = -0.0006;
  chiave.shadow.normalBias = 0.02;
  chiave.shadow.radius = 5;
  // La si ridisegna un fotogramma sì e uno no: qui si muove tutto piano.
  chiave.shadow.autoUpdate = false;
  const dietro = new THREE.DirectionalLight(0xffffff, 1);
  dietro.position.set(-2.6, 4.2, -8);
  const volta = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  // Le otto candele, in due luci: una davanti e una dietro bastano a far girare l'oro del legno.
  const lumeAvanti = new THREE.PointLight('#ffb061', 0, 6, 1.9);
  const lumeDietro = new THREE.PointLight('#ffb061', 0, 6, 1.9);
  const lumeVolto = new THREE.PointLight('#ffffff', 0, 5, 1.8);
  environment.add(chiave, chiave.target, dietro, volta, lumeAvanti, lumeDietro, lumeVolto);

  const riflessi = keep(new THREE.CanvasTexture(dipingiRiflessi()));
  riflessi.mapping = THREE.EquirectangularReflectionMapping;
  riflessi.colorSpace = THREE.SRGBColorSpace;

  // ---------------------------------------------------------------- fiamme e granelli
  const fiamme = creaFiamme(PASSI, mare.tempo, INCLINA);
  const polvere = creaPolvere(150, INCLINA);
  environment.add(fiamme.gruppo, polvere.mesh);
  for (const mesh of [...fiamme.gruppo.children, polvere.mesh] as THREE.Mesh[]) {
    keep(mesh.geometry);
    keep(mesh.material as THREE.Material);
    (mesh.material as THREE.Material & { fog: boolean }).fog = false;
  }
  const fiammeNodi = Array.from({ length: PASSI }, (_, i) => notte.nodi.get(`fiamma-${i}`)!);

  // Le prese dell'oggetto stanno sotto i pezzi veri, invisibili: servono a sentire il dito.
  const solid = keep(new THREE.MeshBasicNodeMaterial());
  solid.colorWrite = false;
  solid.depthWrite = false;

  // ---------------------------------------------------------------- numeri per la passata finale
  const buio = uniform(0);
  const lampo = uniform(0);
  const grana = uniform(0);

  // ---------------------------------------------------------------- tempo
  const v = new THREE.Vector3();
  const su = new THREE.Vector3();
  const destra = new THREE.Vector3();
  const versoCamera = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const uno = new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();
  const m2 = new THREE.Matrix4();
  const occhi = new THREE.Vector2();
  const colore = new THREE.Vector3();
  const vocali = new THREE.Vector3();
  const parteLuna = rig.parts.find((p) => p.id === 'luna')!;
  let paura = 0;
  let voltoPrima = -1;
  let dalRichiamo = 99;
  let dallUrto = 99;
  let faseVento = 0;
  let conta = 0;
  const cartigli = rig.parts.map((part) => ({ part, x: `--x-${part.id}`, y: `--y-${part.id}` }) as const);
  let isSmontato = false;
  const mostra = (nome: `--${string}`, valore: number): void => signal(nome, valore);

  return {
    environment,
    background: cielo,
    fog: fog(mix(tinte.orizzonte, tinte.mare, smoothstep(0.5, -4.5, positionWorld.y)) as unknown as THREE.Node<'vec3'>, max(exp(positionView.z.negate().sub(9).max(0).mul(-0.052)).oneMinus(), smoothstep(-2.7, -4.7, positionWorld.y).mul(0.96))),
    reflections: { map: riflessi, intensity: 0.7 },
    solid,
    view: { elevation: INCLINA, distance: 1, yaw: 0.1, pitch: 0, isGrounded: true },
    compose({ source, uv: at, color }) {
      const alone = keep(bloom(source, 0.34, 0.62, 0.9)) as unknown as THREE.TextureNode;
      return Fn(() => {
        const c = color(at).rgb.add(alone.rgb).toVar();
        const p = squareUv(at);
        const vignetta = smoothstep(1.5, 0.35, length(p)).mul(0.42).add(0.58);
        c.mulAssign(vignetta);
        c.addAssign(vec3(1, 0.8, 0.55).mul(lampo));
        const film = vec3(acesFilmicToneMapping(c, float(1.12)) as unknown as Vec3Node).toVar();
        const lum = film.dot(vec3(0.2126, 0.7152, 0.0722));
        film.assign(mix(vec3(lum), film, 1.16).max(0));
        // Un po' di peso nelle ombre, come nel gioco.
        film.assign(mix(film, film.mul(film).mul(float(3).sub(film.mul(2))), 0.36));
        const g = hash(at.x.mul(screenSize.x).floor().add(at.y.mul(screenSize.y).floor().mul(1931)).add(grana.mul(17))).sub(0.5);
        film.mulAssign(g.mul(0.07).add(1));
        // Il nero della caduta si chiude dai bordi, come una palpebra.
        const chiuso = reducedMotion ? smoothstep(0, 1, buio) : smoothstep(0, 0.35, buio.mul(1.5).sub(float(1.1).sub(length(p)).max(0).mul(0.45)));
        return film.mul(chiuso.oneMinus()).max(0);
      })() as unknown as Vec3Node;
    },
    wipeSeconds: 0.8,
    wipe(at, progress) {
      // La corona si allarga dal centro a scatti, un dente per volta, e lascia passare la notte.
      const p = squareUv(at);
      const passo = progress.mul(9);
      const scatto = floor(passo).add(smoothstep(0.35, 0.9, fract(passo))).div(9);
      const r = length(p).toVar();
      const raggio = mix(-0.16, 1.55, scatto.mul(scatto).mul(0.45).add(scatto.mul(0.55)));
      const giro = p.y.atan(p.x).add(scatto.mul(1.4)).toVar();
      const denti = smoothstep(-0.25, 0.25, giro.mul(28).sin()).mul(0.024);
      const dentro = raggio.sub(0.095).add(denti);
      const mask = step(r, raggio);
      const anello = step(r, raggio).mul(step(dentro, r));
      const luce = smoothstep(0.35, 1, giro.mul(3).sin().mul(0.5).add(0.5)).mul(0.6).add(0.35);
      const bordo = smoothstep(0, 0.012, abs(r.sub(raggio.sub(0.034)))).mul(0.55).add(0.45);
      const ottoneScuro = vec3(0.62, 0.35, 0.12).mul(luce).mul(bordo);
      const ombra = smoothstep(0.16, 0, r.sub(raggio)).mul(step(raggio, r)).mul(0.55).mul(smoothstep(0, 0.06, progress)).mul(smoothstep(1, 0.94, progress));
      return { mask: mask as unknown as FloatNode, front: vec4(ottoneScuro.mul(anello), max(anello, ombra)) as unknown as Vec4Node };
    },
    onEnter() {
      notte.entra();
      paura = 0;
      voltoPrima = -1;
    },
    onLeave() {
      notte.esci();
      for (const nome of ['--passi', '--volto', '--alba', '--smontato'] as const) signal(nome, 0);
    },
    onImpact() {
      // Il motore chiama anche quando si smonta: l'onda e il bagliore sono solo della luna che tocca.
      if (!reducedMotion && notte.caduta < Infinity) dallUrto = 0;
    },
    update({ dt, pointer, explode }) {
      const morbido = (rapido: number): number => (reducedMotion ? 1 : 1 - Math.exp(-dt * rapido));
      const k = notte.vicina;
      const arde = notte.verbi[0]!;
      const va = notte.verbi[1]!;
      const resta = notte.verbi[2]!;
      const chiama = notte.verbi[3]!;
      const cade = notte.caduta;
      const f = cade === Infinity || reducedMotion ? 0 : quotaCaduta(cade);
      const coperto = nero(cade, reducedMotion);

      // ------------------------------------------------ paura, tinte, tempo
      const s = Math.min(1, Math.max(0, (k - 0.42) / 0.58));
      const voluta = Math.min(1, s * s * (3 - 2 * s) * 0.95) * (1 - notte.alba);
      paura += (voluta - paura) * morbido(3);
      tinte.mescola(notte.verbi, paura, notte.alba);
      luna.paura.value = paura;
      luna.pace.value = notte.alba;
      luna.oro.value += ((notte.alba > 0.3 ? 1 : 0) - luna.oro.value) * morbido(0.9);
      if (!reducedMotion) {
        mare.tempo.value = notte.tempo;
        grana.value = Math.floor(notte.tempo * 12);
        // "Restare" ferma tutto, anche il vento. "Andare" lo spinge.
        faseVento += dt * (0.1 + va * 0.62 + arde * 0.03) * (1 - resta * 0.94);
        mare.vento.value = faseVento;
      }

      // ------------------------------------------------ la luna, vista dalla camera
      rig.root.updateWorldMatrix(true, true);
      const passo = Math.pow(k, 1.15);
      const quadro = camera.aspect < 1 ? 'alto' : 'largo';
      citta.alto.visible = quadro === 'alto';
      citta.largo.visible = !citta.alto.visible;
      const { lontana, addosso } = LUNA[quadro];
      const x = lontana.x + (addosso.x - lontana.x) * passo;
      const y = lontana.y + (addosso.y - lontana.y) * passo - f * 1.5 + (reducedMotion ? 0 : Math.sin(notte.tempo * 0.42) * 0.03);
      const raggio = lontana.raggio + (addosso.raggio - lontana.raggio) * passo + f * 1.9;
      const lontano = camera.position.length();
      const dopo = DIETRO - f * 5.5;
      const ingrandisce = (lontano + dopo) / lontano;
      destra.setFromMatrixColumn(camera.matrixWorld, 0);
      su.setFromMatrixColumn(camera.matrixWorld, 1);
      versoCamera.setFromMatrixColumn(camera.matrixWorld, 2);
      // Dal centro dell'oggetto si prolunga la linea di vista: resta dietro la corona anche se la pagina la sposta.
      v.setFromMatrixPosition(rig.root.matrixWorld).sub(camera.position).addScaledVector(destra, x).addScaledVector(su, y);
      v.multiplyScalar(ingrandisce).add(camera.position);
      mare.luna.value.copy(v);
      mare.versoLuna.value.copy(v).sub(camera.position).normalize();
      mare.largaLuna.value = Math.asin(Math.min(0.99, (raggio * ingrandisce) / v.distanceTo(camera.position)));
      const respiro = reducedMotion ? 0 : Math.sin(notte.tempo * 0.31) * 0.022;
      q.setFromEuler(euler.set(0.02 + respiro + f * 0.14, 0.09 - passo * 0.05, 0.05 + respiro * 0.7));
      q.premultiply(camera.quaternion);
      m.compose(v, q, uno.setScalar(raggio * ingrandisce));
      m2.copy(nodoLuna.parent!.matrixWorld).invert().multiply(m).decompose(nodoLuna.position, nodoLuna.quaternion, nodoLuna.scale);
      nodoLuna.updateWorldMatrix(false, true);
      // Il filo del cartellino le arriva in cima alla fronte.
      parteLuna.anchor.copy(v).addScaledVector(destra, -raggio * ingrandisce * 0.3).addScaledVector(su, raggio * ingrandisce * 0.78).addScaledVector(versoCamera, raggio * ingrandisce * 0.5);
      rig.root.worldToLocal(parteLuna.anchor).sub(parteLuna.object.position);

      // Segue il dito; quando la corona cade guarda chi le sta sotto; quando tutto si ferma, guarda te.
      v.project(camera);
      occhi.set((pointer.x - v.x) * 0.42, (v.y + 0.12 - pointer.y) * 0.34);
      if (f > 0) occhi.set(0.04, 0.36);
      notte.sguardo.x += (THREE.MathUtils.clamp(occhi.x, -0.46, 0.46) - notte.sguardo.x) * morbido(3.2);
      notte.sguardo.y += (THREE.MathUtils.clamp(occhi.y, -0.35, 0.42) - notte.sguardo.y) * morbido(3.2);
      for (const palpebra of palpebre) palpebra.morphTargetInfluences![0] = notte.palpebre;

      for (const { mesh, segue, fonte } of gemelli) {
        mesh.matrix.copy(segue.matrixWorld);
        mesh.matrixWorldNeedsUpdate = true;
        mesh.userData.hover = fonte ? fonte.userData.hover : 0;
      }

      // ------------------------------------------------ luce
      const { chiave: tono, sopra, sotto: basso, alone } = tinte.valori;
      const giorno = notte.alba;
      chiave.color.setRGB(tono.x, tono.y, tono.z);
      chiave.intensity = 1.25 * (1 + giorno * 0.8);
      dietro.color.setRGB(alone.x, alone.y, alone.z);
      dietro.intensity = 2.4 + paura * 2.2;
      volta.color.setRGB(sopra.x, sopra.y, sopra.z);
      volta.groundColor.setRGB(basso.x, basso.y, basso.z);
      volta.intensity = 0.62 + giorno * 0.7;
      let avanti = 0;
      let fondo = 0;
      const posti = fiamme.dove.array as Float32Array;
      for (let i = 0; i < PASSI; i++) {
        v.setFromMatrixPosition(fiammeNodi[i]!.matrixWorld);
        const a = notte.fiamme[i]!;
        posti[i * 4] = v.x;
        posti[i * 4 + 1] = v.y;
        posti[i * 4 + 2] = v.z;
        posti[i * 4 + 3] = a;
        if (v.z > 0) avanti += a;
        else fondo += a;
      }
      fiamme.dove.needsUpdate = true;
      const trema = reducedMotion ? 1 : 1 + 0.05 * Math.sin(notte.tempo * 11) + 0.04 * Math.sin(notte.tempo * 17.3);
      lumeAvanti.position.setFromMatrixPosition(rig.root.matrixWorld).add(v.set(0, 0.05, 2));
      lumeDietro.position.setFromMatrixPosition(rig.root.matrixWorld).add(v.set(0, 0.15, -1.3));
      lumeAvanti.intensity = avanti * 0.72 * trema;
      lumeDietro.intensity = fondo * 0.85 * trema;
      candele.value = (avanti + fondo) / PASSI;
      fiamme.piega.value += (va * 0.8 - chiama * 0.2 - fiamme.piega.value) * morbido(5);

      // Un solo punto parla: la luce viene dal volto, e il resto ascolta.
      colore.set(0, 0, 0);
      for (let i = 0; i < 4; i++) colore.addScaledVector(LUCI[i]!, notte.verbi[i]!);
      const pulsa = reducedMotion ? 1 : 1 + 0.12 * arde * Math.sin(notte.tempo * 8.3) + 0.2 * chiama * Math.sin(notte.tempo * 2.7);
      const scoppio = reducedMotion ? 0 : Math.exp(-notte.posato * 3.2) * (notte.volto > 0 ? 1 : 0);
      vocali.copy(colore).multiplyScalar(pulsa * (0.62 + scoppio * 1.6));
      luceVolto.value.copy(vocali);
      mare.maschera.value.copy(vocali).multiplyScalar(1 - giorno * 0.6);
      scende.value += ((notte.volto > 0 && notte.volo === 1 ? 1 : notte.volto > 0 ? 0.25 : 0) - scende.value) * morbido(4.2);
      const viso = notte.nodi.get('viso')!;
      lumeVolto.position.setFromMatrixPosition(viso.matrixWorld);
      polvere.uniformi.centro.value.copy(lumeVolto.position);
      lumeVolto.position.z += 0.62;
      lumeVolto.position.y += 0.1;
      const forza = Math.max(colore.x, colore.y, colore.z, 0.001);
      lumeVolto.color.setRGB(colore.x / forza, colore.y / forza, colore.z / forza);
      lumeVolto.intensity = Math.min(1, forza) * (0.85 + scoppio * 4) * pulsa;
      for (let i = 0; i < 4; i++) {
        const suo = notte.volto === i + 1 ? 0.35 + 0.65 * Math.min(1, notte.volo * 1.4) : 0;
        accese[i]!.value += (suo * (1 + scoppio * 1.4) - accese[i]!.value) * morbido(9);
      }

      // ------------------------------------------------ granelli e onde
      polvere.uniformi.verbi.value.set(arde, va, resta, chiama);
      polvere.uniformi.colore.value.set(0.5, 0.42, 0.3).lerp(colore, Math.min(1, arde + va + resta + chiama) * 0.85);
      if (!reducedMotion) {
        polvere.uniformi.tempo.value += dt * (1 - resta * 0.97) * (1 + va * 1.6 + arde * 1.2);
        polvere.uniformi.scoppio.value = notte.volto > 0 && notte.volo === 1 ? Math.min(1, notte.posato * 1.25) : 1;
        if (voltoPrima !== notte.volto && notte.volo === 1) {
          voltoPrima = notte.volto;
          if (notte.volto > 0) dalRichiamo = 0;
        }
        dalRichiamo += dt;
        // Chi chiama non smette: l'onda riparte ogni pochi secondi.
        if (chiama > 0.8 && dalRichiamo > 3.4) dalRichiamo = 0;
        mare.richiamo.value.set(1 + dalRichiamo * 6.5, Math.exp(-dalRichiamo * 0.9) * (0.45 + chiama * 0.8));
        dallUrto += dt;
        mare.onda.value.set(dallUrto * 11, Math.exp(-dallUrto * 1.5) * (dallUrto < 9 ? 1 : 0));
      }

      buio.value = coperto;
      // Un bagliore, non un lampo: lo schermo non deve mai sbiancare.
      lampo.value = Math.exp(-dallUrto * 9) * 0.16;
      chiave.shadow.needsUpdate = conta++ % 2 === 0;

      mostra('--passi', notte.passi / PASSI);
      mostra('--volto', notte.volto / 4);
      mostra('--alba', Math.round(notte.alba * 20) / 20);
      if (explode > 0.02 || isSmontato) {
        isSmontato = explode > 0.02;
        mostra('--smontato', Math.min(1, Math.max(0, explode * 1.6 - 0.6)));
        for (const { part, x: nomeX, y: nomeY } of cartigli) {
          part.object.localToWorld(v.copy(part.anchor)).project(camera);
          mostra(nomeX, v.x * 0.5 + 0.5);
          mostra(nomeY, 0.5 - v.y * 0.5);
        }
      }
    },
    dispose() {
      for (const cosa of disposables) cosa.dispose();
      // Le immagini restano in memoria: se il mondo si rifà, tornano sulla scheda video da sole.
      nuvole.dispose();
      for (const { material: da } of pezzi.values()) {
        for (const mappa of [da.map, da.normalMap, da.roughnessMap, da.metalnessMap, da.emissiveMap, da.aoMap]) mappa?.dispose();
      }
      if (notte.palco === environment) notte.palco = null;
      chiave.shadow.dispose();
    },
  };
}

/** Un'asta e un cerchio: tengono in piedi le maschere che nessuno porta. */
function ferroDaMaschera(): THREE.BufferGeometry {
  return new THREE.LatheGeometry([new THREE.Vector2(0.055, 0), new THREE.Vector2(0.05, 0.03), new THREE.Vector2(0.016, 0.06), new THREE.Vector2(0.014, 0.44), new THREE.Vector2(0.03, 0.47), new THREE.Vector2(0.026, 0.5), new THREE.Vector2(0, 0.51)], 14).translate(0, 0, -0.05);
}

/** Cosa si specchia nell'ottone: la luna in alto a sinistra, le finestre in basso, viola tutt'intorno. */
function dipingiRiflessi(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const cielo = ctx.createLinearGradient(0, 0, 0, 128);
  cielo.addColorStop(0, '#3a2f55');
  cielo.addColorStop(0.45, '#6a5a78');
  cielo.addColorStop(0.55, '#3a2436');
  cielo.addColorStop(1, '#1a1020');
  ctx.fillStyle = cielo;
  ctx.fillRect(0, 0, 256, 128);
  const macchia = (x: number, y: number, r: number, colore: string): void => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, colore);
    g.addColorStop(1, 'transparent');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
  };
  macchia(60, 34, 34, '#fff3d2');
  macchia(188, 40, 22, '#c9b9d8');
  for (const [x, y] of [[20, 70], [96, 66], [140, 72], [214, 68]] as const) macchia(x, y, 14, '#ffb45c');
  return canvas;
}
