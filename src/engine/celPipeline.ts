import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  packNormalToRGB,
  dot,
  float,
  floor,
  fract,
  Fn,
  fwidth,
  int,
  length,
  max,
  mix,
  mrt,
  normalize,
  normalLocal,
  normalView,
  normalWorld,
  output,
  pass,
  perspectiveDepthToViewZ,
  positionLocal,
  positionWorld,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  uniformArray,
  userData,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { buildPalette, hexToLinear, SLOTS, type EngineTheme, type SlotName, slotIndex } from './palette';

/**
 * True cel-shading in TSL. Un solo materiale per tutte le superfici: colore, ID e luminosità
 * viaggiano nell'attributo `aCel` (slot, id, emissione, -), quindi le geometrie si fondono per
 * pezzo e la GPU compila una sola pipeline per tutti e cinque gli artefatti.
 */

type Vec3Node = THREE.Node<'vec3'>;
type FloatNode = THREE.Node<'float'>;

const TOON_EDGE = 0.01;
const LIT_LEVEL = 0.35;
const SHADE_LEVEL = -0.15;

function createUniforms() {
  const bands = (): THREE.Vector3[] => SLOTS.map(() => new THREE.Vector3(1, 1, 1));
  const lit = bands();
  const mid = bands();
  const shade = bands();
  return {
    bands: { lit, mid, shade },
    palLit: uniformArray(lit, 'vec3'),
    palMid: uniformArray(mid, 'vec3'),
    palShade: uniformArray(shade, 'vec3'),
    keyLightDir: uniform(new THREE.Vector3(-0.68, 0.62, 0.46).normalize()),
    rimLightDir: uniform(new THREE.Vector3(0.82, 0.42, -0.35).normalize()),
    dotSpacing: uniform(7),
    hdrBoost: uniform(1),
    hdrRimColor: uniform(new THREE.Vector3(1, 1, 1)),
    /** Bassi reali dall'AnalyserNode, già campionati a 12 Hz dal motore. */
    audioBass: uniform(0),
    /** 1 mentre ON AIR è acceso: il rim-light passa a piena potenza. */
    rimPower: uniform(0.75),
    ink: uniform(new THREE.Vector3(0, 0, 0)),
    keyline: uniform(new THREE.Vector3(1, 1, 1)),
    outlineThickness: uniform(1.5),
    silhouette: uniform(3),
    keylineWidth: uniform(6),
    keylineOpacity: uniform(1),
    baseDepthThresh: uniform(0.0025),
    normalThresh: uniform(0.35),
    partIdThresh: uniform(0.05),
    cameraNear: uniform(0.1),
    cameraFar: uniform(40),
    tanHalfFov: uniform(0.344),
    hullThickness: uniform(0.014),
  };
}

export type CelUniforms = ReturnType<typeof createUniforms>;

/** Codifica (slot, id pezzo, emissione) nell'attributo per-vertice letto dallo shader. */
export function writeCelAttribute(
  geometry: THREE.BufferGeometry,
  slot: SlotName,
  partSeed: number,
  emissive: number,
): void {
  const count = geometry.getAttribute('position').count;
  const data = new Float32Array(count * 4);
  const index = slotIndex(slot);
  for (let i = 0; i < count; i++) {
    data[i * 4] = index;
    data[i * 4 + 1] = partSeed;
    data[i * 4 + 2] = emissive;
  }
  geometry.setAttribute('aCel', new THREE.BufferAttribute(data, 4));
}

export class CelMaterials {
  readonly uniforms: CelUniforms = createUniforms();
  /** Materiale unico per tutte le superfici solide. */
  readonly solid: THREE.MeshBasicNodeMaterial;
  /** Contorno a guscio invertito, usato solo se l'MRT non è disponibile. */
  readonly hull: THREE.MeshBasicNodeMaterial;
  private readonly screens = new Set<THREE.MeshBasicNodeMaterial>();
  private readonly partIdNode: THREE.Node<'vec4'>;

