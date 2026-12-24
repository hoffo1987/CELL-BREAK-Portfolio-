import * as THREE from 'three/webgpu';
import { abs, acos, attribute, cos, dot, exp, float, Fn, fract, max, min, mix, normalize, positionLocal, positionWorldDirection, pow, sin, smoothstep, step, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { FloatNode, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import type { Tinte } from './tinte';

export function creaCielo(tinte: Tinte, nuvole: THREE.Texture) {
  const tempo = uniform(0);
  /** Metri fatti dalle nuvole: corre con "andare", si ferma con "restare". */
  const vento = uniform(0);
  /** Verso la luna, dal punto di vista della camera. */
  const versoLuna = uniform(new THREE.Vector3(0, 0.1, -1));
  const largaLuna = uniform(0.4);
  const luna = uniform(new THREE.Vector3());
  /** La luce della maschera, e quanto è forte. */
  const maschera = uniform(new THREE.Vector3());
  /** Un cerchio che si allarga nel mare quando qualcuno chiama; la x è il raggio, la y la forza. */
  const richiamo = uniform(new THREE.Vector2(0, 0));
  const onda = uniform(new THREE.Vector2(0, 0));

  // ---------------------------------------------------------------- cielo di tela
  const cielo = Fn(() => {
    const dir = normalize(positionWorldDirection).toVar();
    const alto = dir.y.toVar();
    const versoLei = acos(dot(dir, versoLuna).clamp(-1, 1)).toVar();
    // Le pennellate girano attorno alla luna; lontano da lei seguono l'orizzonte.
    const destra = normalize(vec3(versoLuna.z.negate(), 0, versoLuna.x)).toVar();
    const giro = vec2(dot(dir, destra), alto.sub(versoLuna.y)).toVar();
    const angolo = giro.y.atan(giro.x);
    const mano = texture(nuvole, vec2(angolo.mul(0.32), versoLei.mul(1.9).sub(tempo.mul(0.002)))).toVar();
    const lunga = texture(nuvole, vec2(dir.x.mul(0.35).add(vento.mul(0.0016)), alto.mul(1.1))).b;
    const c = mix(tinte.orizzonte, tinte.mezzo, smoothstep(-0.02, 0.16, alto.add(lunga.sub(0.5).mul(0.1)))).toVar();
    c.assign(mix(c, tinte.alto, smoothstep(0.12, 0.52, alto.add(lunga.sub(0.5).mul(0.16)))));
    c.mulAssign(mano.g.sub(0.6).mul(0.55).add(lunga.sub(0.5).mul(0.45)).add(1.02));
    // Aloni sfrangiati, come cerchi dati a pennello.
    const fuori = versoLei.sub(largaLuna).max(0).toVar();
    const sporca = mano.b.mul(0.6).add(mano.g.mul(0.5));
    c.addAssign(tinte.alone.mul(exp(fuori.mul(-7)).mul(0.55).add(exp(fuori.mul(-2.4)).mul(0.24)).mul(sporca.mul(0.7).add(0.55))));
    const anello = fuori.sub(0.2).add(mano.b.sub(0.5).mul(0.05)).div(0.03);
    c.addAssign(tinte.alone.mul(exp(anello.mul(anello).negate())).mul(0.12).mul(sporca));
    // Il cielo è cucito a teli: le cuciture tirano verso la luna.
    const telo = abs(fract(angolo.mul(1.43).add(0.13)).sub(0.5));
    const cucitura = smoothstep(0.006, 0.002, abs(telo.sub(0.02)).mul(versoLei)).mul(smoothstep(0.1, 0.4, fuori));
    c.mulAssign(float(1).sub(cucitura.mul(0.28)));
    return vec4(c, 1);
  })() as unknown as Vec4Node;

  // ---------------------------------------------------------------- mare di nuvole
  /** Quota delle nuvole in un punto della pianta: masse larghe, cumuli, e una conca calma sotto l'isola. */
  const LARGA = 0.021;
  const FITTA = 0.042;
  const quota = (p: THREE.Node<'vec2'>): FloatNode => {
    const q = p.add(vec2(vento.mul(0.9), vento.mul(0.25)));
    const massa = texture(nuvole, q.mul(LARGA)).level(float(2)).b;
    const cumulo = texture(nuvole, q.mul(FITTA).add(vec2(0.31, 0.17))).level(float(3.6)).r;
    const lontano = p.sub(vec2(0, 0.5)).length();
    // Fra chi guarda e la luna il mare si abbassa: una valle, così nessuna gobba le copre la faccia.
    const verso = p.y.div(luna.z.min(-1)).toVar();
    const fianco = abs(p.x.sub(luna.x.mul(verso)));
    const valle = mix(float(1), smoothstep(2.2, 6.5, fianco).mul(0.82).add(0.18), smoothstep(0.05, 0.3, verso));
    const conca = smoothstep(2.2, 8, lontano).mul(valle).toVar();
    const cresta = p.length().sub(richiamo.x).div(0.8);
    const cerchio = p.length().sub(onda.x).div(1.6);
    return massa.mul(3.1).mul(conca).add(cumulo.mul(conca.mul(2.6).add(0.9)))
      .add(exp(cresta.mul(cresta).negate()).mul(richiamo.y).mul(0.55))
      .add(exp(cerchio.mul(cerchio).negate()).mul(onda.y).mul(1.5)) as unknown as FloatNode;
  };
  const LIVELLO = -4.9;
  const mare = new THREE.MeshBasicNodeMaterial({ transparent: true });
  const pianta = varying(positionLocal.xz) as unknown as THREE.Node<'vec2'>;
  mare.positionNode = Fn(() => {
    const p = positionLocal;
    return vec3(p.x, quota(p.xz as unknown as THREE.Node<'vec2'>).add(LIVELLO), p.z);
  })() as unknown as Vec3Node;
  mare.colorNode = Fn(() => {
    const p = pianta;
    const e = 0.34;
    const h = quota(p).toVar();
    const pendenza = vec2(quota(p.add(vec2(e, 0)) as unknown as THREE.Node<'vec2'>).sub(h), quota(p.add(vec2(0, e)) as unknown as THREE.Node<'vec2'>).sub(h)).div(e).toVar();
    const fine = texture(nuvole, p.add(vec2(vento, vento.mul(0.2))).mul(0.085)).level(float(2)).toVar();
    const n = normalize(vec3(pendenza.x.negate(), 1, pendenza.y.negate())).toVar();
    const qui = vec3(p.x, h.add(LIVELLO), p.y);
    const versoLei = luna.sub(qui).toVar();
    const lontana = versoLei.length().toVar();
    const L = normalize(versoLei.div(lontana).add(vec3(-0.35, 0.5, 0.15)));
    const k = dot(n, L).add(0.25).div(1.25).clamp(0, 1).toVar();
    const quanto = smoothstep(0.35, 3.4, h).toVar();
    // Cavi scuri, corpo della tinta della notte, creste chiare dove la luna arriva.
    const c = mix(tinte.cavo, tinte.mare.mul(1.45), smoothstep(0.12, 0.75, quanto.mul(0.55).add(fine.g.mul(0.5)))).toVar();
    c.assign(mix(c, tinte.fondo.mul(1.25), smoothstep(0.55, 0.1, k).mul(0.55)));
    const vicina = exp(lontana.mul(-0.055)).mul(1.5).add(0.25);
    c.addAssign(tinte.cresta.mul(pow(k, 2.2)).mul(quanto.mul(0.8).add(0.12)).mul(vicina).mul(0.9));
    // I bordi delle nuvole si accendono contro la luna, come cotone in controluce.
    c.addAssign(tinte.alone.mul(pow(float(1).sub(n.y).mul(2.2).clamp(0, 1), 1.6)).mul(quanto).mul(vicina).mul(0.2));
    c.mulAssign(fine.g.mul(0.42).add(0.74));
    // La luce calda della corona e quella della maschera macchiano le nuvole qui sotto.
    const sotto = p.length();
    c.addAssign(vec3(1.35, 0.66, 0.21).mul(exp(sotto.sub(1.7).mul(sotto.sub(1.7)).mul(-0.42))).mul(0.055).mul(fine.g.add(0.3)));
    c.addAssign(maschera.mul(exp(sotto.mul(-0.36))).mul(0.4).mul(k.add(0.25)));
    const cresta = sotto.sub(richiamo.x).div(0.55);
    c.addAssign(maschera.mul(exp(cresta.mul(cresta).negate())).mul(richiamo.y).mul(0.5));
    // In fondo il mare diventa cielo: sfuma, così non resta la riga dell'orizzonte.
    const via = smoothstep(11, 34, p.sub(vec2(0, 4)).length());
    return vec4(mix(c, tinte.orizzonte.mul(1.15), via.mul(0.6)), float(1).sub(via.mul(via)));
  })() as unknown as Vec4Node;

  // Fitta vicino, larga lontano: i quadretti dietro la luna non li vede nessuno.
  const [colonne, righe] = [210, 170];
  const griglia = new THREE.PlaneGeometry(1, 1, colonne, righe).rotateX(-Math.PI / 2);
  const p = griglia.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2;
    const v = p.getZ(i) + 0.5;
    const z = 9 - 74 * Math.pow(1 - v, 1.9);
    const largo = 15 + (9 - z) * 0.95;
    p.setXYZ(i, Math.sign(u) * Math.pow(Math.abs(u), 1.25) * largo, 0, z);
  }
  const acqua = new THREE.Mesh(griglia, mare);
  acqua.frustumCulled = false;

  return { cielo, acqua, uniformi: { tempo, vento, versoLuna, largaLuna, luna, maschera, richiamo, onda } };
}

/** Fiamme e aloni: due piani sempre di fronte. La camera non gira mai su sé stessa, quindi basta la sua inclinazione. */
export function creaFiamme(quante: number, tempo: THREE.UniformNode<'float', number>, inclina: number) {
  const quadro = new THREE.InstancedBufferGeometry();
  quadro.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quadro.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  quadro.setIndex([0, 1, 2, 0, 2, 3]);
  quadro.instanceCount = quante;
  /** xyz = dove, w = quanto è accesa. */
  const dove = new THREE.InstancedBufferAttribute(new Float32Array(quante * 4), 4).setUsage(THREE.DynamicDrawUsage);
  quadro.setAttribute('dove', dove);
  quadro.setAttribute('seme', new THREE.InstancedBufferAttribute(Float32Array.from({ length: quante }, (_, i) => (i * 0.618) % 1), 1));
  const at = attribute<'vec4'>('dove', 'vec4');
  const seme = attribute<'float'>('seme', 'float');
  const su = vec3(0, Math.cos(inclina), Math.sin(inclina));
  const piega = uniform(0);

  const fiamma = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const alta = at.w.mul(sin(tempo.mul(9).add(seme.mul(40))).mul(0.1).add(1)).mul(0.17);
  fiamma.positionNode = at.xyz.add(vec3(1, 0, 0).mul(positionLocal.x.mul(0.085).mul(at.w.min(1)))).add(su.mul(positionLocal.y.add(0.72).mul(alta)));
  fiamma.colorNode = Fn(() => {
    const q = uv().mul(2).sub(1).toVar();
    const y = uv().y.toVar();
    q.x.addAssign(sin(tempo.mul(7).add(seme.mul(30)).add(y.mul(4))).mul(0.12).add(piega.mul(0.9)).mul(y.mul(y)));
    // Goccia: larga sotto, a punta sopra.
    const largo = smoothstep(0, 0.28, y).mul(pow(float(1).sub(y), 0.75)).mul(0.92).add(0.02);
    const d = abs(q.x).div(largo);
    const corpo = smoothstep(1, 0.35, d).mul(smoothstep(0, 0.08, y));
    const cuore = smoothstep(0.62, 0.1, d).mul(smoothstep(0.75, 0.2, y));
    const c = mix(vec3(1, 0.3, 0.05), vec3(1, 0.72, 0.34), corpo).mul(corpo).mul(1.7).add(vec3(1, 0.92, 0.7).mul(cuore).mul(2.2));
    return vec4(c.mul(at.w.min(1)), 1);
  })() as unknown as Vec4Node;

  const alone = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  alone.positionNode = at.xyz.add(su.mul(0.1)).add(vec3(1, 0, 0).mul(positionLocal.x.mul(0.62))).add(su.mul(positionLocal.y.mul(0.62)));
  alone.colorNode = Fn(() => {
    const r = uv().mul(2).sub(1).length();
    const trema = sin(tempo.mul(6.3).add(seme.mul(50))).mul(0.07).add(1);
    return vec4(vec3(1, 0.46, 0.15).mul(pow(max(float(1).sub(r), 0), 2.6)).mul(0.34).mul(at.w.min(1.4)).mul(trema), 1);
  })() as unknown as Vec4Node;

  const gruppo = new THREE.Group();
  for (const materiale of [alone, fiamma]) {
    const mesh = new THREE.Mesh(quadro, materiale);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    gruppo.add(mesh);
  }
  return { gruppo, dove, piega };
}

/** Polvere, faville, foglie di luce: gli stessi granelli obbediscono al verbo di chi porta la maschera. */
export function creaPolvere(quanti: number, inclina: number) {
  const quadro = new THREE.InstancedBufferGeometry();
  quadro.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 0, -1, 0, 1, 0, 0, 0, 1, 0], 3));
  quadro.setIndex([0, 1, 2, 0, 2, 3]);
  quadro.instanceCount = quanti;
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
  const lato = seme.z.mul(seme.z).mul(0.016).add(0.006).mul(primo.mul(step(scoppio, 0.999)).mul(1.4).add(1));
  const lungo = verbi.y.mul(8).add(1);
  const basso = lato.mul(float(1).sub(verbi.y.mul(0.72)));
  materiale.positionNode = punto.add(vec3(positionLocal.x.mul(lato).mul(lungo), positionLocal.y.mul(basso).mul(Math.cos(inclina)), positionLocal.y.mul(basso).mul(Math.sin(inclina))));
  materiale.colorNode = vec4(colore.mul(varying(spegne.clamp(0, 1))).mul(1.6), 1) as unknown as Vec4Node;
  const mesh = new THREE.Mesh(quadro, materiale);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, uniformi: { tempo, verbi, colore, centro, scoppio } };
}

