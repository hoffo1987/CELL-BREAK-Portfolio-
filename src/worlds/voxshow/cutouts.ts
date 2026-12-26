import * as THREE from 'three/webgpu';

/**
 * Le sagome del film sul telo, ritagliate una volta sola. Ogni canale è una misura e non un colore:
 * rosso = quanto è pieno, verde = quanto è acceso, blu = quanto è chiaro. Il colore lo mettono la nebbia e la luce del film.
 */
export const ATLAS = 1024;

/** Dove sta ogni ritaglio nel foglio, in pixel: x, y, larghezza, altezza. */
export const CUTS = {
  ferry: [0, 0, 1024, 380],
  pier: [0, 384, 1024, 320],
  marta: [384, 708, 640, 316],
  tower: [0, 708, 200, 316],
  gulls: [204, 708, 176, 88],
} as const;
export type CutName = keyof typeof CUTS;

/** `shade` 0-1 = quanto è chiara la vernice, `light` 0-1 = quanto si accende. */
export type Ink = (shade: number, light?: number) => string;
const dataInk: Ink = (shade, light = 0) => `rgb(255 ${Math.round(light * 255)} ${Math.round(shade * 255)})`;

export function paintCutouts(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ATLAS;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, ATLAS, ATLAS);
  ctx.lineJoin = 'round';
  const on = (name: CutName, draw: (ctx: CanvasRenderingContext2D, paint: Ink) => void): void => {
    const [x, y, w, h] = CUTS[name];
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x, y);
    draw(ctx, dataInk);
    ctx.restore();
  };
  on('ferry', paintFerry);
  on('pier', paintPier);
  on('marta', paintMarta);
  on('tower', paintTower);
  on('gulls', paintGulls);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const fill = (ctx: CanvasRenderingContext2D, style: string, d: string): void => {
  ctx.fillStyle = style;
  ctx.fill(new Path2D(d));
};
const line = (ctx: CanvasRenderingContext2D, style: string, width: number, d: string, cap: CanvasLineCap = 'round'): void => {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.lineCap = cap;
  ctx.stroke(new Path2D(d));
};

