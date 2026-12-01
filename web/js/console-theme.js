// The console's light or dark mode, set before anything is drawn: your last choice, else the computer's setting.
try { var t = localStorage.getItem("sw-console-theme"); document.documentElement.dataset.cnTheme = t || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"); } catch (e) { document.documentElement.dataset.cnTheme = "light"; }
