import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  dot,
  float,
  floor,
  Fn,
  fract,
  hash,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  mrt,
  normalize,
  normalLocal,
  normalView,
  positionLocal,
  positionPrevious,
  positionView,
  screenCoordinate,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import { LiveCanvas } from '../../engine/liveTextures';
import { slotInputs, slotValue, squareUv, type WorldPalette } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, World, WorldContext, WorldFactory } from '../../engine/worlds/types';
import { packMotion, readMotion, ScreenUpscaler, texelAt } from './accumulate';
import { JITTER, MAX_PHASES, MODES, OUTPUT } from './diorama';
import type { Upscaler } from './upscaler';

/**
 * FSR 4, "Solo dati": nero assoluto, e al posto dei materiali i dati che il gioco consegna.
 * I solidi si vedono come in un buffer di profondità, le lastre diventano i loro pixel. Tutto lo schermo passa da `ScreenUpscaler`:
 * muovi e restano quadretti e falsi colori, ti fermi e l'immagine si ricompone fase dopo fase.
 * È una dimostrazione del principio, non FSR 4 nel browser.
 */

const PALETTE: WorldPalette = {
  body: '#8A8A8A',
  chalk: '#FFFFFF',
  accent: '#3D6BFF',
  secondary: '#E3000F',
  steel: '#F2F2F2',
  gunmetal: '#B4B4B4',
  rubber: '#0B0B0B',
  copper: '#B4B4B4',
  tint1: '#B900FF',
  tint2: '#02FE87',
  tint3: '#8FA84A',
  glow: '#FFFFFF',
  signal: '#FF2A1C',
  glass: '#9A9A9A',
  cream: '#D8D8D8',
  board: '#8A8A8A',
};

/** Falsi colori dei vettori, dalla cattura diagnostica della 0.38: rosso e viola, verde e magenta per i versi opposti. */
const FALSE = { left: '#E3000F', right: '#02FE87', up: '#B900FF', down: '#4A2BFF' } as const;

const W = 1.9;
const H = (W * 9) / 16;
/** Quanto sporgono i pixel della profondità. */
const RELIEF = 0.62;
/** Secondi per un ciclo intero di fasi, secondo la modalità. */
const CYCLE = [0.7, 1.15, 1.45, 1.8, 2.6] as const;
const JITTER_GRID = { columns: 4, rows: 3 };
/** Quanti punti di jitter al secondo mostra la lastra: piano, perché si vedano saltare. */
const HOPS = 5;
const ARROWS = { columns: 16, rows: 9 };

const PLATES = ['uscita', 'jitter', 'movimento', 'profondita', 'colore'] as const;
type PlateId = (typeof PLATES)[number];
const MONO = '"Departure Mono", monospace';

const Vec = (hex: string): Vec3Node => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b) as unknown as Vec3Node;
};

/** Colore di una direzione: quattro tinte ai quattro versi, sfumate in mezzo. */
const falseColor = (v: Vec2Node): Vec3Node => {
  const d = normalize(v.add(vec2(1e-5, 0)));
  const along = (x: number, y: number): FloatNode => max(dot(d, vec2(x, y)), 0).pow(2) as unknown as FloatNode;
  return Vec(FALSE.left)
    .mul(along(-1, 0))
    .add(Vec(FALSE.right).mul(along(1, 0)))
    .add(Vec(FALSE.up).mul(along(0, -1)))
    .add(Vec(FALSE.down).mul(along(0, 1))) as unknown as Vec3Node;
};

export function loadScene(): Promise<WorldFactory> {
  return Promise.resolve(createWorld);
}

