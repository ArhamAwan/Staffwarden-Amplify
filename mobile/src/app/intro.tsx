import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../lib/auth';
import { C } from '../lib/theme';
import { Big, Btn, ErrorText, Icon, Rise, Sw, Tx } from '../ui/kit';

function Point({ icon, title, text, right, first }: { icon: string; title: string; text: string; right?: React.ReactNode; first?: boolean }) {
  return (
    <View style={[{ flexDirection: 'row', gap: 14, alignItems: 'flex-start', paddingVertical: 16 }, !first && { borderTopWidth: 1, borderTopColor: C.track }]}>
      <View style={{ width: 40, height: 40, borderRadius: 11, backgroundColor: C.track, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={20} /></View>
      <View style={{ flex: 1, minWidth: 0 }}><Tx w="b" size={16}>{title}</Tx><Tx size={14} color={C.mute} style={{ marginTop: 3 }}>{text}</Tx></View>
      {right}
    </View>
  );
}
export default function Intro() {
  const ins = useSafeAreaInsets();
  const a = useAuth();
  const [why, setWhy] = useState<string | null>(null);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: ins.top + 26, paddingBottom: ins.bottom + 24, paddingHorizontal: 24 }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
        <Rise>
          <Big size={58} style={{ marginTop: 40 }}>{'Two things\nto know'}</Big>
          <View style={{ marginTop: 26 }}>
            <Point first icon="eye" title={a.isManager ? 'This app shows your team’s numbers' : 'This app shows your numbers'} text={a.isManager ? 'Who is working, hours, attendance and screenshots. Approvals and changes are made on the website.' : a.me?.capabilities?.hide_shots ? 'Hours, breaks, attendance and tasks. Nothing is recorded by your phone.' : 'Hours, breaks, attendance, screenshots and tasks. Nothing is recorded by your phone.'} />
            <Point icon="laptop" title="The timer runs on your computer" text="Start and stop your shift in the Staffwarden desktop app, as before." />
            {a.bioKind ? <Point icon="lock" title={`Unlock with ${a.bioKind}`} text="So you do not type your password each time." right={<Sw label={`Unlock with ${a.bioKind}`} value={a.bio} onChange={async (v) => { setWhy((await a.setBio(v)) ? null : 'That could not be turned on. You can try again later under You.'); }} />} /> : null}
          </View>
          <ErrorText>{why}</ErrorText>
        </Rise>
      </ScrollView>
      <Btn label={a.isManager ? 'Show my team' : 'Show my day'} onPress={a.finishIntro} />
    </View>
  );
}
