import * as THREE from 'three/webgpu';
import { abs, floor, fract, hash, length, max, min, mix, positionLocal, step, texture, uniform, vec2, vec4 } from 'three/tsl';
import { clamp } from '../../engine/physics';
import { slotInputs, slotValue, squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec4Node, World, WorldContext, WorldFactory, WorldFrame } from '../../engine/worlds/types';
import { freeArea } from '../freeArea';
import { ScreenUpscaler } from './accumulate';
import { Bridge } from './bridge';
import { Desk } from './desk';
import { MODES } from './diorama';
import { Dolly, HOME } from './dolly';
import { Finish } from './finish';
import { Five } from './five';
import { Frames } from './frames';
import { Game } from './game';
import { ARRIVED, type Kit, type Place, type Take } from './kit';
import { Motion } from './motion';
import { falseColor, PALETTE } from './palette';
import { H, Plates, W } from './plates';
import { framed, lensOf } from './pose';
import { change, resetSettings, settings } from './settings';
import { rigTakes } from './shots';
import { Thread } from './thread';
import { facing, Tone } from './tone';
import { Tour } from './tour';
import type { Upscaler } from './upscaler';

/**
 * FSR 4, "Solo dati": nero assoluto, e al posto dei materiali i dati che il gioco consegna.
 * I solidi si vedono come in un buffer di profondità, le lastre diventano i loro pixel. Tutto lo schermo passa da `ScreenUpscaler`:
 * muovi e restano quadretti e falsi colori, ti fermi e l'immagine si ricompone fase dopo fase. Ogni viaggio della camera è la dimostrazione.
 * È una dimostrazione del principio, non FSR 4 nel browser.
 */

/** Secondi per un ciclo intero di fasi, secondo la modalità. */
const CYCLE = [0.7, 1.15, 1.45, 1.8, 2.6] as const;
/**
 * A riposo: quanto prima e quanto dopo l'oggetto arriva la scala dei grigi, e dove sta la linea di confronto.
 * In verticale più in dentro, o la parola a sinistra uscirebbe.
 */
const REST = { window: [2.8, 3.2], split: 0.3, tall: 0.38 } as const;
/** Sotto questa presenza un posto non si disegna. */
const GONE = 0.004;
/** Secondi tra uno scatto e l'altro del selettore, quando gira da solo. */
const CLICK = 0.09;
/** Per quanti secondi una modalità appena scelta dalla scheda resta indicata: toccata col dito, il suo nome resterebbe acceso per sempre. */
const NAMED = 2.5;
/** I quadretti che attraversano il vuoto in viaggio: a quanti pixel al secondo ci sono tutti, quanto scorrono, in quanto arrivano e se ne vanno. */
const RUSH = { full: 1500, pace: 460, rise: 16, fall: 5 };
/** Ciò che si va a vedere qui lo fa la ricostruzione: chi arriva con FSR spento lo trova riacceso, o scheda e tabellone parlerebbero di cose che non ci sono. */
const REBUILT: readonly string[] = ['vettori', 'fantasma', 'rotta'];

export function loadScene(): Promise<WorldFactory> {
  return Promise.resolve(createWorld);
}