  constructor() {
    const u = this.uniforms;
    const cel = attribute<'vec4'>('aCel', 'vec4');
    const slot = int(cel.x.add(0.5));
    const seed = cel.y;
    // Passi irrazionali diversi per canale: due id vicini non danno mai colori vicini.
    this.partIdNode = varying(
      vec4(fract(seed.mul(0.6180339)), fract(seed.mul(0.7548776)), fract(seed.mul(0.5698402)), 1),
      'vPartId',
    ) as unknown as THREE.Node<'vec4'>;

    const lit = varying(u.palLit.element(slot) as unknown as Vec3Node, 'vLit') as unknown as Vec3Node;
    const mid = varying(u.palMid.element(slot) as unknown as Vec3Node, 'vMid') as unknown as Vec3Node;
    const shade = varying(u.palShade.element(slot) as unknown as Vec3Node, 'vShade') as unknown as Vec3Node;
    const emissive = varying(cel.z, 'vEmissive') as unknown as FloatNode;
    const glow = userData('glow', 'float') as unknown as FloatNode;
    const hover = userData('hover', 'float') as unknown as FloatNode;

    this.solid = new THREE.MeshBasicNodeMaterial();
    this.solid.name = 'cel-solid';
    this.solid.colorNode = this.shadeNode(lit, mid, shade, emissive.mul(glow), hover);
    this.solid.mrtNode = mrt({ partId: this.partIdNode });

    this.hull = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
    this.hull.name = 'cel-hull';
    this.hull.positionNode = positionLocal.add(normalLocal.mul(u.hullThickness));
    this.hull.colorNode = vec4(u.ink, 1);
  }

  private shadeNode(
    lit: Vec3Node,
    mid: Vec3Node,
    shade: Vec3Node,
    glow: FloatNode,
    hover: FloatNode,
  ): THREE.Node<'vec4'> {
    const u = this.uniforms;
    return Fn(() => {
      const N = normalize(normalWorld).toVar();
      const V = normalize(cameraPosition.sub(positionWorld)).toVar();
      const L = normalize(u.keyLightDir);

      // 1. Rampa toon a tre bande, con bordo appena più largo di un pixel.
      const ndl = dot(N, L).toVar();
      const isLit = smoothstep(LIT_LEVEL - TOON_EDGE, LIT_LEVEL + TOON_EDGE, ndl);
      const isMid = smoothstep(SHADE_LEVEL - TOON_EDGE, SHADE_LEVEL + TOON_EDGE, ndl);

      // 2. Retino manga: griglia a 45° in pixel schermo, solo nell'ombra profonda.
      //    I punti crescono con la profondità dell'ombra, come in una retinatura vera.
      const px = screenCoordinate.xy.div(u.dotSpacing);
      const grid = vec2(px.x.add(px.y), px.y.sub(px.x)).mul(Math.SQRT1_2);
      const d = length(fract(grid).sub(0.5)).toVar();
      const aa = max(fwidth(d), 0.001);
      const depth = float(SHADE_LEVEL).sub(ndl).div(1 + SHADE_LEVEL).clamp(0, 1);
      const radius = mix(0.24, 0.5, depth);
      const dots = float(1).sub(smoothstep(radius.sub(aa), radius.add(aa), d));
      const shadow = mix(shade, shade.mul(0.36), dots);

      const toon = mix(mix(shadow, mid, isMid), lit, isLit).toVar();

      // 3. Speculare netto e rim-light Fresnel dal lato opposto alla luce principale.
      const H = normalize(L.add(V));
      const spec = step(0.92, dot(N, H)).mul(isLit);
      const lifted = mix(lit, vec3(1), 0.4);
      const surface = mix(toon, lifted, spec.mul(0.85));

      // 4. Pulsazione "on twos": quattro gradini, mai una sfumatura.
      const pulse = floor(u.audioBass.mul(4)).div(4);
      const facing = max(dot(N, V), 0);
      const rimMask = step(0.68, float(1).sub(facing)).mul(step(0.48, dot(N, normalize(u.rimLightDir))));
      const rimAmount = rimMask.mul(u.rimPower.add(pulse.mul(0.35))).clamp(0, 1.4);
      const rim = u.hdrRimColor.mul(u.hdrBoost);
      const withRim = mix(surface, rim, rimAmount.min(1)).add(rim.mul(rimAmount.sub(1).max(0)));

      // Superfici accese e pezzo sotto il cursore.
      const lightUp = lit.mul(u.hdrBoost.mul(1.12));
      const glowing = mix(withRim, lightUp, glow.clamp(0, 1));
      // Sulle superfici già bianche schiarire non si vedrebbe: lì il cursore tinge d'accento.
      const isPale = step(0.72, dot(glowing, vec3(0.2126, 0.7152, 0.0722)));
      const hoverTint = mix(vec3(1), u.hdrRimColor.min(1), isPale);
      return vec4(mix(glowing, mix(glowing, hoverTint, isPale.mul(0.2).add(0.28)), hover.clamp(0, 1)), 1);
    })() as unknown as THREE.Node<'vec4'>;
  }

