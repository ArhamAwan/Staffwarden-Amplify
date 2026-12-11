import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { C } from '../lib/theme';
import { Big, Btn, ErrorText, Field, LinkTx, Rise, Tx } from '../ui/kit';

// Someone whose manager made their sign-in gets a one-time password. They choose their own before anything else.
export default function Choose() {
  const ins = useSafeAreaInsets();
  const a = useAuth();
  const known = !!a.otp.current;
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const current = known ? a.otp.current : cur;
    if (!current) { setErr('Type the one-time password you were given.'); return; }
    if (next.length < 10) { setErr('Choose a password with at least 10 characters.'); return; }
    setBusy(true); setErr(null);
    try { await a.choosePassword(current, next); }
    catch (x) { const e = x as ApiError; setErr(e.offline ? 'No connection. Check your internet and try again.' : e.message); setBusy(false); }
  };
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingTop: ins.top + 26, paddingBottom: ins.bottom + 24, paddingHorizontal: 24 }}>
        <Rise>
          <Big size={58} style={{ marginTop: 40 }}>{'Choose your\npassword'}</Big>
          <Tx size={15.5} color={C.soft} style={{ marginTop: 12 }}>You signed in with a one-time password. Choose your own now; it works here, on the website and in the desktop app.</Tx>
          {known ? null : <Field label="One-time password" value={cur} onChange={setCur} secure kind="password" />}
          <Field label="New password" value={next} onChange={setNext} secure kind="newPassword" onSubmit={save} hint="At least 10 characters, and not one you use elsewhere." />
          <ErrorText>{err}</ErrorText>
          <Btn label="Save and continue" onPress={save} busy={busy} />
          <LinkTx label="Sign out" onPress={() => a.signOut()} />
        </Rise>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