function createWorld({ project, rig, renderer, camera, reducedMotion, signal, emit }: WorldContext): World {
  const sim = rig.root.userData.upscaler as Upscaler;
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const motion = keep(new Motion(camera));
  const sent = new Map<`--${string}`, number>();
  const kit: Kit = {
    rig,
    sim,
    frames: keep(new Frames(sim)),
    camera,
    motion,
    tone: new Tone(),
    pane: { w: 1, h: 1, pixel: 1, low: 0, keys: 0, left: 0, top: 0, screen: { w: 1, h: 1 } },
    aim: new THREE.Vector3(),
    aside: { x: 0, y: 0 },
    base: 7.1,
    cued: -1,
    isCalm: reducedMotion,
    emit,
    send(name, value) {
      if (sent.get(name) === value) return;
      sent.set(name, value);
      signal(name, value);
    },
    keep,
  };
  // Anche i gruppi: è da loro che i pixel delle lastre e le tacche del banco sanno dov'erano.
  rig.root.traverse((node) => motion.track(node));

  const plates = new Plates(kit, project);
  const desk = new Desk(kit);
  const finish = new Finish(kit);
  const thread = new Thread(camera, reducedMotion, emit);
  const places: readonly Place[] = [new Five(kit), new Game(kit, finish), new Bridge(kit), new Tour(kit)];
  environment.add(plates.group, desk.group);
  for (const place of places) environment.add(place.group);
  const rigShots = rigTakes(rig, kit.pane);
  const all = [rigShots, ...places.map((place) => place.takes)].flatMap((some) => Object.entries<Take>(some));
  const cast = all.map(([name, take]) => [name, take.isSquare ? take : framed(kit, take)] as const);
  const dolly = new Dolly(Object.fromEntries(cast), reducedMotion);

  // ---------------------------------------------------------------- materia: i solidi si vedono come in un buffer di profondità
  const slots = slotInputs(PALETTE);
  const isData = slotValue({ accent: 1, secondary: 1, tint2: 1, signal: 1, chalk: 1, glass: 1 }, 0);
  const open = uniform(0);
  const solid = keep(new THREE.MeshBasicNodeMaterial());
  const turned = facing();
  const grey = slots.color.mul(max(kit.tone.depth, 0.05)).mul(mix(1, 1.3, open)).mul(turned);
  const plain = mix(grey, slots.color.mul(turned).mul(0.95), isData).mul(plates.light);
  // Sotto il cursore un pezzo si accende tenendo il suo colore.
  solid.colorNode = vec4(mix(plain, plain.mul(1.7).add(0.05), slots.hover), 1);
  // Le cornici sono righe di pixel colorati, non listelli pieni. I comandi del banco, che hanno gli stessi colori e stanno vicino al loro centro, no.
  const fromEdge = abs(positionLocal.xy).sub(vec2(W / 2, H / 2));
  const isFrame = step(-0.1, max(fromEdge.x, fromEdge.y)).mul(slotValue({ accent: 1, secondary: 1, tint2: 1, chalk: 1, glass: 1 }, 0));
  const bead = fract(fromEdge.div(W / 34));
  const isBead = step(0.12, min(min(bead.x, bead.y), min(bead.x.oneMinus(), bead.y.oneMinus())));
  solid.maskNode = max(isFrame.oneMinus(), isBead).greaterThan(0.5) as unknown as typeof solid.maskNode;
  solid.mrtNode = motion.moving;

  // ---------------------------------------------------------------- stato
  let upscaler: ScreenUpscaler | null = null;
  let mode = -1;
  let phaseNow = 0;
  let samples = 0;
  let clock = 0;
  let nextClick = 0;
  let isRigHere = true;
  let entered = 0;
  let lastCue: string | null = null;
  let called = 0;
  /** La modalità in uso o appena chiesta, e fino a quando la scheda la può indicare. */
  let chosen = -1;
  let cueEnds = Infinity;
  const drawing = new THREE.Vector2();
  const lastPointer = new THREE.Vector2();
  /** Verso e forza del movimento sullo schermo, prima di smorzarlo. */
  const push = new THREE.Vector2();
  const travel = new THREE.Vector2();
  /** Il punto guardato e quanto è lontano; lì accanto un punto di cui si misura lo spostamento, e dove l'oggetto lo ha portato in questo passo. */
  const { aim } = kit;
  let reach = 7;
  const spot = new THREE.Vector3();
  const moved = new THREE.Vector3();
  const rigBefore = new THREE.Matrix4();
  /** Lo spazio libero dalla scheda: si rimisura solo quando cambia l'impaginazione. */
  let area = freeArea();
  const measured = new THREE.Vector4();
  const measure = ({ aside }: WorldFrame, unit: number): void => {
    const { pane } = kit;
    pane.pixel = (2 * Math.tan((camera.fov * Math.PI) / 360) * unit) / drawing.y;
    if (measured.x === aside.x && measured.y === aside.y && measured.z === drawing.x && measured.w === drawing.y) return;
    measured.set(aside.x, aside.y, drawing.x, drawing.y);
    Object.assign(kit.aside, aside);
    area = freeArea();
    pane.screen.w = drawing.x / unit;
    pane.screen.h = drawing.y / unit;
    pane.left = area.left * pane.screen.w;
    pane.top = area.top * pane.screen.h;
    pane.w = (area.right - area.left) * pane.screen.w;
    pane.h = (area.bottom - area.top) * pane.screen.h;
    // Solo dove i comandi stanno accanto alla scena: nelle altre impaginazioni le stanno sotto.
    pane.low = area.left > 0 ? clamp((616 - pane.h) / 136, 0, 1) : 0;
    const keys = area.left > 0 ? document.querySelector('#scheda .fs4-keys')?.getBoundingClientRect() : undefined;
    pane.keys = keys ? Math.max(0, (keys.right / window.innerWidth) * pane.screen.w - pane.left) : 0;
  };
  const { send } = kit;
  /** La posizione del filo chiesta dalla scheda, già eseguita. */
  let asked: number | null = null;
  const holdThread = (home: number): void => {
    if (thread.rest(home)) change({ split: null });
    if (thread.isHeld) {
      // Tirato con la mano, il cursore della scheda gli va dietro, un centesimo alla volta.
      const at = Math.round(thread.goal * 100) / 100;
      if (at !== asked) change({ split: at });
      asked = at;
      return;
    }
    const { split } = settings();
    if (split !== asked && split !== null) thread.setAt(split);
    asked = split;
  };

  /** Dalle inquadrature in corso: che cosa si vede, con che scala di grigi, dove sta il filo. */
  const direct = (frame: WorldFrame, shut: number): void => {
    let rest = 1;
    let before = 0;
    let after = 0;
    let zoom = 0;
    let split = 0;
    let most = 0;
    let place = '';
    aim.set(0, 0, 0);
    for (let i = 0; i < cast.length; i++) {
      const [name, take] = cast[i]!;
      const weight = frame.shot(name) * shut;
      if (weight === 0) continue;
      rest -= weight;
      before += take.window[0] * weight;
      after += take.window[1] * weight;
      zoom += (take.distance ?? 1) * weight;
      if (take.look) aim.set(aim.x + take.look[0] * weight, aim.y + take.look[1] * weight, aim.z + take.look[2] * weight);
      if (weight > most) {
        most = weight;
        place = name;
        split = take.split ?? -1;
      }
    }
    reach = camera.position.distanceTo(aim);
    // A metà di un viaggio la posa è una mescolanza, e da lì la distanza non si ricava.
    if (shut === 1 && Math.max(most, rest) > 0.999) kit.base = reach / ((zoom + rest) * Math.hypot(kit.aside.x, kit.aside.y, lensOf(camera.fov)));
    kit.tone.near.value = reach - before - REST.window[0] * rest;
    kit.tone.far.value = reach + after + REST.window[1] * rest;
    const isThere = most > rest;
    holdThread(isThere ? split : camera.aspect < 1 ? REST.tall : REST.split);
    if (!isThere) place = '';
    if (settings().place !== place) {
      change(REBUILT.includes(place) ? { place, isOn: true } : { place });
      // Chi va altrove posa la lastra che aveva in mano.
      rig.onLeave?.();
    }

    let rigShare = 1;
    for (const spot of places) {
      let presence = 0;
      for (const name in spot.takes) presence += frame.shot(name) * shut;
      rigShare -= presence;
      const isHere = presence > GONE;
      if (spot.group.visible && !isHere) spot.reset?.();
      spot.group.visible = isHere;
      if (isHere) spot.update(frame, presence);
    }
    isRigHere = rigShare > GONE;
    rig.root.visible = isRigHere;
    plates.group.visible = isRigHere;
    desk.group.visible = isRigHere;
    // Dal selettore le lastre sono fuori dal quadro: calcolarle sarebbe lavoro che nessuno vede. Smontato l'oggetto, la camera torna a guardarlo tutto.
    sim.isAsleep = !isRigHere || frame.shot('selettore') * shut > ARRIVED;
  };

  /** Il selettore va da solo fino alla modalità chiesta, uno scatto alla volta. */
  const turnDial = (time: number): void => {
    const { wanted } = settings();
    if (wanted === null || time < nextClick) return;
    if (wanted === sim.mode) {
      change({ wanted: null });
      return;
    }
    nextClick = time + CLICK;
    rig.onControl?.('modalita', 'down');
  };

  /** I quadretti del vuoto: si accendono quando la camera corre, non quando si muove il puntatore. `travelled` = pixel dell'immagine finale in questo passo. */
  const stream = (dt: number, travelled: number): void => {
    if (dt <= 0) return;
    const { rush, drift, flow } = finish;
    const goal = clamp(travelled / dt / RUSH.full, 0, 1);
    rush.value += (goal - rush.value) * (1 - Math.exp(-dt * (goal > rush.value ? RUSH.rise : RUSH.fall)));
    drift.value.addScaledVector(flow.value, dt * RUSH.pace * upscaler!.unit.value);
  };

  const canGrab = (ray: THREE.Raycaster): boolean => settings().isOn && thread.hits(ray);
  const stage = renderer.domElement.parentElement!;
  /** Qualcosa della scena è sotto il puntatore. Quando passa sulla scheda nessuno lo dice, quindi si controlla. */
  let isPointing = false;

  return {
    environment,
    background: new THREE.Color('#000000'),
    solid,
    surface({ map }) {
      const lit = new THREE.MeshBasicNodeMaterial();
      lit.colorNode = vec4(texture(map).rgb.mul(plates.light), 1);
      lit.mrtNode = motion.changing;
      return lit;
    },
    compose(buffers) {
      upscaler = keep(new ScreenUpscaler(buffers));
      return finish.compose(buffers, upscaler, thread);
    },
    wipeSeconds: 0.75,
    wipe(place, progress) {
      // Il fotogramma vecchio cade a quadretti, nell'ordine sparso del jitter, dal centro verso i bordi.
      const q = squareUv(place);
      const id = floor(q.mul(18));
      const inner = fract(q.mul(18)).mul(4).floor();
      const order = fract(inner.x.mul(0.7548777).add(inner.y.mul(0.5698403)).add(hash(id.x.mul(57).add(id.y.mul(131)).add(4000)).mul(0.4)));
      const late = length(id.div(18)).div(1.15).clamp(0, 1);
      const threshold = order.mul(0.42).add(late.mul(0.44)).add(0.1);
      const mask = step(threshold, progress);
      const ahead = threshold.sub(progress);
      const isFront = step(-0.05, ahead).mul(step(ahead, 0.07)).mul(step(0.001, progress)).mul(step(progress, 0.999));
      const tone = falseColor(vec2(hash(id.x.add(900)).sub(0.7), q.y.negate().mul(1.4)) as unknown as Vec2Node).mul(0.7);
      return { mask: mask as unknown as FloatNode, front: vec4(tone.mul(isFront), isFront) as unknown as Vec4Node };
    },
    // I fotogrammi si accumulano: se la camera respirasse, il lato ricostruito non finirebbe mai di pulirsi.
    view: { elevation: HOME.elevation, yaw: HOME.yaw, pitch: HOME.pitch, isGrounded: true, sway: 0 },
    shots: dolly.shots,
    hand: {
      over(ray) {
        isPointing = true;
        if (canGrab(ray)) return { id: 'confronto', label: 'Trascina il filo' };
        for (const place of places) {
          const target = place.group.visible ? place.over?.(ray) : null;
          if (target) return target;
        }
        return null;
      },
      down(ray) {
        if (canGrab(ray)) {
          thread.take(ray);
          return true;
        }
        return places.some((place) => place.group.visible && place.down?.(ray) === true);
      },
      move(ray, dx, dy) {
        if (thread.isHeld) thread.drag(ray);
        else for (const place of places) place.move?.(dx, dy);
      },
      up(ray, isTap) {
        if (thread.isHeld) {
          thread.drop();
          asked = thread.goal;
          change({ split: asked });
        } else for (const place of places) place.up?.(ray, isTap);
      },
    },
    onEnter() {
      // Al rientro la modalità si rimanda alla scheda, che nel frattempo è nuova.
      mode = -1;
      chosen = sim.mode;
      sent.clear();
      resetSettings();
      dolly.reset();
      thread.reset();
      rig.onLeave?.();
      rigBefore.copy(rig.root.matrixWorld);
      // Il filo sta davanti alle lastre: dove passa lui l'oggetto si lascia attraversare, e dove l'oggetto non c'è non si prende.
      // Da qui passa ogni raggio del puntatore, anche quando sotto c'è l'oggetto e il motore non chiede altro: il filo sa sempre se è lui.
      rig.root.raycast = (ray) => {
        const isOver = canGrab(ray);
        thread.over(isOver);
        return isRigHere && !isOver ? undefined : false;
      };
    },
    onLeave() {
      for (const name of sent.keys()) signal(name, 0);
      sent.clear();
      Reflect.deleteProperty(rig.root, 'raycast');
      sim.isAsleep = false;
      plates.reset();
      for (const place of places) {
        place.reset?.();
        place.clear?.();
      }
    },
    release() {
      // Qui l'oggetto può essere nascosto, o avere una lastra in mano: alla base è intero.
      rig.root.visible = true;
      plates.putBack();
    },
    update(frame) {
      const { dt, time, enter, explode, pointer, cue, shot: reading } = frame;
      if (!upscaler) return;
      // Chi esce posa la lastra che ha in mano: nella base che sta arrivando è già al suo posto.
      if (enter < entered) rig.onLeave?.();
      entered = enter;
      // Da qui in poi quanto si è in un posto lo dice il carrello, non lo scorrimento.
      frame.shot = dolly.share;
      const shut = 1 - Math.min(1, Math.max(0, explode));
      open.value = Math.max(0, explode);
      renderer.getDrawingBufferSize(drawing);
      const ratio = renderer.getPixelRatio();
      // Mai meno di un pixel CSS: su uno schermo basso e fitto, come un telefono sdraiato, scritte e quadretti verrebbero grandi metà.
      const unit = Math.max(1, drawing.y / 760, ratio);
      upscaler.unit.value = unit;
      finish.resize(unit, camera);
      measure(frame, unit);

      if (isPointing && !stage.matches(':hover')) {
        isPointing = false;
        thread.over(false);
        for (const place of places) place.out?.();
      }
      const { calls } = settings();
      if (cue !== lastCue || calls !== called) {
        lastCue = cue;
        called = calls;
        cueEnds = Infinity;
        kit.cued = cue?.startsWith('modo-') ? Number(cue.slice(5)) : -1;
        // Se la scheda nomina un pezzo, la lastra toccata prima torna giù.
        if (cue !== null) {
          rig.onLeave?.();
          plates.recall();
        }
      }
      const wanted = settings().wanted ?? sim.mode;
      if (wanted !== chosen) {
        // Scelta dalla scheda, tra poco non serve più indicarla; se invece la scelta viene dalla scena, il nome detto prima è già vecchio.
        chosen = wanted;
        cueEnds = chosen === kit.cued ? time + NAMED : 0;
      }
      if (time > cueEnds) kit.cued = -1;
      turnDial(time);
      const state = kit.frames.sync();
      const block = MODES[sim.mode]!.ratio * 3 * unit;
      if (mode !== sim.mode || upscaler.block.value !== block) {
        // Un'altra modalità, o un'altra finestra: con quadretti di un'altra misura si ricomincia da capo.
        const isNew = mode < 0 || mode === sim.mode;
        mode = sim.mode;
        upscaler.block.value = block;
        upscaler.limit.value = 3 + MODES[mode]!.phases * 0.05;
        upscaler.move(1);
        plates.setPhases();
        phaseNow = 0;
        samples = 0;
        send('--mode', mode);
        send('--phases', sim.phases);
        // Chi gira il selettore vuole vederlo lavorare: se FSR era spento, si riaccende.
        change(isNew ? { mode } : { mode, isOn: true });
      }

      // I posti possono alzarlo: qui c'è solo ciò che chiede il comando dell'oggetto.
      finish.ghost.value = sim.ghost;
      direct(frame, shut);
      if (isRigHere) {
        plates.update(frame, state, frame.shot('pezzi') * shut, frame.shot('selettore') * shut);
        desk.update(samples, kit.cued >= 0 ? kit.cued : (settings().wanted ?? -1));
      }
      motion.step();

      // Di quanto si è spostato sullo schermo ciò che si guarda: per la camera, e per la mano che gira l'oggetto.
      spot.set(0.11, 0.085, 0.17).multiplyScalar(reach).applyQuaternion(camera.quaternion).add(aim);
      moved.copy(spot);
      if (isRigHere) moved.applyMatrix4(rigBefore.invert()).applyMatrix4(rig.root.matrixWorld);
      rigBefore.copy(rig.root.matrixWorld);
      motion.shift(spot, moved, travel);
      const pixels = Math.hypot(travel.x * camera.aspect, travel.y) * drawing.y * 0.5;
      push.copy(travel);
      if (!pointer.equals(lastPointer) && isRigHere && !thread.isHeld && plates.look(pointer)) {
        // Solo sopra le lastre: chi legge la scheda non deve vedere il fondo muoversi con il mouse.
        push.x += (pointer.x - lastPointer.x) * 0.15;
        push.y -= (pointer.y - lastPointer.y) * 0.15;
      }
      // Al secondo, non a fotogramma: su uno schermo più svelto ogni passo è più corto, e la stessa mano conterebbe meno.
      push.multiplyScalar(dt > 0 ? 1 / dt : 0);
      lastPointer.copy(pointer);
      if (sim.isRunning) push.x -= 0.9;
      if (push.length() > 1) push.normalize();
      const pull = reducedMotion ? 0 : 1 - Math.exp(-dt * (push.lengthSq() > finish.flow.value.lengthSq() ? 14 : 3.2));
      finish.flow.value.lerp(push, pull);
      stream(dt, reducedMotion ? 0 : pixels / unit);
      send('--ghost', Math.round(sim.ghost * 20) / 20);
      send('--flow', Math.round(finish.flow.value.length() * 20) / 20);

      // Filo, velo dietro alla scheda e ritocchi della passata finale.
      thread.layout(area, drawing, ratio, unit, block);
      thread.step(dt, time);
      const isBelow = camera.aspect < 1;
      finish.panel.value.set(isBelow ? area.bottom * drawing.y : area.right * drawing.x, isBelow ? 1 : 0);
      const { isOn, sharpness } = settings();
      finish.isOn.value = isOn ? 1 : 0;
      finish.sharpness.value = sharpness * 0.22;

      if (pixels > 0.6 * unit) {
        samples = 0;
        upscaler.move(pixels);
      }
      const total = sim.phases;
      if (reducedMotion) {
        // Senza movimento le fasi passano comunque, ma una per fotogramma: si vede solo l'immagine finita.
        clock = 1;
      } else clock += (dt * total) / CYCLE[mode]!;
      while (clock >= 1) {
        clock -= 1;
        // Finito il primo giro si continua con posti nuovi: è ciò che porta l'immagine fino al pixel.
        phaseNow = (phaseNow + 1) % (total * 6);
        upscaler.collect(phaseNow);
        samples = Math.min(total, samples + 1);
        send('--phase', samples);
      }
      upscaler.whole.value = samples === total ? 1 : 0;
      dolly.step(dt, reading);
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}
