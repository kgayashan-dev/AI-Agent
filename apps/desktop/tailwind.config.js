const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      // Defined once for light and dark in src/index.css.
      colors: Object.fromEntries(['canvas', 'side', 'raised', 'hover', 'line', 'ink', 'muted', 'faint', 'accent', 'accent-ink', 'ok', 'warn', 'bad'].map((n) => [n, token(n)])),
      fontSize: { ui: ['13px', '18px'], chat: ['14px', '22px'] },
    },
  },
  plugins: [],
};
