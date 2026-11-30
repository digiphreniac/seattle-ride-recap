// Runs before the app loads so the page doesn't flash the wrong theme. Follows the device setting.
if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark')
