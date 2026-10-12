/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#fef5f0',
          100: '#fde8dc',
          200: '#f9ccb4',
          300: '#f4a983',
          400: '#ed7f4d',
          500: '#e55d24',
          600: '#c94a18',
          700: '#a73a16',
          800: '#8e3b1b',
          900: '#7a341a',
        },
        success: '#2e6a45',
        warning: '#a46b08',
        error: '#9f2f21',
      },
    },
  },
  plugins: [],
}
