import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * Normalise to E.164 (`+14155550123`). The API asks for E.164, but customers send what their
 * form collected; libphonenumber handles spaces, dashes, brackets and `00` prefixes.
 * Returns `null` if the number is not valid — an invalid phone is simply not used for linkage.
 */
export function normalisePhone(raw: string): string | null {
  const parsed = parsePhoneNumberFromString(raw.trim().replace(/^00/, '+'));
  return parsed?.isValid() ? parsed.number : null;
}
