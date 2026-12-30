import { expect, test } from 'vitest';
import { AGE_SIZES, GARMENT_CATEGORIES, LETTER_SIZES, WAIST_SIZES, garmentCategory, isGarmentSize, newNames, sizeOrder, tidySize } from '@garment/contracts';

test('one spelling per size', () => {
  expect(['s', ' xl ', '2XL', '3xl', 'X-Large', 'medium', 'free size', '32', '2-3Y', 'Queen'].map(tidySize))
    .toEqual(['S', 'XL', 'XXL', 'XXXL', 'XL', 'M', 'Free Size', '32', '2-3Y', 'Queen']);
});
test('serial numbers are not sizes; waist, chest and age sizes are', () => {
  for (const s of ['0', '1', '2', '3', '4', '15']) expect(isGarmentSize(s), s).toBe(false);
  for (const s of ['', ...LETTER_SIZES, ...WAIST_SIZES, ...AGE_SIZES]) expect(isGarmentSize(s), s).toBe(true);
});
test('sizes sort as on the shelf', () => {
  expect(['XXL', '32', 'S', '10-11Y', 'XL', '2-3Y', 'M', '28', 'XXXL', 'L', 'XS'].sort((a, b) => sizeOrder(a) - sizeOrder(b)))
    .toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', '28', '32', '2-3Y', '10-11Y']);
});
test('ready-made categories work in both languages and are not offered twice', () => {
  expect(garmentCategory('जींस')).toBe(garmentCategory('jeans'));
  const offered = newNames(GARMENT_CATEGORIES.map((c) => c.name), ['शर्ट'], 'en');
  expect(offered).not.toContain('Shirts');
  expect(offered).toContain('Jeans');
  const all = GARMENT_CATEGORIES.flatMap((c) => c.name);
  expect(new Set(all).size).toBe(all.length);
});
