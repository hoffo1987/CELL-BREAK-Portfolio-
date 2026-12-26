import * as THREE from 'three/webgpu';
import { float, Fn, mix, select, step, texture, uniform, uv, vec4 } from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { preparaArcipelago } from './arcipelago';
import { ARENE, type Partita, PRIMA_ARENA, tavolozza, type Tono } from './arene';
import { preparaCielo, TRAMONTO } from './cielo';
import { preparaConcorrenti } from './concorrenti';
import { preparaCorvi } from './corvi';
import { preparaDettagli } from './dettagli';
import { preparaDono } from './dono';
import { caso, S, SOLE } from './isola';
import { incidi, LARGO, preparaLastre, solchi } from './lastre';
import { preparaLumi } from './lumi';
import { preparaMappa } from './mappa';
import { preparaMeteo } from './meteo';
import { preparaPanoplia } from './panoplia';
import { leggi, nessuno, preparaCopione, preparaPezzi, preparaQuadri } from './regia';
import { preparaSgorbia } from './sgorbia';
import { preparaStampa } from './stampa';
import { preparaInvito, preparaTocchi } from './tocchi';

/**
 * LAST ONE STANDING: una linoleografia in tre dimensioni. Due lastre su carta, una nera e una nella tinta dell'arena.
 * Niente contorni e niente retino: i mezzi toni sono colpi di sgorbia, tagliati nel nero o nella tinta.
 * Sull'isola la partita succede davvero, il cielo ha un raggio per concorrente, e chi guarda può incidere.
 */

