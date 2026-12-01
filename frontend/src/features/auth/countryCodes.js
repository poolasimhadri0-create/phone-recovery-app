export const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'United States / Canada (+1)' },
  { code: '+44', label: 'United Kingdom (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+81', label: 'Japan (+81)' },
];

export function normalizePhoneDigits(number, countryCode = '') {
  let digits = String(number || '').replace(/\D/g, '').replace(/^0+/, '');
  const ccDigits = String(countryCode || '').replace(/\D/g, '');
  if (ccDigits && digits.startsWith(ccDigits) && digits.length > 10) {
    digits = digits.slice(ccDigits.length).replace(/^0+/, '');
  }
  return digits;
}

export function validatePhoneNumber(number, countryCode = '') {
  const digits = normalizePhoneDigits(number, countryCode);
  if (!digits) return 'Mobile number is required.';
  if (digits.length < 7 || digits.length > 15) {
    return 'Enter a valid mobile number (7 to 15 digits).';
  }
  return '';
}