  /** Superficie luminosa con texture (schermi, etichette, display). Vuole `aCel` e `uv` nella geometria. */
  screen(map: THREE.Texture, options: { boost?: number; lit?: boolean } = {}): THREE.MeshBasicNodeMaterial {
    const u = this.uniforms;
    const material = new THREE.MeshBasicNodeMaterial();
    material.name = 'cel-screen';
    const texel = texture(map, uv());
    const hover = userData('hover', 'float') as unknown as FloatNode;
    const boost = float(options.boost ?? 1);
    let rgb = texel.rgb.mul(options.lit ? boost : boost.mul(u.hdrBoost.mul(0.35).add(0.65)));
    if (options.lit) {
      // Le etichette stampate prendono le stesse bande tonali della superficie su cui stanno.
      const ndl = dot(normalize(normalWorld), normalize(u.keyLightDir));
      const isLit = smoothstep(LIT_LEVEL - TOON_EDGE, LIT_LEVEL + TOON_EDGE, ndl);
      const isMid = smoothstep(SHADE_LEVEL - TOON_EDGE, SHADE_LEVEL + TOON_EDGE, ndl);
      rgb = rgb.mul(mix(mix(0.32, 0.62, isMid), 1, isLit));
    }
    material.colorNode = vec4(mix(rgb, vec3(1), hover.mul(0.18)), 1);
    material.mrtNode = mrt({ partId: this.partIdNode });
    this.screens.add(material);
    return material;
  }

  setTheme(theme: EngineTheme, wideGamut: boolean): void {
    const u = this.uniforms;
    buildPalette(theme, wideGamut).forEach((bands, i) => {
      u.bands.lit[i]?.fromArray(bands.lit);
      u.bands.mid[i]?.fromArray(bands.mid);
      u.bands.shade[i]?.fromArray(bands.shade);
    });
    u.hdrRimColor.value.fromArray(theme.hdrRimRgb);
    u.ink.value.fromArray(hexToLinear(theme.inkHex));
    const chalk = u.bands.lit[slotIndex('chalk')];
    if (chalk) u.keyline.value.copy(chalk);
  }

  dispose(): void {
    this.solid.dispose();
    this.hull.dispose();
    for (const material of this.screens) material.dispose();
    this.screens.clear();
  }
}

// ------------------------------------------------------------------ passata finale

const DISC: readonly (readonly [number, number])[] = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

export interface CelComposer {
  render(): void;
  compile(renderer: THREE.WebGPURenderer): Promise<void>;
  dispose(): void;
}

/**
 * Passata scena con MRT (colore, normali, id pezzo) e contorni a china con kernel Roberts Cross.
 * Lancia se il dispositivo non può gestire tre target: chi chiama ripiega sul guscio invertito.
 */
