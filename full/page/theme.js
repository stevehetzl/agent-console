// The console's theme and size, before the first paint. Only these three words are taken from the address.
const look = new URLSearchParams(location.search);
const theme = look.get('theme');
if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
// Comfortable is no word, as in the console
if (look.get('size') === 'compact') document.documentElement.dataset.size = 'compact';
