import React from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '../lib/auth';
import { Payroll } from '../screens/More';

export default function PayrollRoute() { return useAuth().isManager ? <Payroll /> : <Redirect href="/" />; }
