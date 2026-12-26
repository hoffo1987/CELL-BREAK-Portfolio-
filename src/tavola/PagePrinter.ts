import { GRAIN_SIZE, grainPixels } from '../engine/grainPixels';
import type { ArtifactType } from '../types/project';
import { type Box, type Cell, type StillFrame, TAN, type View } from './layout';
import tones from './tones.json';

/**
 * Stampa la tavola indice. Di ogni progetto arrivano il dipinto, il suo tratto a mano e l'oggetto ritagliato: la versione a china
 * nasce qui, col retino calcolato in pixel di pagina. I punti restano tondi e nitidi a qualunque ingrandimento, anche tuffandosi
 * dentro un riquadro, e il puntatore ci passa sopra il colore. Il riquadro vivo è un buco: sotto c'è il palco 3D vero.
 * WebGL2 senza librerie: funziona anche quando il motore 3D è fermo o non c'è.
 */

/** Misure delle immagini di scripts/build-stills.mjs. */
const PICTURE = { width: 880, height: 495 } as const;
const FIGURE_SIZE = 560;
/** Il campo del colore è morbido: basta un quarto dei pixel, il bordo lo taglia lo shader. */
const PAINT_SCALE = 0.25;
const MAX_STAMPS = 96;

/** I due file di ogni progetto: dipinto e tratto insieme, e l'oggetto ritagliato. */
export const platesOf = (folder: string, artifact: ArtifactType): readonly [string, string] => [`${folder}${artifact}-panel.webp`, `${folder}${artifact}-figure.webp`];

/** Cosa stampare in un riquadro. Le misure sono in pixel di pagina. */
export interface Print {
  artifact: ArtifactType;
  cell: Cell;
  /** Centro e altezza dell'immagine ferma. */
  still: StillFrame;
  /** Colore versato dentro il riquadro: centro e raggio. */
  flood: { x: number; y: number; r: number };
  /** Di quanto il colore è fuori registro rispetto al nero. */
  slip: { x: number; y: number };
  /** 0 = tutto stampato, 1 = buco sul palco. */
  live: number;
  /** 0-1: prima si traccia, poi si stende il retino. */
  inked: number;
  /** Quanto l'oggetto salta fuori dal riquadro. */
  hop: number;
  /** 0-1: cornice colorata della voce scelta da tastiera. */
  mark: number;
  accent: readonly [number, number, number];
}

const HEAD = `#version 300 es
precision highp float;
`;

const VERTEX = `${HEAD}
in vec2 aCorner;
uniform vec4 uQuad;
uniform float uSlant;
uniform vec3 uView;
uniform vec2 uSize;
out vec2 vPage;
void main() {
  vec2 page = uQuad.xy + aCorner * uQuad.zw;
  page.x += (uQuad.y + uQuad.w * 0.5 - page.y) * uSlant;
  vPage = page;
  vec2 screen = (page * uView.z + uView.xy) / uSize * 2.0 - 1.0;
  gl_Position = vec4(screen.x, -screen.y, 0.0, 1.0);
}`;

