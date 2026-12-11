import React from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { clock, dayOf, md } from '../../lib/format';
import { useFmt } from '../../lib/hooks';
import { C } from '../../lib/theme';
import { AuthImage } from '../../ui/AuthImage';
import { IconBtn, Tx } from '../../ui/kit';

// One screenshot, as large as the phone allows. Turn the phone sideways in your head: it is a computer screen.
export default function Shot() {
  const ins = useSafeAreaInsets();
  const f = useFmt();
  const p = useLocalSearchParams<{ id: string; at?: string; act?: string; who?: string; task?: string }>();
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: ins.top + 6, paddingBottom: ins.bottom + 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, minHeight: 56 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Tx w="b" size={18} numberOfLines={1}>{p.at ? `${clock(p.at, f)} · ${md(dayOf(p.at, f), f)}` : 'Screenshot'}</Tx>
          <Tx size={13.5} color={C.mute} numberOfLines={2}>{[p.who, p.task, p.act ? `${p.act}% active` : ''].filter(Boolean).join(' · ')}</Tx>
        </View>
        <IconBtn icon="x" label="Close" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      </View>
      <AuthImage path={`/api/screenshots/${p.id}/image`} label={`Screenshot${p.at ? ` taken at ${clock(p.at, f)}` : ''}`} fit="contain" style={{ flex: 1, width: '100%', marginTop: 8, backgroundColor: C.bg }} />
    </View>
  );
}
