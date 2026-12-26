import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import {
  abs,
  acesFilmicToneMapping,
  cameraPosition,
  exp,
  float,
  floor,
  fract,
  hash,
  instanceIndex,
  length,
  max,
  min,
  mix,
  pow,
  screenSize,
  sin,
  smoothstep,
  step,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory, WorldFrame } from '../../engine/worlds/types';
import { Acqua, RIFLESSO } from './acqua';
import { Altari } from './altari';
import { colore, creaAria, LUCE_FARO } from './aria';
import { assetUrl, loadPezzi, type Pezzi } from './assets';
import { loadAtlante } from './atlante';
import { creaBanchi } from './banchi';
import { Cartello } from './cartello';
import { Corpo } from './corpo';
import { Faro } from './faro';
import { FASCIO, Fasci } from './fasci';
import { Faville } from './faville';
import { Figura } from './figura';
import { completa } from './forme';
import { Impronte } from './impronte';
import { ARIA, type NomePosto, POSTI } from './inquadrature';
import { ANELLI, smooth, statoLuna, TAGLIO } from './luna';
import { Lume } from './lume';
import { creaMani } from './mani';
import { ALTARI, BLOCCO, FARO, inUnita, TERRA, VOCE } from './mappa';
import { Ombra } from './ombra';
import { creaPelle, type ImmaginiLuna } from './pelle';
import { creaPietra } from './pietra';
import { Regia } from './regia';
import { costruisciSantuario, unisci } from './santuario';
import { loadFinestre, Teatro } from './teatro';
import { Tracce } from './tracce';

/**
 * La luce radente, in unità di mondo. Di norma sta dietro la Luna, bassa, e tira ombre lunghe verso chi guarda. Quando ci si volta di spalle
 * è la faccia della Luna a farla: le ombre corrono dritte lungo il viale, davanti a chi guarda.
 */
const RADENTE = { forza: 1700, da: [-5.5, 5.2, -11], verso: [0.4, TERRA, 1.2], decade: 2, larga: 0.72 } as const;
const DI_SPALLE = { forza: 250, da: [0, 0, 1.7], verso: [0, TERRA, 7.2], decade: 1.3, larga: 0.5 } as const;
const LUNARE = 11;
const VOLTA = 0.55;
const RIPOSO = { elevation: -0.13, distance: 1.02, yaw: 0, pitch: 0.02, isGrounded: false } as const;

/**
 * BEYOND THE FOG, «Sotto la Luna»: un Santuario di ardesia a blocchi, allagato, con la Luna Pallida appesa sopra.
 * Leggendo si scende a terra e poi si torna su; chi guarda porta una candela, e qualcosa cambia ogni volta che non guarda.
 */
export async function loadScene(): Promise<WorldFactory> {
  const immagini = new THREE.TextureLoader();
  const luna = (file: string): Promise<THREE.Texture> => immagini.loadAsync(assetUrl(`luna-${file}.webp`));
  const [pezzi, atlante, finestre, rilievo, pelle, vene, grana] = await Promise.all([
    loadPezzi('reame.glb'),
    loadAtlante(),
    loadFinestre(),
    luna('rilievo'),
    luna('pelle'),
    luna('vene'),
    luna('grana'),
  ]);
  const completi = completa(pezzi);
  return (context) => createWorld(context, completi, { atlante, finestre, rilievo, pelle, vene, grana });
}

interface Immagini extends ImmaginiLuna {
  atlante: THREE.Texture;
  finestre: THREE.Texture;
}

