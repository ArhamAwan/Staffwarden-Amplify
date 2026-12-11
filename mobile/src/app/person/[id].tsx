import React from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../lib/auth';
import Person from '../../screens/Person';

export default function PersonRoute() { const { id } = useLocalSearchParams<{ id: string }>(); return useAuth().isManager && Number(id) > 0 ? <Person id={Number(id)} /> : <Redirect href="/" />; }
