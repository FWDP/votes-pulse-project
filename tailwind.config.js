/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './frontend/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef5ff',
          100: '#d9e9ff',
          200: '#bcd6ff',
          300: '#8ebaff',
          400: '#5993ff',
          500: '#3370ff',
          600: '#1a4df5',
          700: '#1339e1',
          800: '#1630b5',
          900: '#172e8f',
          950: '#111e57',
        },
      },
    },
  },
  plugins: [],
}
