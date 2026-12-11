import { Easing } from 'react-native-reanimated';

// The one dark look, the same colours as the website's new look.
export const C = {
  bg: '#0E0F13', panel: '#15171D', track: '#1F222B', line: '#272A34', line2: '#3A3D49', line3: '#5B5E6E', edge: '#6A6D7D',
  text: '#ECEAE4', soft: '#C9C8CF', mute: '#9B9DAA', violet: '#8C78E8', lilac: '#C3B3FF', ink: '#0E0F13',
  green: '#3DD68C', amber: '#F2B84B', red: '#F0705A', redText: '#F5A796', amberLine: '#5A4218',
};
// Fixed cuts of Archivo (the website's one variable file, cut so every phone draws the same), and the dot-matrix digits.
export const F = { r: 'Archivo-400', m: 'Archivo-500', s: 'Archivo-600', b: 'Archivo-700', cx: 'ArchivoCond-900', dm: 'SWDots' };
// One curve, three speeds: the same as the website.
export const EASE = Easing.bezier(0.2, 0.7, 0.15, 1);
export const T = { fast: 120, mid: 200, slow: 360 };
export const HIT = 44;   // the smallest thing anyone has to tap