function createWorld({ rig, camera, reducedMotion, signal, emit }: WorldContext, pezzi: Pezzi, immagini: Immagini): World {
  const environment = new THREE.Group();
  /** Tutto ciò che resta in fila con la Luna quando la camera si sposta per fare posto alla scheda. */
  const attorno = new THREE.Group();
  /** Dentro qui le misure sono in blocchi e il pavimento è a zero. */
  const terra = new THREE.Group();
  terra.scale.setScalar(BLOCCO);
  terra.position.y = TERRA;
  attorno.add(terra);
  environment.add(attorno);

  const cose: { dispose(): void }[] = [];
  const tieni = <T extends { dispose(): void }>(cosa: T): T => {
    cose.push(cosa);
    return cosa;
  };
  const luna = statoLuna(rig.root);
  const regia = new Regia(POSTI, RIPOSO);
  const aria = creaAria(tieni);
  const { time } = aria;
  const voci = aria.voci.array as number[];

  // ---------------------------------------------------------------- il Santuario
  const { settori, bracieri, fusti, incise, asciutte } = costruisciSantuario(pezzi);
  const tracce = tieni(new Tracce(incise, reducedMotion));
  const atlante = tieni(immagini.atlante);
  const pietra = creaPietra(aria, atlante, tracce, tieni);
  /** Un oggetto a sé fatto con i pezzi del Reame. */
  const blocco = (nome: string): THREE.Mesh => {
    const mesh = new THREE.Mesh(tieni(unisci([{ nome, x: 0, y: 0, z: 0 }], pezzi, [])), pietra);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };
  for (const { geometry, haOmbra } of settori) {
    const mesh = new THREE.Mesh(tieni(geometry), pietra);
    mesh.castShadow = haOmbra;
    mesh.receiveShadow = true;
    if (haOmbra) mesh.layers.enable(RIFLESSO);
    terra.add(mesh);
  }
  const acqua = tieni(new Acqua(aria, tieni, reducedMotion));
  terra.add(acqua.mesh);
  acqua.guarda(camera);
  const fasci = tieni(new Fasci(aria, tieni));
  fasci.mesh.layers.enable(RIFLESSO);
  terra.add(fasci.mesh);
  const banchi = creaBanchi(aria, tracce, tieni, reducedMotion);
  terra.add(banchi.gruppo);
  const lume = new Lume(aria, pezzi.get('candela')!, atlante, tieni);
  environment.add(lume.gruppo);

  const cartello = new Cartello(blocco('cartello'), emit);
  const impronte = new Impronte(aria, atlante, tracce, tieni, emit);
  const teatro = tieni(new Teatro(aria, tieni(immagini.finestre), tieni, emit));
  teatro.mesh.layers.enable(RIFLESSO);
  const figura = new Figura(aria, pezzi.get('figura')!, tieni);
  const ombra = new Ombra(pezzi, tieni);
  const [mx, , mz] = POSTI.altari.da;
  const altari = new Altari(aria, pezzi, tieni, { x: mx, z: mz }, emit);
  terra.add(cartello.perno, impronte.mesh, teatro.mesh, figura.mesh, ombra.gruppo, altari.gruppo);
  for (const cosa of [cartello.perno, figura.mesh, altari.gruppo]) cosa.traverse((parte) => parte.layers.enable(RIFLESSO));
  const faro = new Faro(emit);
  attorno.add(faro.luce);
  const faville = new Faville(aria, tieni);
  terra.add(faville.mesh);
  const fiamme = bracieri.map(() => 1);
  const mani = creaMani({
    terra, faro, altari, cartello, teatro, tracce, acqua, bracieri, fusti, incise, asciutte, emit,
    attizza(quale) {
      fiamme[quale] = 3.4;
      if (!reducedMotion) faville.schizza(bracieri[quale]!, '#FF5A3C');
      emit({ type: 'sfx', id: 'wind_gust', gain: 0.4, rate: 1.5 });
    },
  });

  // ---------------------------------------------------------------- luci
  const radente = new THREE.SpotLight('#C9CCF2', RADENTE.forza, 0, RADENTE.larga, 0.9);
  radente.castShadow = true;
  radente.shadow.mapSize.set(1024, 1024);
  radente.shadow.autoUpdate = false;
  radente.shadow.camera.near = 3;
  radente.shadow.camera.far = 30;
  radente.shadow.bias = -0.0008;
  radente.shadow.normalBias = 0.02;
  // Se la prima ripresa del fotogramma è quella dello specchio, senza questo getterebbe ombra solo ciò che si riflette.
  radente.shadow.camera.layers.enableAll();
  attorno.add(radente, radente.target);
  const lunare = new THREE.PointLight('#B9B4DA', LUNARE, 30, 1.25);
  lunare.position.set(0, 0.4, 3.2);
  attorno.add(lunare);
  const volta = new THREE.HemisphereLight('#7A7790', '#1A1420', VOLTA);
  environment.add(volta);

  // ---------------------------------------------------------------- cenere che sale: quadratini, come i texel
  const ceneri = tieni(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }));
  const seme = (n: number): FloatNode => hash(float(instanceIndex).mul(3.71).add(n * 57.3)) as unknown as FloatNode;
  const quota = fract(seme(2).add(time.mul(seme(1).mul(0.05).add(0.018))));
  const vagare = (n: number): FloatNode => sin(time.mul(seme(n).mul(0.5).add(0.2)).add(seme(n + 1).mul(6.28))) as unknown as FloatNode;
  // Lo sciame sta attorno a chi guarda: uscendo da un lato rientra dall'altro.
  const attornoA = aria.sciame;
  const giraAttorno = (dove: FloatNode, centro: FloatNode, largo: number): FloatNode =>
    fract(dove.sub(centro.div(largo)).add(0.5)).sub(0.5).mul(largo).add(centro) as unknown as FloatNode;
  const volo = vec3(
    giraAttorno(seme(3).add(vagare(4).mul(0.02)) as unknown as FloatNode, attornoA.x as unknown as FloatNode, 17),
    quota.mul(8).add(TERRA),
    giraAttorno(seme(6).add(vagare(7).mul(0.02)) as unknown as FloatNode, attornoA.y as unknown as FloatNode, 14),
  );
  ceneri.positionNode = volo as unknown as Vec3Node;
  const brace = step(0.8, seme(9));
  // Sulla lente un granello diventerebbe un quadrato grande come un dito: per quanto sia vicino, sullo schermo resta un granello.
  ceneri.scaleNode = min(seme(8).mul(seme(8)).mul(0.035).add(0.012), length(volo.sub(cameraPosition)).mul(0.0068));
  ceneri.colorNode = vec4(
    mix(mix(colore('#8D88A0'), colore('#B08A92'), aria.cremisi), colore('#FF5B45').mul(1.7), brace),
    smoothstep(0, 0.08, quota).mul(smoothstep(1, 0.55, quota)).mul(mix(0.55, 0.9, brace)),
  );
  ceneri.outputNode = aria.nebbia;
  const cenere = new THREE.Sprite(ceneri);
  cenere.count = reducedMotion ? 120 : 420;
  cenere.frustumCulled = false;
  cenere.renderOrder = 5;
  environment.add(cenere);

  // ---------------------------------------------------------------- la Luna
  const pelle = creaPelle(aria, immagini, tieni);
  const corpo = new Corpo(rig.root, luna, emit);
  rig.root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.layers.enable(RIFLESSO);
  });
  environment.traverse((object) => {
    if (object instanceof THREE.Light) object.layers.enable(RIFLESSO);
  });
  // Nella prova fuori schermo la radente e lo specchio li vedono comunque: se no i loro shader nascerebbero entrando, o scorrendo.
  const inProva: THREE.Object3D[] = [];
  for (const cosa of [rig.root, figura.mesh]) {
    cosa.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.frustumCulled) return;
      object.frustumCulled = false;
      inProva.push(object);
    });
  }

  // ---------------------------------------------------------------- tempo
  let contaFotogrammi = 0;
  let letto = 0;
  /** L'ultima cosa indicata dalla scheda. Col dito resta indicata a lungo: conta il momento in cui cambia. */
  let nominato: string | null = null;
  const tensione = { value: 0 };
  let isDiSpalle: boolean | null = null;
  const prove = ALTARI.map(() => 0);
  const punto = new THREE.Vector3();
  const lato = new THREE.Vector3();
  const su = new THREE.Vector3();
  const verso = new THREE.Vector3();
  const casa = new THREE.Vector3();
  const raggio = new THREE.Raycaster();
  const viola = new THREE.Color('#C9CCF2');
  const rosso = new THREE.Color('#F0929C');
  /** Appena arrivati ciò che cambia piano è già al suo posto: rientrando non si rivede com'era quando si è usciti. */
  let isAppena = true;
  const passo = (rapido: number, dt: number): number => (reducedMotion || isAppena ? 1 : 1 - Math.exp(-dt * rapido));
  const segue = (nodo: { value: number }, a: number, rapido: number, dt: number): void => {
    nodo.value += (a - nodo.value) * passo(rapido, dt);
  };
  /** Ciò che la scheda sa della scena. Si riscrive solo quando cambia: ogni scrittura le fa rifare i conti. */
  const detti = new Map<`--${string}`, number>();
  const di = (nome: `--${string}`, valore: number): void => {
    const tondo = Math.round(valore * 1000) / 1000;
    if (detti.get(nome) === tondo) return;
    detti.set(nome, tondo);
    signal(nome, tondo);
  };

  /** L'aria di adesso è la media di quelle dei posti in cui si sta. */
  const respira = ({ shot, dt, pointer, cue, progress }: WorldFrame, now: number): void => {
    let fitta = 0;
    let inizio = 0;
    let coltri = 0;
    let acceso = 0;
    casa.set(0, 0, 0);
    for (const nome of NOMI) {
      const peso = nome === '' ? shot('') : shot(nome);
      if (peso === 0) continue;
      const qui = ARIA[nome];
      fitta += qui.fitta * peso;
      inizio += qui.inizio * peso;
      coltri += qui.coltri * peso;
      acceso += qui.acceso * peso;
      casa.addScaledVector(inUnita(punto, qui.lume), peso);
    }
    aria.fitta.value = fitta;
    aria.inizio.value = inizio;
    banchi.quanta.value = coltri;
    casa.applyAxisAngle(su.set(0, 1, 0), regia.giro);
    raggio.setFromCamera(pointer, camera);
    // Sull'oggetto il motore non chiede più al mondo che cosa c'è sotto il puntatore: la candela resterebbe alla distanza di prima.
    if (mani.davanti > 0 && raggio.intersectObject(rig.root).length > 0) mani.hand.over(raggio);
    const isLibero = camera.aspect > 1.05 ? pointer.x > -0.09 : pointer.y > 0.1;
    // Quando le orme gli passano accanto, qualcuno ci soffia sopra.
    const soffio = lume.isInMano ? 0 : shot('impronte') * Math.exp(-((impronte.quota - ARIA.impronte.lume[2] + 0.6) ** 2) * 0.55);
    if (cue !== nominato || Math.abs(progress - letto) > 1e-4) lume.posa();
    letto = progress;
    lume.update(dt, now, raggio.ray, pointer, isLibero, mani.davanti, casa, acceso * (1 - 0.94 * soffio), reducedMotion);
    aria.lume.value.copy(lume.dove);
    aria.lumeAcceso.value = lume.acceso;
    punto.copy(lume.dove);
    terra.worldToLocal(punto);
    tracce.passa(punto.x, punto.z, lume.acceso * THREE.MathUtils.clamp(1.6 - punto.y * 0.42, 0, 1));
  };

  const world: World = {
    environment,
    background: aria.cielo,
    solid: pelle.solid,
    shots: regia.shots,
    hand: mani.hand,
    onTap: mani.onTap,
    compose({ source, uv: at, texel, color }) {
      const alone = tieni(bloom(source, 0.5, 0.6, 0.72)) as unknown as THREE.TextureNode;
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
    view: {
      ...RIPOSO,
      get elevation() {
        return regia.elevation;
      },
      get sway() {
        return regia.sway;
      },
    },
    onLeave() {
      for (const nome of detti.keys()) signal(nome, 0);
      detti.clear();
      luna.centro.set(0, 0);
      luna.congeda();
      tracce.svuota();
      fiamme.fill(1);
      isAppena = true;
      for (const cosa of [cartello, impronte, teatro, figura, ombra, faro, altari, corpo]) cosa.rimetti();
      // I pezzi che la scheda indicava si spengono adesso: rientrando non li si rivede accesi.
      corpo.update(0, 0, 0, null, true);
    },
    release() {
      // L'oggetto è di tutti: alla base, e già nella foto che si scopre uscendo, ha gli anelli al loro posto.
      corpo.riponi();
    },
    onImpact(_origin, strength) {
      if (!reducedMotion && strength > 0.2) aria.onda.value = 0;
    },
    update(frame) {
      const { dt, time: now, shot, cue } = frame;
      while (inProva.length > 0) inProva.pop()!.frustumCulled = true;
      if (!reducedMotion) time.value = now;
      segue(aria.rotti, luna.rotti, 2.2, dt);
      altari.update(dt, shot('altari'), reducedMotion);
      const buio = altari.buio;
      segue(aria.cremisi, Math.max(buio, smooth(1.8, 6.6, luna.rotti) * (1 - 0.85 * luna.scivolo)), 1.4 + 4 * buio, dt);
      corpo.update(dt, now, shot('taglio'), cue, reducedMotion);
      segue(tensione, luna.dalTaglio < 0 ? 0 : 1 - 0.55 * luna.scivolo, luna.dalTaglio < 0 ? 4 : 14, dt);
      aria.taglio.value = Math.max(tensione.value, corpo.tensione);
      aria.cicatrice.value = Math.max(tensione.value, corpo.cicatrice);
      aria.scivolo.value = luna.scivolo;
      aria.vita.value = luna.occhi;
      aria.sguardo.value = luna.sguardo;
      aria.onda.value += dt;

      // Il viale resta sotto la Luna anche quando la camera si sposta per fare posto alla pagina.
      regia.update(frame, camera);
      attorno.rotation.y = regia.giro;
      aria.giro.value.set(Math.cos(regia.giro), Math.sin(regia.giro));
      attorno.updateMatrixWorld();
      pelle.gira(regia.giro);

      // La Luna sullo schermo: il cielo le si disegna attorno, gli occhi cercano il puntatore da lì.
      aria.luna.value.setFromMatrixPosition(rig.root.matrixWorld);
      punto.copy(aria.luna.value).project(camera);
      luna.centro.set(punto.x, punto.y);
      verso.subVectors(aria.luna.value, camera.position).normalize();
      lato.set(-verso.z, 0, verso.x).normalize();
      su.crossVectors(lato, verso);
      punto.set(Math.cos(TAGLIO), Math.sin(TAGLIO), 0).transformDirection(rig.root.matrixWorld);
      aria.filo.value.set(punto.dot(lato), punto.dot(su)).normalize();
      aria.sciame.value.set(camera.position.x - verso.x * -2, camera.position.z + verso.z * 2);

      respira(frame, now);
      const eraAcceso = faro.isAcceso;
      faro.update(dt, now, shot('faro'), cue === 'faro', reducedMotion);
      if (faro.isAcceso && !eraAcceso && !reducedMotion) faville.schizza(CUORE_FARO, LUCE_FARO);
      aria.faro.value.setFromMatrixPosition(faro.luce.matrixWorld);
      aria.faroAcceso.value = faro.forza;
      aria.fronte.value = faro.fronte;
      aria.livello.value = faro.livello;
      figura.update(frame, lume.isInMano ? raggio.ray : null, faro.isAcceso || altari.buio > 0, camera.position);
      const presenza = smooth(0.04, 0.4, (shot('cartello') + shot('viale')) * (1 - THREE.MathUtils.clamp(frame.explode, 0, 1)));
      cartello.update(dt, now, presenza, shot('cartello'), cue === nominato ? -1 : FRASI.indexOf(cue ?? ''), reducedMotion);
      impronte.update(dt, shot('impronte'), cue === 'orme', reducedMotion);
      ombra.update(dt, shot('impronte'), impronte.sonoArrivate, impronte.isRitorno, reducedMotion);
      teatro.update(dt, shot('teatro'), cue, reducedMotion);
      tracce.update(dt);
      acqua.update(dt);
      faville.update(dt);

      for (let i = 0; i < ANELLI; i++) voci[i + 1] = smooth(0, 1, aria.rotti.value - i);
      voci[VOCE.viale] = smooth(0, 1, aria.rotti.value);
      voci[VOCE.faro] = faro.voce;
      const prova = PROVE.indexOf(cue ?? '');
      for (let i = 0; i < ALTARI.length; i++) {
        // Uno dopo l'altro quando ci si arriva; a nominarne uno, gli altri si abbassano.
        const meta = smooth(0.45 + i * 0.13, 0.75 + i * 0.13, shot('altari')) * altari.luce(i, prova);
        const quanto = prove[i]! + (meta - prove[i]!) * passo(5, dt);
        prove[i] = quanto;
        voci[VOCE.altari + i] = 0.16 * (1 - shot('faro')) + 0.62 * quanto;
        fasci.forza(FASCIO.altari + i, quanto);
      }
      for (let i = 0; i < bracieri.length; i++) {
        fiamme[i] = 1 + (fiamme[i]! - 1) * Math.exp(-dt * 1.7);
        voci[VOCE.bracieri + i] = fiamme[i]!;
      }
      fasci.forza(FASCIO.faro, faro.isAcceso ? faro.forza * 0.7 : 0);
      fasci.tinta(FASCIO.luna, viola, rosso, aria.cremisi.value);
      fasci.forza(FASCIO.luna, luna.occhi * (1 - luna.scivolo) * 0.75);

      // La radente cambia posto a metà del giro di camera, mentre è quasi spenta: non la si vede correre sulle pietre.
      const spalle = shot('impronte');
      if (spalle > 0.5 !== isDiSpalle) {
        isDiSpalle = spalle > 0.5;
        const { da, verso: dove, decade, larga } = isDiSpalle ? DI_SPALLE : RADENTE;
        radente.position.fromArray(da);
        radente.target.position.fromArray(dove);
        radente.decay = decade;
        radente.angle = larga;
        contaFotogrammi = 0;
      }
      // Le ombre si muovono piano: basta ridisegnarle un fotogramma su tre. Se il motore ne salta uno, la richiesta resta.
      if (contaFotogrammi++ % 3 === 0) radente.shadow.needsUpdate = true;

      const colpo = Math.exp(-Math.min(luna.dallaRottura, 9) * 1.6);
      const incerta = 0.15 + 0.85 * smooth(0, 1, Math.abs(spalle * 2 - 1));
      radente.color.lerpColors(viola, rosso, aria.cremisi.value);
      radente.intensity = (isDiSpalle ? DI_SPALLE : RADENTE).forza * incerta * (1 + (reducedMotion ? 0 : 0.35 * colpo)) * (1 - 0.86 * buio);
      volta.intensity = VOLTA * (1 - 0.65 * spalle) * (1 - 0.45 * buio);
      lunare.color.lerpColors(viola, rosso, aria.cremisi.value * 0.8);
      lunare.intensity = LUNARE * (0.25 + 0.75 * luna.occhi) * (1 + 0.8 * luna.sguardo) * (1 - 0.88 * spalle) * (1 - 0.85 * buio);
      // Uno per posto: quale frase è in vista lo sa solo la scheda, che non cambia insieme alla camera.
      di('--fatto-faro', faro.isAcceso ? 1 : 0);
      di('--fatto-altari', buio > 0.3 ? 1 : 0);
      di('--fatto-teatro', teatro.isVuoto ? 1 : 0);
      di('--anelli', luna.rotti / ANELLI);
      di('--taglio', luna.dalTaglio < 0 ? 0 : 1);
      di('--sguardo', luna.sguardo);
      mani.siPorta = shot('impronte') > 0.6;
      nominato = cue;
      isAppena = false;
    },
    dispose() {
      // I pezzi del Reame sono copie fatte per questo mondo: li libera lui.
      for (const cosa of [...cose, ...pezzi.values()]) cosa.dispose();
      radente.shadow.dispose();
    },
  };
  return world;
}

const NOMI = Object.keys(ARIA) as (NomePosto | '')[];
/** La fiamma dentro la lanterna, in blocchi. */
const CUORE_FARO = new THREE.Vector3(FARO[0], 1.7, FARO[2]);
const PROVE: readonly string[] = ALTARI.map(({ nome }) => nome);
/** Le due facce del cartello, come le chiama la scheda. */
const FRASI = ['fidarti', 'dietro'];