function createWorld({ rig, renderer, camera, reducedMotion, signal }: WorldContext): World {
  const sim = rig.root.userData.upscaler as Upscaler;
  const environment = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const moving = mrt({ partId: packMotion(velocity as unknown as Vec2Node) });
  /** Per ciò che cambia disegno restando al suo posto: i dati sulle lastre e le loro righe. */
  const changing = mrt({ partId: packMotion(velocity as unknown as Vec2Node, true) });
  const plate = (id: string): THREE.Object3D => rig.root.getObjectByName(`lastra-${id}`)!;

  /** I tre fotogrammi piccoli come li consegna `Upscaler`, un texel per pixel. */
  const dataMap = (): THREE.DataTexture => {
    const map = keep(new THREE.DataTexture(new Uint8ClampedArray(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType));
    map.colorSpace = THREE.SRGBColorSpace;
    return map;
  };
  const maps = { color: dataMap(), depth: dataMap(), motion: dataMap() };
  const MAPS = ['color', 'depth', 'motion'] as const;
  const loadMaps = (): void => {
    for (const name of MAPS) {
      const map = maps[name];
      if (map.image.width !== sim.w || map.image.height !== sim.h) {
        map.dispose();
        map.image = { data: sim[name].subarray(0, sim.w * sim.h * 4), width: sim.w, height: sim.h };
      }
      map.needsUpdate = true;
    }
  };
  loadMaps();

  /** Pixel per lato del fotogramma piccolo, e quanto i pezzi sono aperti. */
  const grid = uniform(new THREE.Vector2(sim.w, sim.h));
  const open = uniform(0);
  const phases = uniform(sim.phases);
  const done = uniform(sim.phases);
  const now = uniform(0);

  /** Un oggetto disegnato nel piano di una lastra: la posa si copia al momento di disegnare, così non resta indietro. */
  const attach = <T extends THREE.Mesh>(mesh: T, id: string): T => {
    const host = plate(id);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.onBeforeRender = () => mesh.matrixWorld.copy(host.matrixWorld);
    environment.add(mesh);
    return mesh;
  };

  // ---------------------------------------------------------------- pixel delle lastre
  const index = float(instanceIndex);
  const column = index.mod(grid.x);
  const row = floor(index.div(grid.x));
  const cellUv = vec2(column.add(0.5).div(grid.x), row.add(0.5).div(grid.y)) as unknown as Vec2Node;
  const cellSize = vec2(W, H).div(grid);
  const cellAt = cellUv.sub(0.5).mul(vec2(W, -H));
  /** Aprendo l'oggetto i pixel si staccano dalla lastra, ognuno del suo passo. */
  const drift = hash(index.add(17)).mul(open).mul(0.34);

  const pixels = (id: string, map: THREE.Texture, geometry: THREE.BufferGeometry, build: (texel: Vec3Node) => { size: FloatNode; depth: FloatNode; color: Vec3Node }): THREE.Mesh => {
    const material = keep(new THREE.MeshBasicNodeMaterial());
    const texel = texture(map, cellUv, int(0)).rgb as unknown as Vec3Node;
    const { size, depth, color } = build(texel);
    material.positionNode = Fn(() => {
      const p = vec3(positionLocal.xy.mul(cellSize).mul(size).add(cellAt), positionLocal.z.mul(depth).add(0.012).add(drift)).toVar();
      // La stessa posizione vale anche per il fotogramma prima: a muoversi è la lastra, non il pixel.
      positionPrevious.assign(p);
      return p;
    })() as unknown as Vec3Node;
    material.colorNode = vec4(varying(color), 1);
    material.mrtNode = changing;
    const mesh = attach(new THREE.Mesh(keep(geometry), material), id);
    mesh.count = sim.w * sim.h;
    return mesh;
  };

  const isThere = (texel: Vec3Node): FloatNode => step(0.0012, max(texel.r, max(texel.g, texel.b))) as unknown as FloatNode;
  const tile = new THREE.PlaneGeometry(1, 1);
  const post = new THREE.BoxGeometry(1, 1, 1);
  post.translate(0, 0, 0.5);
  const tiles = [
    pixels('colore', maps.color, tile, (texel) => ({ size: mix(0.9, 0.72, open) as unknown as FloatNode, depth: float(1) as unknown as FloatNode, color: texel })),
    pixels('profondita', maps.depth, post, (texel) => {
      const top = smoothstep(0.5, 1, normalLocal.z);
      const tall = texel.r.sqrt().mul(RELIEF);
      const tone = texel.pow(0.72).mul(1.1);
      // Le fiancate sono più scure verso il fondo: così il rilievo si legge anche senza luci.
      const side = mix(float(0.12), float(0.6), positionLocal.z).mul(abs(normalLocal.x).mul(0.5).add(0.6));
      return { size: isThere(texel).mul(0.92) as unknown as FloatNode, depth: tall as unknown as FloatNode, color: tone.mul(mix(side, 1, top)) as unknown as Vec3Node };
    }),
    pixels('movimento', maps.motion, tile, (texel) => ({ size: isThere(texel).mul(0.86) as unknown as FloatNode, depth: float(1) as unknown as FloatNode, color: texel })),
  ];

  // ---------------------------------------------------------------- frecce
  const arrowShape = new THREE.Shape([[-0.5, -0.045], [0.12, -0.045], [0.12, -0.2], [0.5, 0], [0.12, 0.2], [0.12, 0.045], [-0.5, 0.045]].map(([x, y]) => new THREE.Vector2(x, y)));
  const arrowGeometry = keep(new THREE.InstancedBufferGeometry().copy(new THREE.ShapeGeometry(arrowShape) as unknown as THREE.InstancedBufferGeometry));
  arrowGeometry.instanceCount = ARROWS.columns * ARROWS.rows;
  /** Per ogni freccia: centro sulla lastra, poi verso e lunghezza. */
  const arrowData = new THREE.InstancedBufferAttribute(new Float32Array(arrowGeometry.instanceCount * 4), 4);
  arrowData.setUsage(THREE.DynamicDrawUsage);
  arrowGeometry.setAttribute('aArrow', arrowData);
  const arrowMaterial = keep(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
  const arrow = attribute<'vec4'>('aArrow', 'vec4');
  arrowMaterial.positionNode = Fn(() => {
    const across = vec2(arrow.w.negate(), arrow.z);
    const p = vec3(arrow.xy.add(arrow.zw.mul(positionLocal.x)).add(normalize(across.add(vec2(1e-6, 0))).mul(positionLocal.y).mul(W / ARROWS.columns).mul(0.6).mul(step(1e-4, length(arrow.zw)))), open.mul(0.4).add(0.05)).toVar();
    positionPrevious.assign(p);
    return p;
  })() as unknown as Vec3Node;
  arrowMaterial.colorNode = vec4(1, 1, 1, 1);
  arrowMaterial.mrtNode = changing;
  attach(new THREE.Mesh(arrowGeometry, arrowMaterial), 'movimento');
  const aim = (): void => {
    const step = W / ARROWS.columns;
    for (let r = 0; r < ARROWS.rows; r++) {
      for (let c = 0; c < ARROWS.columns; c++) {
        const u = (c + 0.5) / ARROWS.columns;
        const v = (r + 0.5) / ARROWS.rows;
        const o = (Math.floor(v * sim.h) * sim.w + Math.floor(u * sim.w)) * 2;
        const vx = sim.vectors[o]!;
        const vy = -sim.vectors[o + 1]!;
        const speed = Math.hypot(vx, vy);
        const long = speed < 1e-4 ? 0 : (step * Math.min(0.86, 0.34 + (speed / sim.fullScale) * 0.5)) / speed;
        arrowData.setXYZW(r * ARROWS.columns + c, (u - 0.5) * W, (0.5 - v) * H, vx * long, vy * long);
      }
    }
    arrowData.needsUpdate = true;
  };
  aim();

  // ---------------------------------------------------------------- jitter: ogni quadretto è un pixel, ogni punto un posto dove è già stato letto
  const offsets = uniformArray(
    JITTER.slice(0, MAX_PHASES).map(([x, y]) => new THREE.Vector2(x, y)),
    'vec2',
  );
  const cell = W / JITTER_GRID.columns;
  const age = index.mod(MAX_PHASES);
  const slot = floor(index.div(MAX_PHASES));
  const phase = now.add(phases).sub(age).mod(phases);
  const offset = offsets.element(int(phase)) as unknown as Vec2Node;
  const dot2 = vec2(
    slot.mod(JITTER_GRID.columns).add(offset.x).mul(cell).sub(W / 2),
    float(H / 2).sub(floor(slot.div(JITTER_GRID.columns)).add(offset.y).sub(0.18).mul(cell)),
  );
  const isInside = step(abs(dot2.y), H / 2 - 0.02);
  const isCurrent = step(age, 0.5);
  const dotSize = step(age, done.sub(0.5)).mul(mix(mix(0.036, 0.024, smoothstep(30, 60, phases)), 0.085, isCurrent)).mul(isInside);
  const dotMaterial = keep(new THREE.MeshBasicNodeMaterial());
  dotMaterial.positionNode = Fn(() => {
    const p = vec3(positionLocal.xy.mul(dotSize).add(dot2), float(0.02).add(isCurrent.mul(0.05)).add(age.div(phases).mul(open).mul(0.7))).toVar();
    positionPrevious.assign(p);
    return p;
  })() as unknown as Vec3Node;
  dotMaterial.colorNode = vec4(varying(mix(Vec(FALSE.right).mul(mix(1, 0.3, age.div(phases))), vec3(1), isCurrent) as unknown as Vec3Node), 1);
  dotMaterial.mrtNode = changing;
  const dots = attach(new THREE.Mesh(keep(new THREE.PlaneGeometry(1, 1)), dotMaterial), 'jitter');
  dots.count = MAX_PHASES * JITTER_GRID.columns * JITTER_GRID.rows;
  const lineMaterial = keep(new THREE.MeshBasicNodeMaterial());
  const lattice = vec2(uv().x.mul(JITTER_GRID.columns), uv().y.oneMinus().mul(H / cell).add(0.18));
  const toLine = min(fract(lattice), fract(lattice).oneMinus());
  lineMaterial.colorNode = vec4(vec3(0.11).mul(step(min(toLine.x, toLine.y), 0.014)), 1);
  lineMaterial.mrtNode = changing;
  attach(new THREE.Mesh(keep(new THREE.PlaneGeometry(W, H).translate(0, 0, 0.004)), lineMaterial), 'jitter');

  // ---------------------------------------------------------------- un pixel seguito attraverso tutte le lastre
  /** Il punto osservato, 0-1 dall'alto a sinistra: lo sceglie il puntatore. */
  const probe = new THREE.Vector2(0.735, 0.31);
  const probeAt = uniform(new THREE.Vector2());
  const probeSize = uniform(new THREE.Vector2());
  const mark = new THREE.Shape([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => new THREE.Vector2(x, y)));
  mark.holes.push(new THREE.Path([[-0.34, -0.34], [-0.34, 0.34], [0.34, 0.34], [0.34, -0.34]].map(([x, y]) => new THREE.Vector2(x, y))));
  const markGeometry = keep(new THREE.ShapeGeometry(mark));
  const heights = PLATES.map((id) => {
    const height = uniform(0.05);
    const material = keep(new THREE.MeshBasicNodeMaterial());
    material.positionNode = Fn(() => {
      const p = vec3(positionLocal.xy.mul(probeSize).add(probeAt), height).toVar();
      positionPrevious.assign(p);
      return p;
    })() as unknown as Vec3Node;
    material.colorNode = vec4(1, 1, 1, 1);
    material.mrtNode = moving;
    attach(new THREE.Mesh(markGeometry, material), id);
    return height;
  });
  const size = new THREE.Vector3();
  const threadMaterial = keep(new THREE.MeshBasicNodeMaterial());
  threadMaterial.colorNode = vec4(1, 1, 1, 1);
  threadMaterial.mrtNode = moving;
  const threadGeometry = keep(new THREE.BoxGeometry(0.009, 0.009, 1));
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const frame = new THREE.Matrix4();
  const UP = new THREE.Vector3(0, 1, 0);
  for (let i = 1; i < PLATES.length; i++) {
    const thread = attach(new THREE.Mesh(threadGeometry, threadMaterial), PLATES[i]!);
    const [near, far] = [plate(PLATES[i - 1]!), plate(PLATES[i]!)];
    thread.onBeforeRender = () => {
      from.set(probeAt.value.x, probeAt.value.y, heights[i - 1]!.value).applyMatrix4(near.matrixWorld);
      to.set(probeAt.value.x, probeAt.value.y, heights[i]!.value).applyMatrix4(far.matrixWorld);
      frame.lookAt(from, to, UP).scale(size.set(1, 1, from.distanceTo(to)));
      thread.matrixWorld.copy(frame).setPosition(from.add(to).multiplyScalar(0.5));
    };
  }

  /** Ogni lastra porta la sua riga: nome, misura e ciò che vale nel punto osservato. */
  const lines = PLATES.map((id) => {
    const canvas = keep(new LiveCanvas(820, 64));
    const material = keep(new THREE.MeshBasicNodeMaterial({ transparent: true }));
    const ink = texture(canvas.texture);
    material.colorNode = vec4(ink.rgb, 1);
    material.maskNode = ink.r.add(ink.g).add(ink.b).greaterThan(0.02) as unknown as typeof material.maskNode;
    material.mrtNode = changing;
    // Aprendo l'oggetto la camera si allontana: le righe crescono dal loro angolo, così si leggono ancora.
    const corner = vec3(-W / 2, H / 2 + 0.075, 0);
    material.positionNode = Fn(() => {
      const p = positionLocal.sub(corner).mul(vec3(vec2(open.mul(0.4).add(1)), 1)).add(corner).toVar();
      positionPrevious.assign(p);
      return p;
    })() as unknown as Vec3Node;
    const height = (W * 64) / 820;
    attach(new THREE.Mesh(keep(new THREE.PlaneGeometry(W, height).translate(0, H / 2 + 0.075 + height / 2, 0.06)), material), id);
    return { id, canvas, last: '' };
  });
  const number = (v: number): string => (v < 0 ? '-' : '+') + Math.abs(v).toFixed(1).replace('.', ',');
  const hexAt = (data: Uint8ClampedArray, o: number): string => `#${[0, 1, 2].map((c) => data[o + c]!.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  const write = (): void => {
    const i = Math.min(sim.h - 1, Math.floor(probe.y * sim.h)) * sim.w + Math.min(sim.w - 1, Math.floor(probe.x * sim.w));
    const o = (Math.min(OUTPUT.h - 1, Math.floor(probe.y * OUTPUT.h)) * OUTPUT.w + Math.min(OUTPUT.w - 1, Math.floor(probe.x * OUTPUT.w))) * 4;
    const small = `${sim.w}x${sim.h}`;
    const texts: Record<PlateId, readonly [string, string]> = {
      colore: [`colore ${small}`, hexAt(sim.color, i * 4)],
      profondita: [`profondità ${small}`, (sim.depth[i * 4]! / 255).toFixed(2).replace('.', ',')],
      movimento: ['movimento', `${number(sim.vectors[i * 2]!)} ${number(sim.vectors[i * 2 + 1]!)} px`],
      jitter: ['jitter', `${sim.phases} fasi`],
      uscita: [`uscita ${OUTPUT.w}x${OUTPUT.h}`, hexAt(sim.output, o)],
    };
    for (const line of lines) {
      const [name, value] = texts[line.id];
      if (line.last === name + value) continue;
      line.last = name + value;
      const { ctx } = line.canvas;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, 820, 64);
      ctx.font = `55px ${MONO}`;
      ctx.textBaseline = 'middle';
      const edge = ctx.measureText(name).width + 28;
      const end = ctx.measureText(value).width + 28;
      ctx.fillStyle = '#20262E';
      ctx.fillRect(0, 0, edge, 64);
      ctx.fillRect(edge + 10, 0, end, 64);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(name, 14, 33);
      ctx.fillStyle = '#02FE87';
      ctx.fillText(value, edge + 24, 33);
      line.canvas.commit();
    }
  };
  write();
  void document.fonts.load(`55px ${MONO}`).then(() => {
    for (const line of lines) line.last = '';
    write();
  });

  // ---------------------------------------------------------------- materia: i solidi si vedono come in un buffer di profondità
  const slots = slotInputs(PALETTE);
  const isData = slotValue({ accent: 1, secondary: 1, tint2: 1, signal: 1, chalk: 1, glass: 1 }, 0);
  /** Distanza dell'oggetto dalla camera: la scala dei grigi la segue, così in verticale non si spegne. */
  const reach = uniform(7);
  const near = positionView.z.add(reach).add(3.2).div(6).clamp(0.05, 1).pow(1.5).mul(mix(1, 1.3, open));
  const facing = abs(normalView.z).mul(0.55).add(abs(normalView.y).mul(0.2)).add(0.25);
  const solid = keep(new THREE.MeshBasicNodeMaterial());
  const grey = slots.color.mul(near).mul(facing);
  solid.colorNode = vec4(mix(mix(grey, slots.color.mul(facing).mul(0.95), isData), vec3(1), slots.hover.mul(0.55)), 1);
  // Le cornici sono righe di pixel colorati, non listelli pieni.
  const bead = fract(abs(positionLocal.xy).sub(vec2(W / 2, H / 2)).div(W / 34));
  const isBead = step(0.12, min(min(bead.x, bead.y), min(bead.x.oneMinus(), bead.y.oneMinus())));
  solid.maskNode = max(slotValue({ accent: 1, secondary: 1, tint2: 1, chalk: 1, glass: 1 }, 0).oneMinus(), isBead).greaterThan(0.5) as unknown as typeof solid.maskNode;
  solid.mrtNode = moving;

  // ---------------------------------------------------------------- tempo
  /** Verso e forza del movimento sullo schermo, per la griglia di fondo. */
  const flow = uniform(new THREE.Vector2());
  const push = new THREE.Vector2();
  const lastPointer = new THREE.Vector2();
  const ray = new THREE.Raycaster();
  const local = new THREE.Ray();
  const inverse = new THREE.Matrix4();
  let isProbed = false;
  let nextWrite = 0;
  const center = new THREE.Vector3();
  const lastCenter = new THREE.Vector3();
  const drawing = new THREE.Vector2();
  let upscaler: ScreenUpscaler | null = null;
  let mode = -1;
  let phaseNow = 0;
  let samples = 0;
  let clock = 0;
  let simRevision = -1;
  const sent = new Map<string, number>();
  const send = (name: `--${string}`, value: number): void => {
    if (sent.get(name) === value) return;
    sent.set(name, value);
    signal(name, value);
  };

  /** Porta il punto osservato sotto il puntatore, sulla prima lastra che incontra. */
  const look = (pointer: THREE.Vector2): boolean => {
    ray.setFromCamera(pointer, camera);
    for (const id of PLATES) {
      local.copy(ray.ray).applyMatrix4(inverse.copy(plate(id).matrixWorld).invert());
      const t = -local.origin.z / local.direction.z;
      const x = local.origin.x + local.direction.x * t;
      const y = local.origin.y + local.direction.y * t;
      if (t < 0 || Math.abs(x) > W / 2 || Math.abs(y) > H / 2) continue;
      probe.set(x / W + 0.5, 0.5 - y / H);
      return true;
    }
    return false;
  };
  /** Il segno sta sempre su un pixel intero del fotogramma piccolo. */
  const placeProbe = (): void => {
    const column = Math.min(sim.w - 1, Math.floor(probe.x * sim.w));
    const row = Math.min(sim.h - 1, Math.floor(probe.y * sim.h));
    probeAt.value.set(((column + 0.5) / sim.w - 0.5) * W, (0.5 - (row + 0.5) / sim.h) * H);
    probeSize.value.set((W / sim.w) * 2.6, (H / sim.h) * 2.6);
    heights[3]!.value = 0.05 + Math.sqrt((sim.depth[(row * sim.w + column) * 4]! / 255) ** 2.2) * RELIEF;
  };

  return {
    environment,
    background: new THREE.Color('#000000'),
    solid,
    surface({ map }) {
      const lit = new THREE.MeshBasicNodeMaterial();
      lit.colorNode = vec4(texture(map).rgb, 1);
      lit.mrtNode = changing;
      return lit;
    },
    compose(buffers) {
      const { uv: here, partId } = buffers;
      upscaler = keep(new ScreenUpscaler(buffers));
      const image = upscaler as unknown as Vec4Node;
      const pixel = screenCoordinate.xy;
      const { block, unit } = upscaler;
      // Fuori dall'oggetto non ci sono dati: resta la griglia dei pixel, una tacca ogni otto. Con le modalità spinte si allarga.
      const pitch = block.mul(8);
      const local = fract(pixel.div(pitch)).sub(0.5).mul(pitch).div(unit) as unknown as Vec2Node;
      const strength = length(flow);
      const along = normalize(flow.add(vec2(1e-5, 0))) as unknown as Vec2Node;
      const t = dot(local, along).clamp(strength.mul(-11), strength.mul(11));
      const dash = step(length(local.sub(along.mul(t))), 0.95);
      const isEmpty = step(partId(here).b, 0.5);
      const gridColor = mix(vec3(0.055), falseColor(flow as unknown as Vec2Node).mul(0.4), strength.clamp(0, 1)).mul(dash).mul(isEmpty);
      // Chi si muove si vede per quello che è in quel momento: un vettore.
      const cellHere = texelAt(floor(pixel.div(block)).add(0.5).mul(block) as unknown as Vec2Node);
      const motion = readMotion(partId(cellHere)).toVar();
      const speed = length(motion).div(unit);
      const light = dot(image.rgb, vec3(0.3, 0.55, 0.15)).sqrt();
      const vectors = falseColor(motion).mul(light.mul(1.1).add(0.14));
      const shown = mix(image.rgb, vectors, smoothstep(0.7, 3.4, speed).mul(0.94));
      return shown.add(gridColor) as unknown as Vec3Node;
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
      const tint = falseColor(vec2(hash(id.x.add(900)).sub(0.7), q.y.negate().mul(1.4)) as unknown as Vec2Node).mul(0.7);
      return { mask: mask as unknown as FloatNode, front: vec4(tint.mul(isFront), isFront) as unknown as Vec4Node };
    },
    // I fotogrammi si accumulano: se la camera respirasse, il lato FSR 4 non finirebbe mai di pulirsi.
    view: { elevation: 0.05, yaw: -0.24, pitch: 0.06, isGrounded: true, sway: 0 },
    onEnter() {
      // Al rientro la modalità si rimanda alla scheda, che nel frattempo è nuova.
      mode = -1;
      sent.clear();
    },
    onLeave() {
      for (const name of sent.keys()) signal(name as `--${string}`, 0);
      sent.clear();
    },
    update({ dt, time, explode, pointer }) {
      open.value = Math.max(0, explode);
      if (!upscaler) return;
      renderer.getDrawingBufferSize(drawing);
      const unit = Math.max(1, drawing.y / 760);
      upscaler.unit.value = unit;

      if (mode !== sim.mode) {
        mode = sim.mode;
        upscaler.block.value = MODES[mode]!.ratio * 3 * unit;
        upscaler.limit.value = 3 + MODES[mode]!.phases * 0.05;
        phases.value = sim.phases;
        done.value = sim.phases;
        phaseNow = 0;
        samples = 0;
        send('--mode', mode);
        send('--phases', sim.phases);
      }
      if (simRevision !== sim.revision) {
        simRevision = sim.revision;
        if (grid.value.x !== sim.w) {
          // Il primo fotogramma della modalità nuova: altre misure, altri pixel.
          grid.value.set(sim.w, sim.h);
          for (const mesh of tiles) mesh.count = sim.w * sim.h;
          isProbed = false;
          nextWrite = 0;
        }
        aim();
        loadMaps();
      }

      if (!reducedMotion) {
        const hop = Math.floor(time * HOPS);
        now.value = hop % sim.phases;
        done.value = Math.min(sim.phases, (hop % (sim.phases + HOPS * 2)) + 1);
      }

      // Quanto si è spostato il centro dell'oggetto sullo schermo, più ciò che fa la mano.
      reach.value = camera.position.distanceTo(rig.root.getWorldPosition(center));
      rig.root.localToWorld(center.set(0.8, 0.6, 1.2)).project(camera);
      const shift = Math.hypot(center.x - lastCenter.x, center.y - lastCenter.y) * drawing.y * 0.5;
      push.set((center.x - lastCenter.x) * 60, (lastCenter.y - center.y) * 60);
      lastCenter.copy(center);
      if (!pointer.equals(lastPointer) && look(pointer)) {
        // Solo sopra le lastre: chi legge la scheda non deve vedere il fondo muoversi con il mouse.
        push.x += (pointer.x - lastPointer.x) * 9;
        push.y -= (pointer.y - lastPointer.y) * 9;
        isProbed = false;
        nextWrite = 0;
      }
      if (!isProbed) {
        isProbed = true;
        placeProbe();
      }
      lastPointer.copy(pointer);
      // Le cifre si riscrivono di rado: cambiando in continuo non si farebbe in tempo a leggerle.
      if (time > nextWrite) {
        nextWrite = time + 1.4;
        write();
      }
      if (sim.isRunning) push.x -= 0.9;
      if (push.length() > 1) push.normalize();
      const pull = reducedMotion ? 0 : 1 - Math.exp(-dt * (push.lengthSq() > flow.value.lengthSq() ? 14 : 3.2));
      flow.value.lerp(push, pull);
      send('--ghost', Math.round(sim.ghost * 20) / 20);
      send('--flow', Math.round(flow.value.length() * 20) / 20);

      if (shift > 0.6 * unit) samples = 0;
      const total = sim.phases;
      upscaler.keep.value = samples === 0 ? 0.25 : 1;
      if (reducedMotion) {
        // Senza movimento le fasi passano comunque, ma una per fotogramma: si vede solo l'immagine finita.
        clock = 1;
      } else clock += (dt * total) / CYCLE[mode]!;
      const isDue = clock >= 1;
      upscaler.gain.value = isDue ? 1 : 0;
      if (isDue) {
        clock %= 1;
        // Finito il primo giro si continua con posti nuovi: è ciò che porta l'immagine fino al pixel.
        phaseNow = (phaseNow + 1) % (total * 6);
        const [x, y] = JITTER[phaseNow]!;
        upscaler.jitter.value.set(x, y);
        samples = Math.min(total, samples + 1);
        send('--phase', samples);
      }
      upscaler.whole.value = samples === total ? 1 : 0;
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
    },
  };
}

