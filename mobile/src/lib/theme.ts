import { Easing } from 'react-native-reanimated';

// Two looks with the same meaning: dark (the website's new look) and light. The app follows the phone,
// unless someone picks one under This phone or You. C is swapped in place when the look changes, and the
// screens are drawn again from it.
export const DARK = {
  bg: '#0E0F13', panel: '#15171D', track: '#1F222B', line: '#272A34', line2: '#3A3D49', line3: '#5B5E6E', edge: '#6A6D7D',
  text: '#ECEAE4', soft: '#C9C8CF', mute: '#9B9DAA', violet: '#8C78E8', lilac: '#C3B3FF', ink: '#0E0F13',
  green: '#3DD68C', amber: '#F2B84B', red: '#F0705A', redText: '#F5A796', amberLine: '#5A4218',
  vtint: '#2A2450', pill: 'rgba(140,120,232,0.16)', redLine: '#6B2F26',
};
export const LIGHT: typeof DARK = {
  bg: '#F3F3F6', panel: '#FFFFFF', track: '#E6E6EC', line: '#E1E1E8', line2: '#C6C6D1', line3: '#A3A5B3', edge: '#8E90A0',
  text: '#17181D', soft: '#34353F', mute: '#5F6174', violet: '#6B55D6', lilac: '#5640C2', ink: '#F7F6FF',
  green: '#0F7F53', amber: '#9E6300', red: '#C8432B', redText: '#B23A24', amberLine: '#EBCF94',
  vtint: '#E6E0FF', pill: 'rgba(107,85,214,0.14)', redLine: '#EBB2A6',
};
export const C = { ...DARK };
export type Scheme = 'light' | 'dark';
export let scheme: Scheme = 'dark';
export function setPalette(s: Scheme) { scheme = s; Object.assign(C, s === 'light' ? LIGHT : DARK); }
// Fixed cuts of Archivo (the website's one variable file, cut so every phone draws the same), and the dot-matrix digits.
export const F = { r: 'Archivo-400', m: 'Archivo-500', s: 'Archivo-600', b: 'Archivo-700', cx: 'ArchivoCond-900', dm: 'SWDots' };
// One curve, three speeds: the same as the website.
export const EASE = Easing.bezier(0.2, 0.7, 0.15, 1);
export const T = { fast: 120, mid: 200, slow: 360 };
export const HIT = 44;   // the smallest thing anyone has to tap
