/**
 * Pure SVG sparkline and radial gauge geometry helpers for the
 * Startup Lane Atlas Observatory Dossier (zero DOM dependencies).
 */

import type { MonthlyPoint, TrendVelocity } from '../shared/types.js';
import { computeTrendVelocity } from '../shared/scoring.js';

export interface SparklineOptions {
  width?: number;
  height?: number;
  paddingX?: number;
  paddingY?: number;
  maxPoints?: number;
  referenceDateIso?: string;
}

export interface SparklinePoint {
  period: string;
  value: number;
  x: number;
  y: number;
}

export interface SparklineGeometry {
  width: number;
  height: number;
  points: SparklinePoint[];
  linePath: string;
  areaPath: string;
  minValue: number;
  maxValue: number;
  totalViews: number;
  avgViews: number;
  trend: TrendVelocity;
  isEmpty: boolean;
  lastPoint: SparklinePoint | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Builds SVG polyline and area paths from a monthly Wikimedia view series.
 * Automatically excludes incomplete current/future UTC calendar months via
 * `computeTrendVelocity` / `filterCompleteMonthlySeries`.
 */
export function buildSparklineGeometry(
  series: ReadonlyArray<MonthlyPoint>,
  options: SparklineOptions = {}
): SparklineGeometry {
  const width = options.width ?? 280;
  const height = options.height ?? 68;
  const paddingX = options.paddingX ?? 6;
  const paddingY = options.paddingY ?? 8;
  const maxPoints = Math.max(2, options.maxPoints ?? 12);

  const velocity = computeTrendVelocity(series, options.referenceDateIso);
  const trimmed = velocity.completeSeries.slice(-maxPoints);

  const trend: TrendVelocity = {
    momPct: velocity.momPct,
    yoyPct: velocity.yoyPct,
    latestCompletePeriod: velocity.latestCompletePeriod,
    latestCompleteValue: velocity.latestCompleteValue,
    droppedIncompletePeriods: velocity.droppedIncompletePeriods,
  };

  if (trimmed.length === 0) {
    return {
      width,
      height,
      points: [],
      linePath: '',
      areaPath: '',
      minValue: 0,
      maxValue: 0,
      totalViews: 0,
      avgViews: 0,
      trend,
      isEmpty: true,
      lastPoint: null,
    };
  }

  let minValue = Infinity;
  let maxValue = -Infinity;
  let totalViews = 0;
  for (const pt of trimmed) {
    if (pt.value < minValue) minValue = pt.value;
    if (pt.value > maxValue) maxValue = pt.value;
    totalViews += pt.value;
  }

  const innerW = Math.max(1, width - paddingX * 2);
  const innerH = Math.max(1, height - paddingY * 2);
  const span = maxValue - minValue;
  const baseY = height - paddingY;

  const points: SparklinePoint[] = trimmed.map((pt, index) => {
    const xRatio = trimmed.length === 1 ? 0.5 : index / (trimmed.length - 1);
    const yRatio = span <= 0 ? 0.5 : (pt.value - minValue) / span;
    const x = round2(paddingX + xRatio * innerW);
    const y = round2(baseY - yRatio * innerH);
    return { period: pt.period, value: pt.value, x, y };
  });

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(' ');

  const first = points[0];
  const last = points[points.length - 1];
  const areaPath =
    points.length === 1
      ? `M${paddingX.toFixed(2)} ${baseY.toFixed(2)} L${first.x.toFixed(2)} ${first.y.toFixed(2)} L${(width - paddingX).toFixed(2)} ${baseY.toFixed(2)} Z`
      : `${linePath} L${last.x.toFixed(2)} ${baseY.toFixed(2)} L${first.x.toFixed(2)} ${baseY.toFixed(2)} Z`;

  return {
    width,
    height,
    points,
    linePath,
    areaPath,
    minValue,
    maxValue,
    totalViews,
    avgViews: Math.round(totalViews / trimmed.length),
    trend,
    isEmpty: false,
    lastPoint: last,
  };
}

export interface RadialGaugeMetrics {
  size: number;
  center: number;
  radius: number;
  circumference: number;
  dashOffset: number;
  clampedScore: number;
}

/**
 * Computes SVG stroke-dasharray / stroke-dashoffset values for the Bottleneck
 * Disruption Score radial ring gauge.
 */
export function buildRadialGaugeMetrics(
  score: number,
  size = 86,
  strokeWidth = 7
): RadialGaugeMetrics {
  const safeScore = Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0;
  const radius = Math.max(1, (size - strokeWidth) / 2);
  const circumference = round2(2 * Math.PI * radius);
  const dashOffset = round2(circumference * (1 - safeScore / 100));
  return {
    size,
    center: size / 2,
    radius,
    circumference,
    dashOffset,
    clampedScore: Math.round(safeScore * 10) / 10,
  };
}
