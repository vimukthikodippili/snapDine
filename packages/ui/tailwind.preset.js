/**
 * Shared Tailwind theme preset. Consumed from apps/web/tailwind.config.ts via:
 *   presets: [require('@snapdine/ui/tailwind.preset')]
 *
 * Establishes the design system every later module (Admin, Waiter, Kitchen,
 * Customer PWA) reuses so the four apps read as one product. All colors come
 * from CSS variables in ./src/styles/tokens.css.
 */

const token = (name) => `hsl(var(--${name}) / <alpha-value>)`;

const tone = (name) => ({
  DEFAULT: token(`tone-${name}`),
  subtle: token(`tone-${name}-subtle`),
  foreground: token(`tone-${name}-foreground`),
});

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    container: {
      center: true,
      padding: { DEFAULT: '1rem', sm: '1.5rem', lg: '2rem' },
      screens: { '2xl': '1280px' },
    },
    extend: {
      colors: {
        border: token('border'),
        input: token('input'),
        ring: token('ring'),
        background: token('background'),
        foreground: token('foreground'),
        primary: { DEFAULT: token('primary'), foreground: token('primary-foreground') },
        secondary: { DEFAULT: token('secondary'), foreground: token('secondary-foreground') },
        destructive: { DEFAULT: token('destructive'), foreground: token('destructive-foreground') },
        muted: { DEFAULT: token('muted'), foreground: token('muted-foreground') },
        accent: { DEFAULT: token('accent'), foreground: token('accent-foreground') },
        popover: { DEFAULT: token('popover'), foreground: token('popover-foreground') },
        card: { DEFAULT: token('card'), foreground: token('card-foreground') },
        chart: { 1: token('chart-1'), grid: token('chart-grid') },
        tone: {
          success: tone('success'),
          warning: tone('warning'),
          danger: tone('danger'),
          neutral: tone('neutral'),
        },
        status: {
          available: token('status-available'),
          ready: token('status-ready'),
          occupied: token('status-occupied'),
          ordered: token('status-ordered'),
          'needs-bill': token('status-needs-bill'),
          'needs-attention': token('status-needs-attention'),
          cleaning: token('status-cleaning'),
          offline: token('status-offline'),
        },
      },
      borderRadius: {
        xl: 'calc(var(--radius) + 4px)',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        soft: '0 1px 2px 0 rgb(0 0 0 / 0.04), 0 4px 16px -4px rgb(0 0 0 / 0.08)',
      },
      keyframes: {
        // Ring burst + slight lift when a table changes status, so staff
        // notice it without refreshing. Callers gate it with motion-safe:.
        'status-flash': {
          '0%': { boxShadow: '0 0 0 0 hsl(var(--primary) / 0.55)', transform: 'scale(1)' },
          '30%': { transform: 'scale(1.035)' },
          '100%': { boxShadow: '0 0 0 14px hsl(var(--primary) / 0)', transform: 'scale(1)' },
        },
        wiggle: {
          '0%, 70%, 100%': { transform: 'rotate(0deg)' },
          '76%': { transform: 'rotate(-14deg)' },
          '84%': { transform: 'rotate(12deg)' },
          '92%': { transform: 'rotate(-6deg)' },
        },
        'fade-in-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-in-up': 'fade-in-up 0.4s ease-out both',
        'status-flash': 'status-flash 1.2s ease-out 2',
        bell: 'wiggle 1.6s ease-in-out infinite',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};
