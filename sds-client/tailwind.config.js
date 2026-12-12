/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        'brand-yellow': '#F5A623',
        'brand-yellowHover': '#E09612',
        'brand-dark': '#1F2937',
        'brand-bg': '#F8FAFC',
      },
    },
  },
  plugins: [],
};