/** Il traghetto di fianco, prua a destra. L'acqua gli arriva a y = 344. */
export function paintFerry(ctx: CanvasRenderingContext2D, paint: Ink): void {
  // Alberi, antenne e fumo stanno dietro a tutto.
  line(ctx, paint(0.12), 5, 'M742 122V14M742 40h-26M742 40h26M742 66h-18M742 66h18');
  line(ctx, paint(0.12), 1.6, 'M742 16L905 236M742 16L420 76M742 28L598 124', 'butt');
  line(ctx, paint(0.12), 4, 'M150 236V128');
  line(ctx, paint(0.12), 1.6, 'M150 130L330 96', 'butt');
  // Fumaiolo inclinato, con la fascia chiara della compagnia.
  fill(ctx, paint(0.2), 'M352 134L362 38Q398 28 436 36L446 134Z');
  fill(ctx, paint(0.78), 'M356.5 92L360 60Q399 50 437 58L441 92Q398 84 356.5 92Z');
  fill(ctx, paint(0.05), 'M361 44Q398 32 437 42L436 36Q398 28 362 38Z');
  fill(ctx, paint(0.16), 'M470 134V104q8-6 16 0v30zM498 134v-22q7-5 14 0v22z');
  // Plancia e ponti, dal più alto.
  fill(ctx, paint(0.4), 'M612 134V96H776L796 134Z');
  fill(ctx, paint(0.55), 'M602 98V90H784L788 98Z');
  fill(ctx, paint(0.42), 'M210 172V132H806L820 172Z');
  fill(ctx, paint(0.46), 'M150 210V170H834L852 210Z');
  fill(ctx, paint(0.5), 'M104 250V208H862L884 250Z');
  // Ombra sotto ogni soletta.
  for (const [x, y, w] of [[210, 132, 598], [150, 170, 686], [104, 208, 760]] as const) {
    ctx.fillStyle = paint(0.7);
    ctx.fillRect(x - 8, y - 4, w + 18, 5);
    ctx.fillStyle = paint(0.2);
    ctx.fillRect(x, y + 1, w + 6, 4);
  }
  // Scafo: cavallino, murata che sale a prua, linea di galleggiamento.
  fill(ctx, paint(0.18), 'M46 248L880 246Q944 238 1012 214Q1000 262 958 346H78Q58 304 46 248Z');
  fill(ctx, paint(0.74), 'M50 262L884 260Q946 252 1004 232L1001 240Q946 262 884 268L52 270Z');
  fill(ctx, paint(0.06), 'M70 330H968L960 346H78Z');
  // Finestre accese: non tutte, chi dorme ha spento.
  const windows = (x0: number, x1: number, y: number, w: number, h: number, step: number, skip: number): void => {
    for (let x = x0, i = 0; x < x1; x += step, i++) {
      ctx.fillStyle = (i * 7 + skip) % 9 < 2 ? paint(0.1) : paint(0.8, 0.72 + ((i * 5) % 4) * 0.09);
      ctx.fillRect(x, y, w, h);
    }
  };
  windows(626, 772, 104, 17, 15, 21, 5);
  windows(232, 790, 143, 13, 16, 20, 1);
  windows(170, 820, 181, 15, 16, 22, 3);
  windows(126, 850, 219, 11, 17, 19, 6);
  ctx.fillStyle = paint(0.8, 0.85);
  for (let x = 128; x < 860; x += 31) {
    ctx.beginPath();
    ctx.arc(x, 291, 4.2, 0, Math.PI * 2);
    ctx.fill();
  }
  // Scialuppe appese ai loro bracci.
  for (let x = 236; x < 600; x += 92) {
    line(ctx, paint(0.1), 2.4, `M${x + 6} 132q-6 8 0 22M${x + 58} 132q6 8 0 22`);
    fill(ctx, paint(0.9), `M${x} 150h64q-4 15-14 16H${x + 14}q-10-1-14-16Z`);
    fill(ctx, paint(0.3), `M${x} 150h64l-1 4H${x + 1}Z`);
  }
  // Ringhiere.
  for (const [x0, x1, y] of [[56, 104, 248], [104, 150, 208], [150, 210, 170], [862, 930, 246]] as const) {
    line(ctx, paint(0.3), 1.5, `M${x0} ${y - 17}H${x1}M${x0} ${y - 9}H${x1}`, 'butt');
    for (let x = x0; x <= x1; x += 11) line(ctx, paint(0.3), 1.5, `M${x} ${y}v-17`, 'butt');
  }
  // Fanale di poppa e fanali d'albero.
  for (const [x, y, r] of [[52, 236, 5], [742, 14, 4.5], [150, 128, 4]] as const) {
    ctx.fillStyle = paint(1, 1);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Marta a poppa: da lontano è un segno, da vicino ha il suo ritaglio.
  fill(ctx, paint(0.02), 'M74 250q-3-20 2-26 8-4 14 1 5 8 3 25ZM83 208a8.5 9.5 0 1 1-.1 0ZM76 214q-12 2-16 12 8-3 18-3Z');
}

/** Il molo con Leo in punta e la lanterna alzata. Il tavolato sta a y = 226. */
export function paintPier(ctx: CanvasRenderingContext2D, paint: Ink): void {
  // Pali storti, con le alghe fino all'alta marea.
  const posts = [92, 214, 352, 498, 662, 838, 1000];
  posts.forEach((x, i) => {
    const lean = ((i * 5) % 3) * 4 - 4;
    fill(ctx, paint(0.1), `M${x - 9} ${i % 2 ? 196 : 206}q9-6 18 0L${x + 11 + lean} 320H${x - 11 + lean}Z`);
    fill(ctx, paint(0.03), `M${x - 10 + lean * 0.7} 284q10 6 20 0l2 36h-24Z`);
    line(ctx, paint(0.24), 3, `M${x - 9.5} ${238 + (i % 3) * 4}q9.500 6 19 0M${x - 9.5} ${243 + (i % 3) * 4}q9.500 6 19 0`);
  });
  line(ctx, paint(0.08), 7, 'M96 306L212 244M214 306L350 246M500 306L660 246M838 306L998 246', 'butt');
  // Tavolato e fianco, con le teste delle assi.
  fill(ctx, paint(0.32), 'M52 218H1024V228H56Z');
  fill(ctx, paint(0.14), 'M56 228H1024V244H60Z');
  for (let x = 74; x < 1024; x += 17) line(ctx, paint(0.05), 1.6, `M${x} 220v8`, 'butt');
  // Bitte, cima e gavitello.
  for (const x of [318, 760]) {
    fill(ctx, paint(0.12), `M${x - 12} 219v-20q-6-9 3-12h18q9 3 3 12v20Z`);
    line(ctx, paint(0.5), 3.4, `M${x - 11} 207q11 5 22 0M${x - 11} 212q11 5 22 0`);
  }
  line(ctx, paint(0.42), 3.6, 'M329 210Q430 262 520 236T748 210');
  // Lampione a metà molo.
  line(ctx, paint(0.1), 6, 'M590 220V44Q590 22 566 24', 'butt');
  fill(ctx, paint(0.1), 'M548 26h36l7 13h-50Z');
  ctx.fillStyle = paint(1, 1);
  ctx.beginPath();
  ctx.ellipse(566, 42, 15, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  // Casse e reti in fondo.
  fill(ctx, paint(0.2), 'M880 219v-46h58v46ZM944 219v-32h50v32ZM892 173v-34h50v34Z');
  line(ctx, paint(0.06), 2, 'M880 188h58M880 204h58M944 203h50M892 156h50', 'butt');
  // Leo: berretto, giaccone, il braccio con la lanterna verso il mare.
  fill(ctx, paint(0.03), 'M137 220l2-58h15l2 58ZM162 220l1-58h17l-3 58ZM131 220q8-7 23-4v4ZM160 220q8-7 20-3v3Z');
  fill(ctx, paint(0.05), 'M133 96Q136 78 154 75H168Q186 80 188 100L191 172Q161 180 128 171Q133 134 133 96Z');
  line(ctx, paint(0.05), 13, 'M183 92Q197 116 192 146');
  line(ctx, paint(0.05), 14, 'M140 90L113 78');
  line(ctx, paint(0.05), 11, 'M113 78L92 50');
  fill(ctx, paint(0.05), 'M150 66h20v14h-20Z');
  fill(ctx, paint(0.04), 'M144 52Q143 36 160 35Q177 36 176 54Q175 70 161 72Q148 71 145 60L139 57Z');
  fill(ctx, paint(0.07), 'M142 43Q143 25 162 25Q181 27 180 44Q160 39 146 45L128 48Q130 42 142 43Z');
  // La lanterna: manico, tetto, vetro acceso.
  line(ctx, paint(0.05), 2.6, 'M80 60q12-24 24 0');
  fill(ctx, paint(0.05), 'M77 66q15-14 30 0ZM78 94h28v5H78Z');
  fill(ctx, paint(1, 1), 'M80 67h24l2 27H78Z');
  line(ctx, paint(0.05), 2, 'M92 66v28', 'butt');
}

/** Marta alla ringhiera di poppa, col vento nei capelli. */
export function paintMarta(ctx: CanvasRenderingContext2D, paint: Ink): void {
  // Capelli dietro, a ciocche.
  for (const d of [
    'M286 64Q232 58 206 96Q178 130 132 126Q160 142 196 134Q160 162 118 162Q168 180 214 158Q196 188 168 196Q222 200 258 164L300 120Z',
    'M252 76Q206 74 176 104Q150 118 118 104Q150 96 180 82Q214 56 262 58Z',
  ])
    fill(ctx, paint(0.04), d);
  // Cappotto col bavero alzato e sciarpa che vola.
  fill(ctx, paint(0.06), 'M250 172Q226 178 208 204Q186 240 182 316H392Q392 252 376 214Q360 184 330 172Z');
  fill(ctx, paint(0.1), 'M256 176Q252 150 270 138L300 160L328 142Q338 160 332 182Q296 200 256 176Z');
  fill(ctx, paint(0.16), 'M262 160Q292 176 328 160L330 174Q292 190 262 174ZM264 166Q222 172 196 200Q172 216 146 214Q176 230 206 214Q236 190 270 180Z');
  // Il viso di tre quarti, verso la luce.
  fill(ctx, paint(0.05), 'M262 120H322L330 172H252Z');
  fill(ctx, paint(0.05), 'M276 70Q302 54 326 72Q340 86 338 102L346 118Q348 122 340 124L341 132Q340 137 336 138L336 146Q332 158 316 156L308 152L304 166H276Z');
  fill(ctx, paint(0.03), 'M338 96Q344 62 312 48Q274 38 256 70Q244 104 262 144Q276 160 290 150Q282 126 296 106Q318 104 338 96Z');
  // Le braccia sulla ringhiera, con la radio in mano.
  line(ctx, paint(0.06), 34, 'M352 214Q386 236 404 226');
  line(ctx, paint(0.06), 26, 'M404 226L446 222');
  fill(ctx, paint(0.05), 'M440 212q22-8 34 2q4 12-6 18q-18 4-30-4Z');
  fill(ctx, paint(0.03), 'M456 170h20v48h-20ZM460 170v-30h4v30Z');
  ctx.fillStyle = paint(1, 1);
  ctx.fillRect(461, 178, 10, 5);
  // Ringhiera e salvagente.
  line(ctx, paint(0.26), 13, 'M0 240H640', 'butt');
  line(ctx, paint(0.55), 3, 'M0 235H640', 'butt');
  line(ctx, paint(0.18), 7, 'M0 288H640', 'butt');
  for (const x of [46, 232, 418, 604]) line(ctx, paint(0.2), 11, `M${x} 240V316`, 'butt');
  line(ctx, paint(0.86), 17, 'M530 250a34 34 0 1 1-.1 0');
  line(ctx, paint(0.12), 18, 'M506 260l12 10M554 260l-12 10M505 308l12-10M555 308l-12-10', 'butt');
}

/** Il faro sullo scoglio. La lanterna sta a y = 40. */
export function paintTower(ctx: CanvasRenderingContext2D, paint: Ink): void {
  fill(ctx, paint(0.1), 'M0 316Q14 286 44 282Q58 264 84 268Q104 256 128 268Q154 268 164 286Q190 292 200 316Z');
  fill(ctx, paint(0.5), 'M78 272L87 78H121L130 272Z');
  for (const [y0, y1] of [[96, 132], [168, 204], [240, 272]] as const) {
    const half = (y: number): number => 17 + ((y - 78) / 194) * 9;
    fill(ctx, paint(0.16), `M${104 - half(y0)} ${y0}H${104 + half(y0)}L${104 + half(y1)} ${y1}H${104 - half(y1)}Z`);
  }
  fill(ctx, paint(0.1), 'M118 78L130 272H112L108 78Z');
  // Ballatoio, lanterna, cupola.
  fill(ctx, paint(0.08), 'M78 68H130V78H78ZM74 64H134V69H74Z');
  line(ctx, paint(0.12), 2, 'M76 64V52M88 64V52M120 64V52M132 64V52M75 53H133', 'butt');
  fill(ctx, paint(1, 1), 'M90 26H118V64H90Z');
  line(ctx, paint(0.06), 2.4, 'M99 26V64M109 26V64M90 45H118', 'butt');
  fill(ctx, paint(0.08), 'M84 27Q104 2 124 27Z');
  line(ctx, paint(0.08), 3, 'M104 12V2');
  // La casa del guardiano.
  fill(ctx, paint(0.22), 'M134 280V252H176V284Z');
  fill(ctx, paint(0.08), 'M129 254L155 236L181 254Z');
  fill(ctx, paint(1, 0.9), 'M146 262h8v9h-8Z');
}

/** Un gabbiano con le ali su e uno con le ali giù. */
function paintGulls(ctx: CanvasRenderingContext2D, paint: Ink): void {
  fill(ctx, paint(0.3), 'M8 26Q26 20 42 42Q46 44 50 42Q62 18 82 16Q66 28 56 48Q46 58 36 49Q24 32 8 26Z');
  fill(ctx, paint(0.3), 'M94 60Q112 36 132 40Q138 44 144 40Q160 34 172 56Q156 48 146 52Q138 58 128 51Q112 48 94 60Z');
}
