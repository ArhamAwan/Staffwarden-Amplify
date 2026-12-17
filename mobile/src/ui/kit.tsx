import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleProp, StyleSheet, Text, TextInput, TextStyle, useWindowDimensions, View, ViewStyle } from 'react-native';
import Animated, { interpolateColor, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, parse, SvgAst, SvgXml } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { router, useIsFocused } from 'expo-router';
import { C, EASE, F, HIT, T } from '../lib/theme';
import { initials } from '../lib/format';
import { PATHS } from './iconPaths';

// with the phone's text size turned up, type grows with it, up to a third larger
export const MAXF = 1.35;
// narrower than this and things are set a little smaller (the smallest phones are 320 wide)
export const useNarrow = () => useWindowDimensions().width < 360;
// Every tab is made ready when the app opens. Things that move when a screen opens (cards rising, bars growing,
// figures counting up) wait until that screen is first looked at.
const Shown = createContext(true);
const tick = () => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {}); };

// ---------- type ----------
type TP = { children?: React.ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number; color?: string; size?: number; w?: keyof typeof F };
export function Tx({ children, style, numberOfLines, color = C.text, size = 15, w = 'r' }: TP) {
  return <Text maxFontSizeMultiplier={MAXF} numberOfLines={numberOfLines} style={[{ fontFamily: F[w], fontSize: size, color, lineHeight: Math.round(size * 1.4) }, style]}>{children}</Text>;
}
// the squeezed capital headline
export function Big({ children, size = 50, color = C.text, style }: { children: React.ReactNode; size?: number; color?: string; style?: StyleProp<TextStyle> }) {
  const { width } = useWindowDimensions();
  const fs = Math.round(size * Math.min(1, width / 390));   // drawn for a 390-wide phone; smaller ones get it in proportion
  return <Text maxFontSizeMultiplier={1.15} style={[{ fontFamily: F.cx, fontSize: fs, lineHeight: Math.round(fs * 0.96), color, textTransform: 'uppercase', paddingTop: Math.round(fs * 0.08) }, style]}>{children}</Text>;
}
// a figure in the dot-matrix digits; letters (h, m, of) are set small beside them, as on the website
export function Fig({ value, size = 21, color = C.text, style }: { value: string; size?: number; color?: string; style?: StyleProp<TextStyle> }) {
  const runs = String(value).match(/[0-9.,:%+£$€\/]+|[^0-9.,:%+£$€\/]+/g) || [];
  return (
    <Text maxFontSizeMultiplier={1.2} numberOfLines={1} accessibilityLabel={String(value)} style={[{ fontFamily: F.dm, fontSize: size, lineHeight: Math.round(size * 1.15), color }, style]}>
      {runs.map((r, i) => (/[0-9]/.test(r) || /^[%:.,\/]+$/.test(r)
        ? <Text key={i}>{r}</Text>
        : <Text key={i}><Text style={{ fontFamily: F.s, fontSize: Math.max(12.5, Math.round(size * 0.52)), color: C.soft }}>{/^\s/.test(r) ? ' ' : ''}{r.trim()}</Text>{/\S\s+$/.test(r) ? ' ' : ''}</Text>))}
    </Text>
  );
}
// counts up to a number once, when it first appears (not when motion is reduced)
export function useCountUp(target: number, ms = 700): number {
  const reduced = useReducedMotion();
  const shown = useContext(Shown);
  const [v, setV] = useState(reduced ? target : 0);
  const done = useRef(reduced);
  useEffect(() => {
    if (!shown && !done.current) return;
    if (done.current || !target) { setV(target); return; }
    const t0 = Date.now(); let raf = 0;
    const step = () => {
      const p = Math.min(1, (Date.now() - t0) / ms), e = 1 - Math.pow(1 - p, 3);
      setV(Math.round(target * e));
      if (p < 1) raf = requestAnimationFrame(step); else done.current = true;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, shown]);
  return v;
}

// ---------- icons ----------
const drawn = new Map<string, ReturnType<typeof parse>>();
export function Icon({ name, size = 20, color = C.text }: { name: string; size?: number; color?: string }) {
  const key = `${name}|${color}`;
  let ast = drawn.get(key);
  if (ast === undefined) {   // each drawing is read once, however often it is shown
    ast = parse(`<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || PATHS.info}</svg>`);
    drawn.set(key, ast);
  }
  return ast ? <SvgAst ast={ast} override={{ width: size, height: size }} /> : null;
}
const OWL = (asleep: boolean) => `<svg viewBox="0 0 64 64"><g transform="translate(2.56 3.56) scale(0.92)"><path d="M13 42c0-14 8-22 19-22s19 8 19 22c0 13-8 20-19 20s-19-7-19-20z" fill="${C.violet}"/><path d="M24 50c2.5 2 5 3 8 3s5.500-1 8-3M26 55.500c2 1.300 4 2 6 2s4-.7 6-2" stroke="${C.lilac}" stroke-width="2.2" stroke-linecap="round" fill="none"/><circle cx="24.500" cy="37" r="8.500" fill="#E9E6F5"/><circle cx="39.500" cy="37" r="8.500" fill="#E9E6F5"/>${asleep
  ? '<path d="M20 37.500c1.500 2 3 3 4.500 3s3-1 4.500-3M35 37.500c1.500 2 3 3 4.500 3s3-1 4.500-3" stroke="#1A1238" stroke-width="2" stroke-linecap="round" fill="none"/>'
  : '<circle cx="24.500" cy="37" r="4.200" fill="#1A1238"/><circle cx="39.500" cy="37" r="4.200" fill="#1A1238"/><circle cx="26" cy="35.500" r="1.300" fill="#fff"/><circle cx="41" cy="35.500" r="1.300" fill="#fff"/>'}<g transform="translate(0 -19)" fill="#8C78E8"><rect x="15.500" y="28" width="18" height="18" rx="9"/><rect x="30.500" y="28" width="18" height="18" rx="9"/></g><path d="M29.500 43h5L32 47.500z" fill="#F7B544"/><path d="M13 30c0-12 8-20 19-20s19 8 19 20z" fill="#4A37A8"/><rect x="14" y="27" width="36" height="4" rx="1.500" fill="#35267F"/><path d="M13 30.500h38c-2 3-8.500 4-19 4s-17-1-19-4z" fill="#241A5C"/><circle cx="32" cy="18.500" r="4.400" fill="#C3B3FF"/></g></svg>`;
export const Owl = ({ size = 44, asleep = false }: { size?: number; asleep?: boolean }) => <SvgXml width={size} height={size} xml={OWL(asleep)} />;

// ---------- pressing ----------
type TapP = { onPress?: () => void; children: React.ReactNode; style?: StyleProp<ViewStyle>; label?: string; role?: 'button' | 'tab' | 'switch' | 'link'; state?: { selected?: boolean; checked?: boolean; disabled?: boolean }; scale?: number; disabled?: boolean; hint?: string };
const APress = Animated.createAnimatedComponent(Pressable);
export function Tap({ onPress, children, style, label, role = 'button', state, scale = 0.97, disabled, hint }: TapP) {
  const reduced = useReducedMotion();
  const s = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <APress accessibilityRole={role} accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ ...state, disabled: !!disabled }} disabled={disabled || !onPress}
      onPressIn={() => { if (!reduced) s.value = withTiming(scale, { duration: T.fast, easing: EASE }); }}
      onPressOut={() => { s.value = withTiming(1, { duration: T.fast, easing: EASE }); }}
      onPress={onPress} style={[style, a]}>{children}</APress>
  );
}

