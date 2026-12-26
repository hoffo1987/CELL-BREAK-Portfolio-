import * as THREE from 'three/webgpu';
import { clamp, float, Fn, fract, max, mix, perspectiveDepthToViewZ, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec2Node, Vec4Node } from '../../engine/worlds/types';

/**
 * Il monitor della macchina da presa: riprende davvero la scena, dal posto dell'obiettivo. La raffica lanciata adesso si vede anche lì,
 * e il cambio di fuoco pure.
 */

const WIDTH = 480;
const HEIGHT = 270;
/** Immagini al secondo: un monitor da campo può andare a scatti, la scheda grafica ringrazia. */
const RATE = 12;
const TAPS = 32;
/** Quanto i punti dello sfocato si stringono verso il centro (0,5 = sparsi uguali): lì deve reggere anche un cerchio piccolo. */
const CROWD = 0.75;
/**
 * Il cerchio di confusione più largo, in altezze d'immagine: dietro al fuoco, e davanti. Davanti ci sono i culmi dell'avena, larghi un pixel:
 * sfocati di più, tra un punto e l'altro se ne vedrebbero le copie.
 */
const BLUR = 0.015;
const NEAR_BLUR = 0.007;
/** Quanto pesa il punto di mezzo. */
const CENTRE = 0.3;
const DIGITS = '0123456789:.F';

export class Schermo {
  readonly camera: THREE.PerspectiveCamera;
  readonly material = new THREE.MeshBasicNodeMaterial();
  readonly focus = uniform(0.4);
  /** 0-1: quanto è acceso. */
  readonly power = uniform(1);
  private readonly target: THREE.RenderTarget;
  private readonly overlay: THREE.CanvasTexture;
  private readonly digits: THREE.CanvasTexture;
  /** Le otto cifre: due zeri per i minuti, i due punti, i secondi, il punto, i centesimi. */
  private readonly clock = [0, 0, 10, 0, 0, 11, 0, 0].map((digit) => uniform(digit));
  private shown = 0;
  private wait = 0;
  private isWarm = false;
  private mrt: THREE.MRTNode | null = null;
  private state: THREE.RendererUtils.RendererState | undefined;

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    halfWidth: number,
  ) {
    this.camera = new THREE.PerspectiveCamera((Math.atan((halfWidth * HEIGHT) / WIDTH) * 360) / Math.PI, WIDTH / HEIGHT, 0.03, 120);
    this.camera.coordinateSystem = renderer.coordinateSystem;
    this.camera.matrixAutoUpdate = false;
    this.camera.updateProjectionMatrix();
    // Stessi fogli e stessi formati della ripresa grande: così i materiali già pronti valgono anche qui e niente si ricompila.
    this.target = new THREE.RenderTarget(WIDTH, HEIGHT, { count: 3, type: THREE.HalfFloatType, depthBuffer: true, depthTexture: new THREE.DepthTexture(WIDTH, HEIGHT) });
    ['output', 'normal', 'partId'].forEach((name, i) => {
      const sheet = this.target.textures[i]!;
      sheet.name = name;
      if (i > 0) sheet.type = THREE.UnsignedByteType;
    });
    this.overlay = painted(960, 540, drawGuides);
    this.digits = painted(DIGITS.length * 32, 48, drawDigits);
    this.material.colorNode = this.picture();
  }

  private picture(): Vec4Node {
    const colour = texture(this.target.textures[0]!) as unknown as THREE.TextureNode;
    const depth = texture(this.target.depthTexture!) as unknown as THREE.TextureNode;
    const { near, far } = this.camera;
    const metres = (at: Vec2Node): FloatNode => perspectiveDepthToViewZ(depth.sample(at).r, float(near), float(far)).negate() as unknown as FloatNode;
    return Fn(() => {
      // La cornice di gomma, poi l'immagine.
      const here = uv().toVar() as unknown as Vec2Node;
      const flat = vec2(here.x, here.y.oneMinus()).toVar() as unknown as Vec2Node;
      const focus = this.focus as unknown as FloatNode;
      const blurAt = (at: Vec2Node): FloatNode => clamp(focus.div(max(metres(at), 0.05)).oneMinus().mul(0.021), -NEAR_BLUR, BLUR).abs() as unknown as FloatNode;
      const own = blurAt(flat).toVar();
      const sum = colour.sample(flat).rgb.min(20).mul(CENTRE).toVar();
      const weight = float(CENTRE).toVar();
      // Sempre gli stessi punti: girandoli a caso, su uno schermo così piccolo, lo sfocato diventa sabbia.
      for (let i = 0; i < TAPS; i++) {
        const part = (i + 0.5) / TAPS;
        const r = part ** CROWD * BLUR;
        const angle = i * 2.39996;
        const at = flat.add(vec2((Math.cos(angle) * r * HEIGHT) / WIDTH, Math.sin(angle) * r)).toVar() as unknown as Vec2Node;
        // Dove sono più fitti ognuno conta meno.
        const w = smoothstep(r - 0.003, r + 0.002, max(own, blurAt(at).mul(0.9))).mul(part ** (2 * CROWD - 1));
        sum.addAssign(colour.sample(at).rgb.min(20).mul(w));
        weight.addAssign(w);
      }
      const image = sum.div(weight).mul(0.82).toVar();
      const marks = texture(this.overlay, here) as unknown as Vec4Node;
      // Fuori dalle guide l'immagine si spegne a metà, come su un monitor vero.
      const band = step((9 / 16) * 2.39 * 0.5, float(0.5).div(here.y.sub(0.5).abs().max(1e-3)));
      image.mulAssign(mix(float(0.34), 1, band));
      const lit = mix(image, vec3(0.86, 0.84, 0.78).mul(0.95), marks.a).toVar();
      const run = this.timecode(here);
      lit.assign(mix(lit, vec3(1, 0.7, 0.3).mul(1.05), run));
      return vec4(lit.add(vec3(0.004, 0.0045, 0.007)).mul(this.power as unknown as FloatNode), 1);
    })() as unknown as Vec4Node;
  }

  /** Otto cifre lette da una striscia: cambiano a ogni immagine senza ridisegnare niente. */
  private timecode(here: Vec2Node): FloatNode {
    const box = here.sub(vec2(0.375, 0.892)).div(vec2(0.25, 0.066)).toVar();
    const inside = step(0, box.x).mul(step(box.x, 0.9999)).mul(step(0, box.y)).mul(step(box.y, 1));
    const slot = box.x.mul(8);
    let digit: FloatNode = float(0) as unknown as FloatNode;
    this.clock.forEach((value, i) => {
      digit = digit.add((value as unknown as FloatNode).mul(step(i, slot)).mul(step(slot, i + 0.99999))) as unknown as FloatNode;
    });
    // Tra una cifra e l'altra la striscia salta: il livello di dettaglio si dà a mano, sennò sul salto esce una riga.
    return (texture(this.digits, vec2(digit.add(fract(slot)).div(DIGITS.length), box.y), 0.6) as unknown as Vec4Node).a.mul(inside) as unknown as FloatNode;
  }

  /** `seconds` del film: 30 in tutto. */
  setClock(seconds: number): void {
    const cents = Math.floor(seconds * 100);
    if (cents === this.shown) return;
    this.shown = cents;
    this.clock[3]!.value = Math.floor(cents / 1000);
    this.clock[4]!.value = Math.floor(cents / 100) % 10;
    this.clock[6]!.value = Math.floor(cents / 10) % 10;
    this.clock[7]!.value = cents % 10;
  }

  /** Si chiama mentre la ripresa grande disegna: è il momento in cui si sa con quali uscite e quanti campioni lavorano i materiali. */
  learn(): void {
    const mrt = this.isWarm ? null : this.renderer.getMRT();
    if (!mrt) return;
    this.mrt = mrt;
    this.target.samples = this.renderer.getRenderTarget()?.samples ?? 0;
  }

  /** Vero se è ora di una nuova immagine. La prima si fa appena si può, a mondo ancora chiuso: è quella che costa. */
  isDue(dt: number, isSeen: boolean): boolean {
    this.wait -= dt;
    if (!this.mrt || (this.isWarm && (!isSeen || this.wait > 0))) return false;
    this.wait = 1 / RATE;
    this.isWarm = true;
    return true;
  }

  shoot(scene: THREE.Scene, from: THREE.Matrix4): void {
    const { renderer, camera } = this;
    camera.matrix.copy(from);
    camera.matrixWorldNeedsUpdate = true;
    camera.updateMatrixWorld();
    this.state = THREE.RendererUtils.resetRendererState(renderer, this.state as THREE.RendererUtils.RendererState);
    renderer.setRenderTarget(this.target);
    renderer.setMRT(this.mrt);
    renderer.render(scene, camera);
    THREE.RendererUtils.restoreRendererState(renderer, this.state);
  }

  dispose(): void {
    this.target.dispose();
    this.overlay.dispose();
    this.digits.dispose();
    this.material.dispose();
  }
}

