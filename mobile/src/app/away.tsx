import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../lib/auth';
import { Away } from '../screens/More';

export default function AwayRoute() { return useAuth().isManager ? <Away /> : <Redirect href="/" />; }
