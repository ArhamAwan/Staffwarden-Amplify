import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../../lib/auth';
import Work from '../../screens/Work';

export default function WorkRoute() { return useAuth().isManager ? <Work /> : <Redirect href="/" />; }