function painted(width: number, height: number, draw: (pen: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!, width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.NoColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  return map;
}

/** Le guide 2.39:1, il centro e i dati di ripresa del progetto. */
function drawGuides(pen: CanvasRenderingContext2D, w: number, h: number): void {
  const tall = w / 2.39;
  const top = (h - tall) / 2;
  pen.strokeStyle = 'rgba(255,255,255,0.9)';
  pen.lineWidth = 2.5;
  pen.strokeRect(2, top, w - 4, tall);
  pen.lineWidth = 3;
  const cx = w / 2;
  const cy = h / 2;
  pen.beginPath();
  pen.moveTo(cx - 20, cy);
  pen.lineTo(cx + 20, cy);
  pen.moveTo(cx, cy - 20);
  pen.lineTo(cx, cy + 20);
  pen.stroke();
  pen.fillStyle = '#fff';
  pen.font = '700 27px "JetBrains Mono", monospace';
  pen.textBaseline = 'middle';
  const low = h - top / 2;
  pen.fillText('T 2.0', 24, low);
  pen.fillText('172,8°', 190, low);
  pen.textAlign = 'right';
  pen.fillText('3200 K', w - 190, low);
  pen.fillText('2.39:1', w - 24, low);
}

function drawDigits(pen: CanvasRenderingContext2D, w: number, h: number): void {
  pen.fillStyle = '#fff';
  pen.font = '700 44px "JetBrains Mono", monospace';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  const step = w / DIGITS.length;
  [...DIGITS].forEach((sign, i) => pen.fillText(sign, step * (i + 0.5), h * 0.54));
}
