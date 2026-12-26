import * as THREE from 'three/webgpu';
import {
  abs, dot, float, floor, length, max, min, mix, outputStruct, passTexture, screenCoordinate, screenSize, screenUV,
  sign, smoothstep, step, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers } from '../../engine/worlds/types';
import { JITTER, MAX_PHASES } from './diorama';

/**
 * Lo stesso principio di `Upscaler`, ma su tutto lo schermo e sulla scheda grafica.
 * Dell'immagine si legge un solo punto per quadretto, spostato a ogni fase. Dove non si muove niente i campioni si sommano
 * e i quadretti si rifiniscono; dove qualcosa si muove la storia si segue con i vettori e, se corre, si butta.
 * Quando qualcosa si toglie di mezzo, ciò che stava dietro non ha storia: lo dice la profondità, tenuta insieme al colore.
 * Quando qualcosa si accende senza spostarsi, lo dice il chiarore: è il posto della maschera che i giochi danno a FSR.
 * Ciò che cambia disegno senza spostarsi non ha vettori: finito il primo giro di fasi si legge com'è, pixel per pixel.
 */

/** Pixel per fotogramma che riempiono la scala dei vettori. */
const RANGE = 48;
/** Quanto si crede alla storia: dove il disegno cambia senza spostarsi, meno. */
const FAITH = { still: 1, changing: 0.75 };
/** Pixel percorsi dall'ultimo disegno oltre i quali della storia non resta niente di buono. */
const LOST = 40;
/** Quanta storia sopravvive quando ci si muove piano. */
const MOVING_KEEP = 0.25;
/**
 * Da quale salto due punti non sono più la stessa cosa, da fermi e in movimento: di distanza, in parte della distanza stessa;
 * di chiarore, in parte del più chiaro dei due. Chi si muove cade sempre un po' accanto a dov'era: gli si concede di più.
 */
const APART = { depth: { still: 0.0012, moving: 0.006 }, light: { still: 0.07, moving: 0.25 } };
/** Si somma al chiarore, che si ferma a 1, nei punti che si sono appena scoperti. */
const BARED = 8;
/** Sotto questa materia (il blu di `packMotion`) nel pixel non c'è niente. */
const VOID = 0.04;
/** Sotto questo peso la storia nascosta da una scritta non vale più. */
const BLIND = 0.02;

/**
 * Vettori in otto bit, con più precisione vicino allo zero. Il blu dice che lì c'è un oggetto e moltiplica gli altri due:
 * sui bordi, dove l'antialias sfuma oggetto e vuoto, la divisione restituisce ancora il vettore giusto.
 */
export const packMotion = (ndc: Vec2Node, isChanging = false): Vec4Node => {
  const pixels = ndc.mul(0.5).mul(screenSize).div(RANGE).clamp(-1, 1);
  const faith = isChanging ? FAITH.changing : FAITH.still;
  return vec4(sign(pixels).mul(abs(pixels).sqrt()).mul(0.5).add(0.5).mul(faith), faith, 1) as unknown as Vec4Node;
};

/** In pixel, y verso il basso. Dove non c'è niente è zero. */
export const readMotion = (packed: Vec3Node): Vec2Node => {
  const s = packed.xy.div(max(packed.z, 0.01)).sub(0.5).mul(2);
  return s.mul(abs(s)).mul(vec2(RANGE, -RANGE)).mul(step(0.35, packed.z)) as unknown as Vec2Node;
};

/** 1 dove il disegno cambia senza spostarsi: lo dice la fiducia scritta da `packMotion`. */
const changes = (faith: FloatNode): FloatNode => step(0.5, faith).mul(step(faith, 0.9)) as unknown as FloatNode;

/** 1 dove qualcosa è stato disegnato dopo la ricostruzione: lo dice la normale tutta bianca di `Motion.crisp`, che non è la normale di niente. */
export const isAfter = (buffers: WorldBuffers, at: Vec2Node): FloatNode => smoothstep(1.9, 2.9, dot(buffers.normal(at), vec3(1))) as unknown as FloatNode;

/** Il pixel esatto sotto `at`: sfumando tra oggetto e vuoto uscirebbero vettori che non esistono. */
export const texelAt = (at: Vec2Node): Vec2Node => floor(at).add(0.5).div(screenSize) as unknown as Vec2Node;

export class ScreenUpscaler extends THREE.Node<'vec4'> {
  /** Lato di un quadretto, in pixel dello schermo. */
  readonly block = uniform(4.5);
  /** Pixel dello schermo per ogni pixel dell'immagine finale. */
  readonly unit = uniform(1);
  /** Peso massimo della storia. */
  readonly limit = uniform(4);
  /** 1 quando il giro di fasi è completo. */
  readonly whole = uniform(0);
  private readonly jitter = uniform(new THREE.Vector2(0.5, 0.5));
  /** 1 nella passata in cui arriva un campione nuovo. */
  private readonly gain = uniform(1);
  /** Quanta storia si tiene: 0 = si riparte da capo. */
  private readonly keep = uniform(0);
  /** 1 nella prima passata di un disegno: è lì che la storia segue i vettori. */
  private readonly follow = uniform(1);

