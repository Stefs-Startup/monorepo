import { describe, expect, it } from 'vitest';
import type { CameraPreset } from '../shared/webgl-contract.js';
import {
  DEFAULT_CAMERA_LIMITS,
  applyOrbitDelta,
  applyPanDelta,
  applyZoomDelta,
  clampCameraPose,
  computeFocusPose,
  getCameraPresetPose,
  sphericalToCartesian,
  stepCameraDamping,
  wrapAngleDelta,
} from './camera.js';

function assertFinitePose(pose: ReturnType<typeof getCameraPresetPose>): void {
  expect(Number.isFinite(pose.target.x)).toBe(true);
  expect(Number.isFinite(pose.target.y)).toBe(true);
  expect(Number.isFinite(pose.target.z)).toBe(true);
  expect(Number.isFinite(pose.azimuth)).toBe(true);
  expect(Number.isFinite(pose.elevation)).toBe(true);
  expect(Number.isFinite(pose.distance)).toBe(true);
}

describe('webgl camera pure math', () => {
  it('produces finite, well-separated poses for all 4 CameraPresets', () => {
    const presets: CameraPreset[] = ['atlas', 'frontier3d', 'bottlenecks', 'topdown'];
    const poses = presets.map((p) => getCameraPresetPose(p));
    for (const pose of poses) {
      assertFinitePose(pose);
      const pos = sphericalToCartesian(pose);
      expect(Number.isFinite(pos.x)).toBe(true);
      expect(Number.isFinite(pos.y)).toBe(true);
      expect(Number.isFinite(pos.z)).toBe(true);
      expect(pos.y).toBeGreaterThan(pose.target.y);
    }

    const atlas = getCameraPresetPose('atlas');
    const frontier = getCameraPresetPose('frontier3d');
    const topdown = getCameraPresetPose('topdown');

    expect(frontier.elevation).toBeLessThan(atlas.elevation);
    expect(frontier.target.y).toBeGreaterThan(atlas.target.y);
    expect(atlas.target.x).toBeLessThan(0);
    expect(frontier.target.x).toBeLessThan(0);
    expect(atlas.distance).toBeGreaterThan(340);
    expect(topdown.elevation).toBeGreaterThan(1.4);
    expect(topdown.elevation).toBeLessThan(Math.PI / 2);
  });

  it('clamps non-finite values and out-of-range zoom/elevation safely', () => {
    const bad = clampCameraPose({
      target: { x: Number.NaN, y: 999, z: -999 },
      azimuth: Number.POSITIVE_INFINITY,
      elevation: 4.0,
      distance: 1,
    });
    assertFinitePose(bad);
    expect(bad.target.x).toBe(DEFAULT_CAMERA_LIMITS.minTargetX);
    expect(bad.target.y).toBe(DEFAULT_CAMERA_LIMITS.maxTargetY);
    expect(bad.target.z).toBe(DEFAULT_CAMERA_LIMITS.minTargetZ);
    expect(bad.elevation).toBe(DEFAULT_CAMERA_LIMITS.maxElevation);
    expect(bad.distance).toBe(DEFAULT_CAMERA_LIMITS.minDistance);
  });

  it('wraps shortest-arc azimuth deltas across the PI / -PI seam', () => {
    const d = wrapAngleDelta((-Math.PI + 0.1) - (Math.PI - 0.1));
    expect(Math.abs(d - 0.2)).toBeLessThan(0.0001);

    const start = clampCameraPose({
      target: { x: 0, y: 10, z: 0 },
      azimuth: Math.PI - 0.1,
      elevation: 0.5,
      distance: 200,
    });
    const goal = clampCameraPose({
      target: { x: 0, y: 10, z: 0 },
      azimuth: -Math.PI + 0.1,
      elevation: 0.5,
      distance: 200,
    });
    const mid = stepCameraDamping(start, goal, 0.05, 10);
    // Midpoint should cross near PI/-PI rather than sweeping through 0
    expect(Math.abs(mid.azimuth)).toBeGreaterThan(2.9);
  });

  it('converges smoothly toward goal with damping', () => {
    const start = getCameraPresetPose('atlas');
    const goal = getCameraPresetPose('frontier3d');
    let cur = start;
    for (let i = 0; i < 120; i++) {
      cur = stepCameraDamping(cur, goal, 1 / 60, 8.2);
    }
    expect(Math.abs(cur.distance - goal.distance)).toBeLessThan(0.1);
    expect(Math.abs(cur.target.y - goal.target.y)).toBeLessThan(0.1);
    expect(Math.abs(cur.elevation - goal.elevation)).toBeLessThan(0.01);
  });

  it('applies orbit, pan, zoom, and focus deltas within bounds', () => {
    const base = getCameraPresetPose('atlas');
    const orbited = applyOrbitDelta(base, 120, -60, 1280, 720);
    assertFinitePose(orbited);
    expect(orbited.azimuth).not.toBe(base.azimuth);
    expect(orbited.elevation).not.toBe(base.elevation);

    const panned = applyPanDelta(base, 80, 40);
    assertFinitePose(panned);
    expect(panned.target.x).not.toBe(base.target.x);

    const zoomedIn = applyZoomDelta(base, -120);
    const zoomedOut = applyZoomDelta(base, 120);
    expect(zoomedIn.distance).toBeLessThan(base.distance);
    expect(zoomedOut.distance).toBeGreaterThan(base.distance);

    const focused = computeFocusPose({ x: 40, y: 25, z: -20 }, base, 'frontier');
    assertFinitePose(focused);
    expect(focused.target).toEqual({ x: 40, y: 25, z: -20 });
    expect(focused.distance).toBeLessThan(base.distance);
  });
});
