/**
 * Public entry point for @cmp/startup-lane-graph WebGL engine (REQ-SLG-06).
 * Strictly conforms to CreateStartupLaneSceneFn from src/shared/webgl-contract.ts.
 */

import type {
  CreateStartupLaneSceneFn,
  SceneCallbacks,
  StartupLaneSceneController,
} from '../shared/webgl-contract.js';
import { StartupLaneSceneEngine } from './SceneEngine.js';

export const createStartupLaneScene: CreateStartupLaneSceneFn = (
  container: HTMLElement,
  callbacks?: SceneCallbacks
): StartupLaneSceneController => {
  return new StartupLaneSceneEngine(container, callbacks);
};

export {
  DEFAULT_CAMERA_LIMITS,
  applyOrbitDelta,
  applyPanDelta,
  applyZoomDelta,
  clampCameraPose,
  computeBottleneckCentroid,
  computeFocusPose,
  getCameraPresetPose,
  normalizeAzimuth,
  sphericalToCartesian,
  stepCameraDamping,
  wrapAngleDelta,
} from './camera.js';

export {
  computeLabelPriority,
  estimateLabelRect,
  projectAndCullLabels,
  projectPointWithMatrixElements,
  rectsOverlap,
} from './label-projector.js';
