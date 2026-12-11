import React from 'react';
import { Platform, Text, View } from 'react-native';
import { Tabs } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../lib/auth';
import { C, F } from '../../lib/theme';
import { Icon, Tap } from '../../ui/kit';
import { useNeeds } from '../../screens/Team';

type Item = [route: string, icon: string, label: string];
const EMPLOYEE: Item[] = [['index', 'grid', 'Today'], ['time', 'clock', 'Time'], ['screens', 'cam', 'Screens'], ['tasks', 'tasks', 'Tasks'], ['you', 'user', 'You']];
const MANAGER: Item[] = [['index', 'users', 'Team'], ['needs', 'bell', 'Needs you'], ['time', 'clock', 'Time'], ['stats', 'bolt', 'Stats'], ['you', 'user', 'You']];

// five tabs: about yourself for an employee, about the team for a manager or owner
function Bar({ state, navigateToTab }: BottomTabBarProps) {
  const ins = useSafeAreaInsets();
  const { me, isManager } = useAuth();
  const needs = useNeeds().count;
  const items = (isManager ? MANAGER : EMPLOYEE).filter(([r]) => !(r === 'screens' && me?.capabilities?.hide_shots));
  const current = state.routes[state.index]?.name;
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', paddingTop: 6, paddingHorizontal: 8, paddingBottom: Math.max(ins.bottom, 10), borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.panel }}>
      {items.map(([route, icon, label]) => {
        const on = current === route, badge = route === 'needs' ? needs : 0;
        return (
          <Tap key={route} role="tab" state={{ selected: on }} label={badge ? `${label}, ${badge}` : label} scale={0.95}
            onPress={() => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {}); const to = state.routes.find((r) => r.name === route); if (!on && to) navigateToTab(to.key); }}
            style={{ flexGrow: 1, flexBasis: 'auto', minWidth: 44, minHeight: 50, paddingHorizontal: 2, borderRadius: 12, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
            <View>
              <Icon name={icon} size={23} color={on ? C.lilac : C.mute} />
              {badge ? <View style={{ position: 'absolute', top: -5, right: -12, minWidth: 19, height: 19, paddingHorizontal: 5, borderRadius: 10, backgroundColor: C.violet, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontFamily: F.b, fontSize: 12.5, lineHeight: 17, color: C.ink }}>{badge > 9 ? '9+' : badge}</Text></View> : null}
            </View>
            <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ fontFamily: F.s, fontSize: 12.5, color: on ? C.lilac : C.mute }}>{label}</Text>
          </Tap>
        );
      })}
    </View>
  );
}
export default function TabsLayout() {
  return (
    <Tabs tabBar={(p) => <Bar {...p} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: C.bg } }}>
      <Tabs.Screen name="index" /><Tabs.Screen name="needs" /><Tabs.Screen name="time" /><Tabs.Screen name="screens" /><Tabs.Screen name="tasks" /><Tabs.Screen name="stats" /><Tabs.Screen name="you" />
    </Tabs>
  );
}