const SHARED = `${HEAD}
in vec2 vPage;
out vec4 color;
uniform sampler2D uGrain;
uniform sampler2D uPaint;
uniform vec2 uSize;
/** Pixel veri per ogni pixel di pagina. */
uniform float uScale;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform float uDots;
uniform vec4 uBox;
uniform float uSlant;
uniform vec4 uFrame;
uniform vec3 uFlood;
uniform vec2 uSlip;
uniform float uLive;
uniform float uInked;

const mat2 TURN = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678);

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

/** Distanza dal bordo del riquadro, positiva dentro. La pagina rifila dritte le due punte esterne. */
float edgeOf(vec2 page, float slant) {
  vec2 d = page - uBox.xy - uBox.zw * 0.5;
  float side = (uBox.z * 0.5 - abs(d.x + d.y * slant)) * 0.9703;
  float cap = uBox.w * 0.5 - abs(d.y);
  return min(min(side, cap), min(page.x - uFrame.x, uFrame.x + uFrame.z - page.x));
}

/** Quanto si è dentro il colore, in pixel di pagina. Il bordo segue la grana della carta, non un cerchio. */
float wetness(vec2 page, vec4 grit) {
  float trail = texture(uPaint, page / uSize).r * 92.0 - 40.0;
  float flood = uFlood.z > 0.0 ? uFlood.z - 26.0 - distance(page, uFlood.xy) : -1e3;
  return max(trail, flood) + (grit.r - 0.5) * 38.0 + (grit.g - 0.5) * 16.0;
}

/** Il foglio di retino: quattro densità, come quelli veri. */
float density(float light) {
  return light < 0.24 ? 0.0 : light < 0.46 ? 0.42 : light < 0.68 ? 0.7 : light < 0.86 ? 0.87 : 1.0;
}

/**
 * La lastra del colore da sola: tra quattro letture vicine vince la più chiara, e le righe di china spariscono.
 * Serve finché è fuori registro, altrimenti si porterebbe dietro una seconda copia del nero.
 */
vec4 inkless(sampler2D plate, vec2 uv, vec2 reach) {
  vec4 best = texture(plate, uv);
  for (int i = 0; i < 4; i++) {
    vec2 side = vec2(i < 2 ? 1.0 : -1.0, i % 2 == 0 ? 1.0 : -1.0);
    best = max(best, texture(plate, uv + side * reach));
  }
  return best;
}

/**
 * Quanto della stampa resta mentre la vignetta prende vita: i punti del retino si bucano e si allargano finché sotto non c'è solo il palco.
 * Una dissolvenza farebbe dell'oggetto un velo doppio, stampato e vero insieme.
 */
float unpunched(vec2 page) {
  float aa = 0.75 / (uDots * uScale);
  float r = mix(-aa, 0.7072 + aa, uLive);
  vec2 q = TURN * page / uDots;
  return smoothstep(r - aa, r + aa, length(q - floor(q) - 0.5));
}

/** Inchiostro di un punto di retino: neri sulla carta finché è chiaro, bianchi sul nero quando è scuro. */
float screentone(float level, float away) {
  float aa = 0.75 / (uDots * uScale);
  if (level > 0.985) return 0.0;
  if (level >= 0.5) {
    float r = sqrt((1.0 - level) / 3.14159);
    return 1.0 - smoothstep(r - aa, r + aa, away);
  }
  float r = sqrt(level / 3.14159);
  return smoothstep(r - aa, r + aa, away);
}
`;

/** Il foglio: carta con la sua grana. */
const PAPER = `${SHARED}
void main() {
  float grain = texture(uGrain, vPage / 310.0).b - 0.5;
  color = vec4(uPaper * (1.0 + grain * 0.05), 1.0);
}`;

