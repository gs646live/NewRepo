// Design tokens (07-DESIGN-DIRECTION.md): "a trustworthy bank statement crossed with a friendly
// checklist". Navy for primary actions, warm off-white background, one calm green for confirmed
// states, amber (never red) for approaching deadlines, red only for destructive actions and errors.

import { Platform, useColorScheme } from 'react-native';

const light = {
  background: '#FAF8F5',
  surface: '#FFFFFF',
  surfaceMuted: '#F2EFEA',
  paper: '#FFFFFF',
  ink: '#1B2430',
  inkSecondary: '#4A5565',
  inkTertiary: '#6B7280',
  border: '#E3DED6',
  navy: '#123A5F',
  navyPressed: '#0D2C49',
  navySoft: '#E7EEF5',
  onNavy: '#FFFFFF',
  green: '#2F7A55',
  greenSoft: '#E5F2EA',
  amber: '#9A5B0B',
  amberRing: '#C98A1B',
  amberSoft: '#FBF0DC',
  red: '#B42318',
  redSoft: '#FDECEA',
  focus: '#2563EB',
  shadow: '#1B2430',
  ringTrack: '#E6E1D9',
};

const dark: typeof light = {
  background: '#11161D',
  surface: '#1A212B',
  surfaceMuted: '#222B36',
  paper: '#FFFFFF',
  ink: '#ECEFF3',
  inkSecondary: '#B9C1CC',
  inkTertiary: '#98A2AF',
  border: '#2E3845',
  navy: '#7FB2E5',
  navyPressed: '#9CC4EC',
  navySoft: '#1E3247',
  onNavy: '#0B1520',
  green: '#7CCB9F',
  greenSoft: '#173326',
  amber: '#F0B45C',
  amberRing: '#F0B45C',
  amberSoft: '#3A2A12',
  red: '#FF8A80',
  redSoft: '#3A1A18',
  focus: '#93C5FD',
  shadow: '#000000',
  ringTrack: '#2E3845',
};

export type Palette = typeof light;

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

/** Body 17 minimum; legal and pricing text never below 15; titles 26–28 semibold. */
export const type = {
  title: { fontSize: 27, lineHeight: 34, fontWeight: '600' as const },
  heading: { fontSize: 20, lineHeight: 27, fontWeight: '600' as const },
  subheading: { fontSize: 17, lineHeight: 24, fontWeight: '600' as const },
  body: { fontSize: 17, lineHeight: 25 },
  small: { fontSize: 15, lineHeight: 22 },
  figure: { fontSize: 40, lineHeight: 46, fontWeight: '700' as const },
};

export const fonts = {
  letter: Platform.select({ ios: 'Times New Roman', android: 'serif', default: 'Georgia, "Times New Roman", serif' }),
  system: Platform.select({ ios: undefined, android: undefined, default: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif' }),
};

export const MAX_WIDTH = 640;
export const MIN_TAP = 48;