// ---------- the page ----------
type ScreenP = { title: string; sub?: string; back?: boolean; right?: React.ReactNode; children: React.ReactNode; onRefresh?: () => Promise<any> | void; scroll?: boolean; foot?: React.ReactNode };
export function Screen({ title, sub, back, right, children, onRefresh, scroll = true, foot }: ScreenP) {
  const ins = useSafeAreaInsets();
  const focused = useIsFocused();
  const [seen, setSeen] = useState(focused);
  useEffect(() => { if (focused) setSeen(true); }, [focused]);
  const [busy, setBusy] = useState(false);
  const pull = async () => { if (!onRefresh) return; setBusy(true); try { await onRefresh(); } finally { setBusy(false); } };
  return (
    <Shown.Provider value={seen}>
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: ins.top }}>
      <View style={st.head}>
        {back ? <IconBtn icon="left" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.2} numberOfLines={1} style={st.h1}>{title}</Text>
          {sub ? <Tx size={13.5} w="m" color={C.mute} numberOfLines={1}>{sub}</Tx> : null}
        </View>
        {right}
      </View>
      {scroll ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12, paddingHorizontal: 14, paddingTop: 4, paddingBottom: 24 }} showsVerticalScrollIndicator={false}
          refreshControl={onRefresh ? <RefreshControl refreshing={busy} onRefresh={pull} tintColor={C.lilac} colors={[C.violet]} progressBackgroundColor={C.panel} /> : undefined}>
          {children}
        </ScrollView>
      ) : <View style={{ flex: 1, gap: 12, paddingHorizontal: 14, paddingTop: 4 }}>{children}</View>}
      {foot}
    </View>
    </Shown.Provider>
  );
}
export function IconBtn({ icon, label, onPress, badge }: { icon: string; label: string; onPress?: () => void; badge?: number }) {
  return (
    <Tap onPress={onPress} label={badge ? `${label}, ${badge} new` : label} scale={0.94} style={st.ib}>
      <Icon name={icon} size={20} />
      {badge ? <View style={st.badge}><Text style={st.badgeT}>{badge > 99 ? '99+' : badge}</Text></View> : null}
    </Tap>
  );
}
// cards rise in, one after another, when a screen opens
export function Rise({ i = 0, children, style }: { i?: number; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const shown = useContext(Shown);
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { if (reduced) p.value = 1; else if (shown) p.value = withDelay(i * 65, withTiming(1, { duration: T.slow, easing: EASE })); }, [p, reduced, i, shown]);
  const a = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ translateY: (1 - p.value) * 12 }] }));
  return <Animated.View style={[style, a]}>{children}</Animated.View>;
}
export function Card({ children, tight, i, style }: { children: React.ReactNode; tight?: boolean; i?: number; style?: StyleProp<ViewStyle> }) {
  const body = <View style={[st.card, tight && { paddingVertical: 6 }, style]}>{children}</View>;
  return i == null ? body : <Rise i={i}>{body}</Rise>;
}
export function CardTitle({ title, right }: { title: string; right?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
      <Tx w="b" size={15} style={{ flexShrink: 1 }} numberOfLines={1}>{title}</Tx>
      {right ? <Tx w="m" size={13} color={C.mute} numberOfLines={1}>{right}</Tx> : null}
    </View>
  );
}
export function Status({ label, tone = 'ok' }: { label: string; tone?: 'ok' | 'warn' | 'bad' | 'mute' }) {
  const col = tone === 'ok' ? C.green : tone === 'warn' ? C.amber : tone === 'bad' ? C.redText : C.mute;
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: col }} /><Tx w="s" size={14} color={col}>{label}</Tx></View>;
}
// three numbers side by side
export function KRow({ items }: { items: { label: string; value: string }[] }) {
  const narrow = useNarrow();
  const w = useWindowDimensions().width;
  return (
    <View style={st.k}>
      {items.map((it, i) => (
        <View key={it.label} style={[{ flex: 1, minWidth: 0, paddingVertical: 10, paddingHorizontal: narrow ? 7 : 12 }, i > 0 && { borderLeftWidth: 1, borderLeftColor: C.line }]}>
          <Tx size={12.5} color={C.mute} numberOfLines={1}>{it.label}</Tx>
          <Fig value={it.value} size={narrow ? (it.value.length >= 7 ? 14 : 17) : w < 380 && it.value.length >= 7 ? 17 : 21} style={{ marginTop: 2 }} />
        </View>
      ))}
    </View>
  );
}
export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.line, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontFamily: F.b, fontSize: Math.max(12.5, size * 0.36), color: C.text }}>{initials(name)}</Text></View>;
}
export const Lead = ({ icon }: { icon: string }) => <View style={st.lead}><Icon name={icon} size={19} /></View>;
export function Pill({ label, tone = 'mute' }: { label: string; tone?: 'ok' | 'warn' | 'bad' | 'mute' | 'new' }) {
  const col = tone === 'ok' ? C.green : tone === 'warn' ? C.amber : tone === 'bad' ? C.redText : tone === 'new' ? C.lilac : C.soft;
  return <View style={[st.pill, { borderColor: col }]}><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: col }} /><Text style={{ fontFamily: F.s, fontSize: 12.5, color: col }}>{label}</Text></View>;
}
type RowP = { lines?: number; lead?: React.ReactNode; title: string; sub?: string; subTone?: 'warn' | 'bad'; right?: React.ReactNode; onPress?: () => void; wrap?: boolean; first?: boolean; under?: React.ReactNode; chevron?: boolean; label?: string };
export function Row({ lead, title, sub, subTone, right, onPress, wrap, first, under, chevron, label, lines = 1 }: RowP) {
  const body = (
    <>
      {lead}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Tx w="s" size={15} numberOfLines={wrap ? undefined : lines}>{title}</Tx>
        {sub ? <Tx size={13} color={subTone === 'warn' ? C.amber : subTone === 'bad' ? C.redText : C.mute} numberOfLines={wrap ? undefined : 2} style={wrap ? { marginTop: 2 } : undefined}>{sub}</Tx> : null}
        {under ? <View style={{ marginTop: 8, alignItems: 'flex-start' }}>{under}</View> : null}
      </View>
      {right}
      {chevron ? <Icon name="right" size={20} color={C.mute} /> : null}
    </>
  );
  const style: StyleProp<ViewStyle> = [st.row, !first && { borderTopWidth: 1, borderTopColor: C.track }, wrap && { alignItems: 'flex-start', paddingVertical: 12 }];
  return onPress ? <Tap onPress={onPress} label={label || `${title}${sub ? `, ${sub}` : ''}`} scale={0.985} style={style}>{body}</Tap> : <View style={style}>{body}</View>;
}
export function Seg({ options, value, onChange, label }: { options: string[]; value: string; onChange: (v: string) => void; label: string }) {
  const reduced = useReducedMotion();
  const [w, setW] = useState(0);
  const at = Math.max(0, options.indexOf(value));
  const x = useSharedValue(at);
  useEffect(() => { x.value = reduced ? at : withTiming(at, { duration: 260, easing: EASE }); }, [at, reduced, x]);
  const each = w ? (w - 8 - 3 * (options.length - 1)) / options.length : 0;   // inside the border and the 3px padding
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * (each + 3) }] }));
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={st.seg} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {each ? <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 3, bottom: 3, left: 3, width: each, borderRadius: 10, backgroundColor: C.line }, thumb]} /> : null}
      {options.map((o) => (
        <Tap key={o} role="tab" state={{ selected: o === value }} onPress={() => { tick(); onChange(o); }} scale={0.98} style={[st.segI, !each && o === value && { backgroundColor: C.line }]}>
          <Tx w="s" size={14.5} color={o === value ? C.text : C.mute}>{o}</Tx>
        </Tap>
      ))}
    </View>
  );
}
function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(on ? 1 : 0);
  useEffect(() => { p.value = reduced ? (on ? 1 : 0) : withTiming(on ? 1 : 0, { duration: T.mid, easing: EASE }); }, [on, reduced, p]);
  const fill = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(p.value, [0, 1], [`${C.violet}00`, C.violet]), borderColor: interpolateColor(p.value, [0, 1], [C.line2, C.violet]) }));
  const ink = useAnimatedStyle(() => ({ color: interpolateColor(p.value, [0, 1], [C.soft, C.ink]) }));
  return (
    <Tap role="tab" state={{ selected: on }} onPress={onPress} label={label}>
      <Animated.View style={[st.chip, fill]}><Animated.Text maxFontSizeMultiplier={MAXF} style={[{ fontFamily: F.s, fontSize: 14 }, ink]}>{label}</Animated.Text></Animated.View>
    </Tap>
  );
}
export function Chips({ options, value, onChange }: { options: { key: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0 }}>
      {options.map((o) => <Chip key={o.key} label={o.label} on={o.key === value} onPress={() => { tick(); onChange(o.key); }} />)}
    </ScrollView>
  );
}
export function Sw({ value, onChange, label, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  const reduced = useReducedMotion();
  const x = useSharedValue(value ? 1 : 0);
  useEffect(() => { x.value = reduced ? (value ? 1 : 0) : withTiming(value ? 1 : 0, { duration: T.mid, easing: EASE }); }, [value, reduced, x]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * 20 }] }));
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value, disabled: !!disabled }} disabled={disabled} hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
      onPress={() => { tick(); onChange(!value); }} style={[st.sw, { backgroundColor: value ? C.violet : C.track, borderColor: value ? C.violet : C.line3, opacity: disabled ? 0.55 : 1 }]}>
      <Animated.View style={[st.swK, { backgroundColor: value ? C.ink : C.mute }, knob]} />
    </Pressable>
  );
}
export function Btn({ label, onPress, ghost, busy, disabled }: { label: string; onPress?: () => void; ghost?: boolean; busy?: boolean; disabled?: boolean }) {
  return (
    <Tap onPress={busy ? undefined : onPress} disabled={disabled} label={label} state={{ disabled: !!disabled }} style={[st.btn, ghost && { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line2 }, disabled && { opacity: 0.5 }]}>
      {busy ? <ActivityIndicator color={ghost ? C.text : C.ink} /> : <Text style={{ fontFamily: F.b, fontSize: 16.5, color: ghost ? C.text : C.ink }}>{label}</Text>}
    </Tap>
  );
}
export function LinkTx({ label, onPress }: { label: string; onPress: () => void }) {
  return <Tap role="link" onPress={onPress} label={label} style={{ minHeight: HIT, justifyContent: 'center', alignSelf: 'flex-start' }}><Tx w="s" size={15} color={C.lilac}>{label}</Tx></Tap>;
}
type FieldP = { label: string; value: string; onChange: (v: string) => void; secure?: boolean; email?: boolean; onSubmit?: () => void; auto?: boolean; kind?: 'username' | 'password' | 'newPassword'; hint?: string };
export function Field({ label, value, onChange, secure, email, onSubmit, auto, kind, hint }: FieldP) {
  const [on, setOn] = useState(false);
  return (
    <View style={{ marginTop: 22 }}>
      <Tx w="s" size={14} style={{ marginBottom: 8 }}>{label}</Tx>
      <TextInput value={value} onChangeText={onChange} secureTextEntry={secure} autoFocus={auto} accessibilityLabel={label} accessibilityHint={hint}
        keyboardType={email ? 'email-address' : 'default'} autoCapitalize="none" autoCorrect={false} spellCheck={false}
        autoComplete={kind === 'username' ? 'email' : kind === 'password' ? 'current-password' : kind === 'newPassword' ? 'new-password' : 'off'}
        textContentType={kind === 'username' ? 'username' : kind === 'password' ? 'password' : kind === 'newPassword' ? 'newPassword' : 'none'}
        returnKeyType="go" onSubmitEditing={onSubmit} onFocus={() => setOn(true)} onBlur={() => setOn(false)} selectionColor={C.lilac} placeholderTextColor={C.mute}
        style={[st.in, on && { borderColor: C.lilac, borderWidth: 2, paddingHorizontal: 15 }]} />
      {hint ? <Tx size={13} color={C.mute} style={{ marginTop: 8 }}>{hint}</Tx> : null}
    </View>
  );
}
export function Note({ icon = 'info', children }: { icon?: string; children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingHorizontal: 2 }}><View style={{ marginTop: 1 }}><Icon name={icon} size={18} color={C.mute} /></View><Tx size={13.5} color={C.mute} style={{ flex: 1 }}>{children}</Tx></View>;
}
export function Banner({ children }: { children: React.ReactNode }) {
  return <Rise><View accessibilityRole="alert" style={st.ban}><Icon name="warn" size={19} color={C.amber} /><Tx size={14} style={{ flex: 1 }}>{children}</Tx></View></Rise>;
}
// something could not be loaded: say so, and offer another try
export function Problem({ q, what = 'This' }: { q: { error: any; refetch: () => any; isFetching: boolean }; what?: string }) {
  return (
    <>
      <Banner>{q.error?.offline ? `No connection. ${what} will show when you are back online.` : q.error?.message || 'That could not be loaded.'}</Banner>
      <Btn ghost label="Try again" onPress={() => { q.refetch(); }} busy={q.isFetching} />
    </>
  );
}
export function ErrorText({ children }: { children?: string | null }) {
  return children ? <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: 8, marginTop: 14, alignItems: 'flex-start' }}><View style={{ marginTop: 1 }}><Icon name="warn" size={17} color={C.redText} /></View><Tx size={14} color={C.redText} style={{ flex: 1 }}>{children}</Tx></View> : null;
}
export function Empty({ title, text, asleep }: { title: string; text?: string; asleep?: boolean }) {
  return <View style={{ alignItems: 'center', paddingVertical: 44, paddingHorizontal: 26 }}><Owl size={84} asleep={asleep} /><Tx w="b" size={20} style={{ marginTop: 16, textAlign: 'center' }}>{title}</Tx>{text ? <Tx size={15} color={C.mute} style={{ marginTop: 8, textAlign: 'center' }}>{text}</Tx> : null}</View>;
}