const PANEL = `${SHARED}
uniform sampler2D uPicture;
uniform sampler2D uLines;
uniform vec3 uStill;
uniform vec2 uTone;
uniform float uBorder;
uniform float uMark;
uniform vec3 uAccent;
uniform float uBoil;
uniform float uHasPicture;

/** Oltre i bordi l'immagine si specchia: su uno schermo larghissimo il paesaggio continua. */
vec2 stillUv(vec2 page) {
  vec2 p = (page - uStill.xy) / uStill.z;
  return vec2(p.x * ${(PICTURE.height / PICTURE.width).toFixed(5)}, p.y) + 0.5;
}
float lightOf(vec3 c) { return pow(clamp((luma(c) - uTone.x) / (uTone.y - uTone.x), 0.0, 1.0), 0.5); }

void main() {
  vec4 grit = texture(uGrain, vPage / 620.0);
  float grain = texture(uGrain, vPage / 310.0).b - 0.5;
  vec3 paper = uPaper * (1.0 + grain * 0.05);
  float edge = edgeOf(vPage, uSlant);
  float inside = clamp(edge * uScale + 0.5, 0.0, 1.0);

  vec3 painting = texture(uPicture, stillUv(vPage)).rgb;
  float dark = 1.0 - smoothstep(0.1, 0.17, lightOf(painting));
  // Finché il colore è fuori registro il nero resta al suo posto e il resto gli scivola sotto.
  if (uSlip != vec2(0.0)) {
    vec2 at = vPage - uSlip;
    vec3 plate = inkless(uPicture, stillUv(at), stillUv(at + 1.9) - stillUv(at)).rgb;
    painting = mix(plate, painting, dark);
  }
  painting *= 1.0 + grain * 0.07;

  // La mano trema: a ogni disegno il tratto si sposta di una frazione di pixel.
  vec2 shake = (texture(uGrain, vPage / 240.0 + uBoil).rb - 0.5) * 1.5;
  // Rimpicciolito, il tratto si diluisce nel bianco intorno: gli si ridà il nero perso, così resta una riga e non un tratteggio.
  float shrunk = clamp(${PICTURE.height.toFixed(1)} / (uStill.z * uScale), 1.0, 2.6);
  float line = texture(uLines, stillUv(vPage + shake / max(1.0, shrunk))).r * mix(1.0, shrunk, 0.8);
  float down = (vPage.y - uBox.y) / uBox.w;
  float traced = clamp(uInked * 2.6 - grit.a * 0.6 - down * 0.7, 0.0, 1.0);
  line = smoothstep(0.2, 0.55, line * 1.2) * traced;

  vec2 q = TURN * vPage / uDots;
  vec2 cell = floor(q) + 0.5;
  vec2 center = (cell * TURN) * uDots;
  float lod = max(0.0, log2(uDots * ${PICTURE.height.toFixed(1)} / uStill.z));
  float light = lightOf(textureLod(uPicture, stillUv(center), lod).rgb);
  float laid = clamp(uInked * 2.6 - 1.2 - grit.r * 0.4, 0.0, 1.0);
  float tone = screentone(mix(1.0, density(light), laid), length(q - cell));
  // Nelle masse di nero la carta affiora a granelli: l'inchiostro del torchio non copre mai del tutto.
  float salt = smoothstep(0.58, 0.8, texture(uGrain, vPage / 97.0).b) * 0.3;
  float black = dark * laid * (1.0 - salt);
  float ink = max(max(line, tone), black);
  vec3 printed = mix(paper, uInk, ink * uHasPicture);

  // Il bordo del colore si raccoglie scuro, come l'acquerello; appena fuori schizza a punti.
  float wet = wetness(vPage, grit);
  float body = clamp(wet * uScale * 0.7 + 0.5, 0.0, 1.0);
  float spray = 1.0 - smoothstep(-0.06, 0.06, length(q - cell) - clamp(1.0 + wet / 20.0, 0.0, 1.0) * 0.52);
  painting *= mix(0.62, 1.0, smoothstep(0.0, 7.0, wet));
  vec3 picture = mix(printed, painting, max(body, spray * step(-20.0, wet)) * uHasPicture);

  vec4 inner = vec4(picture, 1.0) * unpunched(vPage);
  float rough = (grit.g - 0.5) * 1.1;
  float frame = 1.0 - clamp((edge - uBorder - rough) * uScale + 0.5, 0.0, 1.0);
  float mark = (1.0 - clamp((edge - uBorder - uMark * 7.0) * uScale + 0.5, 0.0, 1.0)) * step(0.01, uMark);
  inner = mix(inner, vec4(uAccent, 1.0), mark);
  // Il torchio schiaccia l'inchiostro verso i bordi del filetto: due creste nere, e in mezzo un nero più magro.
  float ridge = min(edge, uBorder + rough - edge);
  float lean = smoothstep(0.35, 1.25, ridge) * (0.07 + 0.2 * salt + 0.1 * grit.b);
  inner = mix(inner, vec4(mix(uInk, uPaper, lean), 1.0), frame);
  color = mix(vec4(paper, 1.0), inner, inside);
}`;