export function createCelComposer(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  materials: CelMaterials,
): CelComposer {
  const u = materials.uniforms;
  const scenePass = pass(scene, camera);
  scenePass.setMRT(
    mrt({
      output,
      normal: vec4(packNormalToRGB(normalView), 1),
      partId: vec4(0, 0, 0, 1),
    }),
  );
  const colorTex = scenePass.getTextureNode('output');
  const normalTex = scenePass.getTextureNode('normal');
  const partTex = scenePass.getTextureNode('partId');
  const depthTex = scenePass.getTextureNode('depth');
  // Normali e id non hanno bisogno di mezza precisione: un terzo della banda in meno.
  scenePass.getTexture('normal').type = THREE.UnsignedByteType;
  scenePass.getTexture('partId').type = THREE.UnsignedByteType;

  const composite = Fn(() => {
    const texel = vec2(1).div(screenSize);
    const at = (x: number, y: number, radius: FloatNode): THREE.Node<'vec2'> =>
      screenUV.add(texel.mul(vec2(x, y)).mul(radius)) as unknown as THREE.Node<'vec2'>;

    const base = colorTex.sample(screenUV).toVar();
    const half = u.outlineThickness.mul(0.5) as unknown as FloatNode;
    const uvs = [at(-1, -1, half), at(1, 1, half), at(1, -1, half), at(-1, 1, half)] as const;

    // Roberts Cross: due differenze diagonali per ogni segnale.
    const viewZ = uvs.map((p) =>
      perspectiveDepthToViewZ(depthTex.sample(p).r, u.cameraNear, u.cameraFar).toVar(),
    ) as unknown as [FloatNode, FloatNode, FloatNode, FloatNode];
    const normals = uvs.map((p) => normalTex.sample(p).rgb.mul(2).sub(1).toVar()) as unknown as [
      Vec3Node,
      Vec3Node,
      Vec3Node,
      Vec3Node,
    ];
    const ids = uvs.map((p) => partTex.sample(p).rgb.toVar()) as unknown as [Vec3Node, Vec3Node, Vec3Node, Vec3Node];

    const near = max(max(viewZ[0], viewZ[1]), max(viewZ[2], viewZ[3])).negate();
    const depthDiff = length(vec2(viewZ[0].sub(viewZ[1]), viewZ[2].sub(viewZ[3]))).div(near);
    const normalDiff = max(length(normals[0].sub(normals[1])), length(normals[2].sub(normals[3])));
    const idDiff = max(length(ids[0].sub(ids[1])), length(ids[2].sub(ids[3])));

    // Protezione grazing-angle: sui lati inclinati la profondità cambia in fretta anche senza spigoli.
    const ndc = screenUV.mul(2).sub(1);
    const aspect = screenSize.x.div(screenSize.y);
    const viewDir = normalize(
      vec3(ndc.x.mul(aspect).mul(u.tanHalfFov).negate(), ndc.y.mul(u.tanHalfFov), 1),
    );
    const N = normalize(normalTex.sample(screenUV).rgb.mul(2).sub(1).add(vec3(0, 0, 0.0001)));
    const facing = abs(dot(N, viewDir));
    // Oltre alla modulazione di base, la soglia non scende mai sotto la pendenza vera del piano:
    // un piano inclinato, da solo, non può mai superarla.
    const pixelAngle = u.tanHalfFov.mul(2).div(screenSize.y);
    const slope = sqrt(float(1).sub(facing.mul(facing)).max(0)).div(facing.max(0.04));
    const planar = u.outlineThickness.mul(1.415).mul(pixelAngle).mul(slope);
    const depthThresh = max(u.baseDepthThresh.mul(float(1).add(float(1).sub(facing).mul(4))), planar.mul(1.7));

    const depthEdge = smoothstep(depthThresh.mul(0.85), depthThresh.mul(1.6), depthDiff);
    const normalEdge = smoothstep(u.normalThresh.mul(0.8), u.normalThresh.mul(1.4), normalDiff);
    const partEdge = smoothstep(u.partIdThresh, u.partIdThresh.mul(4), idDiff);
    const edge = max(depthEdge, max(normalEdge, partEdge)).mul(base.a);
    const inked = mix(base.rgb, u.ink.mul(base.a), edge);

    // Silhouette più spessa delle linee interne, poi filetto bianco da adesivo.
    let outer = float(0) as unknown as FloatNode;
    let sticker = float(0) as unknown as FloatNode;
    for (const [x, y] of DISC) {
      outer = max(outer, colorTex.sample(at(x, y, u.silhouette as unknown as FloatNode)).a) as unknown as FloatNode;
      sticker = max(sticker, colorTex.sample(at(x, y, u.keylineWidth as unknown as FloatNode)).a) as unknown as FloatNode;
    }
    const inkAlpha = outer.mul(float(1).sub(base.a));
    const rgb1 = inked.add(u.ink.mul(inkAlpha));
    const a1 = base.a.add(inkAlpha);
    const stickerAlpha = max(sticker, outer).mul(float(1).sub(a1)).mul(u.keylineOpacity);
    return vec4(rgb1.add(u.keyline.mul(stickerAlpha)), a1.add(stickerAlpha));
  });

  const pipeline = new THREE.RenderPipeline(renderer, composite());
  return {
    render: () => pipeline.render(),
    compile: (target) => scenePass.compileAsync(target),
    dispose: () => {
      pipeline.dispose();
      scenePass.dispose();
    },
  };
}
