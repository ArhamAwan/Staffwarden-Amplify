import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../lib/auth';
import { C } from '../lib/theme';
import { Big, Btn, LinkTx, Owl, Tx } from '../ui/kit';

export default function Locked() {
  const ins = useSafeAreaInsets();
  const a = useAuth();
  const [failed, setFailed] = useState(false);
  const open = async () => { setFailed(!(await a.unlock())); };
  useEffect(() => { open(); /* ask as soon as the app opens */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: ins.top + 26, paddingBottom: ins.bottom + 24, paddingHorizontal: 24 }}>
      <Owl size={48} asleep />
      <Big size={58} style={{ marginTop: 22 }}>Locked</Big>
      <Tx size={15.5} color={C.soft} style={{ marginTop: 12 }}>{failed ? 'That didn’t work. Try again, or sign out and use your password.' : `Unlock with ${a.bioKind || 'your screen lock'} to see ${a.saved?.company.name || 'your company'}.`}</Tx>
      <Btn label="Unlock" onPress={open} />
      <LinkTx label="Sign out" onPress={() => a.signOut()} />
    </View>
  );
}
