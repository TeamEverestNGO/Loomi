/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: token('canvas'),
        surface: token('surface'),
        'surface-hover': token('surface-hover'),
        sunk: token('sunk'),
        line: token('line'),
        ink: token('ink'),
        muted: token('muted'),
        accent: token('accent'),
        'accent-hover': token('accent-hover'),
        'accent-ink': token('accent-ink'),
        'accent-2': token('gradient-end'),
        ok: token('ok'),
        danger: token('danger'),
        violet: token('violet'),
        cyan: token('cyan'),
        marker: token('marker'),
        warning: token('warning'),
      },
      fontFamily: {
        sans: ['"DM Sans"', 'system-ui', 'sans-serif'],
        display: ['"Playfair Display"', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        glass: '22px',
        composer: '24px',
        modal: '26px',
      },
      backdropBlur: {
        glass: '28px',
      },
      transitionTimingFunction: {
        glass: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
      // the components use /8, /12 and /15 opacity steps
      opacity: { 8: '0.08', 12: '0.12', 15: '0.15' },
      boxShadow: {
        'msg-user': '0 8px 22px -10px rgb(var(--accent) / 0.55)',
        'msg-ai': '0 1px 2px rgb(var(--ink) / 0.04), 0 10px 28px -14px rgb(var(--ink) / 0.16)',
        'glow-sm': '0 0 0 3px rgb(var(--accent) / 0.12)',
        'glow-accent': '0 10px 30px -8px rgb(var(--accent) / 0.55)',
        pop: '0 18px 50px -12px rgb(0 0 0 / 0.35)',
        glass: 'inset 0 1px 0 var(--hv-highlight), inset 0 0 0 1px var(--hv-edge), var(--hv-shadow)',
      },
      backgroundImage: {
        dots: 'radial-gradient(rgb(var(--line)) 1px, transparent 1px)',
        'accent-gradient': 'var(--hv-gradient)',
      },
      keyframes: {
        rise: { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } },
        slideUp: { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
        fadeIn: { from: { opacity: 0 }, to: { opacity: 1 } },
        popIn: { from: { opacity: 0, transform: 'scale(.92)' }, to: { opacity: 1, transform: 'scale(1)' } },
        pulseSoft: { '0%,100%': { opacity: 1 }, '50%': { opacity: 0.6 } },
        scaleIn: { from: { opacity: 0, transform: 'scale(.96) translateY(4px)' }, to: { opacity: 1, transform: 'none' } },
      },
      animation: {
        rise: 'rise .45s cubic-bezier(.2,.7,.2,1) both',
        'slide-up': 'slideUp .35s ease-out both',
        fadeIn: 'fadeIn .25s ease-out both',
        'pop-in': 'popIn .2s ease-out both',
        pulseSoft: 'pulseSoft 1.6s ease-in-out infinite',
        scaleIn: 'scaleIn .15s ease-out both',
      },
    },
  },
  plugins: [],
};