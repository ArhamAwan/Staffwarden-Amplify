import React from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../lib/auth';
import Shots from '../../screens/Shots';

export default function ShotsRoute() { const { id, name } = useLocalSearchParams<{ id: string; name?: string }>(); return useAuth().isManager && Number(id) > 0 ? <Shots back uid={Number(id)} name={name} /> : <Redirect href="/" />; }
