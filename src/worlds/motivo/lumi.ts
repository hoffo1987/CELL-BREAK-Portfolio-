import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cos, exp, float, Fn, fract, max, min, mix, positionLocal, pow, sin, smoothstep, step, uniform, uv, varying, vec2,
  vec3, vec4,
} from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';

/** Gli assi della camera: adesso ci si gira attorno, e fiamme, polvere e fumo devono starle sempre di fronte. */
export function creaVista() {
  const destra = uniform(new THREE.Vector3(1, 0, 0));
  const alto = uniform(new THREE.Vector3(0, 1, 0));
  const segui = (camera: THREE.Camera): void => {
    destra.value.setFromMatrixColumn(camera.matrixWorld, 0);
    alto.value.setFromMatrixColumn(camera.matrixWorld, 1);
  };
  return { destra, alto, segui };
}
export type Vista = ReturnType<typeof creaVista>;

/** Tanti quadratini uguali: ogni materiale li mette dove vuole, voltati verso la camera. */
export function creaQuadri(quanti: number): THREE.InstancedBufferGeometry {
  const quadro = new THREE.InstancedBufferGeometry();
  quadro.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quadro.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  quadro.setIndex([0, 1, 2, 0, 2, 3]);
  quadro.instanceCount = quanti;
  return quadro;
}

/** Fiamme e aloni. Quando la corona gira ogni fiamma resta indietro, dalla sua parte. */
export function creaFiamme(quante: number, tempo: THREE.UniformNode<'float', number>, { destra, alto }: Vista) {
  const quadro = creaQuadri(quante);
  /** xyz = dove, w = quanto è accesa. */
  const dove = new THREE.InstancedBufferAttribute(new Float32Array(quante * 4), 4).setUsage(THREE.DynamicDrawUsage);
  quadro.setAttribute('dove', dove);
  /** Da quanti secondi è spenta: serve al filo di fumo. */
  const spenta = new THREE.InstancedBufferAttribute(new Float32Array(quante).fill(99), 1).setUsage(THREE.DynamicDrawUsage);
  quadro.setAttribute('spenta', spenta);
  quadro.setAttribute('seme', new THREE.InstancedBufferAttribute(Float32Array.from({ length: quante }, (_, i) => (i * 0.618) % 1), 1));
  const at = attribute<'vec4'>('dove', 'vec4');
  const seme = attribute<'float'>('seme', 'float');
  /** Vento comune, spinta della corona che gira e quanto si allungano mentre si parla di ardere. */
  const piega = uniform(0);
  const trascina = uniform(0);
  const perno = uniform(new THREE.Vector3());
  const cresce = uniform(1);
  /** 0-1: da vicino la fiamma non è più un punto di luce, se ne vedono i colori. */
  const daVicino = uniform(0);
  // Di quanto si sposta di lato, sullo schermo, una fiamma portata in giro dal piatto.
  const fuori = at.xz.sub(perno.xz);
  const lato = fuori.y.mul(destra.x).sub(fuori.x.mul(destra.z)).div(fuori.length().max(0.01));
  const curva = piega.sub(trascina.mul(lato)).clamp(-1.7, 1.7);

  // Copre in parte quello che ha dietro: davanti alla luna una fiamma solo sommata diventerebbe bianca.
  const fiamma = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const alta = at.w.mul(sin(tempo.mul(9).add(seme.mul(40))).mul(0.1).add(1)).mul(0.135).mul(cresce).mul(alto.y.mul(1.07).clamp(0.42, 1.07));
  fiamma.positionNode = at.xyz.add(destra.mul(positionLocal.x.mul(0.17).mul(at.w.min(1)))).add(alto.mul(positionLocal.y.add(0.72).mul(alta))) as unknown as Vec3Node;
  fiamma.colorNode = Fn(() => {
    const y = uv().y.toVar();
    const x = uv().x.mul(2).sub(1).mul(2.75).toVar();
    x.addAssign(sin(tempo.mul(7).add(seme.mul(30)).add(y.mul(4))).mul(0.12).sub(varying(curva).mul(1.2)).mul(y.mul(y)));
    // Goccia: larga sotto, a punta sopra.
    const largo = smoothstep(0, 0.3, y).mul(pow(float(1).sub(y), 0.8)).mul(0.92).add(0.02);
    const d = abs(x).div(largo).toVar();
    const corpo = smoothstep(1, 0.42, d).mul(smoothstep(0, 0.08, y)).toVar();
    const cuore = smoothstep(0.7, 0.12, d).mul(smoothstep(0.86, 0.3, y)).toVar();
    // Mantello arancio, corpo giallo, cuore quasi bianco. Verso la punta resta solo il mantello.
    const mantello = mix(vec3(1, 0.27, 0.03), vec3(1, 0.62, 0.2), smoothstep(0.1, 0.95, corpo.mul(float(1.25).sub(y)))).mul(corpo).mul(1.75);
    const c = mantello.add(vec3(1, 0.84, 0.52).mul(cuore).mul(mix(2, 0.85, daVicino))).toVar();
    // Da vicino si vede com'è fatta: scura attorno allo stoppino, azzurra dove si stacca.
    c.mulAssign(float(1).sub(smoothstep(0.34, 0.04, length2(x.mul(0.6), y.sub(0.14).mul(1.9))).mul(0.62)));
    c.addAssign(vec3(0.05, 0.17, 0.95).mul(smoothstep(1.2, 0.6, d)).mul(smoothstep(0.27, 0.03, y)).mul(smoothstep(0, 0.05, y)).mul(0.9));
    return vec4(c.mul(at.w.min(1)), corpo.mul(0.88).mul(at.w.min(1)));
  })() as unknown as Vec4Node;

  const alone = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  alone.positionNode = at.xyz.add(alto.mul(0.1)).add(destra.mul(positionLocal.x.mul(0.62))).add(alto.mul(positionLocal.y.mul(0.62))) as unknown as Vec3Node;
  alone.colorNode = Fn(() => {
    const r = uv().mul(2).sub(1).length();
    const trema = sin(tempo.mul(6.3).add(seme.mul(50))).mul(0.07).add(1);
    return vec4(vec3(1, 0.46, 0.15).mul(pow(max(float(1).sub(r), 0), 2.6)).mul(mix(0.34, 0.2, daVicino)).mul(at.w.min(1.4)).mul(trema), 1);
  })() as unknown as Vec4Node;

  // Uno stoppino appena spento lascia un filo che sale e si disfa.
  const fumo = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const eta = attribute<'float'>('spenta', 'float');
  const salita = eta.mul(0.42).add(0.05).min(1);
  fumo.positionNode = at.xyz.add(destra.mul(positionLocal.x.mul(0.2))).add(vec3(0, 1, 0).mul(uv().y.mul(salita))) as unknown as Vec3Node;
  fumo.colorNode = Fn(() => {
    const y = uv().y;
    const x = uv().x.mul(2).sub(1).add(sin(y.mul(9).sub(eta.mul(3.4)).add(seme.mul(20))).mul(y).mul(0.42)).add(sin(y.mul(21).sub(eta.mul(5))).mul(y).mul(0.12));
    const filo = smoothstep(y.mul(0.3).add(0.09), 0.01, abs(x));
    const vivo = smoothstep(0, 0.12, eta).mul(exp(eta.mul(-0.85)));
    return vec4(vec3(0.5, 0.52, 0.55), filo.mul(vivo).mul(smoothstep(1, 0.35, y)).mul(0.75));
  })() as unknown as Vec4Node;

  const gruppo = new THREE.Group();
  const mesh = [alone, fiamma, fumo].map((materiale) => {
    materiale.fog = false;
    const uno = new THREE.Mesh(quadro, materiale);
    uno.frustumCulled = false;
    uno.renderOrder = 5;
    gruppo.add(uno);
    return uno;
  });
  return { gruppo, dove, spenta, piega, trascina, perno, cresce, daVicino, fumo: mesh[2]! };
}

