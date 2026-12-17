import React, { useEffect, useState } from 'react';
import { Easing, Platform, Text, View } from 'react-native';
import { Tabs } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import * as Haptics from 'expo-haptics';
import Animated, { interpolateColor, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../lib/auth';
import { C, EASE, F, T } from '../../lib/theme';
import { Icon, Tap } from '../../ui/kit';
import { useNeeds } from '../../screens/Team';

type Item = [route: string, icon: string, label: string];
const EMPLOYEE: Item[] = [['index', 'grid', 'Today'], ['time', 'clock', 'Time'], ['screens', 'cam', 'Screens'], ['tasks', 'tasks', 'Tasks'], ['you', 'user', 'You']];
const MANAGER: Item[] = [['index', 'users', 'Team'], ['needs', 'bell', 'Needs you'], ['time', 'clock', 'Time'], ['stats', 'bolt', 'Stats'], ['you', 'grid', 'More']];
const PILL = 52;

// one tab: the icon and its name fade from grey to lilac, and the icon lifts a little, as it becomes the open one
function TabItem({ icon, label, on, badge, onPress }: { icon: string; label: string; on: boolean; badge: number; onPress: () => void }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(on ? 1 : 0);
  useEffect(() => { p.value = reduced ? (on ? 1 : 0) : withTiming(on ? 1 : 0, { duration: T.mid, easing: EASE }); }, [on, reduced, p]);
  const lit = useAnimatedStyle(() => ({ opacity: p.value }));
  const dim = useAnimatedStyle(() => ({ opacity: 1 - p.value }));
  const lift = useAnimatedStyle(() => ({ transform: [{ translateY: -1.5 * p.value }, { scale: 1 + 0.06 * p.value }] }));
  const name = useAnimatedStyle(() => ({ color: interpolateColor(p.value, [0, 1], [C.mute, C.lilac]) }));
  return (
    <Tap role="tab" state={{ selected: on }} label={badge ? `${label}, ${badge}` : label} scale={0.94} onPress={onPress}
      style={{ minWidth: 44, minHeight: 50, paddingHorizontal: 2, borderRadius: 12, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
      <View>
        <Animated.View style={lift}>
          <Animated.View style={dim}><Icon name={icon} size={23} color={C.mute} /></Animated.View>
          <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, lit]}><Icon name={icon} size={23} color={C.lilac} /></Animated.View>
        </Animated.View>
        {badge ? <View style={{ position: 'absolute', top: -5, right: -12, minWidth: 19, height: 19, paddingHorizontal: 5, borderRadius: 10, backgroundColor: C.violet, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontFamily: F.b, fontSize: 12.5, lineHeight: 17, color: C.ink }}>{badge > 9 ? '9+' : badge}</Text></View> : null}
      </View>
      <Animated.Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={[{ fontFamily: F.s, fontSize: 12.5 }, name]}>{label}</Animated.Text>
    </Tap>
  );
}

// five tabs: about yourself for an employee, about the team for a manager or owner
function Bar({ state, navigateToTab }: BottomTabBarProps) {
  const ins = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { me, isManager } = useAuth();
  const needs = useNeeds().count;
  const items = (isManager ? MANAGER : EMPLOYEE).filter(([r]) => !(r === 'screens' && me?.capabilities?.hide_shots));
  const current = state.routes[state.index]?.name;
  // where each icon's middle is, so the soft light behind the open tab can slide from one to the next
  const [mids, setMids] = useState<Record<string, number>>({});
  const mid = mids[current];
  const x = useSharedValue(-200), seen = useSharedValue(0);
  useEffect(() => {
    if (mid == null) return;
    const to = mid - PILL / 2;
    if (reduced || !seen.value) { x.value = to; seen.value = 1; } else x.value = withTiming(to, { duration: 300, easing: EASE });
  }, [mid, reduced, x, seen]);
  const pill = useAnimatedStyle(() => ({ opacity: seen.value, transform: [{ translateX: x.value }] }));
  return (
    <View accessibilityRole="tablist"
      style={{ flexDirection: 'row', paddingTop: 6, paddingHorizontal: 8, paddingBottom: Math.max(ins.bottom, 10), borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.panel }}>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 6, left: 0, width: PILL, height: 30, borderRadius: 15, backgroundColor: 'rgba(140,120,232,0.16)' }, pill]} />
      {items.map(([route, icon, label]) => (
        <View key={route} style={{ flexGrow: 1, flexBasis: 'auto' }} onLayout={(e) => { const m = e.nativeEvent.layout.x + e.nativeEvent.layout.width / 2; setMids((p) => (Math.abs((p[route] ?? -1) - m) < 0.5 ? p : { ...p, [route]: m })); }}>
          <TabItem icon={icon} label={label} on={current === route} badge={route === 'needs' ? needs : 0}
            onPress={() => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {}); const to = state.routes.find((r) => r.name === route); if (current !== route && to) navigateToTab(to.key); }} />
        </View>
      ))}
    </View>
  );
}
export default function TabsLayout() {
  const reduced = useReducedMotion();
  return (
    <Tabs tabBar={(p) => <Bar {...p} />} screenOptions={{
      // every tab is made ready when the app opens, so the first visit to one is as smooth as the tenth
      headerShown: false, sceneStyle: { backgroundColor: C.bg }, lazy: false,
      // going to another tab: the old screen fades as the new one slides a short way in from that side
      animation: reduced ? 'none' : 'shift',
      transitionSpec: { animation: 'timing', config: { duration: 240, easing: Easing.bezier(0.2, 0.7, 0.15, 1) } },
      sceneStyleInterpolator: ({ current }) => ({ sceneStyle: {
        opacity: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }),
        transform: [{ translateX: current.progress.interpolate({ inputRange: [-1, 0, 1], outputRange: [-22, 0, 22] }) }],
      } }),
    }}>
      <Tabs.Screen name="index" /><Tabs.Screen name="needs" /><Tabs.Screen name="time" /><Tabs.Screen name="screens" /><Tabs.Screen name="tasks" /><Tabs.Screen name="stats" /><Tabs.Screen name="you" />
    </Tabs>
  );
}
