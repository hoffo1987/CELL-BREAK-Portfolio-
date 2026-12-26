import * as THREE from 'three/webgpu';
import { exp, fog, max, min, mix, positionLocal, positionView, positionWorld, pow, smoothstep, texture, uniform, uv, vec3, vec4 } from 'three/tsl';
import type { Vec3Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { creaBanchi, creaCielo, creaCiuffi, creaCuscini } from './cielo';
import { creaCitta } from './citta';
import { creaCorona, FERRI } from './corona';
import { creaFaro } from './faro';
import { creaFili } from './fili';
import { creaInquadrature } from './inquadrature';
import { creaFiamme, creaPolvere, creaSussurro, creaVista } from './lumi';
import { creaLuna, creaPostoLuna } from './luna';
import { creaMano } from './mano';
import { creaMeccanismo, LUCE_BASSA } from './meccanismo';
import { CADE, nero, type Notte, quotaCaduta, VERBI } from './notte';
import { creaOfficina } from './officina';
import { creaPassata } from './passata';
import { caricaPezzi, indirizzo, PASSI, type Pezzi } from './pezzi';
import { creaRecita } from './recita';
import { creaStanza } from './stanza';
import { creaTinte, LUCI } from './tinte';
import { creaUrto, risalita } from './urto';

/**
 * MOTIVO, «Terza notte»: un carillon sospeso sul mare di nuvole. La corona, la manovella, i fili e la luna sono un solo meccanismo,
 * e leggendo lo si guarda da ogni lato. I pezzi sono quelli del gioco con la loro materia: seguono i gruppi dell'oggetto.
 */

const INCLINA = 0.36;
const TAU = Math.PI * 2;
/** Dove la corona porta la maschera di cui si parla: davanti, un po' a sinistra. */
const DAVANTI = 2.01;
/** E dove porta quella da prendere quando l'aiuto sussurra: dietro, sotto la luna. */
const ALLA_LUNA = -1.32;
/** Otto candele qui sono due luci sole. Più vicina di così a una delle due la maschera che il piatto ci porta sbiancherebbe: ne prende di meno. */
const RIPARO = 0.95;
/** Finite le maschere il piatto torna alla prima nota, in radianti al secondo: piano, come si ricarica un orologio. */
const RIENTRO = 1.4;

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

function createWorld(context: WorldContext, pezzi: Pezzi, nuvole: THREE.Texture): World {
  const { rig, camera, reducedMotion, signal } = context;
  const environment = new THREE.Group();
  const notte = rig.root.userData.notte as Notte;
  notte.palco = environment;
  const officina = creaOfficina(pezzi, notte.nodi, environment);
  const { keep, prendi, nodo, materia, gemello } = officina;
  const tinte = creaTinte();
  const aria = creaCielo(tinte, nuvole);
  const { cielo, acqua, uniformi: mare } = aria;
  environment.add(acqua);
  keep(acqua.geometry);
  keep(acqua.material);
  const vista = creaVista();

  // ---------------------------------------------------------------- il carillon
  const corona = creaCorona(officina, notte, nuvole);
  const meccanismo = creaMeccanismo(officina, nuvole, corona.metallo, mare.tempo);
  const fili = creaFili(officina, tinte, mare.tempo);
  const citta = creaCitta(officina, tinte, vista, nuvole, aria, corona.metallo);
  const stanza = creaStanza(officina, nuvole, mare.tempo, context);
  environment.add(meccanismo.gruppo, citta.environment);
  const mano = creaMano(context, notte, corona, meccanismo, fili, citta, stanza);
  const { giostra } = mano;

  // ---------------------------------------------------------------- luci
  const chiave = new THREE.DirectionalLight(0xffffff, 1);
  chiave.position.set(-5.2, 7.4, 3.6);
  chiave.castShadow = true;
  chiave.shadow.mapSize.set(1536, 1536);
  Object.assign(chiave.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 18 });
  // Un bordo più largo si vedrebbe a puntini, da vicino: il filtro lo riempie a caso.
  chiave.shadow.bias = -0.0016;
  chiave.shadow.normalBias = 0.05;
  chiave.shadow.radius = 2;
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
  stanza.accendi([lumeAvanti]);

  // ---------------------------------------------------------------- figura e maschere
  /** La luce della maschera sul mantello: scende piano, dall'alto. */
  const luceVolto = uniform(new THREE.Vector3());
  const scende = uniform(1);
  const stoffa = materia(prendi('figura_corpo').material, 'figura', (m) => {
    const trama = texture(prendi('figura_corpo').material.map!, uv()).rgb;
    // Blu notte: sotto le candele la stoffa sbiadirebbe.
    m.colorNode = vec4(pow(trama, vec3(1.25)).mul(0.82), 1);
    // In coordinate del pezzo: il colore cola dall'orlo del cappuccio in giù.
    const quanto = smoothstep(scende.mul(0.9).oneMinus().sub(0.45), scende.mul(0.9).oneMinus().sub(0.2), positionLocal.y);
    return luceVolto.mul(quanto).mul(trama).mul(0.85) as unknown as Vec3Node;
  });
  for (const nome of ['corpo', 'testa', 'braccio_dx', 'braccio_sx', 'gamba_dx', 'gamba_sx']) gemello({ segue: nome }, prendi(`figura_${nome}`).geometry, stoffa);
  /** Quanto ogni maschera è accesa: quella indossata brucia, quella di cui si parla si scalda, le altre ascoltano. */
  const accese = VERBI.map(() => uniform(0));
  const vicina = min(positionWorld.distance(uniform(lumeAvanti.position)), positionWorld.distance(uniform(lumeDietro.position)));
  const riparo = pow(vicina.div(RIPARO).min(1), lumeAvanti.decay);
  VERBI.forEach((verbo, i) => {
    const { geometry, material } = prendi(verbo);
    const colore = texture(material.map!, uv()).rgb;
    const dipinta = materia(material, verbo, (m, emette) => {
      m.colorNode = vec4(colore.mul(riparo), 1);
      return emette.mul(accese[i]!.mul(0.4).add(0.3)).add(colore.mul(accese[i]!.mul(0.26).add(0.08))) as unknown as Vec3Node;
    });
    gemello({ segue: verbo }, geometry, dipinta);
  });
  const recita = creaRecita(officina, notte);
  const calcolaMatrici = creaUrto(officina, notte, rig.root, camera, reducedMotion);

  // ---------------------------------------------------------------- luna
  const pelle = prendi('luna_pelle').material;
  // La mappa delle crepe sono numeri, non un colore: niente conversione.
  pelle.emissiveMap!.colorSpace = THREE.NoColorSpace;
  const orbita = (lato: 'sx' | 'dx'): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(prendi(`luna_palpebra_${lato}_sopra`).perno);
  const luna = creaLuna(
    { pelle, palpebre: prendi('luna_palpebra_sx_sopra').material, occhio: prendi('luna_occhio_sx').material },
    [orbita('sx'), orbita('dx')],
    tinte,
  );
  for (const m of Object.values(luna.materiali)) {
    m.fog = false;
    keep(m);
  }
  luna.materiali.palpebre.side = THREE.DoubleSide;
  const fisso = (nome: string): THREE.BufferGeometry => keep(prendi(nome).geometry.clone().applyMatrix4(prendi(nome).perno));
  const nodoLuna = nodo('luna');
  const sullaLuna = { segue: nodoLuna, ombra: false };
  gemello(sullaLuna, prendi('luna_pelle').geometry, luna.materiali.pelle);
  gemello(sullaLuna, fisso('luna_denti'), luna.materiali.denti);
  gemello(sullaLuna, fisso('luna_cantiere'), luna.materiali.cantiere);
  for (const i of [1, 2, 3]) gemello(sullaLuna, fisso(`luna_lume_${i}`), luna.materiali.lume);
  const palpebre = ['sx', 'dx'].flatMap((lato) => {
    gemello({ segue: `occhio-${lato}`, ombra: false }, prendi(`luna_occhio_${lato}`).geometry, luna.materiali.occhi);
    return ['sopra', 'sotto'].map((dove) => {
      const forma = fisso(`luna_palpebra_${lato}_${dove}`);
      forma.morphTargetsRelative = true;
      return gemello(sullaLuna, forma, luna.materiali.palpebre);
    });
  });
  const { posto, colloca, dimentica } = creaPostoLuna(INCLINA);
  const { shots, segui: seguiStrade } = creaInquadrature(camera, posto);

  // ---------------------------------------------------------------- riflessi
  const riflessi = keep(new THREE.CanvasTexture(dipingiRiflessi()));
  riflessi.mapping = THREE.EquirectangularReflectionMapping;
  riflessi.colorSpace = THREE.SRGBColorSpace;

  // ---------------------------------------------------------------- fiamme e granelli
  const fiamme = creaFiamme(PASSI, mare.tempo, vista);
  const polvere = creaPolvere(150, vista);
  const sussurro = creaSussurro(150, mare.tempo, vista);
  const banchi = creaBanchi(tinte, nuvole, vista, aria);
  const ciuffi = creaCiuffi(tinte, nuvole, vista, aria);
  const cuscini = creaCuscini(tinte, nuvole, vista, aria, citta.piedi, citta.mostrati);
  environment.add(fiamme.gruppo, polvere.mesh, sussurro.mesh, banchi, ciuffi, cuscini);
  for (const mesh of [...fiamme.gruppo.children, polvere.mesh, sussurro.mesh, banchi, ciuffi, cuscini] as THREE.Mesh[]) {
    keep(mesh.geometry);
    keep(mesh.material as THREE.Material);
  }

  // Le prese dell'oggetto stanno sotto i pezzi veri, invisibili: servono a sentire il dito.
  const solid = keep(new THREE.MeshBasicNodeMaterial());
  solid.colorWrite = false;
  solid.depthWrite = false;
  const faro = creaFaro(officina, posto, reducedMotion);
  const passata = creaPassata(faro.cerchio, reducedMotion);

  // ---------------------------------------------------------------- stato
  const v = new THREE.Vector3();
  const uno = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const inversa = new THREE.Matrix4();
  const colore = new THREE.Vector3();
  const vocali = new THREE.Vector3();
  const dito = new THREE.Vector3();
  const viso = nodo('viso');
  const parteLuna = rig.parts.find((p) => p.id === 'luna')!;
  const parteManovella = rig.parts.find((p) => p.id === 'manovella')!;
  /** Quanto pesa ogni verbo nella scena: quello che si porta, o quello che si sta leggendo. */
  const voci = new Float32Array(4);
  let paura = 0;
  let giorno = 0;
  let voltoPrima = -1;
  let dalRichiamo = 99;
  let dallUrto = 99;
  let conta = 0;
  let isSuonato = false;
  /** Il giro intero da cui si contano gli angoli delle maschere, da quando la lettura guida la corona. */
  let partenza = 0;
  let guidava = false;
  /** Dove comincia la melodia, e a che punto è il piatto che ci torna. */
  let inizio = 0;
  let rientro = 0;
  const sfuma = (dt: number, rapido: number): number => 1 - Math.exp(-dt * rapido);
  const morbido = (dt: number, rapido: number): number => (reducedMotion ? 1 : sfuma(dt, rapido));
  const cartigli = rig.parts.map((part) => ({ part, x: `--x-${part.id}`, y: `--y-${part.id}` }) as const);
  let isSmontato = false;
  /** Quello che la scheda sa già: ogni segnale riscrive uno stile della pagina, e parte solo quando il numero è cambiato. */
  const detti = new Map<string, number>();
  const segnala = (nome: `--${string}`, valore: number): void => {
    if (detti.get(nome) === valore) return;
    detti.set(nome, valore);
    signal(nome, valore);
  };

  /** L'angolo a cui la lettura vuole la corona: una maschera davanti per ogni verbo, sempre girando avanti. */
  const GIRI = [
    DAVANTI - FERRI[0], DAVANTI - FERRI[1], DAVANTI - FERRI[2], DAVANTI - FERRI[3] + TAU,
  ].map((giro) => ((giro + Math.PI / 2) % (TAU * 2)) - Math.PI / 2);
  const guida = { angolo: 0, forza: 0 };
  const guidaCorona = (shot: (nome: string) => number, explode: number, dt: number): void => {
    let forza = 0;
    let somma = 0;
    let quale = 0;
    for (let i = 0; i < 4; i++) {
      const peso = shot(VERBI[i]!);
      if (peso > shot(VERBI[quale]!)) quale = i;
      forza += peso;
      somma += peso * GIRI[i]!;
    }
    if (!guidava && forza > 0.001) partenza = Math.round((giostra.giri - GIRI[quale]!) / TAU) * TAU;
    guidava = forza > 0.001;
    // Finite le maschere si torna alla prima nota: chi scende a vedere il carillon la melodia la deve sentire dall'inizio.
    const attesa = reducedMotion ? 0 : shot('luna') + shot('perche') + (isSuonato ? 0 : shot('carillon'));
    if (attesa > 0.001) rientro = Math.min(inizio, rientro + dt * RIENTRO);
    else {
      rientro = giostra.giri;
      inizio = Math.ceil((rientro - 0.3) / TAU) * TAU;
    }
    const sussurro = shot('sussurro');
    // Alla prima nota davanti a lei non c'è nessuna maschera, e la si vede intera.
    const gesto = shot('gesto');
    const allaLuna = ALLA_LUNA - recita.ferroProssimo();
    const intero = Math.round(giostra.giri / TAU) * TAU;
    const totale = forza + attesa + sussurro + gesto;
    guida.forza = Math.min(1, totale);
    if (totale > 0) {
      const vicino = allaLuna + Math.round((giostra.giri - allaLuna) / TAU) * TAU;
      guida.angolo = (forza * partenza + somma + attesa * rientro + sussurro * vicino + gesto * intero) / totale;
    }
    if (explode > 0.01) {
      // Smontando, ogni maschera deve essere dove il suo cartellino la indica.
      guida.angolo = intero;
      guida.forza = 1;
    }
  };

  // Due nebbie in una: quella della distanza, e il mare che si mangia i piedi delle case.
  // La prima comincia dietro la corona: col telefono la camera sta più indietro, e la velerebbe.
  const oltre = uniform(9);
  const lontananza = exp(positionView.z.negate().sub(oltre).max(0).mul(-0.052)).oneMinus();
  const sommerso = smoothstep(-2.7, -4.7, positionWorld.y).mul(mix(0.96, 0.22, mare.piazza));

  return {
    environment,
    background: cielo,
    fog: fog(mix(tinte.orizzonte, tinte.mare, smoothstep(0.5, -4.5, positionWorld.y)) as unknown as THREE.Node<'vec3'>, max(lontananza, sommerso)),
    reflections: { map: riflessi, intensity: 0.7 },
    solid,
    view: { elevation: INCLINA, distance: 1, yaw: 0.1, pitch: 0, isGrounded: true },
    shots,
    hand: mano.hand,
    compose: (buffers) => passata.compose(buffers, keep),
    wipeSeconds: 0.8,
    wipe: passata.wipe,
    onEnter() {
      notte.entra();
      mano.entra();
      citta.dimentica();
      stanza.dimentica();
      dimentica();
      paura = giorno = luna.oro.value = 0;
      voci.fill(0);
      voltoPrima = -1;
      dalRichiamo = dallUrto = 99;
      isSuonato = guidava = false;
      detti.clear();
    },
    onLeave() {
      notte.esci();
      mano.esci();
      for (const nome of ['--passi', '--volto', '--alba', '--smontato', '--note', '--nota', '--letto'] as const) segnala(nome, 0);
    },
    onImpact() {
      // Il motore chiama anche quando si smonta: l'onda e il bagliore sono solo della luna che tocca.
      if (!reducedMotion && notte.caduta < Infinity) dallUrto = 0;
    },
    update({ dt, pointer, explode, shot, progress, cue, aside }) {
      const k = notte.vicina;
      const cade = notte.caduta;
      const f = cade === Infinity || reducedMotion ? 0 : quotaCaduta(cade);

      // ------------------------------------------------ il verbo di chi porta la maschera, o quello che si legge
      let letti = 0;
      for (let i = 0; i < 4; i++) letti += shot(VERBI[i]!);
      letti = Math.min(1, letti);
      // Con meno movimento l'oggetto cambia di colpo, ma la tinta prende tutto lo schermo e sarebbe un lampo: lei e la luce sfumano sempre.
      const tinge = reducedMotion ? sfuma(dt, 5) : 1;
      for (let i = 0; i < 4; i++) voci[i]! += (notte.verbi[i]! * (1 - letti) + shot(VERBI[i]!) * 0.86 - voci[i]!) * tinge;
      giorno += (notte.alba - giorno) * (reducedMotion ? sfuma(dt, 2.5) : 1);
      const arde = voci[0]!;
      const va = voci[1]!;
      const resta = voci[2]!;
      const chiama = voci[3]!;
      const inFaccia = shot('luna');
      const sotto = shot('carillon');
      const inStanza = shot('perche');

      // ------------------------------------------------ il piatto
      guidaCorona(shot, explode, dt);
      if (sotto > 0.92 && !isSuonato && !reducedMotion && !giostra.inMano && Math.abs(giostra.giri - inizio) < 0.06) {
        isSuonato = true;
        giostra.daiCarica();
      }
      mano.avanza(dt, guida.angolo, guida.forza, sotto, inStanza);
      corona.gira(giostra.giri, giostra.velocita, faro.scossa(), dt);
      recita.recita(shot('gesto'), shot('sussurro'), faro.inchino(), dt);
      // Smontata, sullo schermo largo la manovella volerebbe oltre il bordo: lì fa meno strada, e il pomello resta in vista.
      if (camera.aspect >= 1) parteManovella.object.position.x += (parteManovella.base.x - parteManovella.object.position.x) * 0.6;
      calcolaMatrici();
      const giro = corona.aggiorna(giostra.giri);
      meccanismo.aggiorna(giostra.giri, giostra.velocita, 0.3 + giostra.restaCarica * 0.6, dt, reducedMotion);

      // ------------------------------------------------ paura, tinte, tempo
      const s = Math.min(1, Math.max(0, (k - 0.42) / 0.58));
      const voluta = Math.min(1, s * s * (3 - 2 * s) * 0.95) * (1 - giorno);
      paura += (voluta - paura) * sfuma(dt, 3);
      tinte.mescola(voci, paura, giorno);
      luna.paura.value = paura;
      luna.pace.value = mare.giorno.value = giorno;
      luna.girata.value = giostra.giri / TAU;
      // L'oro cola quando la si guarda, la si nomina o le si suona la melodia intera. Una crepa ricucita resta ricucita.
      const versa = Math.max(giorno > 0.3 ? 1 : 0, inFaccia, faro.quanto('luna'), mano.stato.festa);
      if (versa > luna.oro.value) luna.oro.value += (versa - luna.oro.value) * morbido(dt, 0.9);
      if (!reducedMotion) {
        // "Restare" ferma tutto, anche il vento e le fiamme. "Andare" lo spinge.
        mare.tempo.value += dt * (1 - resta * 0.96);
        passata.grana.value = Math.floor(notte.tempo * 12);
        mare.vento.value += dt * (0.1 + va * 0.62 + arde * 0.03) * (1 - resta * 0.94);
      }

      // ------------------------------------------------ la luna
      const isRiposo = shot('') > 0.995 && explode < 0.01;
      colloca(
        isRiposo ? camera.position.length() / Math.hypot(1, aside.x, aside.y) : 0,
        aside,
        camera.aspect < 1,
        Math.max(0, explode),
        Math.pow(k, 1.15),
        // Dopo l'urto continua a venire avanti finché il nero non chiude: ferma, sembrerebbe un fotogramma incantato.
        f + (f > 0 && cade > CADE.urto && cade < CADE.copre ? (cade - CADE.urto) * 0.05 : 0),
        reducedMotion ? 0 : Math.sin(notte.tempo * 0.42) * 0.03 - risalita(cade) * 1.5,
        reducedMotion ? 0 : Math.sin(notte.tempo * 0.31) * 0.022,
        dt,
      );
      seguiStrade(shot, Math.min(1, Math.max(0, explode)));
      oltre.value = Math.max(9, camera.position.length() + 1.2);
      mare.luna.value.copy(posto.centro);
      mare.versoLuna.value.copy(posto.centro).sub(camera.position);
      mare.largaLuna.value = Math.asin(Math.min(0.99, posto.raggio / mare.versoLuna.value.length()));
      mare.versoLuna.value.normalize();
      luna.versoCorona.value.copy(posto.centro).negate().normalize();
      m.compose(posto.centro, posto.volta, uno.setScalar(posto.raggio));
      inversa.copy(nodoLuna.parent!.matrixWorld).invert().multiply(m).decompose(nodoLuna.position, nodoLuna.quaternion, nodoLuna.scale);
      nodoLuna.updateWorldMatrix(false, true);
      // Il filo del cartellino le arriva in cima alla fronte, dove sta legata la fune.
      rig.root.worldToLocal(parteLuna.anchor.copy(posto.fronte)).sub(parteLuna.object.position);

      // Guarda il dito, nello spazio: un punto davanti a lei sulla linea del puntatore. Quando la corona cade guarda chi le sta sotto.
      dito.set(pointer.x, pointer.y, 0.5).unproject(camera).sub(camera.position).normalize();
      const davanti = Math.max(1.5, v.copy(posto.centro).sub(camera.position).dot(dito) - posto.raggio * 1.6);
      dito.multiplyScalar(davanti).add(camera.position).applyMatrix4(inversa.copy(m).invert());
      const imbardata = f > 0 ? 0.04 : Math.atan2(dito.x, dito.z) * 0.9;
      const beccheggio = f > 0 ? 0.36 : -Math.atan2(dito.y - 0.12, Math.hypot(dito.x, dito.z)) * 0.8;
      notte.sguardo.x += (THREE.MathUtils.clamp(imbardata, -0.46, 0.46) - notte.sguardo.x) * morbido(dt, 3.2);
      notte.sguardo.y += (THREE.MathUtils.clamp(beccheggio, -0.35, 0.42) - notte.sguardo.y) * morbido(dt, 3.2);
      const chiusi = Math.max(notte.palpebre * (1 - Math.max(inFaccia, faro.quanto('luna')) * 0.6 * (notte.palpebre < 0.3 ? 1 : 0)), mano.stato.festa * 0.5);
      for (const palpebra of palpebre) palpebra.morphTargetInfluences![0] = chiusi;
      faro.aggiorna(cue, camera, dt);

      officina.seguiTutti(giro);
      corona.sgombra(inStanza);
      stanza.aggiorna(dt, inStanza, reducedMotion);
      stanza.chiaro.value *= 1 + faro.quanto('pietra') * 1.1;
      fili.aggiorna(corona.posa.matrixWorld, giro, posto.fronte, Math.min(1, explode * 2), Math.min(1, inFaccia + shot('sussurro')), camera, dt);
      vista.segui(camera);

      // ------------------------------------------------ luce
      const { chiave: tono, sopra, sotto: basso, alone } = tinte.valori;
      chiave.color.setRGB(tono.x, tono.y, tono.z);
      chiave.intensity = 1.25 * (1 + giorno * 0.15);
      dietro.color.setRGB(alone.x, alone.y, alone.z);
      // All'alba il controluce passa a destra, dove spunta il sole: tanto di lato, o si specchierebbe nell'ottone.
      dietro.position.set(-2.6 + giorno * 9.6, 4.2 + giorno * 0.8, -8 + giorno * 2);
      dietro.intensity = 2.4 + paura * 2.2 + giorno * 0.8;
      volta.color.setRGB(sopra.x, sopra.y, sopra.z);
      volta.groundColor.setRGB(basso.x, basso.y, basso.z);
      volta.intensity = 0.62 + giorno * 0.7;
      const { festa } = mano.stato;
      let avanti = 0;
      let fondo = 0;
      const posti = fiamme.dove.array as Float32Array;
      const spente = fiamme.spenta.array as Float32Array;
      for (let i = 0; i < PASSI; i++) {
        corona.stoppino(i, v);
        const a = mano.accese[i]!;
        posti[i * 4] = v.x;
        posti[i * 4 + 1] = v.y;
        posti[i * 4 + 2] = v.z;
        // Più la melodia va avanti più la fiamma fa il giro della corona, da una candela a quella dopo.
        const tocca = reducedMotion ? 0.4 : Math.max(0, Math.cos(notte.tempo * 2.6 - (i / PASSI) * TAU)) ** 2;
        posti[i * 4 + 3] = a * (1 + faro.conta(i) + festa * tocca * 0.75);
        spente[i] = mano.spente[i]!;
        corona.accese[i] = a;
        if (v.z > 0) avanti += a;
        else fondo += a;
      }
      fiamme.dove.needsUpdate = fiamme.spenta.needsUpdate = true;
      fiamme.fumo.visible = mano.stato.fuma && !reducedMotion;
      fiamme.perno.value.setFromMatrixPosition(corona.posa.matrixWorld);
      fiamme.trascina.value += (THREE.MathUtils.clamp(giostra.velocita * 0.34, -1.6, 1.6) - fiamme.trascina.value) * morbido(dt, 9);
      fiamme.piega.value += (va * 0.8 - chiama * 0.2 - fiamme.piega.value) * morbido(dt, 5);
      fiamme.cresce.value += (1 + arde * 0.55 - resta * 0.12 - fiamme.cresce.value) * morbido(dt, 4);
      fiamme.daVicino.value = Math.min(1, letti + shot('gesto') + shot('sussurro'));
      luna.candele.value = (avanti + fondo) / PASSI;
      const trema = reducedMotion ? 1 : 1 + (0.05 * Math.sin(notte.tempo * 11) + 0.04 * Math.sin(notte.tempo * 17.3)) * (1 - resta);
      lumeAvanti.position.setFromMatrixPosition(rig.root.matrixWorld).add(v.set(0, 0.05, 2)).lerp(stanza.centroLume, inStanza);
      lumeDietro.position.setFromMatrixPosition(rig.root.matrixWorld).add(v.set(0, 0.15, -1.3));
      // Chi guarda dentro la stanza vede la luce del suo lume, e quando il lume se ne va resta la stufa.
      lumeAvanti.intensity = avanti * 0.72 * trema * (1 - inStanza) * (1 - sotto * 0.55) + inStanza * stanza.chiaro.value * 0.42 * trema;
      lumeDietro.intensity = fondo * 0.85 * trema * (1 - sotto) + sotto * 2.4 * trema;
      // Sotto la corona la luce è quella del lume di chi ha montato il carillon.
      if (sotto > 0.001) lumeDietro.position.lerp(v.copy(LUCE_BASSA).applyMatrix4(meccanismo.gruppo.matrix), sotto);

      // Un solo punto parla: la luce viene dal volto, e il resto ascolta.
      colore.set(0, 0, 0);
      for (let i = 0; i < 4; i++) colore.addScaledVector(LUCI[i]!, notte.verbi[i]!);
      const pulsa = reducedMotion ? 1 : 1 + 0.12 * arde * Math.sin(notte.tempo * 8.3) + 0.2 * chiama * Math.sin(notte.tempo * 2.7);
      const scoppio = reducedMotion ? 0 : Math.exp(-notte.posato * 3.2) * (notte.volto > 0 ? 1 : 0);
      vocali.copy(colore).multiplyScalar(pulsa * (0.62 + scoppio * 1.6));
      luceVolto.value.copy(vocali);
      mare.maschera.value.copy(vocali).multiplyScalar(1 - giorno * 0.6);
      scende.value += ((notte.volto > 0 && notte.volo === 1 ? 1 : notte.volto > 0 ? 0.25 : 0) - scende.value) * morbido(dt, 4.2);
      lumeVolto.position.setFromMatrixPosition(viso.matrixWorld);
      polvere.uniformi.centro.value.copy(lumeVolto.position);
      lumeVolto.position.z += 0.62;
      lumeVolto.position.y += 0.1;
      // La maschera che le viene offerta le scalda già il cappuccio.
      const { quale, quanto } = recita.offerta;
      if (quanto > 0.001) {
        v.setFromMatrixPosition(nodo(VERBI[quale]!).matrixWorld);
        lumeVolto.position.lerp(v.lerp(viso.getWorldPosition(uno), 0.4), quanto);
        colore.addScaledVector(LUCI[quale]!, quanto * 0.9);
      }
      const bisbiglia = shot('sussurro');
      sussurro.mesh.visible = bisbiglia > 0.01 && !reducedMotion && quanto < 0.5;
      if (sussurro.mesh.visible) {
        const { da, a, colore: tinta, quanto: arrivo } = sussurro.uniformi;
        const prossima = recita.offerta.quale;
        da.value.setFromMatrixPosition(viso.matrixWorld);
        a.value.setFromMatrixPosition(nodo(VERBI[prossima]!).matrixWorld);
        tinta.value.copy(LUCI[prossima]!);
        arrivo.value = THREE.MathUtils.smoothstep(bisbiglia, 0.55, 1);
      }
      const forza = Math.max(colore.x, colore.y, colore.z, 0.001);
      lumeVolto.color.setRGB(colore.x / forza, colore.y / forza, colore.z / forza);
      lumeVolto.intensity = Math.min(1, forza) * (0.85 + scoppio * 4) * pulsa;
      for (let i = 0; i < 4; i++) {
        const letta = Math.max(shot(VERBI[i]!), faro.suMaschera(i), i === quale ? quanto * 0.8 : 0);
        const suo = notte.volto === i + 1 ? 0.35 + 0.65 * Math.min(1, notte.volo * 1.4) : letta;
        accese[i]!.value += (suo * (1 + scoppio * 1.4) - accese[i]!.value) * morbido(dt, 9);
      }

      // ------------------------------------------------ granelli e onde
      const { uniformi: granelli } = polvere;
      granelli.verbi.value.set(arde, va, resta, chiama);
      colore.set(0, 0, 0);
      for (let i = 0; i < 4; i++) colore.addScaledVector(LUCI[i]!, voci[i]!);
      granelli.colore.value.set(0.5, 0.42, 0.3).lerp(colore, Math.min(1, arde + va + resta + chiama) * 0.85);
      if (!reducedMotion) {
        granelli.tempo.value += dt * (1 - resta * 0.97) * (1 + va * 1.6 + arde * 1.2);
        granelli.scoppio.value = notte.volto > 0 && notte.volo === 1 ? Math.min(1, notte.posato * 1.25) : 1;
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
      const inCitta = shot('citta') + shot('finestre');
      mare.cucito.value = shot('');
      mare.apre.value += (Math.max(inCitta, festa * 0.85) - mare.apre.value) * morbido(dt, 1.6);
      mare.piazza.value = THREE.MathUtils.smoothstep(shot('alto'), 0.1, 0.6);
      citta.aggiorna(dt, camera.aspect < 1, Math.max(inCitta * 0.72, festa), mare.piazza.value, giostra.giri / TAU, reducedMotion);

      // Chi guarda da vicino se la trova sugli occhi, o ci finisce dentro: lì il buio arriva prima, e il mare non si rivede.
      const isAddosso = cade > CADE.urto && cade < CADE.copre && camera.position.distanceTo(posto.centro) < posto.raggio + 1.6;
      passata.buio.value = Math.max(nero(cade, reducedMotion), isAddosso ? Math.min(1, (cade - CADE.urto) / 0.22) : 0);
      const mezzo = 2 * Math.tan((camera.fov * Math.PI) / 360);
      passata.centro.value.set(-aside.x / mezzo, aside.y / mezzo);
      // Un bagliore, non un lampo: lo schermo non deve mai sbiancare.
      passata.lampo.value = f > 0 && cade > CADE.cede && cade < CADE.copre ? Math.exp((CADE.cede - cade) * 14) * 0.7 : 0;
      passata.stringe.value = 1 - shot('');
      chiave.shadow.needsUpdate = conta++ % 2 === 0;

      segnala('--passi', notte.passi / PASSI);
      segnala('--volto', notte.volto / 4);
      // Appena la maschera è sua: aspettando che schiarisca, la scheda direbbe che cade.
      segnala('--alba', notte.dono === 1 ? 1 : 0);
      segnala('--note', mano.stato.note);
      segnala('--nota', mano.stato.nota);
      segnala('--letto', Math.round(progress * 160) / 160);
      if (explode > 0.02 || isSmontato) {
        isSmontato = explode > 0.02;
        segnala('--smontato', Math.round(Math.min(1, Math.max(0, explode * 1.6 - 0.6)) * 50) / 50);
        for (const { part, x, y } of cartigli) {
          part.object.localToWorld(v.copy(part.anchor)).project(camera);
          segnala(x as `--${string}`, Math.round((v.x * 0.5 + 0.5) * 1000) / 1000);
          segnala(y as `--${string}`, Math.round((0.5 - v.y * 0.5) * 1000) / 1000);
        }
      }
    },
    dispose() {
      mano.esci();
      officina.libera();
      nuvole.dispose();
      if (notte.palco === environment) notte.palco = null;
      chiave.shadow.dispose();
    },
  };
}

/** Cosa si specchia nell'ottone: la luna in alto a sinistra, il chiarore del mare, le candele in fila e sotto le finestre della piazza. */
function dipingiRiflessi(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const cielo = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [dove, tinta] of [[0, '#1b2440'], [0.36, '#56587c'], [0.47, '#8f8ba6'], [0.51, '#2b2236'], [0.62, '#140d18'], [1, '#33221c']] as const) {
    cielo.addColorStop(dove, tinta);
  }
  ctx.fillStyle = cielo;
  ctx.fillRect(0, 0, 512, 256);
  const macchia = (x: number, y: number, r: number, tinta: string, alta = 1): void => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, alta);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, tinta);
    g.addColorStop(0.35, tinta);
    g.addColorStop(1, 'transparent');
    ctx.fillStyle = g;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.restore();
  };
  macchia(120, 66, 66, '#fff3d2');
  macchia(376, 80, 40, '#a9a4c4');
  for (let i = 0; i < 8; i++) macchia(32 + i * 64, 122, 15, '#ffcb80', 2.3);
  for (const [x, y] of [[20, 176], [70, 168], [150, 182], [214, 170], [262, 180], [330, 172], [402, 184], [470, 170]] as const) macchia(x, y, 12, '#e08a35');
  return canvas;
}