const length2 = (x: THREE.Node<'float'>, y: THREE.Node<'float'>): FloatNode => vec2(x as FloatNode, y as FloatNode).length() as unknown as FloatNode;
/** Un granello è un punto di luce, non un coriandolo: pieno in mezzo, niente sull'orlo. */
const sfuma = (): FloatNode => pow(max(float(1).sub(uv().mul(2).sub(1).length()), 0), 1.8) as unknown as FloatNode;

/** Il sussurro: due fili di voce che si attorcigliano, dal cappuccio alla maschera da prendere. */
export function creaSussurro(quanti: number, tempo: THREE.UniformNode<'float', number>, { destra, alto }: Vista) {
  const quadro = creaQuadri(quanti);
  // Dove si è lungo il filo, di quale dei due, quanto è grosso il granello.
  quadro.setAttribute(
    'seme',
    new THREE.InstancedBufferAttribute(
      Float32Array.from({ length: quanti * 3 }, (_, i) => [Math.floor(i / 3) / quanti, Math.floor(i / 3) % 2, (Math.floor(i / 3) * 0.382) % 1][i % 3]!),
      3,
    ),
  );
  const seme = attribute<'vec3'>('seme', 'vec3');
  const da = uniform(new THREE.Vector3());
  const a = uniform(new THREE.Vector3());
  const colore = uniform(new THREE.Vector3());
  /** 0-1: fin dove è già arrivato. */
  const quanto = uniform(0);
  const materiale = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  materiale.fog = false;
  const t = fract(seme.x.add(tempo.mul(0.11)));
  const arco = sin(t.mul(Math.PI)).toVar();
  const giro = t.mul(13).sub(tempo.mul(0.9)).add(seme.y.mul(Math.PI));
  const largo = arco.mul(0.034).add(seme.z.sub(0.5).mul(0.012));
  const punto = mix(da, a, t).add(vec3(0, arco.mul(0.2), 0)).add(destra.mul(giro.cos().mul(largo))).add(alto.mul(giro.sin().mul(largo)));
  const lato = seme.z.mul(seme.z).mul(0.012).add(0.013).mul(smoothstep(0, 0.06, t)).mul(smoothstep(1, 0.94, t));
  materiale.positionNode = punto.add(destra.mul(positionLocal.x.mul(lato))).add(alto.mul(positionLocal.y.mul(lato))) as unknown as Vec3Node;
  // La voce va a ondate: qualche sillaba più forte, qualche pausa.
  const sillaba = sin(t.mul(34).sub(tempo.mul(5))).mul(0.3).add(sin(t.mul(13).sub(tempo.mul(2.3))).mul(0.3)).add(0.55).max(0.1);
  materiale.colorNode = vec4(colore.add(0.1).mul(varying(smoothstep(quanto, quanto.sub(0.12), t).mul(sillaba))).mul(sfuma()).mul(1.5), 1) as unknown as Vec4Node;
  const mesh = new THREE.Mesh(quadro, materiale);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, uniformi: { da, a, colore, quanto } };
}

