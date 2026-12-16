import React from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../../lib/auth';
import { ProjectScreen } from '../../../screens/Work';

export default function ProjectRoute() { const { id } = useLocalSearchParams<{ id: string }>(); return useAuth().isManager && Number(id) > 0 ? <ProjectScreen id={Number(id)} /> : <Redirect href="/" />; }
