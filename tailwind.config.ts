import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/lib/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      screens: {
        // 小屏手机（iPhone SE 等 320~375px）与常规手机的分界
        xs: '380px',
        // 矮屏（手机横屏等）专用断点
        short: { raw: '(max-height: 640px)' },
      },
      colors: {
        gold: {
          50: '#fbf8eb',
          100: '#f5edcb',
          200: '#edd99a',
          300: '#e2bf60',
          400: '#d9a736',
          500: '#c98e22',
          600: '#ad6f1a',
          700: '#8a5218',
          800: '#73421a',
          900: '#62371b',
        },
      },
      boxShadow: {
        card: '0 2px 12px -2px rgba(15, 23, 42, 0.06), 0 1px 3px -1px rgba(15, 23, 42, 0.04)',
        float: '0 12px 32px -8px rgba(15, 23, 42, 0.16), 0 4px 12px -2px rgba(15, 23, 42, 0.06)',
        'gold-glow': '0 12px 32px -8px rgba(180, 83, 9, 0.28)',
      },
      keyframes: {
        'sheet-up': {
          '0%': { opacity: '0', transform: 'translateY(100%)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'sheet-down': {
          '0%': { opacity: '1', transform: 'translateY(0)' },
          '100%': { opacity: '0', transform: 'translateY(100%)' },
        },
        'pop-in': {
          '0%': { opacity: '0', transform: 'scale(0.95) translateY(6px)' },
          '100%': { opacity: '1', transform: 'scale(1) translateY(0)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
      },
      animation: {
        'sheet-up': 'sheet-up 0.28s cubic-bezier(0.32, 0.72, 0, 1)',
        'sheet-down': 'sheet-down 0.2s ease-in forwards',
        'pop-in': 'pop-in 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
        'fade-in': 'fade-in 0.2s ease-out',
      },
    },
  },
  plugins: [],
};

export default config;
