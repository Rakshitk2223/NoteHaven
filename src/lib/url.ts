/**
 * A link he typed without a scheme ("github.com/x") was treated as a relative
 * path: Work opened /work/github.com/x (a 404). Add https:// when the scheme is
 * missing; leave real schemes (https:, http:, mailto:) and blanks alone.
 * Pure: no imports, safe in tests.
 */
export function withScheme(raw: string | null | undefined): string {
  const url = (raw ?? '').trim();
  if (!url) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  return `https://${url.replace(/^\/+/, '')}`;
}
