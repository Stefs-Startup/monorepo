import { describe, expect, it } from 'vitest';
import { buildRadialGaugeMetrics, buildSparklineGeometry } from './sparkline.js';

describe('buildSparklineGeometry', () => {
  it('excludes incomplete current and future calendar months before computing SVG paths and velocity', () => {
    const series = [
      { period: '202511', value: 1000 },
      { period: '202610', value: 1200 },
      { period: '202611', value: 1500 },
      { period: '202612', value: 400 }, // Incomplete current UTC month
      { period: '202701', value: 50 }, // Future month
    ];

    const geom = buildSparklineGeometry(series, {
      width: 200,
      height: 60,
      referenceDateIso: '2026-12-24T12:00:00.000Z',
    });

    expect(geom.isEmpty).toBe(false);
    expect(geom.points).toHaveLength(3);
    expect(geom.trend.latestCompletePeriod).toBe('202611');
    expect(geom.trend.droppedIncompletePeriods).toEqual(['202612', '202701']);
    expect(geom.trend.momPct).toBe(25);
    expect(geom.trend.yoyPct).toBe(50);
    expect(geom.totalViews).toBe(3700);
    expect(geom.minValue).toBe(1000);
    expect(geom.maxValue).toBe(1500);
    expect(geom.linePath).toMatch(/^M[\d.]+ [\d.]+ L/);
    expect(geom.areaPath).toMatch(/ Z$/);
  });

  it('caps rendered points to maxPoints (default 12 trailing complete months)', () => {
    const series = Array.from({ length: 18 }, (_, i) => {
      const year = i < 6 ? 2025 : 2026;
      const month = i < 6 ? i + 7 : i - 5;
      return {
        period: `${year}${String(month).padStart(2, '0')}`,
        value: 500 + i * 100,
      };
    });

    const geom = buildSparklineGeometry(series, {
      maxPoints: 12,
      referenceDateIso: '2026-12-24T00:00:00.000Z',
    });

    expect(geom.points).toHaveLength(12);
    expect(geom.points[0].period).toBe('202512');
    expect(geom.points[11].period).toBe('202611');
    expect(geom.trend.droppedIncompletePeriods).toEqual(['202612']);
  });

  it('handles empty series cleanly without NaN', () => {
    const geom = buildSparklineGeometry([], {
      referenceDateIso: '2026-12-24T00:00:00.000Z',
    });
    expect(geom.isEmpty).toBe(true);
    expect(geom.linePath).toBe('');
    expect(geom.areaPath).toBe('');
    expect(geom.totalViews).toBe(0);
    expect(geom.lastPoint).toBeNull();
  });

  it('handles single-point and flat series cleanly without division by zero', () => {
    const single = buildSparklineGeometry([{ period: '202611', value: 800 }], {
      width: 100,
      height: 50,
      referenceDateIso: '2026-12-24T00:00:00.000Z',
    });
    expect(single.points).toHaveLength(1);
    expect(Number.isFinite(single.points[0].x)).toBe(true);
    expect(Number.isFinite(single.points[0].y)).toBe(true);
    expect(single.areaPath.endsWith('Z')).toBe(true);

    const flat = buildSparklineGeometry(
      [
        { period: '202610', value: 900 },
        { period: '202611', value: 900 },
      ],
      { width: 100, height: 50, referenceDateIso: '2026-12-24T00:00:00.000Z' }
    );
    expect(flat.points[0].y).toBe(flat.points[1].y);
    expect(Number.isFinite(flat.points[0].y)).toBe(true);
  });
});

describe('buildRadialGaugeMetrics', () => {
  it('computes expected circumference and dashOffset for 0, 50, 100 and clamps out-of-range inputs', () => {
    const zero = buildRadialGaugeMetrics(0, 88, 8);
    expect(zero.dashOffset).toBeCloseTo(zero.circumference, 2);

    const half = buildRadialGaugeMetrics(50, 88, 8);
    expect(half.dashOffset).toBeCloseTo(half.circumference / 2, 1);

    const full = buildRadialGaugeMetrics(100, 88, 8);
    expect(full.dashOffset).toBeCloseTo(0, 2);

    const overflow = buildRadialGaugeMetrics(145, 88, 8);
    expect(overflow.clampedScore).toBe(100);
    expect(overflow.dashOffset).toBe(0);

    const invalid = buildRadialGaugeMetrics(Number.NaN, 88, 8);
    expect(invalid.clampedScore).toBe(0);
    expect(invalid.dashOffset).toBe(invalid.circumference);
  });
});
