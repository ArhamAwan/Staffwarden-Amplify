import React from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../lib/auth';
import { Company } from '../screens/More';

export default function CompanyRoute() { const { show } = useLocalSearchParams<{ show?: string }>(); return useAuth().isManager ? <Company show={show} /> : <Redirect href="/" />; }
