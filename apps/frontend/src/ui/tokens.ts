/** Colours of the design system (roadmap §16). Contrast of every text pair is checked in tests/unit/theme.test.ts. */
export interface Tokens {
  primary: string; onPrimary: string; page: string; card: string; text: string; muted: string; border: string;
  sidebar: string; sidebarSelected: string; onSidebar: string; onSidebarMuted: string;
  success: string; successSoft: string; warning: string; warningSoft: string; error: string; errorSoft: string; info: string; infoSoft: string;
}
export const light: Tokens = {
  primary: '#137D61', onPrimary: '#FFFFFF', page: '#F3F5F9', card: '#FFFFFF', text: '#172B35', muted: '#586879', border: '#E2E8F0',
  sidebar: '#142B35', sidebarSelected: '#28494F', onSidebar: '#FFFFFF', onSidebarMuted: '#B4C5CB',
  success: '#0F6B4F', successSoft: '#E1F4EC', warning: '#8F4A04', warningSoft: '#FDF0DC', error: '#B3261E', errorSoft: '#FCE8E6',
  info: '#1F5F8B', infoSoft: '#E4F0F8',
};
export const dark: Tokens = {
  primary: '#4CC2A0', onPrimary: '#06231B', page: '#0F181D', card: '#18252C', text: '#E7EEF1', muted: '#A3B4BC', border: '#2C3D46',
  sidebar: '#0B1317', sidebarSelected: '#1F3B40', onSidebar: '#FFFFFF', onSidebarMuted: '#A9BBC2',
  success: '#7FD9B8', successSoft: '#173A30', warning: '#F5BE73', warningSoft: '#40301A', error: '#FFB1AA', errorSoft: '#48211F',
  info: '#93CBEE', infoSoft: '#1B3547',
};
