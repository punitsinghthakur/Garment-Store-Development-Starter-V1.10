/** Sizes and categories as a garment shop speaks of them. Suggestions only: a shop may type its own names. */
export const LETTER_SIZES = ['S', 'M', 'L', 'XL', 'XXL', 'XXXL'] as const;
export const FREE_SIZE = 'Free Size';
const LETTER_ORDER = ['XXS', 'XS', ...LETTER_SIZES, '4XL', '5XL', '6XL', FREE_SIZE];
const SAME_SIZE: Record<string, string> = {
  SMALL: 'S', MEDIUM: 'M', LARGE: 'L', XLARGE: 'XL', EXTRALARGE: 'XL', '2XS': 'XXS', '2XL': 'XXL', '3XL': 'XXXL', XXXXL: '4XL', XXXXXL: '5XL', XXXXXXL: '6XL',
  FREE: FREE_SIZE, FREESIZE: FREE_SIZE, ONESIZE: FREE_SIZE,
};
/** One spelling per size: "xl", "2XL" and "Medium" become XL, XXL and M. Anything else stays as typed. */
export function tidySize(typed: string): string {
  const s = typed.trim().replace(/\s+/g, ' ');
  const plain = s.toUpperCase().replace(/[\s.-]/g, '');
  return SAME_SIZE[plain] ?? (LETTER_ORDER.includes(plain) ? plain : s);
}
export const SIZE_RULE = 'Use sizes like S, M, L, XL, XXL; numbers like 1, 2, 3, 4 are not garment sizes';
/** Waist (28) and chest (38) numbers are real sizes; serial numbers are not. */
export const isGarmentSize = (size: string) => !/^\d+$/.test(size) || Number(size) >= 16;
/** Shelf order: letters, then numbers, then ages, then the shop's own names. */
export function sizeOrder(size: string): number {
  const letter = LETTER_ORDER.indexOf(size);
  if (letter >= 0) return letter;
  const n = Math.min(parseInt(size, 10), 899);
  if (Number.isNaN(n)) return 5000;
  return (/^\d+$/.test(size) ? 100 : 1000) + n;
}

export const WAIST_SIZES = ['28', '30', '32', '34', '36', '38', '40', '42'] as const;
export const AGE_SIZES = ['0-1Y', '2-3Y', '4-5Y', '6-7Y', '8-9Y', '10-11Y', '12-13Y'] as const;
type Name = readonly [en: string, hi: string];
export interface GarmentCategory { name: Name; also?: 'waist' | 'age' | 'free'; types: readonly Name[] }
export const GARMENT_CATEGORIES: readonly GarmentCategory[] = [
  { name: ['Shirts', 'शर्ट'], types: [['Formal', 'फ़ॉर्मल'], ['Casual', 'कैज़ुअल'], ['Party wear', 'पार्टी वियर']] },
  { name: ['T-Shirts', 'टी-शर्ट'], types: [['Round neck', 'गोल गला'], ['Polo', 'पोलो'], ['Full sleeve', 'पूरी बाँह']] },
  { name: ['Jeans', 'जींस'], also: 'waist', types: [['Slim fit', 'स्लिम फ़िट'], ['Regular fit', 'रेगुलर फ़िट'], ['Stretch', 'स्ट्रेच']] },
  { name: ['Trousers', 'पैंट'], also: 'waist', types: [['Formal', 'फ़ॉर्मल'], ['Cotton', 'कॉटन'], ['Track pants', 'ट्रैक पैंट'], ['Shorts', 'शॉर्ट्स']] },
  { name: ['Kurtas', 'कुर्ता'], types: [['Kurta', 'कुर्ता'], ['Kurta pyjama set', 'कुर्ता-पायजामा सेट'], ['Nehru jacket', 'नेहरू जैकेट']] },
  { name: ['Kurtis', 'कुर्ती'], types: [['Straight', 'स्ट्रेट'], ['Anarkali', 'अनारकली'], ['Short', 'शॉर्ट']] },
  { name: ['Salwar Suits', 'सलवार सूट'], also: 'free', types: [['Stitched', 'सिला हुआ'], ['Unstitched', 'बिना सिला']] },
  { name: ['Sarees', 'साड़ी'], also: 'free', types: [['Silk', 'सिल्क'], ['Cotton', 'कॉटन'], ['Party wear', 'पार्टी वियर']] },
  { name: ['Lehengas', 'लहंगा'], also: 'free', types: [['Bridal', 'ब्राइडल'], ['Party wear', 'पार्टी वियर']] },
  { name: ['Tops & Dresses', 'टॉप और ड्रेस'], types: [['Tops', 'टॉप'], ['Dresses', 'ड्रेस']] },
  { name: ['Leggings', 'लेगिंग'], also: 'free', types: [['Leggings', 'लेगिंग'], ['Palazzo', 'प्लाज़ो']] },
  { name: ['Dupattas & Stoles', 'दुपट्टा और स्टोल'], also: 'free', types: [] },
  { name: ['Winter Wear', 'सर्दी के कपड़े'], types: [['Sweaters', 'स्वेटर'], ['Jackets', 'जैकेट'], ['Hoodies', 'हुडी'], ['Shawls', 'शॉल']] },
  { name: ['Night Wear', 'नाइट वियर'], types: [['Night suits', 'नाइट सूट'], ['Gowns', 'गाउन']] },
  { name: ['Innerwear', 'इनरवियर'], types: [['Vests', 'बनियान'], ['Briefs', 'ब्रीफ़']] },
  { name: ['Kids Wear', 'बच्चों के कपड़े'], also: 'age', types: [['Frocks', 'फ़्रॉक'], ['Sets', 'सेट'], ['Shirts', 'शर्ट'], ['T-Shirts', 'टी-शर्ट']] },
];
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const garmentCategory = (typed: string) => GARMENT_CATEGORIES.find((c) => c.name.some((n) => same(n, typed)));
/** Ready-made names in the reader's language, without those the shop already has in either language. */
export const newNames = (names: readonly Name[], have: readonly string[], lang: 'en' | 'hi') =>
  names.filter((n) => !have.some((h) => n.some((x) => same(x, h)))).map((n) => n[lang === 'en' ? 0 : 1]);
