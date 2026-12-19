/**
 * Birthdays with no known year. `birthdays.date_of_birth` is a DATE, so a
 * birthday saved without a year stores this sentinel year (the convention
 * Apple Contacts uses; 1604 is a leap year, so 29 Feb keeps). Pages show the
 * day and month only, and never an age, for these rows.
 * Pure: no imports, safe in tests.
 */
export const NO_BIRTH_YEAR = 1604;

/** YYYY-MM-DD for a birthday; a null year stores the sentinel. */
export function birthdayYMD(year: number | null, month: number, day: number): string {
  const y = year ?? NO_BIRTH_YEAR;
  return `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Whether a stored date_of_birth carries a real year. */
export function hasBirthYear(dateOfBirth: string): boolean {
  return Number(dateOfBirth.slice(0, 4)) !== NO_BIRTH_YEAR;
}

/** An age is shown only when it's believable (the sentinel year gives ~420). */
export function plausibleAge(age: number): boolean {
  return Number.isFinite(age) && age > 0 && age < 150;
}

export type BirthYearParse = { ok: true; year: number | null } | { ok: false; error: string };

/**
 * A typed birth year. Blank = no year (stored as the sentinel). Otherwise four digits,
 * not in the future and at most 125 years back.
 */
export function parseBirthYear(text: string, thisYear: number): BirthYearParse {
  const t = text.trim();
  if (!t) return { ok: true, year: null };
  if (!/^\d{4}$/.test(t)) return { ok: false, error: 'Use four digits, like 1990, or leave it blank.' };
  const year = Number(t);
  if (year > thisYear) return { ok: false, error: 'That year hasn’t happened yet.' };
  if (year < thisYear - 125) return { ok: false, error: `Use ${thisYear - 125} or later.` };
  return { ok: true, year };
}
