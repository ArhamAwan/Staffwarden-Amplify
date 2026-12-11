import React from 'react';
import { useAuth } from '../../lib/auth';
import Today from '../../screens/Today';
import { Team } from '../../screens/Team';

export default function Home() { return useAuth().isManager ? <Team /> : <Today />; }