  private readonly material = new THREE.NodeMaterial();
  private readonly quad = new THREE.QuadMesh(this.material);
  private history = target('storia');
  private result = target('ricomposta');
  private readonly historyNode = texture(this.history.texture);
  /** Che cosa si vedeva lì nel disegno di prima: quanto era lontano, e il chiarore che aveva quando la storia è cominciata. */
  private readonly formerNode = texture(this.history.textures[1]!);
  private readonly outputNode = passTexture(this as never, this.result.texture);
  private readonly size = new THREE.Vector2();
  private state: THREE.RendererUtils.RendererState | undefined;
  /** Le fasi passate dall'ultimo disegno, nell'ordine. */
  private readonly queue = new Uint16Array(MAX_PHASES);
  private waiting = 0;
  /** Pixel percorsi dall'ultimo disegno. */
  private travel = 0;

  constructor(private readonly buffers: WorldBuffers) {
    super('vec4');
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
  }

  /** È passata una fase. Una macchina lenta ne fa passare più d'una tra due disegni: si raccolgono tutte insieme. */
  collect(phase: number): void {
    if (this.waiting === MAX_PHASES) this.queue.copyWithin(0, 1);
    else this.waiting += 1;
    this.queue[this.waiting - 1] = phase;
  }

  /** Lo sguardo si è spostato di tanti pixel: le fasi in attesa non valgono più. */
  move(pixels: number): void {
    this.travel += pixels;
    this.waiting = 0;
  }

  /** L'immagine ricomposta in un altro punto dello schermo. */
  at(place: Vec2Node): Vec4Node {
    return this.outputNode.sample(place) as unknown as Vec4Node;
  }

  /** Centro del campione che vale per il pixel `at`, in pixel. */
  private sampleAt(at: Vec2Node): Vec2Node {
    const cell = floor(at.div(this.block).sub(this.jitter).add(0.5));
    return min(max(cell.add(this.jitter).mul(this.block), vec2(0.5)), screenSize.sub(0.5)) as unknown as Vec2Node;
  }