export async function loadScene(): Promise<WorldFactory> {
  // Tre rumori in una piastrella: fibra della carta, punti dove l'inchiostro non ha preso, macchie larghe.
  const grana = await new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}models/last-one/grana.webp`);
  grana.colorSpace = THREE.NoColorSpace;
  grana.wrapS = grana.wrapT = THREE.RepeatWrapping;
  return (context) => createWorld(context, grana);
}

const MEZZOGIORNO = new THREE.Vector3(-0.12, 1, -0.06).normalize();
/** Con la lastra nera che scende ci vuole un attimo a capire che la prima è solo tinta. */
const TORCHIO = { parte: 0.42, dura: 0.34 };

function createWorld({ rig, renderer, camera, reducedMotion, signal, emit }: WorldContext, grana: THREE.Texture): World {
  const partita = rig.root.userData.partita as Partita;
  const environment = new THREE.Group();
  const lastre = preparaLastre();
  const solid = lastre.materia();
  const cielo = preparaCielo(partita, camera, lastre.u);
  const stampa = preparaStampa(grana, cielo.centro, lastre.u.grande, cielo.tavola as unknown as FloatNode);
  const dimensioni = new THREE.Vector2(1600, 900);
  const sgorbia = preparaSgorbia(camera, lastre, stampa, dimensioni, reducedMotion, emit);
  const lumi = preparaLumi(rig, lastre, partita, reducedMotion);
  const dettagli = preparaDettagli(rig, lastre);
  const concorrenti = preparaConcorrenti(rig, lastre, partita, camera, reducedMotion);
  const corvi = preparaCorvi(rig, lastre, lumi, partita, camera, reducedMotion, emit);
  const arcipelago = preparaArcipelago(lastre, partita, camera, reducedMotion);
  const mappa = preparaMappa(rig, reducedMotion);
  const dono = preparaDono(rig, lastre, emit);
  const panoplia = preparaPanoplia(rig, lastre, concorrenti, reducedMotion);
  const meteo = preparaMeteo(partita, reducedMotion);
  const tocchi = preparaTocchi(rig, concorrenti, lumi, corvi, arcipelago, camera, renderer.domElement);
  const invito = preparaInvito(sgorbia, camera, dimensioni, stampa.u.finestra.value);
  const bersaglio = new THREE.Vector3();
  /** Fa cadere chi si vede meglio, dove la scheda lascia libero il quadro. */
  const copione = preparaCopione(rig, partita, () => {
    const { x, y } = stampa.u.finestra.value;
    const chi = concorrenti.inVista((x / dimensioni.x) * 2 - 1, 1 - (y / dimensioni.y) * 2);
    if (chi >= 0) rig.onPartClick('lumi', rig.root.worldToLocal(lumi.fiamma(chi, bersaglio)));
  }, emit);
  environment.add(lumi.mesh, dettagli.mesh, concorrenti.mesh, arcipelago.mesh, meteo.mesh, corvi.group, dono.mesh, panoplia.mesh, mappa.group, sgorbia.group);

  // Il disco: carta, con l'arena incisa a righe nella sola tinta. Davanti ci stanno la figura nera e la sciarpa piena.
  const righe = uniform(60);
  const accesoDisco = uniform(1);
  /** Controluce il disco è la matrice, non la stampa: nero, con l'arena cavata nella tinta. */
  const matrice = uniform(0);
  const disco = new THREE.MeshBasicNodeMaterial();
  disco.outputNode = Fn(() => {
    const q = uv();
    const segno = texture(partita.stampa, q);
    const v = segno.r;
    const inciso = select(v.lessThan(0.36), float(2.9), select(v.lessThan(0.62), float(3.5), float(4)));
    const cavato = select(v.lessThan(0.36), float(0), select(v.lessThan(0.62), float(0.7), float(1.35)));
    const tono = mix(mix(float(4), inciso, step(0.5, segno.a)).mul(accesoDisco), cavato.mul(step(0.5, segno.a)), matrice);
    const { solco } = solchi(q.y.mul(righe) as unknown as FloatNode, q.x.mul(3) as unknown as FloatNode);
    const lastra = incidi(tono as unknown as FloatNode, solco, float(0.12) as unknown as FloatNode);
    return vec4(lastra.xyz, 0.77);
  })() as unknown as Vec4Node;

  // ---------------------------------------------------------------- luce
  const lampada = new THREE.DirectionalLight('#ffffff', Math.PI);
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
    object.userData.acceso = 0;
    object.userData.misura = S;
    object.userData.sfondo = 0;
  });
  // L'anello è un segno grafico: la sua ombra coprirebbe tutta l'isola.
  const foglio = rig.parts.find((part) => part.id === 'anello')!.object;
  foglio.traverse((object) => {
    object.castShadow = false;
    object.userData.sfondo = 1;
  });
  const alto = new THREE.Vector3(...SOLE).normalize();
  const pezzi = preparaPezzi(rig, { isola: [dettagli.mesh], lumi: [lumi.mesh, concorrenti.mesh] });

  // ---------------------------------------------------------------- inchiostri
  const lastra = (): Record<'carta' | 'tinta', THREE.Vector3> => ({ carta: new THREE.Vector3(), tinta: new THREE.Vector3() });
  const prima = lastra();
  const dopo = lastra();
  /** Le due stampe di ogni arena, già in lineare: a ogni fotogramma si mescolano e basta. */
  const inLineare = ({ carta, tinta }: Record<Tono, string>) => ({ carta: new THREE.Vector3(...hexToLinear(carta)), tinta: new THREE.Vector3(...hexToLinear(tinta)) });
  const stampe = ARENE.map(({ tinta }) => {
    const { giorno, notte } = tavolozza(tinta);
    return { giorno: inLineare(giorno), notte: inLineare(notte) };
  });
  stampa.u.carta.value = dopo.carta;
  stampa.u.tinta.value = dopo.tinta;
  stampa.u.tintaPrima.value = prima.tinta;

  // ---------------------------------------------------------------- stato
  const r = caso('registro');
  const w = nessuno();
  const regia = preparaQuadri(() => camera.aspect < 1);
  let altezzaDono = 1;
  const registro = { x: 3, y: 2.1 };
  const scossa = new Spring({ stiffness: 260, damping: 15 });
  const punto = new THREE.Vector3();
  const misurate = new THREE.Vector2();
  /** Dov'era la camera quando si è inciso: se si sposta, i solchi non stanno più sopra a ciò che toccavano. */
  const posto = new THREE.Vector3();
  let arena = partita.arena;
  let contati = partita.inPiedi;
  /** Nomi già pronti: `update` non deve costruire stringhe a ogni fotogramma. */
  const linguette = rig.parts.map((part) => ({ x: `--x-${part.id}`, y: `--y-${part.id}` }) as const);
  let buio = 0;
  let sonoFuori = false;
  let eraNero = false;
  let nelVuoto = false;
  /** Il pezzo che la scheda sta nominando, o -1. */
  let nominato = -1;
  /** Chi ha già inciso sa cosa fa la mano: l'etichetta non torna. */
  let haInciso = false;
  /** L'arena sotto il puntatore, e quella a cui la ruota sta andando a scatti. 0 = nessuna. */
  let puntata = 0;
  let vaiA = 0;
  let scatto = 0;
  /** Su cosa è scesa la mano. */
  const sotto = { ...tocchi.vuoto };
  let dallEntrata = 9;
  let puntatore = new THREE.Vector2();
  /** Dove si è chiuso l'ultimo gesto. */
  const lasciato = new THREE.Vector2(9, 9);
  /** I valori già scritti sulla scheda, in millesimi. Ogni scrittura le rifà tutto lo stile: parte solo ciò che è cambiato. */
  const scritti = new Map<string, number>();
  const segnala = (nome: `--${string}`, valore: number): void => {
    const millesimi = Math.round(valore * 1000);
    if (scritti.get(nome) === millesimi) return;
    scritti.set(nome, millesimi);
    signal(nome, valore);
  };
  /** Cosa fa il puntatore nel vuoto, per la scheda: 0 niente, 1 invito a incidere, 2 sta incidendo, 3 lì non si incide. */
  let mano = 0;
  const segnaMano = (quale: number): void => {
    mano = quale;
    segnala('--mano', quale);
  };
  /** Secondi alla prossima copia: la stampa ferma se ne accorge un attimo dopo che qualcosa è cambiato. */
  let daTirare = -1;
  /** Fotogrammi davvero disegnati: si tira solo una lastra già vista. */
  let disegnati = 0;
  dettagli.mesh.onAfterRender = () => void disegnati++;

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
    segnala('--tinta', ARENE[arena]!.tinta / 360);
    segnala('--arena', arena / 100);
    segnala('--vivi', contati / 24);
  };
  inchiostra(arena, 0, prima);
  inchiostra(arena, 0, dopo);

  /** Lo spazio libero della scheda, in pixel veri: il foglio di «Senza 3D» ci deve stare dentro. */
  const misuraFinestra = (): void => {
    const box = document.querySelector('#scheda [data-window]')?.getBoundingClientRect();
    const scala = dimensioni.y / Math.max(1, renderer.domElement.clientHeight);
    if (!box || box.width < 40) stampa.inquadra(dimensioni.x / 2, dimensioni.y / 2, dimensioni.x * 0.4, dimensioni.y * 0.4);
    else stampa.inquadra((box.left + box.width / 2) * scala, (box.top + box.height / 2) * scala, (box.width / 2) * scala, (box.height / 2) * scala);
  };

  /** «Senza 3D»: il quadro rimpicciolisce sul tavolo e, arrivato in fondo, resta quello dell'ultima copia. */
  function tieniFerma(dt: number): void {
    const quanto = w.senza3d;
    const q = clamp((quanto - 0.35) / 0.6, 0, 1);
    stampa.u.foglio.value = q * q * (3 - 2 * q);
    stampa.u.storto.value = -0.042 * stampa.u.foglio.value;
    if (quanto > 0.985 && stampa.u.ferma.value === 0 && daTirare < 0) {
      daTirare = 0;
      disegnati = 0;
    }
    if (quanto < 0.93) {
      stampa.u.ferma.value = 0;
      daTirare = -1;
    }
    if (daTirare < 0) return;
    daTirare -= dt;
    if (daTirare > 0 || disegnati === 0) {
      daTirare = Math.max(0, daTirare);
      return;
    }
    daTirare = -1;
    stampa.tira(renderer, dimensioni);
    stampa.u.ferma.value = 1;
    emit({ type: 'sfx', id: 'press_stamp', gain: 0.6, rate: 1.1 });
    scossa.kick(3);
  }

  // Il motore legge le inquadrature prima del primo fotogramma.
  regia.update(0, 0, 1, concorrenti.ultimo);

  return {
    environment,
    background: cielo.nodo,
    solid,
    surface: () => disco,
    wipeSeconds: 0.75,
    view: regia.riposo,
    shots: regia.quadri,
    compose: stampa.compose,
    wipe: stampa.wipe,

    hand: {
      over() {
        tocchi.segnaVuoto(puntatore);
        const siIncide = stampa.siIncide(puntatore, dimensioni);
        segnaMano(siIncide ? 0 : 3);
        const { vuoto } = tocchi;
        puntata = vuoto.arena;
        corvi.guarda(vuoto.corvo);
        tocchi.accendiRuota(vuoto.ruota);
        // Finito un gesto, nessun nome finché la mano non si muove: comparirebbe da fermo, tagliato dal bordo o su un corvo già via.
        if (lasciato.equals(puntatore)) return null;
        lasciato.set(9, 9);
        if (vuoto.corvo >= 0) return { id: 'corvo', label: 'Fallo volare' };
        if (puntata) return { id: `arena-${puntata}`, label: ARENE[puntata]!.nome };
        if (vuoto.ruota) return { id: 'ruota', label: 'Cambia arena' };
        if (vuoto.lume >= 0) return { id: 'lume', label: partita.inPiedi > 1 ? 'Spegni questo lume' : 'Riaccendi tutti' };
        if (haInciso || !siIncide) return null;
        segnaMano(1);
        return { id: 'sgorbia', label: 'Trascina e incidi' };
      },
      down(ray) {
        invito.annulla();
        Object.assign(sotto, tocchi.vuoto);
        sgorbia.giu(ray.ray);
        return true;
      },
      move(ray) {
        const siIncide = stampa.siIncide(puntatore, dimensioni);
        // Partendo dal tavolo la lama tocca solo entrando nella stampa.
        if (sgorbia.stato !== 'incide' && !siIncide) sgorbia.giu(ray.ray);
        else sgorbia.muovi(ray.ray);
        if (sgorbia.stato !== 'incide') return;
        haInciso = true;
        posto.copy(camera.position);
        // Sul foglio di «Senza 3D» l'attrezzo della scena non c'è: resta il puntatore.
        if (stampa.isFoglio) return segnaMano(siIncide ? 0 : 3);
        segnaMano(2);
        corvi.sfiora(sgorbia.punta.x, sgorbia.punta.y, camera.aspect);
      },
      up(_ray, isTap) {
        const siIncide = stampa.siIncide(puntatore, dimensioni);
        if (sgorbia.stato !== 'incide' && !siIncide) sgorbia.lascia();
        else if (isTap && (sotto.corvo >= 0 || sotto.arena || sotto.ruota)) {
          if (sotto.corvo >= 0) corvi.tocca(sotto.corvo);
          else if (sotto.arena) vaiA = sotto.arena;
          else rig.onControl('arena', 'down');
          sgorbia.lascia();
        } else {
          sgorbia.su(isTap);
          posto.copy(camera.position);
        }
        segnaMano(siIncide ? 0 : 3);
        lasciato.copy(puntatore);
      },
    },

    update(frame) {
      const { dt, time, explode } = frame;
      puntatore = frame.pointer;
      // Tornando qui prima che il progetto accanto fosse pronto, il motore fa ricominciare l'oggetto quando siamo già entrati.
      if (!partita.inMondo) partita.entra();
      leggi(frame, w);
      regia.update(frame.aside.x, explode, altezzaDono, concorrenti.ultimo);
      renderer.getDrawingBufferSize(dimensioni);
      const { focale, grande, controluce } = lastre.u;
      focale.value = ((camera.projectionMatrix.elements[5] ?? 1) * dimensioni.y) / 2;
      grande.value = Math.max(renderer.getPixelRatio(), dimensioni.y / 800);
      if (!misurate.equals(dimensioni)) {
        misurate.copy(dimensioni);
        misuraFinestra();
        // Le lastre hanno ancora la misura di prima e la camera deve arrivare: intanto si rivede l'immagine viva, poi si tira una copia nuova.
        if (stampa.u.ferma.value || daTirare >= 0) {
          stampa.u.ferma.value = 0;
          daTirare = 0.9;
        }
      }

      // Contro sole la luce scende fin quasi all'orizzonte.
      const { sole } = lastre.u;
      sole.value.lerpVectors(alto, TRAMONTO, w.controluce);
      // Sulla mappa è mezzogiorno: niente ombre, solo i piani.
      sole.value.lerp(MEZZOGIORNO, w.seme).normalize();
      controluce.value = w.controluce;
      lampada.position.copy(sole.value).multiplyScalar(6);
      cielo.update(foglio, dimensioni, w.controluce, stampa.u.finestra.value.w);
      // Pezzo per pezzo, o contando: tutto affonda nel nero e resta solo ciò che la scheda sta indicando.
      const quale = pezzi.update(dt, w.pezzi, frame.cue, explode > 0.05, reducedMotion);
      if (quale !== nominato) {
        nominato = quale;
        segnala('--pezzo', quale);
        if (quale >= 0 && w.pezzi > 0.6) scossa.kick(2.4);
      }
      const { nero, luce, conta } = pezzi;
      lastre.u.tenebra.value = nero;
      lastre.u.spoglio.value = Math.max(conta.arene, conta.meteo, conta.armi, conta.trofei);
      cielo.spento.value = nero;
      // La figura è nera: per vederla nel nero si accende il disco che ha dietro.
      // Controluce il disco è in ombra: di tondi chiari ne resta uno, il sole.
      accesoDisco.value = Math.min(1 - nero * (1 - Math.max(luce[1]!, luce[3]!, conta.arene)), 1 - w.controluce);
      matrice.value = w.controluce * (1 - nero);
      lumi.vampa.value = nero * luce[4]!;
      lastre.u.radente.value = w.sotto;
      // Dall'alto sono dischi; alla festa si fanno bassi, che in mezzo c'è chi salta.
      lumi.piatto.value = Math.max(w.seme, w.festa * 0.5);
      righe.value = Math.round((2 * cielo.alone.value) / (LARGO * grande.value));

      buio += (oscurita() - buio) * Math.min(1, dt * 5);
      if (partita.arena !== arena) {
        // La tinta vecchia resta dov'è mentre il rullo passa. Se ne stava già passando uno, cambia colore solo la parte più piccola del quadro.
        const { rullo } = stampa.u;
        if (rullo.value > 0.5) {
          inchiostra(arena, buio, prima);
          rullo.value = 0;
        }
        if (reducedMotion) rullo.value = 1;
        arena = partita.arena;
        // Andando a scatti verso un'arena, la scheda prende il colore solo all'arrivo.
        if (!vaiA || arena === vaiA) annuncia();
        if (stampa.u.ferma.value) daTirare = 0.5;
      }
      if (partita.inPiedi !== contati) {
        annuncia();
        if (stampa.u.ferma.value) daTirare = 0.9;
      }
      if (stampa.u.rullo.value < 1) stampa.u.rullo.value = Math.min(1, stampa.u.rullo.value + dt / 0.75);
      else inchiostra(arena, buio, prima);
      inchiostra(arena, buio, dopo);
      cielo.restano.value = Math.pow(buio / 0.88, 4);

      const siSmonta = explode > 0.02;
      cielo.tavola.value = clamp(explode * 1.2, 0, 1);
      if (!reducedMotion && !vaiA) copione.update(dt, w);
      if (vaiA) {
        scatto -= dt;
        if (partita.arena === vaiA) vaiA = 0;
        else if (scatto <= 0) {
          scatto = 0.1;
          rig.onControl('arena', 'down');
        }
      }
      // Il quadro è un altro e un solco ci resterebbe di traverso: si smonta, affonda nel nero, o la camera ha girato di oltre sei gradi.
      // Meno di così è solo lei che segue la mano.
      const isNero = nero > 0.02;
      if ((siSmonta && !sonoFuori) || (isNero && !eraNero) || posto.distanceToSquared(camera.position) > camera.position.lengthSq() * 0.0125) {
        sgorbia.ricopri();
        posto.copy(camera.position);
      }
      eraNero = isNero;
      if (!reducedMotion && invito.update(dt, !siSmonta && frame.progress < 0.02 && nero === 0)) posto.copy(camera.position);
      sgorbia.update(dt);
      const toccato = tocchi.guarda(frame, !siSmonta && sgorbia.stato !== 'incide', stampa.isFoglio);
      lumi.update(dt, toccato);
      concorrenti.update(dt, w.diretta, w.festa, w.seme, toccato, dono.arrivo);
      corvi.update(dt, time);
      if (!tocchi.isNelVuoto(frame.pointer)) {
        if (nelVuoto) tocchi.accendiRuota(false);
        nelVuoto = false;
        puntata = 0;
        corvi.guarda(-1);
        if (mano === 1) segnaMano(0);
      } else nelVuoto = true;
      if (mano === 3 && !stampa.isFoglio) segnaMano(0);
      arcipelago.update(dt, time, w, conta.arene, puntata, cielo.tavola.value, stampa.u.finestra.value, dimensioni);
      arcipelago.spente.value = nero * (1 - conta.arene);
      panoplia.update(dt, conta.armi);
      meteo.update(dt, w.festa, Math.max(w.pezzi, conta.arene, conta.armi, cielo.tavola.value), conta.meteo);
      mappa.update(dt, w.seme);
      // A chi è rimasto solo non serve più niente.
      if (!reducedMotion) altezzaDono = dono.update(dt, partita.inPiedi > 1 ? w.ruoli : 0);

      // Smontando, la scheda punta una linguetta su ogni pezzo.
      if (siSmonta || sonoFuori) {
        sonoFuori = siSmonta;
        segnala('--smontato', siSmonta ? clamp(explode * 1.6 - 0.6, 0, 1) : 0);
        for (let i = 0; i < linguette.length; i++) {
          const [pezzo, linguetta] = [rig.parts[i]!, linguette[i]!];
          // Dei lumi a volte ne resta uno solo: la linguetta va da lui.
          if (pezzo.id === 'lumi' && partita.inPiedi === 1) lumi.fiamma(concorrenti.ultimo.chi, punto);
          else pezzo.object.localToWorld(punto.copy(pezzo.anchor));
          punto.project(camera);
          segnala(linguetta.x, punto.x * 0.5 + 0.5);
          segnala(linguetta.y, 0.5 - punto.y * 0.5);
        }
      }

      // Prima la tinta, poi il nero: scende spostato, morde, si assesta.
      dallEntrata += dt;
      const preme = reducedMotion ? 1 : clamp((dallEntrata - TORCHIO.parte) / TORCHIO.dura, 0, 1);
      stampa.u.pressione.value = 1 - (1 - preme) ** 2;
      const assesta = (1 - preme) ** 2;
      stampa.u.scende.value.set(assesta * -16, assesta * 11);
      const colpo = scossa.step(dt);
      const giu = 1 - stampa.u.foglio.value;
      stampa.u.fuoriRegistro.value.set((registro.x + colpo * 9) * giu, (registro.y - colpo * 5) * giu);
      if (!reducedMotion) cielo.ondeggia.value = Math.sin(time * 0.13) * 0.006 * giu;
      tieniFerma(dt);
    },

    onEnter() {
      partita.entra();
      arena = partita.arena;
      stampa.u.rullo.value = 1;
      buio = oscurita();
      dallEntrata = reducedMotion ? 9 : 0;
      misurate.set(0, 0);
      concorrenti.azzera();
      tocchi.attacca();
      invito.prepara();
      sgorbia.azzera();
      dono.azzera();
      vaiA = 0;
      // La scheda può essere un'altra, o averci scritto un altro mondo.
      scritti.clear();
      annuncia();
    },
    onLeave() {
      partita.ricomincia();
      tocchi.stacca();
      segnaMano(0);
      // I segnali restano scritti sulla scheda: alla prossima apertura, anche senza 3D, deve trovare una partita nuova.
      arena = PRIMA_ARENA;
      annuncia();
      segnala('--smontato', 0);
      stampa.u.ferma.value = 0;
    },
    onImpact(origine, forza) {
      corvi.spaventa(origine, 0.4 + forza);
      concorrenti.sussulta(origine, 0.5 * clamp(forza, 0, 1));
      scossa.kick(clamp(forza, 0, 1) * 16);
      // Ogni caduto è una copia nuova: la tinta cade un poco più in là e i punti scoperti cambiano posto.
      Object.assign(registro, { x: r.tra(2.2, 4), y: r.tra(1.4, 3) });
      stampa.u.copia.value.set(r.tra(0, 256), r.tra(0, 256));
    },

    dispose() {
      environment.removeFromParent();
      for (const parte of [tocchi, lumi, dettagli, concorrenti, corvi, arcipelago, mappa, dono, panoplia, meteo, sgorbia, stampa]) parte.dispose();
      for (const material of [solid, disco]) material.dispose();
      grana.dispose();
      lampada.shadow.dispose();
      lampada.dispose();
    },
  };
}
