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
