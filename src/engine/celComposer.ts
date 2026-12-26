import * as THREE from 'three/webgpu';
import {
  abs,
  dot,
  float,
  Fn,
  fract,
  fwidth,
  length,
  max,
  min,
  mix,
  mrt,
  normalize,
  normalView,
  output,
  packNormalToRGB,
  pass,
  perspectiveDepthToViewZ,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  sqrt,
  step,
  texture,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { CelMaterials, FloatNode, Vec2Node, Vec3Node } from './celPipeline';
import { slotIndex } from './palette';

/**
 * Passata finale della base. La scena arriva in tre immagini (colore, normali, id) e qui diventa una tavola:
 * l'oggetto ha la china nera e il filetto da adesivo, il set è dipinto dentro il taglio diagonale
 * e soltanto disegnato, come su carta nera, tutto intorno.
 */

const DISC: readonly (readonly [number, number])[] = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

/** Pendenza del taglio: la stessa `--tan` del CSS (14°). */
export const CUT_TAN = 0.2493;
const LUMA = vec3(0.2126, 0.7152, 0.0722);

export interface CelComposer {
  render(): void;
  /** Compila gli shader di un pezzo di scena, anche nascosto, a fettine tra un fotogramma e l'altro: quando appare non c'è uno scatto. */
  compile(object: THREE.Object3D): Promise<void>;
  /** Dove il puntatore ha passato il pennello: lì il disegno prende colore. */
  setTrail(map: THREE.Texture): void;
  dispose(): void;
}

/** Lancia se il dispositivo non può gestire tre target: chi chiama ripiega sul guscio invertito. */
export function createCelComposer(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  materials: CelMaterials,
): CelComposer {
  const u = materials.uniforms;
  const scenePass = pass(scene, camera);
  // Un fascio di luce o un fumo trasparente deve lasciare intatti normali e id di ciò che ha dietro: anche lì vale la fusione del materiale.
  const asMaterial = new THREE.BlendMode(THREE.MaterialBlending);
  scenePass.setMRT(
    mrt({
      output,
      normal: vec4(packNormalToRGB(normalView), 1),
      partId: vec4(0, 0, 0, 1),
    })
      .setBlendMode('normal', asMaterial)
      .setBlendMode('partId', asMaterial)
      // Dove non c'è niente non c'è nemmeno l'oggetto: con l'alfa a 1 il vuoto avrebbe il suo filetto bianco.
      .setClearColor('normal', 0x000000, 0)
      .setClearColor('partId', 0x000000, 0),
  );
  const colorTex = scenePass.getTextureNode('output');
  const normalTex = scenePass.getTextureNode('normal');
  const partTex = scenePass.getTextureNode('partId');
  const depthTex = scenePass.getTextureNode('depth');
  // Normali e id non hanno bisogno di mezza precisione: un terzo della banda in meno.
  scenePass.getTexture('normal').type = THREE.UnsignedByteType;
  scenePass.getTexture('partId').type = THREE.UnsignedByteType;

  // La pennellata vera arriva con `setTrail` prima del primo fotogramma: è l'immagine di un render target, come quella che la sostituirà.
  const nothing = new THREE.RenderTarget(1, 1, { depthBuffer: false });
  const trail = texture(nothing.texture);

  const composite = Fn(() => {
    const texel = vec2(1).div(screenSize);
    const aspect = screenSize.x.div(screenSize.y);
    // Coordinate con pixel quadrati, 1 = altezza dello schermo: la grana non si stira.
    const square = vec2(screenUV.x.mul(aspect), screenUV.y).toVar();
    // Tre disegni a rotazione, come in un'animazione ripassata a mano.
    const redraw = vec2(u.drawing.mul(0.371), u.drawing.mul(0.617));
    const wobble = texture(materials.grain, square.mul(2.2).add(redraw)).toVar();
    const paperGrain = texture(materials.grain, square.mul(3.1)).toVar();

    const base = colorTex.sample(screenUV).toVar();
    const surface = normalTex.sample(screenUV).toVar();
    const hero = partTex.sample(screenUV).a.toVar();
    const isLocked = smoothstep(0.22, 0.4, surface.a).toVar();

    // La china dell'oggetto e del titolo è ferma; quella del set balla di un pixel a ogni disegno.
    const shake = wobble.rb.sub(0.5).mul(texel).mul(u.outlineThickness).mul(2.4).mul(float(1).sub(isLocked)) as unknown as Vec2Node;
    const at = (x: number, y: number, radius: FloatNode): Vec2Node => screenUV.add(texel.mul(vec2(x, y)).mul(radius)) as unknown as Vec2Node;
    const half = u.outlineThickness.mul(0.5) as unknown as FloatNode;
    const uvs = [at(-1, -1, half), at(1, 1, half), at(1, -1, half), at(-1, 1, half)].map((p) => p.add(shake).toVar()) as unknown as [Vec2Node, Vec2Node, Vec2Node, Vec2Node];

    // Roberts Cross: due differenze diagonali per ogni segnale.
    const viewZ = uvs.map((p) => perspectiveDepthToViewZ(depthTex.sample(p).r, u.cameraNear, u.cameraFar).toVar()) as unknown as [
      FloatNode,
      FloatNode,
      FloatNode,
      FloatNode,
    ];
    const surfaces = uvs.map((p) => normalTex.sample(p).toVar());
    const normals = surfaces.map(({ rgb }) => rgb.mul(2).sub(1).toVar()) as unknown as [Vec3Node, Vec3Node, Vec3Node, Vec3Node];
    // Una quinta davanti all'oggetto ha l'alfa a metà. Ce l'ha anche il pixel sul bordo del titolo, ma non i suoi vicini: contano loro.
    const isFront = surfaces
      .map(({ a }) => smoothstep(0.22, 0.4, a).mul(float(1).sub(smoothstep(0.6, 0.85, a))))
      .reduce((least, front) => min(least, front) as unknown as typeof front);
    const ids = uvs.map((p) => partTex.sample(p).rgb.toVar()) as unknown as [Vec3Node, Vec3Node, Vec3Node, Vec3Node];

    const near = max(max(viewZ[0], viewZ[1]), max(viewZ[2], viewZ[3])).negate().toVar();
    const depthDiff = length(vec2(viewZ[0].sub(viewZ[1]), viewZ[2].sub(viewZ[3]))).div(near);
    const normalDiff = max(length(normals[0].sub(normals[1])), length(normals[2].sub(normals[3])));
    const idDiff = max(length(ids[0].sub(ids[1])), length(ids[2].sub(ids[3])));

    // Protezione grazing-angle: sui lati inclinati la profondità cambia in fretta anche senza spigoli.
    const ndc = screenUV.mul(2).sub(1);
    const viewDir = normalize(vec3(ndc.x.mul(aspect).mul(u.tanHalfFov).negate(), ndc.y.mul(u.tanHalfFov), 1));
    const N = normalize(surface.rgb.mul(2).sub(1).add(vec3(0, 0, 0.0001)));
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
    const edge = max(depthEdge, max(normalEdge, partEdge)).mul(base.a).toVar();

    // ---- il taglio: dentro è dipinto, fuori è disegnato
    const along = screenUV.x.sub(0.5).mul(aspect).add(screenUV.y.sub(0.5).mul(CUT_TAN)).toVar();
    const pixel = float(1).div(screenSize.y);
    const isAfter = (edgeAt: THREE.Node): FloatNode => smoothstep(pixel.negate(), pixel, along.sub(edgeAt as unknown as FloatNode)) as unknown as FloatNode;
    // Due schegge staccate dal bordo sinistro, come carta tagliata in fretta.
    const strip = (from: number, to: number): FloatNode => isAfter(u.cut.x.sub(from)).mul(float(1).sub(isAfter(u.cut.x.sub(to)))) as unknown as FloatNode;
    const left = max(isAfter(u.cut.x), max(strip(0.044, 0.03), strip(0.0585, 0.0535)));
    // A destra il colore si consuma in un retino: punti sempre più piccoli sul foglio.
    const dotUv = screenCoordinate.xy.div(u.cutDots);
    const dotGrid = vec2(dotUv.x.add(dotUv.y), dotUv.y.sub(dotUv.x)).mul(Math.SQRT1_2);
    const dotAt = length(fract(dotGrid).sub(0.5)).toVar();
    const fade = float(1).sub(along.sub(u.cut.y).div(u.cut.z)).toVar();
    const dotAa = max(fwidth(dotAt), 0.001);
    const radius = fade.clamp(0, 1).mul(0.74);
    const dots = float(1).sub(smoothstep(radius.sub(dotAa), radius.add(dotAa), dotAt)).mul(step(0.02, fade));
    const right = max(step(1, fade), dots);
    // La pennellata del puntatore: il bordo lo decide la grana, non un cerchio.
    const wet = trail.sample(screenUV).r.add(paperGrain.g.sub(0.5).mul(0.5)).add(wobble.r.sub(0.5).mul(0.12));
    const brushed = smoothstep(0.44, 0.52, wet).mul(step(0.02, trail.sample(screenUV).r));
    const painted = max(max(left.mul(right), brushed), smoothstep(0.98, 1, u.cut.w)).toVar();

    // ---- set dipinto: contorno del colore stesso, più scuro, che si perde in lontananza
    const distance = smoothstep(7, 30, near.sub(u.back));
    const empty = mix(u.palLit.element(slotIndex('accent')) as unknown as Vec3Node, u.sheet, u.blank);
    const setColor = mix(empty, base.rgb.div(max(base.a, 0.001)), base.a);
    const setInk = mix(setColor.mul(0.2), u.ink, 0.3);
    const setPainted = mix(setColor, setInk, edge.mul(mix(0.92, 0.16, distance))).mul(paperGrain.b.sub(0.5).mul(0.09).add(1));

    // ---- set disegnato: gesso colorato su carta nera, con le luci tratteggiate
    const luma = dot(setColor, LUMA);
    const light = smoothstep(0.1, 0.75, luma);
    const hatchAt = screenCoordinate.x.add(screenCoordinate.y.mul(1.25)).div(u.dotSpacing.mul(1.15)).add(wobble.r.mul(1.1));
    const stroke = abs(fract(hatchAt).sub(0.5)).mul(2);
    const hatch = smoothstep(0.52, 0.72, stroke.add(light.mul(0.36)).sub(0.18)).mul(smoothstep(0.22, 0.62, paperGrain.g.add(light.mul(0.3)))).mul(light);
    // Verso i lati il disegno si ritira, e dove c'è il testo qualcuno ha passato la mano: il bordo è a strisce, e resta la polvere.
    const palm = texture(materials.grain, vec2(square.x.sub(square.y.mul(0.36)).mul(0.5), square.y.add(square.x.mul(0.36)).mul(1.15)));
    const beyond = (away: THREE.Node): FloatNode => smoothstep(-0.03, 0.03, (away as unknown as FloatNode).add(palm.g.sub(0.5).mul(0.12))) as unknown as FloatNode;
    const onMenu = beyond(u.wiped.x.sub(screenUV.x).mul(aspect)).mul(beyond(screenUV.y.sub(u.wiped.y)));
    const onBrief = beyond(screenUV.x.sub(u.wiped.z).mul(aspect)).mul(beyond(screenUV.y.sub(u.wiped.w)));
    const rubbed = max(onMenu, onBrief).mul(u.wipe).toVar();
    const calm = smoothstep(0, 0.34, min(screenUV.x, float(1).sub(screenUV.x))).mul(0.62).add(0.38).mul(float(1).sub(rubbed.mul(0.86)));
    const dust = smoothstep(0.46, 0.94, palm.g).mul(smoothstep(0.3, 0.9, paperGrain.b)).mul(rubbed).mul(0.17);
    const chalkLine = edge.mul(mix(0.85, 0.24, distance));
    const sheet = u.paper.mul(paperGrain.b.sub(0.5).mul(0.3).add(1)).add(u.pencil.mul(paperGrain.a.mul(0.012)));
    const setDrawn = mix(sheet, u.pencil, max(chalkLine.mul(0.8), hatch.mul(u.hatching)).mul(calm).add(dust).mul(base.a).mul(u.hasSet));

    const setFinal = mix(setDrawn, setPainted, painted);

    // ---- oggetto e titolo: sempre a colori, china piena
    const solid = mix(base.rgb, u.ink, edge);
    const inked = mix(setFinal, solid, isLocked).toVar();

    // Silhouette più spessa delle linee interne, poi filetto bianco da adesivo.
    let outer = float(0) as unknown as FloatNode;
    let sticker = float(0) as unknown as FloatNode;
    for (const [x, y] of DISC) {
      outer = max(outer, partTex.sample(at(x, y, u.silhouette as unknown as FloatNode)).a) as unknown as FloatNode;
      sticker = max(sticker, partTex.sample(at(x, y, u.keylineWidth as unknown as FloatNode)).a) as unknown as FloatNode;
    }
    // Una quinta davanti all'oggetto copre anche i suoi contorni.
    const around = float(1).sub(hero).mul(float(1).sub(isFront));
    // Prima si compone il bordo, poi lo si accosta all'oggetto: sul pixel a metà tra i due il bianco del filetto non deve affiorare dentro la china.
    const border = mix(mix(inked, u.keyline, max(sticker, outer).mul(u.keylineOpacity)), u.ink, outer);
    return vec4(mix(inked, border, around), 1);
  });

  const pipeline = new THREE.RenderPipeline(renderer, composite());
  let hasDrawn = false;
  return {
    render: () => {
      pipeline.render();
      hasDrawn = true;
    },
    compile: async (object) => {
      // Prima del primo fotogramma la passata non ha ancora le sue immagini: lì compila il disegno stesso.
      if (!hasDrawn) return;
      const [target, targets] = [renderer.getRenderTarget(), renderer.getMRT()];
      const { visible } = object;
      object.visible = true;
      renderer.setRenderTarget(scenePass.renderTarget);
      renderer.setMRT(scenePass.getMRT());
      let job: Promise<void>;
      try {
        // Three raccoglie subito il lavoro da fare e lo svolge dopo: qui si può già rimettere tutto com'era.
        job = renderer.compileAsync(object, camera, scene);
      } finally {
        object.visible = visible;
        renderer.setRenderTarget(target);
        renderer.setMRT(targets);
      }
      await job;
    },
    setTrail: (map) => {
      trail.value = map;
    },
    dispose: () => {
      pipeline.dispose();
      scenePass.dispose();
      nothing.dispose();
    },
  };
}