const FIGURE = `${SHARED}
uniform sampler2D uFigure;
/** Centro e lato del ritaglio. */
uniform vec3 uStill;
uniform vec2 uTone;
/** Di quanti pixel può uscire dal riquadro. */
uniform float uPop;
uniform float uCellSlant;
uniform float uShadow;

/** L'oggetto appoggiato sulla carta: 0 = inchiostro, 1 = bianco. */
float lightOf(vec4 c) { return pow(clamp((luma(c.rgb) + (1.0 - c.a) - uTone.x) / (uTone.y - uTone.x), 0.0, 1.0), 0.62); }

void main() {
  vec2 uv = (vPage - uStill.xy) / uStill.z + 0.5;
  float level = max(0.0, log2(${FIGURE_SIZE.toFixed(1)} / (uStill.z * uScale)));
  vec4 cut = textureLod(uFigure, uv, max(0.0, level - 0.35));
  float clip = clamp((edgeOf(vPage, uCellSlant) + uPop) * uScale + 0.5, 0.0, 1.0);
  float appear = clamp(uInked * 2.6 - 0.9, 0.0, 1.0);
  float kept = unpunched(vPage);
  float alpha = cut.a * clip * kept * step(texture(uGrain, vPage / 180.0).r * 0.98, appear);
  if (uShadow > 0.0) {
    color = vec4(uInk, 1.0) * alpha * uShadow;
    return;
  }
  vec4 grit = texture(uGrain, vPage / 620.0);
  // Due toni soli, come le figure in primo piano nei fumetti: nero pieno, un retino fine, e il resto carta.
  float pitch = 0.72;
  vec2 q = TURN * vPage / (uDots * pitch);
  vec2 cell = floor(q) + 0.5;
  vec2 center = (cell * TURN) * uDots * pitch;
  float lod = max(0.0, log2(uDots * pitch * ${FIGURE_SIZE.toFixed(1)} / uStill.z) - 0.6);
  float light = lightOf(textureLod(uFigure, (center - uStill.xy) / uStill.z + 0.5, lod));
  float tone = screentone(light < 0.36 ? 0.38 : light < 0.7 ? 0.74 : 1.0, length(q - cell));
  // Il tratto: dov'è più scuro di ciò che ha intorno c'è una linea, a qualunque ingrandimento.
  float here = lightOf(cut);
  float around = lightOf(textureLod(uFigure, uv, level + 1.7));
  float black = 1.0 - min(smoothstep(-0.03, 0.05, here * 1.9 - around * 0.98 - 0.06), smoothstep(0.17, 0.26, here));
  vec3 printed = mix(uPaper, uInk, max(tone, black));
  // Un filo di china fuori dal bordo bianco: l'oggetto si stacca dal disegno che ha dietro.
  float rim = smoothstep(0.03, 0.2, textureLod(uFigure, uv, level + 1.35).a) * clip * kept * smoothstep(0.3, 0.8, appear);
  float wet = wetness(vPage, grit);
  float body = clamp(wet * uScale * 0.7 + 0.5, 0.0, 1.0);
  vec3 painted = cut.rgb / max(cut.a, 0.02);
  if (uSlip != vec2(0.0)) {
    // Dove il colore scivolato non arriva resta la carta.
    vec4 plate = inkless(uFigure, uv - uSlip / uStill.z, vec2(1.9 / uStill.z));
    painted = mix(uPaper * (1.0 - plate.a) + plate.rgb, painted, black);
  }
  painted *= mix(0.7, 1.0, smoothstep(0.0, 7.0, wet));
  color = vec4(mix(printed, painted, body), 1.0) * alpha;
  color += vec4(uInk, 1.0) * max(rim - alpha, 0.0) * (1.0 - body);
}`;

const STAMP_VERTEX = `${HEAD}
in vec2 aCorner;
in vec3 aStamp;
uniform vec2 uSize;
out vec2 vAt;
void main() {
  vAt = aCorner * 2.0 - 1.0;
  vec2 screen = (aStamp.xy + vAt * aStamp.z) / uSize * 2.0 - 1.0;
  // Si scrive dritto nel campo: qui la y va verso il basso come nella pagina.
  gl_Position = vec4(screen, 0.0, 1.0);
}`;
const STAMP = `${HEAD}
in vec2 vAt;
out vec4 color;
void main() { color = vec4(clamp(1.0 - length(vAt), 0.0, 1.0)); }`;

