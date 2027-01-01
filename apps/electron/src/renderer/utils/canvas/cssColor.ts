const HEX_RADIX = 16;
const DIGITS_PER_CHANNEL = 2;
const SHORT_HEX_DIGITS = 3;
const OPAQUE_HEX_DIGITS = 6;
const TRANSLUCENT_HEX_DIGITS = 8;
const RGB_FUNCTION = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/;

const MAX_CHANNEL = 255;
const WCAG_LINEAR_SEGMENT_END = 0.03928;
const WCAG_LINEAR_SEGMENT_SLOPE = 12.92;
const WCAG_GAMMA_OFFSET = 0.055;
const WCAG_GAMMA = 2.4;
const WCAG_RED_WEIGHT = 0.2126;
const WCAG_GREEN_WEIGHT = 0.7152;
const WCAG_BLUE_WEIGHT = 0.0722;
const DARK_TEXT_ABOVE_LUMINANCE = 0.55;

const DARK_TEXT = '#000000';
const LIGHT_TEXT = '#ffffff';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const hexChannel = (digits: string, channel: number): number =>
  parseInt(digits.slice(channel * DIGITS_PER_CHANNEL, (channel + 1) * DIGITS_PER_CHANNEL), HEX_RADIX);

const rgbOfHexDigits = (digits: string): Rgb => ({
  r: hexChannel(digits, 0),
  g: hexChannel(digits, 1),
  b: hexChannel(digits, 2),
});

const parseHexDigits = (digits: string): Rgb | null => {
  if (digits.length === SHORT_HEX_DIGITS) return rgbOfHexDigits(digits.replace(/./g, '$&$&'));
  if (digits.length === OPAQUE_HEX_DIGITS || digits.length === TRANSLUCENT_HEX_DIGITS) return rgbOfHexDigits(digits);
  return null;
};

const parseColor = (color: string): Rgb | null => {
  const normalized = color.trim().toLowerCase();
  if (normalized.startsWith('#')) return parseHexDigits(normalized.slice(1));

  const [, r, g, b] = RGB_FUNCTION.exec(normalized) ?? [];
  if (r === undefined || g === undefined || b === undefined) return null;
  return { r: Number(r), g: Number(g), b: Number(b) };
};

const linearChannel = (channel: number): number => {
  const normalized = channel / MAX_CHANNEL;
  return normalized <= WCAG_LINEAR_SEGMENT_END
    ? normalized / WCAG_LINEAR_SEGMENT_SLOPE
    : Math.pow((normalized + WCAG_GAMMA_OFFSET) / (1 + WCAG_GAMMA_OFFSET), WCAG_GAMMA);
};

const relativeLuminance = ({ r, g, b }: Rgb): number =>
  WCAG_RED_WEIGHT * linearChannel(r) + WCAG_GREEN_WEIGHT * linearChannel(g) + WCAG_BLUE_WEIGHT * linearChannel(b);

export const getReadableTextColor = (backgroundColor: string): string => {
  const rgb = parseColor(backgroundColor);
  return rgb && relativeLuminance(rgb) > DARK_TEXT_ABOVE_LUMINANCE ? DARK_TEXT : LIGHT_TEXT;
};

export const hexToRgba = (hex: string, alpha: number): string => {
  const digits = hex.slice(1);
  if (!hex.startsWith('#') || digits.length < OPAQUE_HEX_DIGITS) return hex;
  const { r, g, b } = rgbOfHexDigits(digits);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
