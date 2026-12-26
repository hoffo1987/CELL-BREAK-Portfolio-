import {
  abs, cameraPosition, clamp, exp, float, Fn, fract, max, min, mix, mx_noise_float, normalize, positionLocal, sin, smoothstep,
  step, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { box, cylinder } from '../../engine/artifacts/kit';
import type { Model } from '../../engine/models';
import type { Vec2Node, Vec3Node } from '../../engine/worlds/types';
import { type CutName, CUTS, type Ink, paintFerry, paintTower } from './cutouts';
import { linear } from './film';
import { at, UNIT } from './hall';
import { AMBER, CREAM } from './prints';
import { Bench, BRASS, CAST, type Finish, HIDE, INK, WALNUT } from './workshop';

/**
 * La porta degli studi, accanto al telo: imbottita, con la spia sopra. Dietro c'è il corridoio della casa, otto porte e otto lampade.
 * Il corridoio non è costruito: un rettangolo calcola che cosa si vedrebbe guardando dentro. Misure in metri, origine a terra sulla soglia.
 */

/** Luce della porta: larghezza e altezza. */
const GAP = { w: 1.04, h: 2.16 };
/** Il corridoio: mezza larghezza, altezza, profondità, e ogni quanto c'è una porta. */
const HALL = { w: 0.92, h: 2.42, d: 10.4, step: 2.35, first: 1.75 };
/** Quanto si apre da sola, e quanto dopo aver bussato. A novanta gradi, da dove sta la camera, il battente sarebbe di taglio: una riga nera. */
const AJAR = 1.8;
const WIDE = 2.15;
/** I tre colpi di nocche, in secondi: due vicini e uno staccato. */
const KNOCKS = [0.02, 0.17, 0.42] as const;

export class StudioDoor {
  readonly group = new THREE.Group();
  /** Dove sta la lampada, per la luce rossa che proietta. */
  readonly lamp = new THREE.Object3D();
  /** Vano e battente, per la mano. */
  readonly box = new THREE.Box3();
  private readonly hinge = new THREE.Group();
  private readonly spill: THREE.Mesh;
  private readonly origin = uniform(new THREE.Vector3());
  private readonly time = uniform(0);
  private readonly open = uniform(0);
  /** 0-1: la spia sopra la porta. */
  readonly red = uniform(0);
  private readonly trash: { dispose(): void }[] = [];
  private angle = 0;
  private speed = 0;
  private goal = 0;
  /** Un colpo di nocche fa tremare il battente. */
  private rattle = 0;
  /** Secondi da quando si è bussato: tra -1 e 0 si sta per farlo, -1 = nessuno bussa. */
  private knocked = -1;
  /** Si bussa appena la porta si è richiusa. */
  private isAwaited = false;

  constructor(
    model: Model,
    material: THREE.Material,
    private readonly say: (sound: 'knock' | 'latch' | 'shut') => void,
  ) {
    const keep = <T extends { dispose(): void }>(thing: T): T => {
      this.trash.push(thing);
      return thing;
    };
    const { group, hinge } = this;
    group.position.set(...at(41.62 - 16.18, 8.5, -7.88));
    group.scale.setScalar(UNIT);
    const place = (geometry: THREE.BufferGeometry, paint: THREE.Material, parent: THREE.Object3D = group): THREE.Mesh => {
      const mesh = new THREE.Mesh(keep(geometry), paint);
      parent.add(mesh);
      return mesh;
    };

    // ---------------------------------------------------------------- cornice, zoccoli, gradino, bacheca
    const { w, h } = GAP;
    const frame = new Bench();
    for (const side of [-1, 1]) {
      frame.add(box(0.15, h + 0.22, 0.3, 0.018), WALNUT, { at: [side * (w / 2 + 0.075), (h + 0.22) / 2, 0.15] });
      frame.add(box(0.045, h + 0.02, 0.05, 0.01), BRASS, { at: [side * (w / 2 + 0.012), h / 2, 0.29] });
      // Lo zoccolo prosegue ai lati, fino alla parete da una parte e al bordo del telo dall'altra.
      const run = side < 0 ? 1.12 : 1.96;
      const middle = side * (w / 2 + 0.15 + run / 2);
      frame.add(box(run, 0.3, 0.06, 0.012), WALNUT, { at: [middle, 0.15, 0.03] });
      frame.add(box(run, 0.05, 0.05, 0.012), WALNUT, { at: [middle, 1.02, 0.025] });
      for (let x = w / 2 + 0.42; x < w / 2 + 0.1 + run; x += 0.62) frame.add(box(0.03, 0.68, 0.035, 0.008), WALNUT, { at: [side * x, 0.66, 0.02] });
    }
    frame.add(box(w + 0.46, 0.17, 0.34, 0.02), WALNUT, { at: [0, h + 0.17, 0.16] });
    frame.add(box(w + 0.52, 0.035, 0.38, 0.01), BRASS, { at: [0, h + 0.268, 0.17] });
    frame.add(box(w + 0.5, 0.05, 0.62, 0.014), CAST, { at: [0, 0.025, 0.31] });
    // Applique a guscio, di fianco: è da lì che viene la luce calda.
    for (const x of [-1.14, 1.14]) {
      frame.add(cylinder(0.055, 0.07, 0.035, 24, 0.008), BRASS, { at: [x, 1.86, 0.03], turn: [Math.PI / 2, 0, 0] });
      frame.add(cylinder(0.018, 0.018, 0.12, 12, 0.003), BRASS, { at: [x, 1.86, 0.09], turn: [Math.PI / 2, 0, 0] });
      frame.add(cylinder(0.092, 0.046, 0.15, 28, 0.006), BRASS, { at: [x, 1.9, 0.16] });
    }
    // Bacheca con la locandina.
    frame.add(box(0.94, 1.32, 0.07, 0.014), CAST, { at: [2.06, 1.72, 0.035] });
    frame.add(box(0.98, 0.03, 0.1, 0.01), BRASS, { at: [2.06, 2.39, 0.05] });
    place(frame.build(), material);
    const glow = keep(new THREE.MeshBasicNodeMaterial());
    glow.colorNode = vec4(2.4, 1.35, 0.62, 1);
    const cups = new Bench();
    for (const x of [-1.14, 1.14]) cups.add(new THREE.CylinderGeometry(0.084, 0.084, 0.004, 24), INK, { at: [x, 1.974, 0.16] });
    cups.add(box(0.9, 0.018, 0.02, 0.004), INK, { at: [2.06, 2.36, 0.082] });
    place(cups.build(), glow);
    const print = keep(paintPoster());
    const poster = keep(new THREE.MeshStandardNodeMaterial({ map: print, roughness: 0.6, emissiveMap: print, emissive: '#FFD9A8', emissiveIntensity: 0.5 }));
    place(new THREE.PlaneGeometry(0.84, 1.2), poster).position.set(2.06, 1.72, 0.073);

    // ---------------------------------------------------------------- battente imbottito
    // I cardini stanno verso il telo: chi arriva dal corridoio di lato vede subito dentro. E stanno a filo della cornice, se no aprendosi ci entra.
    hinge.position.set(w / 2 - 0.012, 0.055, 0.29);
    group.add(hinge);
    const leaf = new Bench();
    const lw = w - 0.03;
    const lh = h - 0.07;
    leaf.add(box(lw, lh, 0.05, 0.012), CAST, { at: [-lw / 2, lh / 2, 0] });
    for (const face of [1, -1]) {
      for (let row = 0; row < 6; row++) {
        for (let col = 0; col < 3; col++) {
          const x = -0.06 - (col + 0.5) * ((lw - 0.12) / 3);
          const y = 0.34 + (row + 0.5) * 0.283;
          leaf.add(box((lw - 0.12) / 3 - 0.004, 0.279, 0.062, 0.03), HIDE, { at: [x, y, face * 0.034] });
          if (row > 0 && col > 0) leaf.add(new THREE.SphereGeometry(0.014, 10, 8), BRASS, { at: [-0.06 - col * ((lw - 0.12) / 3), 0.34 + row * 0.283, face * 0.052] });
        }
      }
      leaf.add(box(lw - 0.1, 0.24, 0.012, 0.004), BRASS, { at: [-lw / 2, 0.19, face * 0.03] });
      // Maniglione.
      leaf.add(cylinder(0.014, 0.014, 0.46, 14, 0.004), BRASS, { at: [0.105 - lw, 1.08, face * 0.12] });
      for (const y of [0.9, 1.26]) leaf.add(cylinder(0.011, 0.011, 0.09, 10, 0.002), BRASS, { at: [0.105 - lw, y, face * 0.075], turn: [Math.PI / 2, 0, 0] });
    }
    for (const y of [0.3, 1.05, 1.8]) leaf.add(cylinder(0.017, 0.017, 0.12, 12, 0.003), BRASS, { at: [0, y, 0.028] });
    place(leaf.build(), material, hinge);

    // ---------------------------------------------------------------- spia sopra la porta, la stessa della postazione
    const SPIA: Readonly<Record<string, Finish>> = { TargaSpia: BRASS, Ottone: BRASS, Ghisa: CAST, Grafite: INK, Gomma: INK, Cromo: BRASS };
    const parts = model.get('spia');
    if (!parts) throw new Error('postazione.glb: manca il pezzo "spia"');
    const sign = new THREE.Group();
    sign.position.set(0, h + 0.44, 0.17);
    sign.scale.setScalar(1.5);
    group.add(sign);
    const shell = new Bench();
    const letters = new Bench();
    const glass = new Bench();
    for (const [name, geometry] of parts) (name === 'InOnda' ? glass : name === 'OpalinaSpia' ? letters : shell).add(geometry.clone(), SPIA[name] ?? CAST);
    place(shell.build(), material, sign);
    const lens = keep(new THREE.MeshStandardNodeMaterial({ color: '#3A120C', roughness: 0.25 }));
    lens.emissiveNode = linear('#FF2A14').mul(this.red).mul(2.6) as unknown as Vec3Node;
    place(glass.build(), lens, sign);
    const lit = keep(new THREE.MeshStandardNodeMaterial({ color: '#8A7C6A', roughness: 0.5 }));
    lit.emissiveNode = linear('#FFE6C4').mul(this.red).mul(2.2) as unknown as Vec3Node;
    place(letters.build(), lit, sign);
    this.lamp.position.set(0, h + 0.4, 0.62);
    group.add(this.lamp);

    // ---------------------------------------------------------------- il corridoio, e la luce che ne esce
    const inside = keep(new THREE.MeshBasicNodeMaterial());
    inside.colorNode = vec4(this.corridor().mul(smoothstep(0, 0.1, this.open)), 1);
    place(new THREE.PlaneGeometry(w, h), inside).position.set(0, h / 2, 0.012);
    const wash = keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    const q = uv();
    // Un trapezio che si allarga: più la porta è aperta, più il bordo di destra si sposta.
    const spread = mix(0.2, 0.46, q.y.oneMinus());
    const edge = smoothstep(spread, spread.sub(0.07).sub(q.y.oneMinus().mul(0.12)), abs(q.x.sub(0.5).add(this.open.oneMinus().mul(0.16))));
    const reds = this.red.mul(0.12);
    wash.colorNode = vec4(mix(linear('#FFB26A'), linear('#FF4A2A'), reds).mul(edge).mul(smoothstep(0, 1, q.y).pow(1.4)).mul(this.open).mul(0.2), 1);
    this.spill = place(new THREE.PlaneGeometry(3.6, 3.4), wash);
    this.spill.rotation.x = -Math.PI / 2;
    this.spill.position.set(0, 0.012, 1.95);
  }

  /** Che cosa si vede guardando dentro da qualunque punto: pareti, otto porte, lampade, luci tonde a soffitto. */
  private corridor(): Vec3Node {
    const { origin, time } = this;
    const picture = Fn(() => {
      const eye = cameraPosition.sub(origin).div(UNIT);
      const from = vec3(positionLocal.x, positionLocal.y.add(GAP.h / 2), 0).toVar();
      const ray = normalize(from.sub(eye)).toVar();
      const tx = mix(float(-HALL.w).sub(from.x), float(HALL.w).sub(from.x), step(0, ray.x)).div(ray.x.add(0.00001));
      const ty = mix(from.y.negate(), float(HALL.h).sub(from.y), step(0, ray.y)).div(ray.y.add(0.00001));
      const tz = float(-HALL.d).div(ray.z.sub(0.00001));
      const t = min(tx, min(ty, tz)).toVar();
      const p = from.add(ray.mul(t)).toVar();
      const depth = p.z.negate().toVar();
      const isSide = step(tx, t.add(0.0001));
      const isEnd = step(tz, t.add(0.0001)).mul(isSide.oneMinus());
      const isFlat = isSide.oneMinus().mul(isEnd.oneMinus());
      const isCeiling = isFlat.mul(step(HALL.h / 2, p.y));

      // Ogni porta ha la sua lampada: chi registra la tiene rossa, e ogni tanto qualcuno finisce.
      const bay = clamp(depth.sub(HALL.first - HALL.step / 2).div(HALL.step).floor(), 0, 3);
      const local = depth.sub(bay.mul(HALL.step).add(HALL.first));
      const side = step(0, p.x);
      const seed = fract(sin(bay.mul(12.9).add(side.mul(47.3)).add(3.1)).mul(431.7));
      const busy = smoothstep(-0.12, 0.12, sin(time.mul(seed.mul(0.16).add(0.1)).add(seed.mul(40))).add(0.18));

      const grain = mx_noise_float(p.mul(9)).mul(0.1).add(1);
      const felt = linear('#54686A').mul(grain);
      const panel = smoothstep(0.012, 0.02, abs(fract(depth.div(HALL.step / 4)).sub(0.5)).sub(0.5).abs());
      const wall = mix(linear('#6B4A31'), felt, step(0.34, p.y)).mul(panel.mul(0.35).add(0.65)).toVar();
      const inDoor = step(abs(local), 0.46).mul(step(p.y, 2.02));
      const inFrame = step(abs(local), 0.55).mul(step(p.y, 2.11)).mul(inDoor.oneMinus());
      wall.assign(mix(wall, linear('#5A3A24'), inFrame));
      const quilt = abs(fract(local.mul(3.26).add(0.5)).sub(0.5)).min(abs(fract(p.y.mul(3)).sub(0.5)));
      wall.assign(mix(wall, linear('#23585C').mul(smoothstep(0, 0.12, quilt).mul(0.5).add(0.55)), inDoor));
      wall.addAssign(linear('#FFB765').mul(step(p.y, 0.035)).mul(step(abs(local), 0.45)).mul(busy).mul(3));

      const lampY = p.y.sub(2.22);
      const box2 = max(abs(local).sub(0.17), abs(lampY).sub(0.055));
      const lamp = step(box2, 0);
      const halo = exp(max(box2, 0).negate().mul(7));

      const carpet = linear('#5B3A2A').mul(mx_noise_float(vec2(p.x.mul(60), depth.mul(60))).mul(0.12).add(0.95));
      const runner = mix(carpet, linear('#7C2F1E'), step(abs(p.x), 0.56));
      const color = mix(mix(runner, linear('#6E6555'), isCeiling), wall, isSide).toVar();
      // In fondo, la porta della sala ristoro con l'oblò acceso.
      const round = (p.xy as unknown as Vec2Node).sub(vec2(0, 1.5)).length();
      const far = mix(linear('#4B3324'), linear('#7A5232'), step(abs(p.x), 0.5).mul(step(p.y, 2.05)));
      const end = mix(far, linear('#FFC98A').mul(2.2), smoothstep(0.17, 0.16, round));
      color.assign(mix(color, end, isEnd));

      // Luce: faretti tondi a soffitto in mezzo a ogni campata, che lasciano una pozza a terra.
      const pool = abs(fract(depth.sub(HALL.first).div(HALL.step)).sub(0.5));
      const near = exp(pool.mul(pool).negate().mul(9));
      const lift = mix(0.5, 1, near).mul(mix(0.75, 1.1, smoothstep(0, HALL.h, p.y)));
      color.mulAssign(lift.mul(linear('#FFC78E')).mul(mix(1.25, 0.5, smoothstep(0, HALL.d, depth))));
      const spot = vec2(p.x, pool.mul(HALL.step)).length();
      color.addAssign(linear('#FFE0B0').mul(isCeiling).mul(smoothstep(0.1, 0.085, spot).mul(2.6).add(exp(spot.negate().mul(8)).mul(0.5))));
      // Rosso delle lampade: sul muro attorno, sul pavimento, sul muro di fronte.
      color.addAssign(linear('#FF2A14').mul(isSide).mul(busy).mul(lamp.mul(2.6).add(halo.mul(0.55))));
      color.assign(mix(color, linear('#2A1512'), isSide.mul(lamp).mul(busy.oneMinus()).mul(0.85)));
      const spill = exp(local.mul(local).negate().mul(5)).mul(smoothstep(0.1, 0.9, abs(p.x)));
      color.addAssign(linear('#FF3A20').mul(isFlat).mul(isCeiling.oneMinus()).mul(busy).mul(spill).mul(0.24));
      return color;
    });
    return picture() as unknown as Vec3Node;
  }

  /** Qualcuno passa la mano sulla porta: che cosa succede a toccarla. */
  get label(): string {
    return this.goal > 0.5 ? 'Chiudi la porta' : 'Bussa';
  }

  /** Bussa se è chiusa, la richiude se è aperta. */
  touch(isCalm: boolean): void {
    this.isAwaited = false;
    if (this.goal > 0.5) {
      this.goal = 0;
      this.knocked = -1;
    } else if (isCalm) this.goal = this.angle = WIDE;
    else this.rap();
  }

  /** Racconta che cosa si fa davanti a una porta chiusa: la chiude, se è aperta, e bussa. Da fermi la storia va a stacchi. */
  knock(): void {
    this.goal = 0;
    this.rap();
  }

  /** I colpi vanno su un battente chiuso: se si sta ancora chiudendo, aspettano. */
  private rap(): void {
    if (this.angle > 0.02) this.isAwaited = true;
    else if (this.knocked < 0) this.knocked = 0;
  }

  /** Si apre da sola: quanto basta a vedere il corridoio, oppure tutta. */
  greet(isWide = false): void {
    if (this.knocked !== -1) return;
    this.isAwaited = false;
    if (this.goal < 0.5) this.say('latch');
    this.goal = isWide ? WIDE : Math.max(this.goal, AJAR);
  }

  reset(): void {
    this.angle = this.speed = this.goal = this.rattle = 0;
    this.knocked = -1;
    this.isAwaited = false;
    this.red.value = 0;
  }

  /** `red`: quanto deve essere accesa la spia, 1 = normale. */
  update(dt: number, time: number, red: number, isCalm: boolean): void {
    if (this.knocked > -1) {
      const before = this.knocked;
      this.knocked += dt;
      for (const beat of KNOCKS) {
        if (before < beat && this.knocked >= beat) {
          this.rattle = isCalm ? 0 : 1;
          this.say('knock');
        }
      }
      if (this.knocked > 1.05) {
        this.knocked = -1;
        this.goal = WIDE;
        this.say('latch');
      }
    }
    const wasShut = this.angle < 0.02;
    // Battente pesante, con la chiusura frenata: parte piano e non rimbalza.
    this.speed += ((this.goal - this.angle) * 13 - this.speed * 6.2) * dt;
    this.angle = Math.max(0, this.angle + this.speed * dt);
    if (isCalm) this.angle = this.goal;
    if (!wasShut && this.angle < 0.02 && this.goal === 0) {
      this.say('shut');
      this.speed = 0;
      if (this.isAwaited) this.knocked = -0.35;
      this.isAwaited = false;
    }
    this.rattle *= Math.exp(-dt * 16);
    this.hinge.rotation.y = this.angle + Math.sin(time * 95) * this.rattle * 0.006;
    this.open.value = Math.min(1, this.angle / WIDE);
    this.spill.visible = this.open.value > 0.01;
    this.red.value += (red - this.red.value) * (isCalm ? 1 : Math.min(1, dt * 10));
    if (!isCalm) this.time.value = time;
    const { x, y, z } = this.group.getWorldPosition(this.origin.value);
    this.box.min.set(x - (GAP.w / 2 + 0.1) * UNIT, y, z);
    this.box.max.set(x + (GAP.w / 2 + 0.55) * UNIT, y + (GAP.h + 0.6) * UNIT, z + UNIT);
  }

  dispose(): void {
    for (const thing of this.trash) thing.dispose();
  }
}

/** La locandina del film che gira in sala, con le stesse sagome. */
function paintPoster(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 800;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 560);
  for (const [stop, color] of [[0, '#143C49'], [0.42, '#7C6A5A'], [0.74, '#E59A4C'], [1, '#F8CF8C']] as const) sky.addColorStop(stop, color);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 560, 560);
  ctx.fillStyle = '#FFE7B8';
  ctx.beginPath();
  ctx.arc(196, 470, 92, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#123038';
  ctx.fillRect(0, 556, 560, 244);
  const ink: Ink = (shade, light = 0) => (light > 0.5 ? '#FFD995' : `rgb(${14 + shade * 90} ${28 + shade * 80} ${34 + shade * 70})`);
  const lay = (draw: (ctx: CanvasRenderingContext2D, paint: Ink) => void, name: CutName, x: number, y: number, width: number): void => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width / CUTS[name][2], width / CUTS[name][2]);
    draw(ctx, ink);
    ctx.restore();
  };
  lay(paintTower, 'tower', 400, 336, 150);
  // La nave esce dal bordo: su una locandina il soggetto è più grande della carta.
  lay(paintFerry, 'ferry', -330, 262, 860);
  for (let i = 0; i < 46; i++) {
    const y = 566 + i * 3.4;
    const spread = 34 + i * 3.1;
    ctx.fillStyle = `rgb(243 176 104 / ${0.75 - i * 0.014})`;
    ctx.fillRect(196 - spread * (0.35 + ((i * 37) % 11) / 17), y, spread * (0.8 + ((i * 53) % 7) / 9), 1.8);
  }
  ctx.fillStyle = CREAM;
  ctx.textAlign = 'center';
  ctx.font = '600 104px "Barlow Semi Condensed", "Bahnschrift", sans-serif';
  ctx.fillText('IL TRAGHETTO', 280, 738, 508);
  ctx.fillStyle = AMBER;
  ctx.fillRect(40, 762, 480, 5);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
