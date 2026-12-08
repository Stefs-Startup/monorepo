import { describe, expect, it } from 'vitest';
import { calculateTenureMetrics, formatDurationDays, resolveEffectiveEndDate } from './tenure.js';
import type { TenureInfo } from './types.js';

describe('formatDurationDays', () => {
  it('formats zero and positive day counts cleanly', () => {
    expect(formatDurationDays(0)).toBe('0d');
    expect(formatDurationDays(-5)).toBe('0d');
    expect(formatDurationDays(14)).toBe('14d');
    expect(formatDurationDays(65)).toBe('2m 5d');
    expect(formatDurationDays(400)).toBe('1y 1m');
  });
});

describe('resolveEffectiveEndDate', () => {
  it('prefers explicit endDate over retirement age and maxTermYears', () => {
    const tenure: TenureInfo = {
      startDate: '2020-01-01',
      endDate: '2025-06-01',
      maxTermYears: 10,
      birthDate: '1960-01-01',
      mandatoryRetirementAge: 75,
      termBasis: 'Explicit end date',
    };
    expect(resolveEffectiveEndDate(tenure)?.toISOString().slice(0, 10)).toBe('2025-06-01');
  });

  it('computes mandatory retirement date from birthDate + mandatoryRetirementAge', () => {
    const tenure: TenureInfo = {
      startDate: '2018-12-18',
      birthDate: '1954-07-01',
      mandatoryRetirementAge: 75,
      termBasis: 'Mandatory retirement at age 75',
    };
    expect(resolveEffectiveEndDate(tenure)?.toISOString().slice(0, 10)).toBe('2029-07-01');
  });

  it('computes end date from startDate + maxTermYears when no endDate or retirement age', () => {
    const tenure: TenureInfo = {
      startDate: '2021-07-26',
      maxTermYears: 5,
      termBasis: '5-year convention',
    };
    expect(resolveEffectiveEndDate(tenure)?.toISOString().slice(0, 10)).toBe('2026-07-26');
  });

  it('returns null when no end condition is defined', () => {
    const tenure: TenureInfo = {
      startDate: '2025-03-14',
      termBasis: 'At pleasure of the House',
    };
    expect(resolveEffectiveEndDate(tenure)).toBeNull();
  });
});

describe('calculateTenureMetrics', () => {
  it('computes elapsed, remaining, and percentage for a fixed-term role', () => {
    const tenure: TenureInfo = {
      startDate: '2020-01-01',
      endDate: '2024-01-01',
      termBasis: '4-year fixed term',
    };
    const ref = new Date(Date.UTC(2022, 0, 1));
    const metrics = calculateTenureMetrics(tenure, ref);

    expect(metrics.effectiveEndDate).toBe('2024-01-01');
    expect(metrics.elapsedDays).toBe(731); // 2020 is leap year
    expect(metrics.remainingDays).toBe(730);
    expect(metrics.totalTermDays).toBe(1461);
    expect(metrics.progressPercent).toBe(50);
    expect(metrics.remainingPercent).toBe(50);
    expect(metrics.isExpired).toBe(false);
  });

  it('handles expired terms by clamping progress to 100%', () => {
    const tenure: TenureInfo = {
      startDate: '2018-01-01',
      maxTermYears: 5,
      termBasis: '5-year term',
    };
    const ref = new Date(Date.UTC(2025, 0, 1));
    const metrics = calculateTenureMetrics(tenure, ref);

    expect(metrics.isExpired).toBe(true);
    expect(metrics.progressPercent).toBe(100);
    expect(metrics.remainingPercent).toBe(0);
    expect(metrics.remainingDays).toBe(0);
    expect(metrics.formattedRemaining).toBe('Term ended');
  });

  it('handles open-ended terms without remaining time', () => {
    const tenure: TenureInfo = {
      startDate: '2025-03-14',
      termBasis: 'Confidence of the House of Commons',
    };
    const ref = new Date(Date.UTC(2026, 2, 14));
    const metrics = calculateTenureMetrics(tenure, ref);

    expect(metrics.effectiveEndDate).toBeNull();
    expect(metrics.elapsedDays).toBe(365);
    expect(metrics.elapsedYears).toBe(1);
    expect(metrics.progressPercent).toBeNull();
    expect(metrics.remainingPercent).toBeNull();
    expect(metrics.formattedRemaining).toBeNull();
    expect(metrics.isExpired).toBe(false);
  });
});