type Uniforms = Record<string, WebGLUniformLocation>;
interface Program {
  program: WebGLProgram;
  at: Uniforms;
}
interface Plate {
  picture: WebGLTexture;
  /** Il tratto a mano: un canale solo. */
  lines: WebGLTexture;
  figure: WebGLTexture;
  tone: readonly number[];
}

const TONES = tones as unknown as Partial<Record<ArtifactType, readonly number[]>>;
const DEFAULT_TONE = [0.08, 0.7, 0.03, 0.9] as const;

export class PagePrinter {
  private readonly gl: WebGL2RenderingContext;
  private readonly paper: Program;
  private readonly panel: Program;
  private readonly figure: Program;
  private readonly stamp: Program;
  private readonly quad: WebGLVertexArrayObject;
  private readonly stamps: WebGLVertexArrayObject;
  private readonly stampBuffer: WebGLBuffer;
  private readonly stampData = new Float32Array(MAX_STAMPS * 3);
  private readonly grain: WebGLTexture;
  private readonly field: WebGLTexture;
  private readonly fieldTarget: WebGLFramebuffer;
  private readonly blank: WebGLTexture;
  private readonly plates = new Map<ArtifactType, Plate>();
  private readonly loading = new Map<ArtifactType, Promise<void>>();
  private size = { width: 1, height: 1, ratio: 1 };
  private hadPaint = true;
  private disposed = false;