// ---------- drawn parts ----------
// the day on one bar: work green, breaks amber, the wait before a late start hatched
export function ShiftBar({ segs, from, to, lateFrom, ticks, dim }: { segs: [number, number, string][]; from: number; to: number; lateFrom?: number | null; ticks: { at: number; label: string }[]; dim?: boolean }) {
  const reduced = useReducedMotion();
  const shown = useContext(Shown);
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { if (reduced) p.value = 1; else if (shown) p.value = withDelay(250, withTiming(1, { duration: 700, easing: EASE })); }, [p, reduced, shown]);
  const clip = useAnimatedStyle(() => ({ width: `${p.value * 100}%` }));
  const [w, setW] = useState(0);
  const span = Math.max(1, to - from);
  const at = (m: number) => Math.max(0, Math.min(100, ((m - from) / span) * 100));
  return (
    <View style={{ marginTop: 14 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[st.bar, dim && { opacity: 0.5 }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        <Animated.View style={[{ height: '100%', overflow: 'hidden' }, clip]}>
          <View style={{ width: w, height: '100%' }}>
            {lateFrom != null && segs.length ? <View style={{ position: 'absolute', left: `${at(lateFrom)}%`, width: `${Math.max(0, at(segs[0][0]) - at(lateFrom))}%`, top: 0, bottom: 0, backgroundColor: C.red, opacity: 0.45 }} /> : null}
            {segs.map((s, i) => <View key={i} style={{ position: 'absolute', left: `${at(s[0])}%`, width: `${Math.max(0.6, at(s[1]) - at(s[0]))}%`, top: 0, bottom: 0, backgroundColor: s[2] === 'b' ? C.amber : s[2] === 'i' ? C.line3 : C.green }} />)}
          </View>
        </Animated.View>
      </View>
      <View style={{ height: 18, marginTop: 6 }}>
        {ticks.map((t, i) => (i === 0 ? <Tx key={i} size={12.5} color={C.mute} style={{ position: 'absolute', left: 0 }}>{t.label}</Tx>
          : i === ticks.length - 1 ? <Tx key={i} size={12.5} color={C.mute} style={{ position: 'absolute', right: 0 }}>{t.label}</Tx>
            : <View key={i} style={{ position: 'absolute', left: `${at(t.at)}%`, width: 70, marginLeft: -35, alignItems: 'center' }}><Tx size={12.5} color={C.mute}>{t.label}</Tx></View>))}
      </View>
    </View>
  );
}
function GrowBar({ pct, k, on, warn }: { pct: number; k: number; on: boolean; warn?: boolean }) {
  const reduced = useReducedMotion();
  const shown = useContext(Shown);
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { if (reduced) p.value = 1; else if (shown) p.value = withDelay(350 + k * 60, withTiming(1, { duration: 700, easing: EASE })); }, [p, reduced, k, shown]);
  const a = useAnimatedStyle(() => ({ height: `${Math.max(pct ? 3 : 0, pct * p.value)}%` }));
  return pct ? <Animated.View style={[{ width: '100%', borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: on ? C.violet : warn ? C.amber : C.line2 }, a]} /> : <View style={{ width: '100%', height: 2, backgroundColor: C.line }} />;
}
export function WeekBars({ items, height = 96, max, gap = 10 }: { items: { label: string; value: number; on?: boolean; warn?: boolean }[]; height?: number; max?: number; gap?: number }) {
  const top = max || Math.max(1, ...items.map((i) => i.value));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap, height, marginTop: 16 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {items.map((it, k) => (
        <View key={it.label + k} style={{ flex: 1, height: '100%', alignItems: 'center' }}>
          <View style={{ flex: 1, width: '100%', justifyContent: 'flex-end' }}><GrowBar pct={Math.min(100, (it.value / top) * 100)} k={k} on={!!it.on} warn={it.warn} /></View>
          <Tx size={12.5} color={it.on ? C.text : C.mute} style={{ marginTop: 6 }}>{it.label}</Tx>
        </View>
      ))}
    </View>
  );
}
// a thin bar that fills to its share when it first shows, and slides to the new share when the number changes
export function Meter({ pct, tone }: { pct: number; tone?: 'warn' }) {
  const reduced = useReducedMotion();
  const to = Math.max(0, Math.min(100, pct || 0));
  const shown = useContext(Shown);
  const p = useSharedValue(reduced ? to : 0);
  useEffect(() => { if (reduced) p.value = to; else if (shown) p.value = withDelay(200, withTiming(to, { duration: 600, easing: EASE })); }, [p, reduced, to, shown]);
  const fill = useAnimatedStyle(() => ({ width: `${p.value}%` }));
  return <View style={{ height: 5, borderRadius: 3, backgroundColor: C.track, marginTop: 7, overflow: 'hidden' }}><Animated.View style={[{ height: '100%', borderRadius: 3, backgroundColor: tone === 'warn' ? C.amber : C.violet }, fill]} /></View>;
}
const ACircle = Animated.createAnimatedComponent(Circle);
// a ring that draws itself round to its share
export function Ring({ pct, label, size = 96 }: { pct: number; label: string; size?: number }) {
  const reduced = useReducedMotion();
  const r = (size - 10) / 2, c = 2 * Math.PI * r, to = Math.max(0, Math.min(1, pct || 0));
  const shown = useContext(Shown);
  const p = useSharedValue(reduced ? to : 0);
  useEffect(() => { if (reduced) p.value = to; else if (shown) p.value = withDelay(250, withTiming(to, { duration: 800, easing: EASE })); }, [p, reduced, to, shown]);
  const arc = useAnimatedProps(() => ({ strokeDashoffset: c * (1 - p.value) }));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={label}>
      <View style={StyleSheet.absoluteFill}>
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.track} strokeWidth={8} />
          <ACircle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.violet} strokeWidth={8} strokeLinecap="round" strokeDasharray={`${c} ${c}`} animatedProps={arc} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </Svg>
      </View>
      <Fig value={label} size={17} />
    </View>
  );
}
// grey shapes of the screen while the first numbers load
export function Skel({ h, w = '100%', r = 8 }: { h: number; w?: number | `${number}%`; r?: number }) {
  const reduced = useReducedMotion();
  const o = useSharedValue(1);
  useEffect(() => { if (!reduced) o.value = withRepeat(withSequence(withTiming(0.5, { duration: 800 }), withTiming(1, { duration: 800 })), -1); }, [o, reduced]);
  const a = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ height: h, width: w, borderRadius: r, backgroundColor: C.track }, a]} />;
}
export function SkelPage() {
  return (
    <View accessibilityLabel="Loading" style={{ gap: 12 }}>
      <View style={[st.card, { gap: 14 }]}><Skel h={14} w="46%" /><Skel h={46} w="78%" /><Skel h={12} /><Skel h={62} r={12} /></View>
      <View style={[st.card, { gap: 12 }]}><Skel h={14} w="34%" /><Skel h={40} /></View>
      <View style={[st.card, { gap: 12 }]}><Skel h={40} /><Skel h={40} /></View>
    </View>
  );
}

