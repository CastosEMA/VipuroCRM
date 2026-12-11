/**
 * Normalize a Ukrainian-centric phone number to digits-only E.164 (no "+").
 * "+38 (067) 123-45-67" -> "380671234567", "0671234567" -> "380671234567".
 * Returns null when the input does not look like a phone number.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let digits = input.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10 && digits.startsWith('0')) digits = `38${digits}`;
  else if (digits.length === 9) digits = `380${digits}`;
  else if (digits.length === 11 && digits.startsWith('80')) digits = `3${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}
