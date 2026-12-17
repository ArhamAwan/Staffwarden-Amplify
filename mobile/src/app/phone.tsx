import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../lib/auth';
import { Phone } from '../screens/More';

export default function PhoneRoute() { return useAuth().isManager ? <Phone /> : <Redirect href="/" />; }
