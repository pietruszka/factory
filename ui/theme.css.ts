import { createTheme, globalStyle } from '@vanilla-extract/css';

const font = {
  text: 'Inter, ui-sans-serif, system-ui, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
};

const fontSize = {
  micro: '11px',
  sm: '12px',
  mono: '12.5px',
  body: '14px',
  section: '16px',
  summary: '22px',
  metric: '28px',
  title: '34px',
};

const space = {
  xxs: '4px',
  xs: '6px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '20px',
  xxl: '28px',
};

const radius = {
  panel: '16px',
  card: '14px',
  table: '12px',
  control: '10px',
  chip: '8px',
  sm: '6px',
  badge: '999px',
};

/** Dark values are the default. Both sets are copied from design/inspector/README.md. */
export const [darkTheme, vars] = createTheme({
  scheme: 'dark',
  color: {
    bg: '#07080B',
    panel: '#FFFFFF09',
    panel2: '#FFFFFF11',
    border: '#FFFFFF1A',
    borderStrong: '#FFFFFF33',
    text: '#EDEFF4',
    text2: '#B7BDCB',
    muted: '#8F97AA',
    codeBg: '#090B10',
    codeText: '#D7DBE6',
    synString: '#9DF2C4',
    synComment: '#7C8499',
    grid: '#FFFFFF0A',
    glowA: '#3DF5FF21',
    glowB: '#8B5CFF29',
    sheen: '#FFFFFF09', // top wash on dark tiles and cards; the light mockup has none
    bar: '#07080BC7',
    accent: '#3DF5FF',
    accentInk: '#031417',
    accentText: '#3DF5FF',
    accentSoft: '#3DF5FF17',
    accentBorder: '#3DF5FF57',
    violetText: '#B9A4FF',
    violetSoft: '#8B5CFF26',
    violetBorder: '#8B5CFF6B',
    ok: '#4ADE9A',
    okSoft: '#4ADE9A1C',
    warn: '#F5C451',
    warnSoft: '#F5C4511C',
    err: '#FF7A88',
    errSoft: '#FF7A881C',
  },
  font,
  fontSize,
  space,
  radius,
});

export const lightTheme = createTheme(vars, {
  scheme: 'light',
  color: {
    bg: '#F4F6FA',
    panel: '#FFFFFFB8',
    panel2: '#FFFFFF',
    border: '#0C101C21',
    borderStrong: '#0C101C42',
    text: '#0A0D14',
    text2: '#2D3445',
    muted: '#566074',
    codeBg: '#EEF1F6',
    codeText: '#1A2030',
    synString: '#0B6B3E',
    synComment: '#5F687C',
    grid: '#0C101C0E',
    glowA: '#00BECD29',
    glowB: '#6B3DE021',
    sheen: 'transparent',
    bar: '#F4F6FAC7',
    accent: '#0098A8',
    accentInk: '#031417',
    accentText: '#00606B',
    accentSoft: '#0098A817',
    accentBorder: '#00788673',
    violetText: '#5A2FCB',
    violetSoft: '#6B3DE017',
    violetBorder: '#6B3DE066',
    ok: '#0E7A46',
    okSoft: '#0E7A461A',
    warn: '#855500',
    warnSoft: '#B074001F',
    err: '#B01E35',
    errSoft: '#B01E3517',
  },
  font,
  fontSize,
  space,
  radius,
});

globalStyle('*, *::before, *::after', { boxSizing: 'border-box' });
globalStyle('body', { margin: 0 });
globalStyle('button, select, input', { font: 'inherit' });
