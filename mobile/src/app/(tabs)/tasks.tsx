import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth';
import Tasks from '../../screens/Tasks';

export default function TasksTab() { return useAuth().isManager ? <Redirect href="/" /> : <Tasks />; }
