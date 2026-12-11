import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { Needs } from '../../screens/Team';

export default function NeedsTab() { return useAuth().isManager ? <Needs /> : <Redirect href="/" />; }
