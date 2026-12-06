import type { TenureInfo } from './types.js';

export interface TenureMetrics {
  startDate: string;
  effectiveEndDate: string | null;
  elapsedDays: number;
  elapsedYears: number;
  remainingDays: number | null;
  totalTermDays: number | null;
  progressPercent: number | null;
  remainingPercent: number | null;
  isExpired: boolean;
  formattedElapsed: string;
  formattedRemaining: string | null;
}

const MS_PER_DAY = 86_400_000;

function parseIsoDateUtc(isoDate: string): Date {
  const [yearStr, monthStr = '01', dayStr = '01'] = isoDate.slice(0, 10).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addYearsUtc(date: Date, years: number): Date {
  const result = new Date(date.getTime());
  result.setUTCFullYear(result.getUTCFullYear() + years);
  return result;
}

export function formatDurationDays(days: number): string {
  if (days <= 0) return '0d';
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  const remDays = days % 30;
  const parts: string[] = [];
  if (years > 0) parts.push(`${years}y`);
  if (months > 0) parts.push(`${months}m`);
  if (years === 0 && remDays > 0) parts.push(`${remDays}d`);
  return parts.length > 0 ? parts.join(' ') : '0d';
}

export function resolveEffectiveEndDate(tenure: TenureInfo): Date | null {
  if (tenure.endDate) {
    return parseIsoDateUtc(tenure.endDate);
  }
  if (tenure.birthDate && tenure.mandatoryRetirementAge !== undefined) {
    return addYearsUtc(parseIsoDateUtc(tenure.birthDate), tenure.mandatoryRetirementAge);
  }
  if (tenure.maxTermYears !== undefined) {
    return addYearsUtc(parseIsoDateUtc(tenure.startDate), tenure.maxTermYears);
  }
  return null;
}

export function calculateTenureMetrics(
  tenure: TenureInfo,
  referenceDate: Date = new Date()
): TenureMetrics {
  const start = parseIsoDateUtc(tenure.startDate);
  const refUtc = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate()
    )
  );
  const end = resolveEffectiveEndDate(tenure);

  const rawElapsedDays = Math.floor((refUtc.getTime() - start.getTime()) / MS_PER_DAY);

  if (!end) {
    const elapsedDays = Math.max(0, rawElapsedDays);
    return {
      startDate: formatIsoDateUtc(start),
      effectiveEndDate: null,
      elapsedDays,
      elapsedYears: Number((elapsedDays / 365.25).toFixed(2)),
      remainingDays: null,
      totalTermDays: null,
      progressPercent: null,
      remainingPercent: null,
      isExpired: false,
      formattedElapsed: formatDurationDays(elapsedDays),
      formattedRemaining: null,
    };
  }

  const totalTermDays = Math.max(1, Math.floor((end.getTime() - start.getTime()) / MS_PER_DAY));
  const isExpired = refUtc.getTime() >= end.getTime();
  const elapsedDays = Math.min(totalTermDays, Math.max(0, rawElapsedDays));
  const remainingDays = Math.max(0, Math.floor((end.getTime() - refUtc.getTime()) / MS_PER_DAY));

  const progressPercent = Number(
    Math.min(100, Math.max(0, (elapsedDays / totalTermDays) * 100)).toFixed(1)
  );
  const remainingPercent = Number((100 - progressPercent).toFixed(1));

  return {
    startDate: formatIsoDateUtc(start),
    effectiveEndDate: formatIsoDateUtc(end),
    elapsedDays,
    elapsedYears: Number((elapsedDays / 365.25).toFixed(2)),
    remainingDays,
    totalTermDays,
    progressPercent,
    remainingPercent,
    isExpired,
    formattedElapsed: formatDurationDays(elapsedDays),
    formattedRemaining: isExpired ? 'Term ended' : formatDurationDays(remainingDays),
  };
}
