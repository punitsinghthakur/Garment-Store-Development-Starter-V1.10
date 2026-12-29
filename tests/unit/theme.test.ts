import { expect, test } from 'vitest';
import { dark, light, type Tokens } from '../../apps/frontend/src/ui/tokens';

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const pairs: [keyof Tokens, keyof Tokens][] = [
  ['text', 'page'], ['text', 'card'], ['muted', 'page'], ['muted', 'card'], ['primary', 'card'], ['onPrimary', 'primary'],
  ['onSidebar', 'sidebar'], ['onSidebarMuted', 'sidebar'], ['onSidebar', 'sidebarSelected'],
  ['success', 'successSoft'], ['warning', 'warningSoft'], ['error', 'errorSoft'], ['info', 'infoSoft'], ['error', 'card'],
];
test.each([['light', light], ['dark', dark]] as const)('%s theme: every text pair has at least 4.5:1 contrast', (_, tokens) => {
  const low = pairs.map(([a, b]) => [`${a} on ${b}`, contrast(tokens[a], tokens[b])] as const).filter(([, c]) => c < 4.5);
  expect(low).toEqual([]);
});
