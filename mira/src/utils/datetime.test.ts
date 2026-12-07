import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDuration,
  formatHourMinute,
  formatNumber,
  formatTime,
  getMondayOfWeek,
  parseHourFraction,
} from './datetime';

describe('formatTime', () => {
  it('ISO / SQL 日時文字列をゼロ埋め HH:MM 形式へ変換する', () => {
    expect(formatTime('2026-05-10T09:05:00')).toBe('09:05');
    expect(formatTime('2026-05-10 23:59:59')).toBe('23:59');
    expect(formatTime('2026-05-10 00:00:00')).toBe('00:00');
  });

  it('不正な日時文字列では空文字を返す', () => {
    expect(formatTime('')).toBe('');
    expect(formatTime('invalid-date')).toBe('');
  });
});

describe('parseHourFraction', () => {
  it('時・分・秒を小数時間に変換し不正文字列では NaN を返す', () => {
    expect(parseHourFraction('2026-05-10 14:30:00')).toBeCloseTo(14.5, 6);
    expect(parseHourFraction('2026-05-10T00:00:36')).toBeCloseTo(0.01, 6);
    expect(Number.isNaN(parseHourFraction('not-a-time'))).toBe(true);
  });
});

describe('formatHourMinute', () => {
  it('24時間未満・分繰り上がり・深夜越え (>= 24) の小数時刻をゼロ埋め HH:MM へ整形する', () => {
    expect(formatHourMinute(0)).toBe('00:00');
    expect(formatHourMinute(9.5)).toBe('09:30');
    expect(formatHourMinute(14.999)).toBe('15:00');
    expect(formatHourMinute(23.25)).toBe('23:15');
    expect(formatHourMinute(23.999)).toBe('00:00');
    expect(formatHourMinute(24)).toBe('00:00');
    expect(formatHourMinute(25.5)).toBe('01:30');
    expect(formatHourMinute(26)).toBe('02:00');
  });
});

describe('formatDate', () => {
  it('短縮形式 M/D を返す', () => {
    const jan5 = new Date(2026, 0, 5);
    const dec31 = new Date(2026, 11, 31);

    expect(formatDate(jan5)).toBe('1/5');
    expect(formatDate(dec31)).toBe('12/31');
  });
});

describe('getMondayOfWeek', () => {
  it('指定日付の所属週の月曜日を返す', () => {
    expect(getMondayOfWeek('2026-06-01')).toBe('2026-06-01');
    expect(getMondayOfWeek('2026-06-03')).toBe('2026-06-01');
    expect(getMondayOfWeek('2026-06-07')).toBe('2026-06-01');
    expect(getMondayOfWeek('2026-05-01')).toBe('2026-04-27');
    expect(getMondayOfWeek('2026-01-01')).toBe('2025-12-29');
  });
});

describe('formatDuration', () => {
  it('0 以下・非有限値・分のみ・ちょうど時間・時間と分の混在を日本語表記へ整形する', () => {
    expect(formatDuration(0)).toBe('0分');
    expect(formatDuration(-15)).toBe('0分');
    expect(formatDuration(Number.NaN)).toBe('0分');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('0分');
    expect(formatDuration(45)).toBe('45分');
    expect(formatDuration(59.9)).toBe('59分');
    expect(formatDuration(60)).toBe('1時間');
    expect(formatDuration(90)).toBe('1時間30分');
    expect(formatDuration(120)).toBe('2時間');
    expect(formatDuration(135)).toBe('2時間15分');
  });
});

describe('formatNumber', () => {
  it('有限数値を ja-JP 桁区切りにし非有限値は文字列化する', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1234)).toBe('1,234');
    expect(formatNumber(1_000_000)).toBe('1,000,000');
    expect(formatNumber(-12345)).toBe('-12,345');
    expect(formatNumber(Number.NaN)).toBe('NaN');
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('Infinity');
  });
});
