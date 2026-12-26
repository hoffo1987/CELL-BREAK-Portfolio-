import * as THREE from 'three/webgpu';
import { floor, fract, max, mix, positionLocal, smoothstep, step, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { box, cylinder } from '../../engine/artifacts/kit';
import type { ArtifactEvent } from '../../engine/artifacts/types';
import { clamp, Spring } from '../../engine/physics';
import type { FloatNode, Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { type Edge, GLASS, SLOT } from './banco';
import { AMBER, col, gel, ink, type Lume, MINT, slab } from './luce';
import type { Cosa } from './mani';
import { Pezzo } from './officina';
import type { Scritte } from './scritte';

/**
 * L'avanzamento: una scanalatura nel bordo del vetro, che la luce riempie da sinistra. All'imbocco c'è una ghigliottina arancio:
 * premuta, chiude il passaggio, e la luce già entrata se ne va. Un file lasciato a metà viene tolto.
 */

/** Secondi per riempirla tutta: il tempo di accorgersi che si può fermare. */
const RUN = 9;
/** Quanto resta ferma la luce prima di andarsene. */
const HOLD = 0.6;
const STOP = { x: SLOT.x - SLOT.w / 2, w: 0.52, h: 0.3 } as const;
/** La scala incisa sulla cassa, sotto la scanalatura. */
const SCALE = { h: 0.2, y: -0.31 };

type Stato = 'spenta' | 'corre' | 'ferma' | 'fatta';

export function createBarra(lume: Lume, metal: THREE.Material, words: Scritte, edge: Edge, emit: (event: ArtifactEvent) => void) {
  const group = new THREE.Group();
  const hover = uniform(0);
  const trash: { dispose(): void }[] = [];

  // ---------------------------------------------------------------- ghigliottina
  const face = new THREE.MeshBasicNodeMaterial();
  {
    // Plexiglas arancio acceso dal vetro su cui poggia: chiaro in basso, più carico in alto.
    const y = positionLocal.y.div(STOP.h);
    const isFace = step(0.03, positionLocal.z);
    const p = vec2(positionLocal.x, positionLocal.y.negate().add(STOP.h / 2)) as unknown as Vec2Node;
    const text = words.write('ferma', p, 0.15).mul(isFace);
    const hem = lume.line(slab(p, STOP.w, STOP.h, 0.03).add(0.024) as unknown as FloatNode, 0.004).mul(isFace);
    const body = mix(col('#FFC4A4'), col(AMBER), smoothstep(0, 0.85, y));
    const lit = mix(body, vec3(1), hover.mul(0.35)).mul(ink(max(text, hem.mul(0.35)) as unknown as FloatNode));
    face.colorNode = vec4(lit.mul(mix(0.86, 1, lume.level)), 1);
  }
  const blade = new THREE.Group();
  const plate = box(STOP.w, STOP.h, 0.07, 0.022);
  plate.translate(0, STOP.h / 2, 0);
  blade.add(new THREE.Mesh(plate, face));

  const rails = new Pezzo();
  for (const side of [-1, 1]) {
    rails.add(box(0.05, 0.5, 0.13, 0.015), '#2A5F78', [side * (STOP.w / 2 + 0.035), 0.06, 0]);
    for (const y of [0.22, -0.1]) rails.add(cylinder(0.016, 0.016, 0.02, 14, 0.005), '#C5D8DF', [side * (STOP.w / 2 + 0.035), y, 0.066], [Math.PI / 2, 0, 0]);
  }
  rails.add(box(STOP.w + 0.12, 0.05, 0.16, 0.015), '#2A5F78', [0, 0.02, -0.12]);
  const railGeometry = rails.build();
  const gate = new THREE.Group();
  gate.position.set(STOP.x, 0, GLASS.z1 + 0.05);
  gate.add(blade, new THREE.Mesh(railGeometry, metal));
  group.add(gate);

  // ---------------------------------------------------------------- scala da zero a cento
  const scaleMaterial = gel(new THREE.MeshBasicNodeMaterial());
  const wide = SLOT.w + 0.4;
  {
    const x = uv().x.sub(0.5).mul(wide).add(SLOT.w / 2).toVar();
    const y = uv().y.oneMinus().mul(SCALE.h).toVar();
    const isOn = smoothstep(-0.02, 0.02, edge.fill.mul(SLOT.w).sub(x)).mul(step(0.001, edge.fill));
    const within = step(-0.006, x).mul(step(x, SLOT.w + 0.006));
    const tick = (gap: number, long: number, half: number): FloatNode => lume.comb(x as unknown as FloatNode, gap, half).mul(step(y, long)) as unknown as FloatNode;
    const ten = SLOT.w / 10;
    const nth = floor(x.div(ten).add(0.5)).toVar();
    // Il numero sta centrato sotto la sua tacca, qualunque sia il numero di cifre.
    const digits = step(0.5, nth).add(step(9.5, nth)).add(1);
    const from = fract(x.div(ten).add(0.5)).sub(0.5).mul(ten).add(digits.mul(0.0163));
    const label = words.number(nth.mul(10) as unknown as FloatNode, vec2(from, y.sub(0.105)) as unknown as Vec2Node, 0.059);
    const marks = max(max(tick(ten / 10, 0.035, 0.0013), tick(ten, 0.075, 0.0022)).mul(within), label.mul(step(-0.1, x)).mul(step(x, SLOT.w + 0.09)));
    // Incisa nel metallo scuro: qui la gelatina schiarisce, e dove la luce è passata si accende.
    const bright = mix(vec3(5), col(MINT).mul(22), isOn);
    scaleMaterial.colorNode = vec4(mix(vec3(1), bright, marks.mul(edge.on)) as unknown as Vec3Node, 1);
  }
  const scalePlane = new THREE.PlaneGeometry(wide, SCALE.h);
  const scale = new THREE.Mesh(scalePlane, scaleMaterial);
  scale.position.set(SLOT.x, SCALE.y, GLASS.z1 + 0.002);
  scale.renderOrder = 61;
  group.add(scale);
  trash.push(face, plate, railGeometry, scaleMaterial, scalePlane);

  const drop = new Spring({ stiffness: 520, damping: 22 });
  let state: Stato = 'spenta';
  let fill = 0;
  let tail = 0;
  let since = 0;
  let isPointed = false;
  let isHere = false;

  const press = (): void => {
    since = 0;
    if (state === 'corre') {
      state = 'ferma';
      emit({ type: 'sfx', id: 'press_stamp', gain: 0.55, rate: 1.35 });
      emit({ type: 'tap', strength: 0.6 });
      return;
    }
    if (state === 'ferma') emit({ type: 'sfx', id: 'dial_click', gain: 0.6, rate: 0.9 });
    state = 'corre';
    fill = tail = 0;
  };

  return {
    group,
    get fill() {
      return state === 'ferma' ? 0 : fill;
    },
    /** Falso quando c'è da ricominciare. */
    get isRunning() {
      return state === 'corre';
    },
    /** Il tasto della scheda e la ghigliottina fanno la stessa cosa. */
    press,
    thing: {
      id: 'ferma',
      get label() {
        return state === 'corre' ? 'Ferma il salvataggio' : 'Ricomincia da capo';
      },
      isUpright: true,
      hit(at) {
        if (!isHere) return false;
        at.upright(GLASS.z1 + 0.08);
        const isOver = Math.abs(at.x - STOP.x) < STOP.w / 2 + 0.1 && Math.abs(at.y - 0.13) < 0.3;
        at.at(0);
        return isOver;
      },
      grab: press,
      point(isOver) {
        isPointed = isOver;
      },
    } satisfies Cosa,
    update(dt: number, amount: number, isCalm: boolean) {
      isHere = amount > 0.6;
      if (isHere && state === 'spenta') press();
      // Si spegne solo uscendo dalla sezione: «Ricomincia» si preme anche con la camera già altrove.
      if (amount < 0.02 && edge.on.value >= 0.02) {
        state = 'spenta';
        fill = tail = 0;
      }
      since += dt;
      if (state === 'corre') {
        // Non è una barra liscia: arriva a pezzi, come i dati.
        const pace = 0.65 + 0.7 * Math.max(0, Math.sin(since * 1.9) * Math.sin(since * 0.73 + 1));
        fill = isCalm ? 0.62 : Math.min(1, fill + (dt / RUN) * pace * 1.25);
        if (fill >= 1) {
          state = 'fatta';
          emit({ type: 'sfx', id: 'glass_clink', gain: 0.5, rate: 1.2 });
        }
      } else if (state === 'ferma' && since > HOLD && fill > 0) {
        tail = isCalm ? fill : tail + dt * 1.6;
        if (tail >= fill) fill = tail = 0;
      }
      drop.target = state === 'ferma' ? 1 : 0;
      const down = isCalm ? drop.target : clamp(drop.step(dt), -0.1, 1.05);
      blade.position.y = 0.03 - down * 0.21;
      hover.value += ((isPointed ? 1 : 0) - hover.value) * Math.min(1, dt * 14);
      edge.on.value = amount;
      edge.fill.value = fill;
      edge.tail.value = tail;
      edge.halted.value += ((state === 'ferma' ? 1 : 0) - edge.halted.value) * Math.min(1, dt * 12);
    },
    reset() {
      state = 'spenta';
      fill = tail = since = 0;
      drop.snap(0);
      edge.halted.value = 0;
    },
    dispose() {
      for (const thing of trash) thing.dispose();
    },
  };
}
