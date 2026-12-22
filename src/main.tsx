import data from './data/projects.json';
import { CellBreakEngine } from './engine/CellBreakEngine';
import type { ProjectsFile } from './types/project';

const { projects } = data as unknown as ProjectsFile;
const q = new URLSearchParams(location.search);
const canvas = document.querySelector('canvas')!;
const project = projects.find((p) => p.id === (q.get('p') ?? 'voxshow'))!;
const engine = new CellBreakEngine(canvas, { onArtifactEvent: (e) => console.log(JSON.stringify(e)), onHover: () => {}, onCallouts: () => {} }, project, {
  forceWebGL: q.has('gl'),
  forceHull: q.get('outline') === 'hull',
});
engine.resize(innerWidth, innerHeight);
await engine.init();
engine.setProject(project, 1, true);
if (q.has('x')) engine.feel.explode.snap(1);
if (q.has('yaw')) { engine.feel.yaw.snap(Number(q.get('yaw'))); }
if (q.has('pitch')) { engine.feel.pitch.snap(Number(q.get('pitch'))); }
engine.start();
Object.assign(window, { engine });
