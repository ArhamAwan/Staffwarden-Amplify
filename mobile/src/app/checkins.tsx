import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../lib/auth';
import { Checkins } from '../screens/More';

export default function CheckinsRoute() { return useAuth().isManager ? <Checkins /> : <Redirect href="/" />; }
