import React from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../../lib/auth';
import { TaskScreen } from '../../../screens/Work';

export default function TaskRoute() { const { id } = useLocalSearchParams<{ id: string }>(); return useAuth().isManager && Number(id) > 0 ? <TaskScreen id={Number(id)} /> : <Redirect href="/" />; }