// made again whenever the look changes, so every style reads the colours of the look in use
const makeSt = () => StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingTop: 6, paddingBottom: 8, paddingLeft: 18, paddingRight: 16 },
  h1: { fontFamily: F.b, fontSize: 25, lineHeight: 30, color: C.text, letterSpacing: -0.3 },
  ib: { width: HIT, height: HIT, borderRadius: HIT / 2, borderWidth: 1, borderColor: C.line2, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 19, height: 19, paddingHorizontal: 5, borderRadius: 10, backgroundColor: C.violet, alignItems: 'center', justifyContent: 'center' },
  badgeT: { fontFamily: F.b, fontSize: 12.5, lineHeight: 17, color: C.ink },
  card: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 16, padding: 16 },
  k: { flexDirection: 'row', marginTop: 14, borderWidth: 1, borderColor: C.line, borderRadius: 12 },
  lead: { width: 36, height: 36, borderRadius: 10, backgroundColor: C.track, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 26, paddingHorizontal: 10, borderWidth: 1, borderRadius: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8 },
  seg: { flexDirection: 'row', gap: 3, padding: 3, borderWidth: 1, borderColor: C.line2, borderRadius: 13 },
  segI: { flex: 1, minHeight: HIT, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  chip: { minHeight: HIT, paddingHorizontal: 14, borderWidth: 1, borderColor: C.line2, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sw: { width: 52, height: 32, borderRadius: 16, borderWidth: 1, padding: 3, justifyContent: 'center' },
  swK: { width: 24, height: 24, borderRadius: 12 },
  btn: { minHeight: 54, marginTop: 18, borderRadius: 14, backgroundColor: C.violet, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  in: { minHeight: 52, paddingHorizontal: 16, borderWidth: 1, borderColor: C.edge, borderRadius: 13, backgroundColor: C.bg, color: C.text, fontFamily: F.r, fontSize: 16 },
  ban: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 12, paddingHorizontal: 14, borderWidth: 1, borderColor: C.amberLine, borderRadius: 14, backgroundColor: C.panel },
  bar: { height: 12, borderRadius: 6, backgroundColor: C.track, overflow: 'hidden' },
});
let st = makeSt();
export function restyle() { st = makeSt(); }
export const cardStyle = st.card;
