import type { ArtifactType } from '../../types/project';
import { createVoxShowMic } from './createVoxShowMic';
import type { ArtifactContext, ArtifactFactory, ArtifactRig } from './types';

const FACTORIES: Record<ArtifactType, ArtifactFactory> = {
  'voxshow-mic': createVoxShowMic,
  'crt-monitor': createVoxShowMic,
  'deck-player': createVoxShowMic,
  'tape-synth': createVoxShowMic,
  'modchip-board': createVoxShowMic,
};

export function createArtifact(type: ArtifactType, context: ArtifactContext): ArtifactRig {
  return FACTORIES[type](context);
}
