import { describe, expect, it } from 'vitest';
import { birthdayYMD, hasBirthYear, plausibleAge, NO_BIRTH_YEAR } from '../birthday-year';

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
});