/** Polvere, faville, foglie di luce: gli stessi granelli obbediscono al verbo di chi porta la maschera. */
export function creaPolvere(quanti: number, { destra, alto }: Vista) {
  const quadro = creaQuadri(quanti);
  let s = 7;
  const caso = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
  quadro.setAttribute('seme', new THREE.InstancedBufferAttribute(Float32Array.from({ length: quanti * 4 }, caso), 4));
  const seme = attribute<'vec4'>('seme', 'vec4');
  const tempo = uniform(0);
  const verbi = uniform(new THREE.Vector4());
  const colore = uniform(new THREE.Vector3(1, 0.9, 0.7));
  const centro = uniform(new THREE.Vector3());
  /** 0-1 subito dopo un arrivo: uno scoppio attorno al volto. */
  const scoppio = uniform(1);
  const materiale = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  materiale.fog = false;
  const vita = varying(fract(seme.y.add(tempo.mul(seme.w.mul(0.1).add(0.05)))));
  const fase = seme.x.mul(Math.PI * 2);
  const raggio = seme.z.mul(2.6).add(0.3);
  const ferma = vec3(cos(fase).mul(raggio.add(1.4)), seme.y.mul(4.4).sub(2), sin(fase).mul(raggio.add(0.8)));
  const brace = vec3(cos(fase.add(vita.mul(2.4))).mul(raggio.mul(0.45)), vita.mul(3.6).sub(0.7), sin(fase.add(vita.mul(2.4))).mul(raggio.mul(0.45)));
  const scia = vec3(vita.mul(9).sub(4.5), seme.y.mul(3).sub(1.2).add(sin(vita.mul(7).add(fase)).mul(0.22)), seme.z.mul(4).sub(1.6));
  const cerchi = vec3(cos(fase).mul(vita.mul(4.2)), sin(vita.mul(3.1)).mul(0.5).sub(0.35).add(seme.z.mul(0.3)), sin(fase).mul(vita.mul(4.2)));
  const peso = verbi.dot(vec4(1, 1, 1, 1)).toVar();
  const dove = mix(ferma, brace.mul(verbi.x).add(scia.mul(verbi.y)).add(ferma.mul(verbi.z)).add(cerchi.mul(verbi.w)).div(peso.max(0.001)), min(peso, 1));
  // I primi granelli scoppiano dal volto quando la maschera arriva.
  const primo = step(seme.w, 0.32);
  const via = vec3(cos(fase), sin(fase).mul(0.9).add(0.25), 0.55).mul(pow(scoppio, 0.45)).mul(seme.z.mul(1.1).add(0.35));
  const punto = mix(dove, centro.add(via).sub(vec3(0, scoppio.mul(scoppio).mul(0.6), 0)), primo.mul(step(scoppio, 0.999)));
  const spegne = mix(sin(vita.mul(Math.PI)), float(1).sub(scoppio), primo.mul(step(scoppio, 0.999)));
  const lato = seme.z.mul(seme.z).mul(0.026).add(0.011).mul(primo.mul(step(scoppio, 0.999)).mul(1.4).add(1));
  // Il vento li tira: ognuno diventa un filo lungo quanto corre, più sottile di prima.
  const lungo = verbi.y.mul(seme.w.mul(16).add(9)).add(1);
  const basso = lato.mul(float(1).sub(verbi.y.mul(0.66)));
  materiale.positionNode = punto.add(destra.mul(positionLocal.x.mul(lato).mul(lungo))).add(alto.mul(positionLocal.y.mul(basso))) as unknown as Vec3Node;
  // Quelli che passano davanti all'obiettivo spariscono: da vicino sarebbero coriandoli.
  const vicino = smoothstep(1.1, 2.6, punto.sub(cameraPosition).length());
  materiale.colorNode = vec4(
    colore.mul(varying(spegne.clamp(0, 1).mul(vicino).mul(float(1).sub(verbi.y.mul(0.45))))).mul(sfuma()).mul(2.6),
    1,
  ) as unknown as Vec4Node;
  const mesh = new THREE.Mesh(quadro, materiale);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, uniformi: { tempo, verbi, colore, centro, scoppio } };
}
