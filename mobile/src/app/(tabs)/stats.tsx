import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth';
import Stats from '../../screens/Stats';

export default function StatsTab() { return useAuth().isManager ? <Stats /> : <Redirect href="/" />; }
