// Brand-ish colors for the retailer badges; the initials carry identity without shipping logos.
const COLORS: Record<string, string> = {
  Walmart: '#0071CE',
  Target: '#CC0000',
  Amazon: '#FF9900',
  Costco: '#E31837',
  "Sam's Club": '#0067A0',
  Kroger: '#21409A',
  'Fred Meyer': '#D7262E',
  QFC: '#00A6CE',
  Safeway: '#E21A2C',
  Albertsons: '#00539F',
  Walgreens: '#E31837',
  CVS: '#CC0000',
  'Trader Joe\'s': '#BA0C2F',
  Aldi: '#00205B',
  WinCo: '#E4002B',
};

export const COMMON_RETAILERS = ['Costco', 'Walmart', 'Target', 'Fred Meyer', 'Safeway', 'QFC', 'WinCo', 'Amazon'];

export function retailerColor(name: string) {
  if (COLORS[name]) return COLORS[name];
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h}, 45%, 45%)`;
}

export function retailerInitials(name: string) {
  const words = name.replace(/[^A-Za-z' ]/g, '').split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}
