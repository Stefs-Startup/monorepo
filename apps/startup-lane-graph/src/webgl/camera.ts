/**
 * Pure, zero-addon damped spherical orbit / pan / zoom camera controller
 * for @cmp/startup-lane-graph (REQ-SLG-06).
 *
 * Pure math functions have zero Three.js or DOM dependencies so they are
 * directly unit-testable in Node under Vitest.
 */

import type { CameraPreset } from '../shared/webgl-contract.js';
import type { AtlasLayout, GraphNode, LayoutBounds, NodeKind, Vec3 } from '../shared/types.js';

export interface CameraLimits {
  minDistance: number;
  maxDistance: number;
  minElevation: number;
  maxElevation: number;
  minTargetX: number;
  maxTargetX: number;
  minTargetY: number;
  maxTargetY: number;
  minTargetZ: number;
  maxTargetZ: number;
}

export interface SphericalCameraPose {
  target: Vec3;
  azimuth: number;
  elevation: number;
  distance: number;
}

export const DEFAULT_CAMERA_LIMITS: CameraLimits = {
  minDistance: 20,
  maxDistance: 560,
  minElevation: 0.08,
  maxElevation: 1.51,
  minTargetX: -220,
  maxTargetX: 220,
  minTargetY: -6,
  maxTargetY: 72,
  minTargetZ: -200,
  maxTargetZ: 200,
};

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clampValue(value: number, min: number, max: number): number {
  const safe = finiteOr(value, min);
  if (safe < min) return min;
  if (safe > max) return max;
  return safe;
}

/**
 * Wraps an angle delta into [-PI, PI] for shortest-arc azimuth interpolation.
 */
