// Before anything is drawn: dark or light, as this person chose last time (js/theme.js keeps it here).
try { var m = localStorage.getItem('sw-mode'); if (m === 'system') m = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; if (m === 'light') document.documentElement.setAttribute('data-mode', 'light'); } catch (e) { /* private window */ }
