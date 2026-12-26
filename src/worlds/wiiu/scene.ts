import * as THREE from 'three/webgpu';
import { abs, cos, equirectUV, float, hash, instanceIndex, mix, positionWorldDirection, pow, sin, smoothstep, step, texture, uniform, uv, vec3, vec4 } from 'three/tsl';
import type { WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec3Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { takeBreeze } from './breeze';
import { buildCrown } from './crown';
import { Workshop } from './cutter';
import { compose, createLens, waveMask, waveWipe } from './finish';
import { createHand } from './hand';
import { createLabels } from './labels';
import { daylight } from './light';
import { createPeel, dressMedal } from './medal';
import { type MedalState, type Tier } from './objectives';
import { cardMaterial, paperGrain, studioReflections } from './paper';
import { buildRiders } from './riders';
import { roomView } from './room';
import { createEye } from './shots';
import { buildSlip, type SlipMoment } from './slip';
import { buildStage, type StageMoment } from './stage';
import { buildTable, chartPrint } from './table';
import { createWind } from './wind';

/**
 * WII U ACHIEVEMENTS, "teatrino di carta": un teatro di cartoncino vero, appoggiato sul tavolo di chi l'ha costruito e
 * fotografato da vicino con la luce di una finestra a sinistra. Davanti c'è la scena, dietro si vede come funziona.
 * Tinte e tempi sono quelli del programma (GameStyle.cs, Notification.cs).
 */

const PALETTE: WorldPalette = {
  body: '#747067',
  chalk: '#FBF7EC',
  accent: '#2A9FCB',
  secondary: '#FCF2D6',
  steel: '#C3C8C7',
  gunmetal: '#6C7480',
  rubber: '#343A40',
  copper: '#F2A766',
  tint1: '#0B4C86',
  tint2: '#FFC03E',
  tint3: '#55AE3C',
  glow: '#FFE296',
  signal: '#DB4334',
  glass: '#E6EAEC',
  cream: '#FCF0D0',
  board: '#8E5B34',
};

/** Raggio dell'anello, con un po' d'aria: di tanto la medaglia si sporge quando è di taglio. */
const RING = 1.28;

export async function loadScene(): Promise<WorldFactory> {
  // Le scritte vanno su un canvas: i caratteri devono esserci già.
  await Promise.allSettled(['62px "Reenie Beanie"', '700 50px Cinzel', '800 58px Nunito'].map((font) => document.fonts.load(font)));
  return createWorld;
}

const ink = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Le scintille a quattro punte del programma, che volano allo sblocco. `burst` va da 0 a 1. */
function confetti(burst: THREE.UniformNode<'float', number>): THREE.Sprite {
  const seedOf = (n: number): FloatNode => hash(float(instanceIndex).mul(3.17).add(n * 57.3)) as unknown as FloatNode;
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const angle = seedOf(1).mul(Math.PI * 2);
  const reach = float(1).sub(pow(burst.oneMinus(), 2.6)).mul(seedOf(2).mul(1.5).add(1.1));
  material.positionNode = vec3(cos(angle).mul(reach), sin(angle).mul(reach).add(0.3).sub(burst.mul(burst).mul(0.7)), seedOf(3).mul(0.9).add(0.5)) as unknown as Vec3Node;
  material.scaleNode = seedOf(4).mul(0.13).add(0.07).mul(smoothstep(1, 0.55, burst)).mul(smoothstep(0, 0.1, burst)) as unknown as FloatNode;
  material.rotationNode = seedOf(5).sub(0.5).mul(burst).mul(4) as unknown as FloatNode;
  const tip = abs(uv().sub(0.5)).mul(2);
  material.opacityNode = step(pow(tip.x, 0.52).add(pow(tip.y, 0.52)), 0.96) as unknown as FloatNode;
  material.colorNode = vec4(mix(mix(ink('#F6C945'), ink('#FFFDF4'), step(0.5, seedOf(6))), ink('#5CC4EA'), step(0.82, seedOf(6))), 1);
  const scraps = new THREE.Sprite(material);
  scraps.count = 30;
  scraps.frustumCulled = false;
  return scraps;
}

function createWorld({ project, rig, camera, reducedMotion, signal, emit }: WorldContext): World {
  const state = rig.root.userData.wiiu as MedalState;
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // ---------------------------------------------------------------- materie e luce
  const grain = keep(paperGrain());
  const reflections = keep(studioReflections());
  const mask = keep(waveMask());
  const labels = createLabels();
  const print = keep(chartPrint());
  const room = keep(roomView());
  keep(labels.texture);
  const light = keep(daylight(environment));
  /** La lampada dietro all'alba di carta velina, e la stanza che si oscura quando si passa dietro le quinte. */
  const lamplight = uniform(0);
  const dusk = uniform(0);
  const paper = keep(cardMaterial(grain, labels.texture, lamplight));
  const wings = keep(cardMaterial(grain, labels.texture, lamplight));
  paper.lightsNode = wings.lightsNode = light.paper;
  const shop = keep(new Workshop(paper));

  // ---------------------------------------------------------------- teatro, tavolo, ciò che si aggancia all'oggetto
  const stage = buildStage(shop, environment, labels, wings, light.bulb, reducedMotion);
  const chartPaper = keep(new THREE.MeshLambertNodeMaterial());
  chartPaper.colorNode = vec4(texture(print).rgb.mul(texture(grain, uv().mul(5)).r.sub(0.5).mul(0.24).add(1)), 1);
  chartPaper.lightsNode = light.paper;
  const pinHeads = keep(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.24, metalness: 0 }));
  pinHeads.lightsNode = light.paper;
  const counts = [...project.facts.map((fact) => fact.value).join(' ').matchAll(/(\d+) d(?:i |['’])(bronzo|argento|oro)/g)].map(([, count, tier]) => ({
    count: Number(count),
    tier: tier as Tier,
  }));
  const table = buildTable(shop, environment, labels, chartPaper, pinHeads, counts);
  const medal = dressMedal(rig, PALETTE, grain, light);
  keep(medal.solid);
  const peel = createPeel(rig);
  // La corona è carta del teatro con l'ombra nitida della medaglia.
  const crownCard = keep(cardMaterial(grain, labels.texture, lamplight));
  crownCard.lightsNode = light.print;
  const crown = buildCrown(keep(new Workshop(crownCard)), environment, rig, crownCard, medal.solid);
  const riders = keep(buildRiders(shop, environment, labels, rig, light));
  const slip = keep(buildSlip(shop, environment, PALETTE, grain, light, camera, reducedMotion));
  const wind = createWind(shop, environment, reducedMotion);

  const burst = uniform(1);
  const scraps = confetti(burst);
  keep(scraps.material);
  environment.add(scraps);

  // ---------------------------------------------------------------- inquadrature e mani
  const eye = createEye(() => stage.boatX, () => riders.bitX);
  const lens = createLens();
  const forward = new THREE.Vector3();
  const target = new THREE.Vector3();
  const depthOf = (x: number, y: number, z: number): number => target.set(x, y, z).sub(camera.position).dot(forward);
  /** Quanto è lontano ciò che si è venuti a guardare. */
  let subject = 8;
  /** La messa a fuoco segue la mano: ciò che si tocca in fondo diventa nitido per un momento, poi si torna alla medaglia. */
  const touched = { at: new THREE.Vector3(), left: 0, pull: 0 };
  const sent = { open: -1, out: 0, ticket: -1, gust: 0, tip: 0 };
  const tell = (key: keyof typeof sent, name: `--${string}`, value: number): void => {
    if (sent[key] === value) return;
    sent[key] = value;
    signal(name, value);
  };
  const { hand, blowAcross } = createHand({
    camera,
    stage,
    slip,
    riders,
    wind,
    emit,
    subject: () => subject,
    lean: () => eye.lean,
    isBackstage: () => dusk.value > 0.5,
    attend(x, y, z) {
      touched.at.set(x, y, z);
      touched.left = 2.2;
    },
    hug: (isByPanel) => tell('tip', '--wu-tip', Number(isByPanel)),
  });

  /** I nomi dei pezzi smontati stanno nella scheda: qui si dice solo dove, in frazioni di schermo. */
  const names = rig.parts.map((part) => ({ part, x: `--x-${part.id}`, y: `--y-${part.id}` }) as const);
  const point = new THREE.Vector3();

  let open = 0;
  let sea = 0;
  /** Ciò che palco e cartiglio devono sapere: si riscrive a ogni fotogramma. */
  const { clearing, nook, edge, berth } = eye;
  const moment: StageMoment & SlipMoment = { state, sea: 0, wind: 0, open: 0, clearing, nook, edge, berth, rest: 1, isTall: false, told: 0, lean: 0, near: 8, behind: 0 };
  let lastSea = state.sea;
  let planted = 0;
  let wasToast = false;
  /** Secondi da quando si è entrati: la prima raffica la fa il teatro. */
  let since = -1;

  return {
    environment,
    background: texture(room, equirectUV(positionWorldDirection)).rgb.mul(mix(vec3(1), vec3(0.36, 0.46, 0.7), dusk)),
    reflections: { map: reflections, intensity: 1 },
    solid: medal.solid,
    surface: medal.surface,
    compose: (buffers) => compose(buffers, lens),
    wipeSeconds: 0.7,
    wipe: (at, progress) => waveWipe(at, progress, mask, grain),
    view: { elevation: 0.13, distance: 1, yaw: 0.1, pitch: 0.02, isGrounded: true },
    shots: eye.shots,
    hand,
    onEnter() {
      since = 0;
      lastSea = state.sea;
      // Cambiando progetto la medaglia si riblocca da sola, a mondo fermo: il sole non può essere ancora alto.
      if (!state.isUnlocked) open = 0;
      // Le scintille nascono visibili, come il cartiglio: così si compilano col mondo e il primo sblocco non inciampa.
      burst.value = 1;
      scraps.visible = false;
      stage.enter();
      takeBreeze();
    },
    onLeave() {
      since = -1;
      wasToast = false;
      stage.leave();
      slip.reset();
      riders.reset();
      wind.reset();
      touched.left = touched.pull = 0;
      planted = 0;
      tell('open', '--wu-unlock', 0);
      tell('out', '--wu-out', 0);
      tell('gust', '--wu-gust', 0);
      tell('tip', '--wu-tip', 0);
      sent.ticket = -1;
    },
    update(frame) {
      const { dt, time, explode, shot } = frame;
      eye.read(frame, camera);
      stage.lean(eye.lean);
      const { view } = eye;
      camera.getWorldDirection(forward);
      subject = Math.max(0.6, depthOf(...view.focus));
      touched.left -= dt;
      const isTouched = touched.left > 0 && eye.rest > 0.5;
      touched.pull = reducedMotion ? Number(isTouched) : THREE.MathUtils.damp(touched.pull, Number(isTouched), isTouched ? 7 : 3, dt);
      const { x, y, z } = touched.at;
      lens.focus.value = THREE.MathUtils.lerp(subject, depthOf(x + eye.lean * z, y, z), touched.pull);
      // La medaglia è grande e davanti: del tutto sfocata si farebbe guardare più di ciò che si è toccato.
      lens.blur.value = view.blur * (1 - touched.pull * 0.55);
      // Il cartiglio pende davanti a ciò che sporge, e davanti alla medaglia anche mentre gira come una moneta. La zona nitida arriva fino a lui.
      const medalDepth = depthOf(0, 0.3, 0);
      const near = Math.min(subject * view.notice, medalDepth > RING * 1.5 ? medalDepth - RING : Infinity);
      lens.sharp.value = view.sharp;
      lens.close.value = Math.max(view.sharp, (lens.focus.value - near) * Math.min(1, slip.drop * 1.6));
      light.aim(view.shade[0], view.shade[1], view.shade[2], view.half);

      const goal = state.isUnlocked ? 1 : 0;
      open = reducedMotion ? goal : open + (goal - open) * Math.min(1, dt * 2.6);
      dusk.value = shot('quinte');
      light.set(open, dusk.value);
      lamplight.value = Math.max(open * 0.7, shot('orizzonte'), (shot('barca') + shot('isola')) * 0.3);

      // ---------------------------------------------------------------- vento e mare
      if (since >= 0) since += dt;
      if (since > 1.2 && since - dt <= 1.2 && !reducedMotion && eye.rest > 0.9) blowAcross(-1.3);
      // Verso sinistra la barca va di prua e fa il giro del teatro; chi insiste la richiama indietro.
      if (takeBreeze()) blowAcross(wind.force < -0.4 ? 1.9 : -1.9);
      wind.update(dt, time);
      sea += riders.isWaiting ? 0 : state.sea - lastSea;
      lastSea = state.sea;
      moment.sea = sea + wind.tide;
      moment.wind = wind.force;
      moment.open = open;
      moment.rest = eye.rest;
      moment.isTall = camera.aspect < 1;
      moment.told = shot('notifica');
      moment.lean = eye.lean;
      moment.near = near;
      moment.behind = dusk.value;
      stage.play(frame, moment);
      riders.update(frame);
      peel(frame);
      crown.update();

      // ---------------------------------------------------------------- tavolo
      const chart = shot('carta');
      planted = reducedMotion ? Math.ceil(chart) : THREE.MathUtils.clamp(planted + (chart > 0.45 ? dt / 1.5 : chart < 0.02 ? -1 : 0), 0, 1);
      table.update(planted, frame.cue, wind.force, dt, reducedMotion);

      // ---------------------------------------------------------------- cartiglio e medaglia
      const isToast = state.toast >= 0;
      if (isToast && !wasToast && !reducedMotion) burst.value = 0;
      wasToast = isToast;
      slip.update(frame, moment);
      // Il riflesso passa dopo il giro, e solo sulle rarità alte.
      const sweep = (state.toast - 0.95) / 0.8;
      medal.shine.value = !reducedMotion && state.objective.tier !== 'bronzo' && sweep > 0 && sweep < 1 ? sweep : -1;
      if (burst.value < 1) {
        burst.value = Math.min(1, burst.value + dt / 1.3);
        scraps.visible = burst.value < 1;
      }

      // ---------------------------------------------------------------- ciò che la scheda deve sapere: per ultimo, perché il cartiglio misura la pagina
      tell('open', '--wu-unlock', Math.round(open * 100) / 100);
      // Il cartellino dell'obiettivo: 1 a riposo, 2 quando si guarda il byte da vicino, 0 altrove.
      tell('ticket', '--wu-ticket', eye.rest > 0.5 ? 1 : shot('bit') + shot('conferme') > 0.5 ? 2 : 0);
      // Le onde della cornice seguono la raffica: basta il verso, a sfumarlo pensa il foglio di stile.
      tell('gust', '--wu-gust', Math.abs(wind.force) > 0.35 ? Math.sign(wind.force) : 0);
      const out = THREE.MathUtils.clamp(explode * 2 - 1, 0, 1);
      tell('out', '--wu-out', out);
      if (out > 0) {
        for (const { part, x, y } of names) {
          part.object.localToWorld(point.copy(part.anchor)).project(camera);
          signal(x, point.x / 2 + 0.5);
          signal(y, 0.5 - point.y / 2);
        }
      }
    },
    onImpact(_, strength) {
      stage.shake(strength);
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}
