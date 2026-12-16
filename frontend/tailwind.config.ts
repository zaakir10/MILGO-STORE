import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        ssoma: {
          primary: 'var(--ssoma-primary)',
          'primary-hover': 'var(--ssoma-primary-hover)',
          'primary-soft': 'var(--ssoma-primary-soft)',
          accent: 'var(--ssoma-accent)',
          bg: 'var(--ssoma-bg)',
          surface: 'var(--ssoma-surface)',
          secondary: 'var(--ssoma-surface-secondary)',
          text: 'var(--ssoma-text)',
          muted: 'var(--ssoma-text-secondary)',
          border: 'var(--ssoma-border)',
          success: 'var(--ssoma-success)',
          warning: 'var(--ssoma-warning)',
          error: 'var(--ssoma-error)',
          info: 'var(--ssoma-info)',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['var(--font-display)', 'var(--font-inter)', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 2px -1px rgba(15, 23, 42, 0.04)',
        elevated:
          '0 14px 32px -12px rgba(15, 23, 42, 0.14), 0 4px 12px -4px rgba(15, 23, 42, 0.06)',
      },
    },
  },
  plugins: [],
};

export default config;