  /** Lancia se il browser non ha WebGL2: chi chiama mostra le immagini a colori. */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly folder: string,
    /** Sui telefoni bastano immagini a metà misura. */
    private readonly isLight: boolean,
  ) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 assente');
    this.gl = gl;
    this.paper = this.link(VERTEX, PAPER);
    this.panel = this.link(VERTEX, PANEL);
    this.figure = this.link(VERTEX, FIGURE);
    this.stamp = this.link(STAMP_VERTEX, STAMP);

    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = (): void => {
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    };
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    corner();
    this.stamps = gl.createVertexArray();
    gl.bindVertexArray(this.stamps);
    corner();
    this.stampBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stampBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.stampData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);

    this.grain = this.texture(gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, GRAIN_SIZE, GRAIN_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, grainPixels());
    gl.generateMipmap(gl.TEXTURE_2D);
    this.field = this.texture(gl.CLAMP_TO_EDGE, false);
    this.fieldTarget = gl.createFramebuffer();
    this.blank = this.texture(gl.CLAMP_TO_EDGE, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  private link(vertex: string, fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'aCorner');
    gl.bindAttribLocation(program, 1, 'aStamp');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const logs = gl.getAttachedShaders(program)!.map((shader) => gl.getShaderInfoLog(shader));
      throw new Error(`tavola: shader non valido ${[gl.getProgramInfoLog(program), ...logs].join(' ')}`);
    }
    const at: Uniforms = {};
    for (let i = 0; i < (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number); i++) {
      const { name } = gl.getActiveUniform(program, i)!;
      at[name] = gl.getUniformLocation(program, name)!;
    }
    gl.useProgram(program);
    const units: Record<string, number> = { uGrain: 0, uPaint: 1, uPicture: 2, uLines: 3, uFigure: 2 };
    for (const [name, unit] of Object.entries(units)) if (at[name]) gl.uniform1i(at[name], unit);
    return { program, at };
  }

  private texture(wrap: number, hasMips = true): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, hasMips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  }

  // ------------------------------------------------------------------ immagini

  has(artifact: ArtifactType): boolean {
    return this.plates.has(artifact);
  }

  /** Scarica le immagini di un progetto e le mette sulla scheda grafica. Se mancano, il riquadro resta di carta bianca. */
  load(artifact: ArtifactType): Promise<void> {
    const running = this.loading.get(artifact);
    if (running) return running;
    const job = this.fetchPlate(artifact).catch((error: unknown) => {
      this.loading.delete(artifact);
      console.warn(`[cell-break] immagini della tavola "${artifact}" non disponibili`, error);
    });
    this.loading.set(artifact, job);
    return job;
  }

  private async fetchPlate(artifact: ArtifactType): Promise<void> {
    const read = async (url: string): Promise<Blob> => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return response.blob();
    };
    const [sheet, cut] = await Promise.all(platesOf(this.folder, artifact).map(read) as [Promise<Blob>, Promise<Blob>]);
    const { width, height } = PICTURE;
    const scale = this.isLight ? 0.5 : 1;
    const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
    const resize = { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' } as const;
    const [painted, drawn, figure] = await Promise.all([
      createImageBitmap(sheet, 0, 0, width, height, resize),
      createImageBitmap(sheet, 0, height, width, height, resize),
      createImageBitmap(cut, { premultiplyAlpha: 'premultiply' }),
    ]);
    if (this.disposed) return;

    const { gl } = this;
    const plate = (bitmap: ImageBitmap, internal: number, format: number, wrap: number): WebGLTexture => {
      const texture = this.texture(wrap);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, format, gl.UNSIGNED_BYTE, bitmap);
      gl.generateMipmap(gl.TEXTURE_2D);
      bitmap.close();
      return texture;
    };
    this.plates.set(artifact, {
      picture: plate(painted, gl.RGBA8, gl.RGBA, gl.MIRRORED_REPEAT),
      lines: plate(drawn, gl.R8, gl.RED, gl.MIRRORED_REPEAT),
      figure: plate(figure, gl.RGBA8, gl.RGBA, gl.CLAMP_TO_EDGE),
      tone: TONES[artifact] ?? DEFAULT_TONE,
    });
  }

  // ------------------------------------------------------------------ stampa

  resize(width: number, height: number, ratio: number): void {
    const { gl, canvas } = this;
    this.size = { width, height, ratio };
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    gl.bindTexture(gl.TEXTURE_2D, this.field);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, Math.ceil(width * PAINT_SCALE), Math.ceil(height * PAINT_SCALE), 0, gl.RED, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fieldTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.field, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.hadPaint = true;
  }

  /** Le macchie del pennello: terne x, y, raggio in pixel di pagina. Dove si sovrappongono vince la più profonda. */
  private paintField(brush: readonly number[]): void {
    const count = Math.min(MAX_STAMPS, Math.floor(brush.length / 3));
    if (count === 0 && !this.hadPaint) return;
    this.hadPaint = count > 0;
    const { gl, stamp, size } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fieldTarget);
    gl.viewport(0, 0, Math.ceil(size.width * PAINT_SCALE), Math.ceil(size.height * PAINT_SCALE));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (count > 0) {
      this.stampData.set(brush.slice(0, count * 3));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.stampBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.stampData, 0, count * 3);
      gl.useProgram(stamp.program);
      gl.uniform2f(stamp.at.uSize!, size.width, size.height);
      gl.bindVertexArray(this.stamps);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** `boil` cambia a ogni disegno; `lead` è il riquadro davanti a tutti, quello il cui oggetto può uscire sui vicini. */
  draw(options: {
    prints: readonly Print[];
    brush: readonly number[];
    view: View;
    frame: Box;
    gutter: number;
    border: number;
    dots: number;
    boil: number;
    lead: number | null;
    paper: readonly [number, number, number];
    ink: readonly [number, number, number];
  }): void {
    const { gl, size } = this;
    if (gl.isContextLost()) return;
    const { prints, view, frame, gutter } = options;
    this.paintField(options.brush);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.grain);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.field);

    const use = ({ program, at }: Program): Uniforms => {
      gl.useProgram(program);
      gl.uniform3f(at.uView!, view.x, view.y, view.k);
      gl.uniform2f(at.uSize!, size.width, size.height);
      if (at.uScale) gl.uniform1f(at.uScale, view.k * size.ratio);
      if (at.uPaper) gl.uniform3f(at.uPaper, ...options.paper);
      if (at.uInk) gl.uniform3f(at.uInk, ...options.ink);
      if (at.uDots) gl.uniform1f(at.uDots, options.dots);
      if (at.uFrame) gl.uniform4f(at.uFrame, frame.x, frame.y, frame.w, frame.h);
      return at;
    };
    /** Fuori dallo schermo non si disegna: durante il tuffo resta quasi un riquadro solo. */
    const isSeen = (x: number, y: number, w: number, h: number): boolean =>
      (x + w) * view.k + view.x > 0 && x * view.k + view.x < size.width && (y + h) * view.k + view.y > 0 && y * view.k + view.y < size.height;

    const sheet = use(this.paper);
    gl.uniform4f(sheet.uQuad!, -view.x / view.k, -view.y / view.k, size.width / view.k, size.height / view.k);
    gl.uniform1f(sheet.uSlant!, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Ogni riquadro porta con sé metà del bordo bianco intorno.
    const at = use(this.panel);
    gl.uniform1f(at.uBorder!, options.border);
    gl.uniform1f(at.uBoil!, options.boil);
    const margin = gutter / 2 + 1;
    for (const { artifact, cell, still, flood, slip, live, inked, mark, accent } of prints) {
      const lean = (cell.h * TAN) / 2;
      if (!isSeen(cell.x - lean, cell.y, cell.w + lean * 2, cell.h)) continue;
      const plate = this.plates.get(artifact);
      gl.uniform4f(at.uQuad!, cell.x - margin, cell.y - margin, cell.w + margin * 2, cell.h + margin * 2);
      gl.uniform4f(at.uBox!, cell.x, cell.y, cell.w, cell.h);
      gl.uniform1f(at.uSlant!, TAN * cell.slant);
      gl.uniform3f(at.uStill!, still.x, still.y, still.height);
      gl.uniform2f(at.uTone!, plate?.tone[0] ?? 0, plate?.tone[1] ?? 1);
      gl.uniform3f(at.uFlood!, flood.x, flood.y, flood.r);
      gl.uniform2f(at.uSlip!, slip.x, slip.y);
      gl.uniform1f(at.uLive!, live);
      gl.uniform1f(at.uInked!, inked);
      gl.uniform1f(at.uMark!, mark);
      gl.uniform3f(at.uAccent!, ...accent);
      gl.uniform1f(at.uHasPicture!, plate ? 1 : 0);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, plate?.picture ?? this.blank);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, plate?.lines ?? this.blank);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    const by = use(this.figure);
    gl.uniform1f(by.uSlant!, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE2);
    const ordered = options.lead === null ? prints : [...prints.filter((_, i) => i !== options.lead), prints[options.lead]!];
    for (const { artifact, cell, still, flood, slip, live, inked, hop } of ordered) {
      const plate = this.plates.get(artifact);
      if (!plate || live >= 1) continue;
      const side = still.height * (1 + hop);
      const [x, y] = [still.x, still.y - hop * still.height * 0.24];
      if (!isSeen(x - side / 2, y - side / 2, side, side)) continue;
      gl.uniform4f(by.uBox!, cell.x, cell.y, cell.w, cell.h);
      gl.uniform1f(by.uCellSlant!, TAN * cell.slant);
      gl.uniform2f(by.uTone!, plate.tone[2]!, plate.tone[3]!);
      gl.uniform3f(by.uFlood!, flood.x, flood.y, flood.r);
      gl.uniform2f(by.uSlip!, slip.x, slip.y);
      gl.uniform1f(by.uLive!, live);
      gl.uniform1f(by.uInked!, inked);
      // Sul telefono l'oggetto è più alto della vignetta: lì si gonfia ma resta dentro, altrimenti uscirebbe tagliato dritto.
      const isFree = hop > 0.004 && side * 0.8 < cell.h * 1.3;
      gl.uniform1f(by.uPop!, isFree ? hop * still.height * 1.6 : -options.border);
      gl.bindTexture(gl.TEXTURE_2D, plate.figure);
      // Fuori dal foglio l'oggetto fa ombra: netta, come tutte quelle del sito.
      for (const isShadow of isFree && hop > 0.02 ? [true, false] : [false]) {
        const drop = isShadow ? hop * still.height * 0.16 : 0;
        gl.uniform1f(by.uShadow!, isShadow ? 1 : 0);
        gl.uniform3f(by.uStill!, x + drop, y + drop, side);
        gl.uniform4f(by.uQuad!, x + drop - side / 2, y + drop - side / 2, side, side);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.disposed = true;
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