export function wrapAngleDelta(delta: number): number {
  let d = finiteOr(delta, 0);
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Normalizes an azimuth angle into [-PI, PI].
 */
export function normalizeAzimuth(azimuth: number): number {
  return wrapAngleDelta(azimuth);
}

/**
 * Clamps a spherical camera pose within safe limits and eliminates any NaN/Infinity.
 */
export function clampCameraPose(
  pose: SphericalCameraPose,
  limits: CameraLimits = DEFAULT_CAMERA_LIMITS
): SphericalCameraPose {
  return {
    target: {
      x: clampValue(pose.target.x, limits.minTargetX, limits.maxTargetX),
      y: clampValue(pose.target.y, limits.minTargetY, limits.maxTargetY),
      z: clampValue(pose.target.z, limits.minTargetZ, limits.maxTargetZ),
    },
    azimuth: normalizeAzimuth(pose.azimuth),
    elevation: clampValue(pose.elevation, limits.minElevation, limits.maxElevation),
    distance: clampValue(pose.distance, limits.minDistance, limits.maxDistance),
  };
}

/**
 * Converts spherical camera pose to Cartesian world position.
 */
export function sphericalToCartesian(pose: SphericalCameraPose): Vec3 {
  const safe = clampCameraPose(pose);
  const cosEl = Math.cos(safe.elevation);
  return {
    x: safe.target.x + safe.distance * cosEl * Math.sin(safe.azimuth),
    y: safe.target.y + safe.distance * Math.sin(safe.elevation),
    z: safe.target.z + safe.distance * cosEl * Math.cos(safe.azimuth),
  };
}

/**
 * Returns the camera preset pose tailored to optional layout bounds and optional
 * bottleneck centroid.
 */
export function getCameraPresetPose(
  preset: CameraPreset,
  bounds?: LayoutBounds,
  bottleneckCentroid?: Vec3
): SphericalCameraPose {
  const spanX = bounds ? Math.max(80, bounds.maxX - bounds.minX) : 270;
  const spanZ = bounds ? Math.max(80, bounds.maxZ - bounds.minZ) : 230;
  const centerX = bounds ? (bounds.minX + bounds.maxX) * 0.5 : 0;
  const centerZ = bounds ? (bounds.minZ + bounds.maxZ) * 0.5 : 0;
  const radiusScale = clampValue(Math.max(spanX, spanZ) / 270, 0.7, 1.45);

  switch (preset) {
    case 'atlas':
      return clampCameraPose({
        target: { x: centerX - 34, y: 12, z: centerZ + 8 },
        azimuth: 0.22,
        elevation: 0.56,
        distance: 365 * radiusScale,
      });
    case 'frontier3d':
      return clampCameraPose({
        target: { x: centerX - 32, y: 24, z: centerZ + 6 },
        azimuth: 0.58,
        elevation: 0.20,
        distance: 322 * radiusScale,
      });
    case 'bottlenecks':
      return clampCameraPose({
        target: bottleneckCentroid
          ? {
              x: clampValue(bottleneckCentroid.x * 0.55 - 24, -120, 110),
              y: 6,
              z: clampValue(bottleneckCentroid.z * 0.55 + 6, -90, 90),
            }
          : { x: centerX - 28, y: 6, z: centerZ + 8 },
        azimuth: -0.32,
        elevation: 0.66,
        distance: 274 * radiusScale,
      });
    case 'topdown':
      return clampCameraPose({
        target: { x: centerX - 34, y: 0, z: centerZ + 2 },
        azimuth: 0,
        elevation: 1.49,
        distance: 378 * radiusScale,
      });
  }
}

/**
 * Computes a weighted centroid of the hottest city/country bottleneck nodes for
 * the `bottlenecks` camera preset.
 */
export function computeBottleneckCentroid(
  nodes: ReadonlyArray<GraphNode>,
  layout: AtlasLayout | null
): Vec3 | undefined {
  if (!layout || nodes.length === 0) return undefined;
  let wx = 0;
  let wz = 0;
  let totalW = 0;

  for (const node of nodes) {
    if (node.kind !== 'city' && node.kind !== 'country') continue;
    const score = node.scores.bottleneck.score;
    if (score < 62) continue;
    const placement = layout.nodePositions[node.id];
    if (!placement) continue;
    const w = Math.pow((score - 55) / 45, 2);
    wx += placement.position.x * w;
    wz += placement.position.z * w;
    totalW += w;
  }

  if (totalW <= 0.001) return undefined;
  return { x: wx / totalW, y: 4, z: wz / totalW };
}

/**
 * Framerate-independent exponential damping step from `current` toward `goal`.
 */
export function stepCameraDamping(
  current: SphericalCameraPose,
  goal: SphericalCameraPose,
  dtSeconds: number,
  smoothing = 8.5,
  limits: CameraLimits = DEFAULT_CAMERA_LIMITS
): SphericalCameraPose {
  const safeDt = clampValue(dtSeconds, 0, 0.1);
  const safeCurrent = clampCameraPose(current, limits);
  const safeGoal = clampCameraPose(goal, limits);
  const alpha = 1 - Math.exp(-Math.max(0.5, smoothing) * safeDt);

  const dAz = wrapAngleDelta(safeGoal.azimuth - safeCurrent.azimuth);
  const dEl = safeGoal.elevation - safeCurrent.elevation;
  const dDist = safeGoal.distance - safeCurrent.distance;
  const dx = safeGoal.target.x - safeCurrent.target.x;
  const dy = safeGoal.target.y - safeCurrent.target.y;
  const dz = safeGoal.target.z - safeCurrent.target.z;

  const snapEpsilon = 0.0005;
  return clampCameraPose(
    {
      target: {
        x: Math.abs(dx) < snapEpsilon ? safeGoal.target.x : safeCurrent.target.x + dx * alpha,
        y: Math.abs(dy) < snapEpsilon ? safeGoal.target.y : safeCurrent.target.y + dy * alpha,
        z: Math.abs(dz) < snapEpsilon ? safeGoal.target.z : safeCurrent.target.z + dz * alpha,
      },
      azimuth:
        Math.abs(dAz) < snapEpsilon * 0.1
          ? safeGoal.azimuth
          : safeCurrent.azimuth + dAz * alpha,
      elevation:
        Math.abs(dEl) < snapEpsilon * 0.1
          ? safeGoal.elevation
          : safeCurrent.elevation + dEl * alpha,
      distance:
        Math.abs(dDist) < snapEpsilon
          ? safeGoal.distance
          : safeCurrent.distance + dDist * alpha,
    },
    limits
  );
}

/**
 * Applies screen-space drag delta to orbit azimuth and elevation.
 */
export function applyOrbitDelta(
  goal: SphericalCameraPose,
  deltaX: number,
  deltaY: number,
  viewportWidth: number,
  viewportHeight: number,
  limits: CameraLimits = DEFAULT_CAMERA_LIMITS
): SphericalCameraPose {
  const w = Math.max(200, finiteOr(viewportWidth, 1280));
  const h = Math.max(200, finiteOr(viewportHeight, 720));
  const rotSpeed = 3.2;
  return clampCameraPose(
    {
      ...goal,
      azimuth: goal.azimuth - (finiteOr(deltaX, 0) / w) * rotSpeed,
      elevation: goal.elevation + (finiteOr(deltaY, 0) / h) * rotSpeed * 0.78,
    },
    limits
  );
}

/**
 * Applies screen-space drag delta to pan the target parallel to the ground XZ plane.
 */
export function applyPanDelta(
  goal: SphericalCameraPose,
  deltaX: number,
  deltaY: number,
  limits: CameraLimits = DEFAULT_CAMERA_LIMITS
): SphericalCameraPose {
  const scale = clampValue(goal.distance * 0.00145, 0.04, 0.9);
  const sinAz = Math.sin(goal.azimuth);
  const cosAz = Math.cos(goal.azimuth);
  // Screen right projected on XZ: (cosAz, -sinAz); screen up forward on XZ: (-sinAz, -cosAz)
  const dx = finiteOr(deltaX, 0);
  const dy = finiteOr(deltaY, 0);
  return clampCameraPose(
    {
      ...goal,
      target: {
        x: goal.target.x + (-dx * cosAz - dy * sinAz) * scale,
        y: goal.target.y,
        z: goal.target.z + (dx * sinAz - dy * cosAz) * scale,
      },
    },
    limits
  );
}

/**
 * Applies wheel zoom delta multiplicatively for natural exponential feel.
 */
export function applyZoomDelta(
  goal: SphericalCameraPose,
  wheelDeltaY: number,
  limits: CameraLimits = DEFAULT_CAMERA_LIMITS
): SphericalCameraPose {
  const clampedDelta = clampValue(wheelDeltaY, -280, 280);
  const factor = Math.exp(clampedDelta * 0.0016);
  return clampCameraPose(
    {
      ...goal,
      distance: goal.distance * factor,
    },
    limits
  );
}

/**
 * Computes a flattering eased camera pose focused on a specific node position.
 */
export function computeFocusPose(
  position: Vec3,
  currentGoal: SphericalCameraPose,
  kind?: NodeKind,
  explicitDistance?: number,
  limits: CameraLimits = DEFAULT_CAMERA_LIMITS
): SphericalCameraPose {
  const defaultDist =
    kind === 'continent'
      ? 112
      : kind === 'country'
        ? 68
        : kind === 'frontier'
          ? 64
          : 54;
  const targetElevation =
    kind === 'frontier'
      ? clampValue(currentGoal.elevation, 0.24, 0.56)
      : clampValue(currentGoal.elevation, 0.44, 0.78);

  return clampCameraPose(
    {
      target: { x: position.x, y: position.y, z: position.z },
      azimuth: currentGoal.azimuth,
      elevation: targetElevation,
      distance: explicitDistance ?? defaultDist,
    },
    limits
  );
}

export interface CameraRigCallbacks {
  onInteract?: () => void;
}

/**
 * DOM-wired spherical camera rig wrapping the pure math helpers above.
 * Handles left-drag orbit, right-drag / Shift+drag pan, wheel zoom,
 * and two-finger touch pinch/orbit without OrbitControls addons.
 */
export class CameraRig {
  public current: SphericalCameraPose;
  public goal: SphericalCameraPose;
  public preset: CameraPreset = 'atlas';

  private readonly domElement: HTMLElement;
  private readonly callbacks: CameraRigCallbacks;
  private readonly activePointers = new Map<number, { x: number; y: number; button: number }>();
  private pointerDownStart: { x: number; y: number } | null = null;
  private totalDragDistance = 0;
  private lastPinchDistance: number | null = null;
  private isDragging = false;
  private dragButton = 0;

  constructor(domElement: HTMLElement, callbacks: CameraRigCallbacks = {}) {
    this.domElement = domElement;
    this.callbacks = callbacks;
    const initial = getCameraPresetPose('atlas');
    this.current = { ...initial, target: { ...initial.target } };
    this.goal = { ...initial, target: { ...initial.target } };
    this.bindEvents();
  }

  public setPreset(
    preset: CameraPreset,
    instant = false,
    bounds?: LayoutBounds,
    bottleneckCentroid?: Vec3
  ): void {
    this.preset = preset;
    this.goal = getCameraPresetPose(preset, bounds, bottleneckCentroid);
    if (instant) {
      this.current = { ...this.goal, target: { ...this.goal.target } };
    }
  }

  public flyToNode(position: Vec3, kind?: NodeKind, instant = false, distance?: number): void {
    this.goal = computeFocusPose(position, this.goal, kind, distance);
    if (instant) {
      this.current = { ...this.goal, target: { ...this.goal.target } };
    }
  }

  public step(dtSeconds: number): boolean {
    const prev = this.current;
    const next = stepCameraDamping(prev, this.goal, dtSeconds, 8.2);
    this.current = next;
    const moved =
      Math.abs(next.target.x - prev.target.x) +
      Math.abs(next.target.y - prev.target.y) +
      Math.abs(next.target.z - prev.target.z) +
      Math.abs(next.distance - prev.distance) +
      Math.abs(next.azimuth - prev.azimuth) * 40 +
      Math.abs(next.elevation - prev.elevation) * 40;
    return moved > 0.01;
  }

  public getCameraPosition(): Vec3 {
    return sphericalToCartesian(this.current);
  }

  public getTotalDragDistance(): number {
    return this.totalDragDistance;
  }

  public isPointerDown(): boolean {
    return this.isDragging;
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
    if (this.activePointers.size === 1) {
      this.isDragging = true;
      this.dragButton = e.button;
      this.pointerDownStart = { x: e.clientX, y: e.clientY };
      this.totalDragDistance = 0;
      this.lastPinchDistance = null;
    } else if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDistance = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
    try {
      this.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in headless tests may not have an active capture target.
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    const prev = this.activePointers.get(e.pointerId);
    if (!prev) return;

    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;

    if (this.pointerDownStart) {
      this.totalDragDistance = Math.max(
        this.totalDragDistance,
        Math.hypot(e.clientX - this.pointerDownStart.x, e.clientY - this.pointerDownStart.y)
      );
    }

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (this.lastPinchDistance !== null && this.lastPinchDistance > 4) {
        const delta = (this.lastPinchDistance - dist) * 2.4;
        this.goal = applyZoomDelta(this.goal, delta);
        this.callbacks.onInteract?.();
      }
      this.lastPinchDistance = dist;
      return;
    }

    if (this.isDragging && (dx !== 0 || dy !== 0)) {
      const isPan = this.dragButton === 2 || this.dragButton === 1 || e.shiftKey;
      if (isPan) {
        this.goal = applyPanDelta(this.goal, dx, dy);
      } else {
        this.goal = applyOrbitDelta(
          this.goal,
          dx,
          dy,
          this.domElement.clientWidth,
          this.domElement.clientHeight
        );
      }
      this.callbacks.onInteract?.();
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.lastPinchDistance = null;
    }
    if (this.activePointers.size === 0) {
      this.isDragging = false;
      this.pointerDownStart = null;
    }
    try {
      this.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors for non-captured synthetic pointers.
    }
  };

  private readonly handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 120 : 1;
    this.goal = applyZoomDelta(this.goal, e.deltaY * scale);
    this.callbacks.onInteract?.();
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private bindEvents(): void {
    this.domElement.style.touchAction = 'none';
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('pointercancel', this.handlePointerUp);
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.handleContextMenu);
  }

  public dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointercancel', this.handlePointerUp);
    this.domElement.removeEventListener('wheel', this.handleWheel);
    this.domElement.removeEventListener('contextmenu', this.handleContextMenu);
    this.activePointers.clear();
  }
}
