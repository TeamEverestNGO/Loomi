
/** @type {import('tailwindcss').Config} */

const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: [
    './index.html',
    './src/**/*.{js,jsx,ts,tsx}',
  ],

  darkMode: 'class',

  theme: {
    extend: {
      /* COLORS */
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

        /* Custom character colors */
        magic: {
          emerald: '#00ff9d',
          deep: '#00a86b',
          glow: '#00ff91',
          dark: '#071b15',
        },

        asgard: {
          gold: '#e6b85c',
          bright: '#fff0b0',
          amber: '#f7c65d',
          dark: '#3d2b13',
        },
      },

      /* FONTS */
      fontFamily: {
        sans: ['"DM Sans"', 'system-ui', 'sans-serif'],
        display: ['"Playfair Display"', 'Georgia', 'serif'],
        mono: [
          '"JetBrains Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'monospace',
        ],
      },

      /* BORDER RADIUS */
      borderRadius: {
        glass: '22px',
        composer: '24px',
        modal: '26px',
      },

      /* BLUR */
      backdropBlur: {
        glass: '28px',
      },

      blur: {
        magic: '100px',
      },

      /* TRANSITIONS */
      transitionTimingFunction: {
        glass: 'cubic-bezier(0.22, 1, 0.36, 1)',
        cinematic: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },

      transitionDuration: {
        800: '800ms',
        1100: '1100ms',
      },

      /* OPACITY */
      opacity: {
        8: '0.08',
        12: '0.12',
        15: '0.15',
      },

      /* SHADOWS */
      boxShadow: {
        'msg-user':
          '0 8px 22px -10px rgb(var(--accent) / 0.55)',

        'msg-ai':
          '0 1px 2px rgb(var(--ink) / 0.04), 0 10px 28px -14px rgb(var(--ink) / 0.16)',

        'glow-sm':
          '0 0 0 3px rgb(var(--accent) / 0.12)',

        'glow-accent':
          '0 10px 30px -8px rgb(var(--accent) / 0.55)',

        pop:
          '0 18px 50px -12px rgb(0 0 0 / 0.35)',

        glass:
          'inset 0 1px 0 var(--hv-highlight), inset 0 0 0 1px var(--hv-edge), var(--hv-shadow)',

        'magic-green':
          '0 0 15px #00ff9d, 0 0 35px #00ff9d, 0 0 65px rgb(0 255 157 / 0.5)',

        'magic-gold':
          '0 0 12px #e6b85c, 0 0 30px rgb(230 184 92 / 0.5)',

        'magic-intense':
          '0 0 25px #fff0b0, 0 0 60px #00ff9d, 0 0 100px rgb(0 255 157 / 0.5)',

        'logo-glow':
          '0 0 12px rgb(0 255 157 / 0.6), 0 0 30px rgb(230 184 92 / 0.3)',

        'loki-glow':
          '0 0 25px rgb(0 255 157 / 0.3), 0 0 55px rgb(230 184 92 / 0.12)',
      },

      /* BACKGROUND IMAGES */
      backgroundImage: {
        dots: 'radial-gradient(rgb(var(--line)) 1px, transparent 1px)',

        'accent-gradient': 'var(--hv-gradient)',

        'magic-background':
          'radial-gradient(ellipse at 50% 42%, #123526 0%, #071b15 38%, #030807 75%, #010302 100%)',

        'magic-vignette':
          'radial-gradient(ellipse at center, transparent 20%, rgb(0 0 0 / 0.45) 65%, #000 115%)',

        'magic-aura':
          'radial-gradient(circle, rgb(0 255 157 / 0.22), rgb(230 184 92 / 0.08) 45%, transparent 72%)',

        'magic-impact':
          'radial-gradient(circle, #fff9dc 0%, #f7c65d 12%, #00ff9d 30%, rgb(0 255 157 / 0.1) 65%, transparent 75%)',

        'energy-gradient':
          'linear-gradient(90deg, transparent, #00a86b, #00ff9d, #fff0b0, transparent)',

        'energy-gradient-reverse':
          'linear-gradient(270deg, transparent, #00a86b, #00ff9d, #fff0b0, transparent)',
      },

      /* KEYFRAMES */
      keyframes: {
        /* Existing Loomi animations */

        rise: {
          from: { opacity: 0, transform: 'translateY(10px)' },
          to: { opacity: 1, transform: 'none' },
        },

        slideUp: {
          from: { opacity: 0, transform: 'translateY(6px)' },
          to: { opacity: 1, transform: 'none' },
        },

        fadeIn: {
          from: { opacity: 0 },
          to: { opacity: 1 },
        },

        popIn: {
          from: { opacity: 0, transform: 'scale(.92)' },
          to: { opacity: 1, transform: 'scale(1)' },
        },

        pulseSoft: {
          '0%,100%': { opacity: 1 },
          '50%': { opacity: 0.6 },
        },

        scaleIn: {
          from: {
            opacity: 0,
            transform: 'scale(.96) translateY(4px)',
          },
          to: {
            opacity: 1,
            transform: 'none',
          },
        },

        /* Cinematic ambient */

        ambient: {
          '0%': {
            transform: 'scale(.85)',
            opacity: '.08',
          },
          '100%': {
            transform: 'scale(1.15)',
            opacity: '.2',
          },
        },

        /* Floating particles */

        particleFloat: {
          '0%': {
            transform: 'translate3d(0,35px,0) scale(.3)',
            opacity: '0',
          },
          '25%': { opacity: '.8' },
          '70%': { opacity: '.6' },
          '100%': {
            transform: 'translate3d(25px,-110px,0) scale(1.3)',
            opacity: '0',
          },
        },

        /* Runes */

        runeGlow: {
          '0%': {
            opacity: '.2',
            filter: 'brightness(.7)',
          },
          '100%': {
            opacity: '.9',
            filter: 'brightness(1.5)',
          },
        },

        /* Magical energy */

        energyPulse: {
          '0%': { filter: 'brightness(1)' },
          '100%': { filter: 'brightness(2.2)' },
        },

        /* Magic collision */

        magicImpact: {
          '0%': {
            transform: 'translate(-50%,-50%) scale(.2)',
            opacity: '0',
          },
          '25%': {
            transform: 'translate(-50%,-50%) scale(.75)',
            opacity: '1',
          },
          '45%': {
            transform: 'translate(-50%,-50%) scale(1.4)',
            opacity: '1',
          },
          '100%': {
            transform: 'translate(-50%,-50%) scale(2.5)',
            opacity: '0',
          },
        },

        ringExplosion: {
          from: {
            transform: 'scale(.4)',
            opacity: '1',
          },
          to: {
            transform: 'scale(2.8)',
            opacity: '0',
          },
        },

        /* Logo animations */

        aura: {
          '0%,100%': {
            transform: 'scale(.9)',
            opacity: '.55',
          },
          '50%': {
            transform: 'scale(1.2)',
            opacity: '1',
          },
        },

        logoFloat: {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-7px)' },
        },

        /* 3D character idle animation */

        lokiFloat: {
          '0%,100%': {
            transform: 'translateY(0px)',
          },
          '50%': {
            transform: 'translateY(-8px)',
          },
        },

        lokiBreathing: {
          '0%,100%': {
            transform: 'scaleY(1)',
          },
          '50%': {
            transform: 'scaleY(1.012)',
          },
        },

        /* Cinematic noise */

        noiseDrift: {
          '0%': { transform: 'translate(0,0)' },
          '25%': { transform: 'translate(1%,-1%)' },
          '50%': { transform: 'translate(-1%,1%)' },
          '75%': { transform: 'translate(1%,1%)' },
          '100%': { transform: 'translate(-1%,-1%)' },
        },
      },

      /* ANIMATIONS */
      animation: {
        /* Existing Loomi */

        rise: 'rise .45s cubic-bezier(.2,.7,.2,1) both',
        'slide-up': 'slideUp .35s ease-out both',
        fadeIn: 'fadeIn .25s ease-out both',
        'pop-in': 'popIn .2s ease-out both',
        pulseSoft: 'pulseSoft 1.6s ease-in-out infinite',
        scaleIn: 'scaleIn .15s ease-out both',

        /* Cinematic effects */

        ambient: 'ambient 7s ease-in-out infinite alternate',

        'particle-float':
          'particleFloat 6s ease-in-out infinite',

        'rune-glow':
          'runeGlow 3s ease-in-out infinite alternate',

        'energy-pulse':
          'energyPulse .4s ease-in-out infinite alternate',

        'magic-impact':
          'magicImpact 1.1s cubic-bezier(.16,1,.3,1) forwards',

        'ring-explosion':
          'ringExplosion 1.1s ease-out forwards',

        aura: 'aura 2.5s ease-in-out infinite',

        'logo-float':
          'logoFloat 3s ease-in-out infinite',

        'noise-drift':
          'noiseDrift .25s steps(2) infinite',

        /* 3D Loki character */

        'loki-float':
          'lokiFloat 4s ease-in-out infinite',

        'loki-breathing':
          'lokiBreathing 3s ease-in-out infinite',
      },
    },
  },

  plugins: [],
};
