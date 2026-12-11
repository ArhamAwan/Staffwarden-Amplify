import React, { useEffect, useState } from 'react';
import { Image as RNImage, Platform, StyleProp, View, ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { authed } from '../lib/api';
import { C } from '../lib/theme';

// A screenshot: fetched with the session, kept in memory only (never written to the phone's storage).
export function AuthImage({ path, style, label, fit = 'cover' }: { path: string; style?: StyleProp<ViewStyle>; label: string; fit?: 'cover' | 'contain' }) {
  const src = authed(path);
  const [blob, setBlob] = useState<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || !src) return;
    let url: string | null = null, gone = false;
    fetch(src.uri, { headers: src.headers }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && !gone) { url = URL.createObjectURL(b); setBlob(url); } }).catch(() => {});
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [path]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!src) return <View style={[{ backgroundColor: C.track }, style]} />;
  if (Platform.OS === 'web') return blob ? <RNImage accessibilityLabel={label} source={{ uri: blob }} resizeMode={fit} style={[{ backgroundColor: C.track }, style as any]} /> : <View style={[{ backgroundColor: C.track }, style]} />;
  return <Image accessibilityLabel={label} source={src} cachePolicy="memory" contentFit={fit} transition={200} style={[{ backgroundColor: C.track }, style as any]} />;
}
