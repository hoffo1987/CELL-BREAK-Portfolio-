import type { ArtifactType } from '../../types/project';
import { createCrtMonitor } from './createCrtMonitor';
import { createDeckPlayer } from './createDeckPlayer';
import { createModchipBoard } from './createModchipBoard';
import { createTapeSynth } from './createTapeSynth';
import { createVoxShowMic } from './createVoxShowMic';
import type { ArtifactContext, ArtifactFactory, ArtifactRig } from './types';

const FACTORIES: Record<ArtifactType, ArtifactFactory> = {
  'voxshow-mic': createVoxShowMic,
  'crt-monitor': createCrtMonitor,
  'deck-player': createDeckPlayer,
  'tape-synth': createTapeSynth,
  'modchip-board': createModchipBoard,
};

export function createArtifact(type: ArtifactType, context: ArtifactContext): ArtifactRig {
  return FACTORIES[type](context);
}
