/**
 * Phone numbers as typed into the sign-in form. A UK number may start with 0; any other country
 * needs its + code. The API does the real check; this catches typos before a text is sent.
 */
export function toInternational(input: string): string | null {
  const digits = input.replace(/[\s().-]/g, '');
  let number = digits;
  if (digits.startsWith('00')) number = `+${digits.slice(2)}`;
  else if (digits.startsWith('0')) number = `+44${digits.slice(1)}`;
  else if (/^7\d{9}$/.test(digits)) number = `+44${digits}`;
  // "+44 (0)7700…" is how many people write it.
  number = number.replace(/^\+440/, '+44');
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}

/** `+44 7700 900123`, as people read it out; other countries' numbers as they are. */
export function displayPhone(phone: string): string {
  return phone.replace(/^(\+44)(\d{4})(\d{6})$/, '$1 $2 $3');
}
