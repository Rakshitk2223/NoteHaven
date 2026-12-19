import { describe, expect, it } from 'vitest';
import { birthdayYMD, hasBirthYear, plausibleAge, parseBirthYear, NO_BIRTH_YEAR } from '../birthday-year';

describe('birthday-year', () => {
  it('a blank year stores the sentinel; a real year is kept', () => {
    expect(birthdayYMD(null, 2, 29)).toBe(`${NO_BIRTH_YEAR}-02-29`);
    expect(birthdayYMD(1990, 7, 4)).toBe('1990-07-04');
  });
  it('tells the sentinel from a real year', () => {
    expect(hasBirthYear('1604-03-05')).toBe(false);
    expect(hasBirthYear('1990-03-05')).toBe(true);
  });
  it('hides impossible ages', () => {
    expect(plausibleAge(34)).toBe(true);
    expect(plausibleAge(0)).toBe(false);
    expect(plausibleAge(2027 - NO_BIRTH_YEAR)).toBe(false);
  });
  it('reads a typed year: blank is no year, four digits in range is a year', () => {
    expect(parseBirthYear('', 2026)).toEqual({ ok: true, year: null });
    expect(parseBirthYear('  ', 2026)).toEqual({ ok: true, year: null });
    expect(parseBirthYear(' 1990 ', 2026)).toEqual({ ok: true, year: 1990 });
    expect(parseBirthYear('2026', 2026)).toEqual({ ok: true, year: 2026 });
    expect(parseBirthYear('1901', 2026)).toEqual({ ok: true, year: 1901 });
  });
  it('turns down a year that is malformed, in the future or too far back', () => {
    expect(parseBirthYear('90', 2026).ok).toBe(false);
    expect(parseBirthYear('19a0', 2026).ok).toBe(false);
    expect(parseBirthYear('2027', 2026).ok).toBe(false);
    expect(parseBirthYear('1900', 2026).ok).toBe(false);
    expect(parseBirthYear(String(NO_BIRTH_YEAR), 2026).ok).toBe(false);
  });
});
