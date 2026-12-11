import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth';
import Shots from '../../screens/Shots';

export default function ScreensTab() { const { me, isManager } = useAuth(); return isManager || me?.capabilities?.hide_shots ? <Redirect href="/" /> : <Shots uid={me.id} />; }
