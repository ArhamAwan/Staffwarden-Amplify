import React from 'react';
import { useAuth } from '../../lib/auth';
import More from '../../screens/More';
import You from '../../screens/You';

// staff see themselves here; a manager or owner sees everything else they read, under More
export default function YouTab() { return useAuth().isManager ? <More /> : <You />; }
