import React from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../lib/auth';
import Request from '../../screens/Request';

export default function RequestRoute() { const { id } = useLocalSearchParams<{ id: string }>(); return useAuth().isManager && Number(id) > 0 ? <Request id={Number(id)} /> : <Redirect href="/" />; }