  override updateBefore({ renderer }: THREE.NodeFrame): undefined {
    if (!renderer) return;
    renderer.getDrawingBufferSize(this.size);
    const isNew = this.result.width !== this.size.x || this.result.height !== this.size.y;
    if (isNew) for (const t of [this.history, this.result]) t.setSize(this.size.x, this.size.y);
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    const lost = isNew || this.travel > LOST * this.unit.value;
    for (let i = 0; i < Math.max(1, this.waiting); i++) {
      [this.history, this.result] = [this.result, this.history];
      this.historyNode.value = this.history.texture;
      this.formerNode.value = this.history.textures[1]!;
      if (i < this.waiting) {
        const [x, y] = JITTER[this.queue[i]!]!;
        this.jitter.value.set(x, y);
      }
      this.gain.value = i < this.waiting ? 1 : 0;
      this.follow.value = i === 0 ? 1 : 0;
      this.keep.value = i > 0 ? 1 : lost ? 0 : this.travel > 0 ? MOVING_KEEP : 1;
      renderer.setRenderTarget(this.result);
      this.quad.render(renderer);
    }
    this.outputNode.value = this.result.texture;
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
    this.waiting = 0;
    this.travel = 0;
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    const { buffers, historyNode, formerNode, unit, gain, keep, limit, whole, follow } = this;
    const here = screenCoordinate.xy as unknown as Vec2Node;
    const own = buffers.partId(texelAt(here)).toVar();
    const shift = readMotion(own as unknown as Vec3Node).toVar();
    // Sotto una scritta la storia resta quella di prima, colore e distanza: tolta la scritta, l'immagine è già a posto. Anche dove ne passa solo un orlo.
    const isUnder = step(0.02, isAfter(buffers, texelAt(here))).toVar();
    const deep = buffers.depth(texelAt(here)).toVar();
    const from = here.sub(shift.mul(follow)).toVar() as unknown as Vec2Node;
    const former = formerNode.sample(texelAt(from)).toVar();
    const glow = former.y.sub(step(BARED / 2, former.y).mul(BARED)).toVar();
    const isMoving = step(0.02, length(shift)).toVar();
    const slack = deep.mul(mix(APART.depth.still, APART.depth.moving, isMoving)).toVar();
    const isApart = (other: FloatNode): FloatNode => step(slack, abs(other.sub(deep))) as unknown as FloatNode;
    // Il confronto è con il chiarore dell'inizio, non dell'ultimo disegno: così si accorge anche di ciò che si accende piano.
    const light = min(dot(buffers.color(texelAt(here)).rgb, vec3(0.3, 0.5, 0.2)), 1).toVar();
    const isLit = step(max(light, glow).mul(mix(APART.light.still, APART.light.moving, isMoving)).add(0.003), abs(glow.sub(light)));
    /** 1 dove prima si vedeva un'altra cosa. */
    const isSwept = max(isApart(former.x as unknown as FloatNode), isLit).mul(isUnder.oneMinus()).toVar();
    // Ricomponendosi, un punto prende un po' di colore dai vicini: se si è scoperto uno di loro, non vale nemmeno la sua storia.
    // Due letture a cavallo dei pixel li dicono quasi tutti.
    const [ahead, behind] = [0.5, -0.5].map((o) => formerNode.sample(from.add(o).div(screenSize) as unknown as Vec2Node).y) as [FloatNode, FloatNode];
    const isBare = max(isSwept, step(BARED / 5, max(ahead, behind)).mul(isUnder.oneMinus())).toVar();

    const spot = this.sampleAt(here).toVar() as unknown as Vec2Node;
    // Nel vuoto non c'è niente da ricostruire, e sul nero si vedrebbe anche un trecentesimo di ciò che ci passa davanti.
    const isLive = max(changes(own.z), step(own.z, VOID)).mul(whole).mul(step(length(shift).div(unit), 0.5)).toVar();
    // Se il campione cade su una scritta, o su ciò che si sta togliendo di mezzo, direbbe il colore di un'altra cosa: si legge il pixel stesso.
    const isElse = max(step(0.05, isAfter(buffers, texelAt(spot))), isBare.mul(isApart(buffers.depth(texelAt(spot)))));
    const at = mix(spot, here, max(isLive, isElse)).toVar() as unknown as Vec2Node;
    const color = buffers.color(at.div(screenSize) as unknown as Vec2Node).rgb;
    const data = buffers.partId(texelAt(at)).toVar();
    const motion = readMotion(data as unknown as Vec3Node).mul(follow).toVar();
    const speed = length(motion).toVar();
    const past = historyNode.sample(screenUV.sub(motion.div(screenSize))).toVar();
    const d = at.sub(here).div(unit).toVar();
    const near = float(1).div(dot(d, d).add(1)).pow(3);
    // Chi si muove, o si è appena scoperto, vuole un campione subito; chi sta fermo solo quando cambia fase.
    const isUrgent = max(smoothstep(0.25, 1.2, speed), isBare);
    const weight = near.mul(max(gain, isUrgent)).mul(isUnder.oneMinus()).add(1e-4).toVar();
    const isChanging = changes(data.z).mul(gain);
    const trust = past.a.mul(keep).mul(isBare.oneMinus()).mul(mix(1, isLive.oneMinus().mul(0.72), isChanging)).div(speed.mul(speed).mul(0.7).add(1));
    const total = min(limit, trust.add(weight)).toVar();
    // In viaggio sotto le scritte non resta storia, e il loro colore non è della scena: si tiene il nero, con una distanza che non esiste.
    // Appena la scritta si sposta quel punto risulta scoperto e si rilegge subito, invece di lasciarsi dietro un pezzo di parola.
    const under = vec2(mix(former.x, -1, step(trust, BLIND)), glow);
    const seen = mix(vec2(deep, mix(glow, light, max(isSwept, isMoving)).add(isSwept.mul(BARED))), under, isUnder);
    const shade = mix(past.rgb, color.mul(isUnder.oneMinus()), weight.div(total));
    this.material.fragmentNode = outputStruct(vec4(shade, total), vec4(seen, 0, 1)) as unknown as THREE.Node;
    this.material.name = 'fsr4 / ricomposizione';
    // La scena va disegnata prima di questa passata: dichiararla come figlia fissa l'ordine.
    (builder as unknown as { getNodeProperties(node: THREE.Node): Record<string, THREE.Node> }).getNodeProperties(this).textureNode = buffers.source;
    return this.outputNode as unknown as THREE.Node;
  }

  override dispose(): void {
    super.dispose();
    this.history.dispose();
    this.result.dispose();
    this.material.dispose();
  }
}

/** Due immagini scritte insieme: il colore con il peso della sua storia, e che cosa si vede in quel punto. */
function target(name: string): THREE.RenderTarget {
  const t = new THREE.RenderTarget(1, 1, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });
  t.textures.forEach((image, i) => (image.name = `fsr4 / ${name} ${i}`));
  t.textures[1]!.format = THREE.RGFormat;
  return t;
}
