// Readable colour name for a colour value saved on products / bookings.
// "#d71919" -> "Red", "#3aeee2" -> "Turquoise". Names like "Red" are returned as they are.
const toHsl = (hex) => {
  let h = String(hex || '').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let hue = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { h: hue, s: s * 100, l: l * 100 };
};

export const getColorName = (color) => {
  const value = String(color || '').trim();
  const hsl = toHsl(value);
  if (!hsl) return value; // already a name (e.g. "Red")
  const { h, s, l } = hsl;

  // Black / white / grey
  if (l < 12) return 'Black';
  if (l > 92) return 'White';
  if (s < 12) return l > 70 ? 'Silver' : 'Grey';

  // Brown / beige family
  if (h >= 15 && h < 50 && l < 42) return 'Brown';
  if (h >= 30 && h < 60 && l > 80 && s < 70) return 'Cream';

  let base;
  if (h < 12 || h >= 345) base = 'Red';
  else if (h < 40) base = 'Orange';
  else if (h < 48) base = 'Gold';
  else if (h < 65) base = 'Yellow';
  else if (h < 85) base = 'Lime';
  else if (h < 160) base = 'Green';
  else if (h < 185) base = 'Turquoise';
  else if (h < 205) base = 'Sky Blue';
  else if (h < 245) base = 'Blue';
  else if (h < 265) base = 'Violet';
  else if (h < 290) base = 'Purple';
  else if (h < 320) base = 'Magenta';
  else base = 'Pink';

  // Light / dark shades
  if (base === 'Red' && l > 70) return 'Pink';
  if (base === 'Pink' && l < 40) return 'Maroon';
  if (base === 'Red' && l < 30) return 'Maroon';
  if (base === 'Turquoise' && l < 35) return 'Teal';
  if (l < 28) return `Dark ${base}`;
  if (l > 78) return `Light ${base}`;
  return base;
};

export default getColorName;
