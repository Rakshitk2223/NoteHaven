import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";
import plugin from "tailwindcss/plugin";

export default {
	darkMode: ["class"],
	content: [
		"./pages/**/*.{ts,tsx}",
		"./components/**/*.{ts,tsx}",
		"./app/**/*.{ts,tsx}",
		"./src/**/*.{ts,tsx}",
	],
	prefix: "",
	theme: {
		container: {
			center: true,
			padding: '2rem',
			screens: {
				'2xl': '1400px'
			}
		},
		extend: {
			fontFamily: {
				heading: ['Inter', 'system-ui', 'sans-serif'],
				body: ['Inter', 'system-ui', 'sans-serif'],
			},
			colors: {
				border: 'hsl(var(--border))',
				'border-strong': 'hsl(var(--border-strong))',
				input: 'hsl(var(--input))',
				ring: 'hsl(var(--ring))',
				background: 'hsl(var(--background))',
				foreground: 'hsl(var(--foreground))',
				faint: 'hsl(var(--text-3))',
				success: {
					DEFAULT: 'hsl(var(--success))',
					foreground: 'hsl(var(--success-foreground))'
				},
				warning: 'hsl(var(--warning))',
				'accent-2': {
					DEFAULT: 'hsl(var(--accent-2))',
					hover: 'hsl(var(--accent-2-hover))'
				},
				primary: {
					DEFAULT: 'hsl(var(--primary))',
					foreground: 'hsl(var(--primary-foreground))'
				},
				secondary: {
					DEFAULT: 'hsl(var(--secondary))',
					foreground: 'hsl(var(--secondary-foreground))'
				},
				destructive: {
					DEFAULT: 'hsl(var(--destructive))',
					foreground: 'hsl(var(--destructive-foreground))'
				},
				muted: {
					DEFAULT: 'hsl(var(--muted))',
					foreground: 'hsl(var(--muted-foreground))'
				},
				accent: {
					DEFAULT: 'hsl(var(--accent))',
					foreground: 'hsl(var(--accent-foreground))'
				},
				popover: {
					DEFAULT: 'hsl(var(--popover))',
					foreground: 'hsl(var(--popover-foreground))'
				},
				card: {
					DEFAULT: 'hsl(var(--card))',
					foreground: 'hsl(var(--card-foreground))'
				},
				sidebar: {
					DEFAULT: 'hsl(var(--sidebar-background))',
					foreground: 'hsl(var(--sidebar-foreground))',
					primary: 'hsl(var(--sidebar-primary))',
					'primary-foreground': 'hsl(var(--sidebar-primary-foreground))',
					accent: 'hsl(var(--sidebar-accent))',
					'accent-foreground': 'hsl(var(--sidebar-accent-foreground))',
					border: 'hsl(var(--sidebar-border))',
					ring: 'hsl(var(--sidebar-ring))'
				}
			},
			borderRadius: {
				sm: 'var(--radius-sm)',   // 8px — buttons, inputs, chips
				md: 'var(--radius-md)',   // 12px — cards, list items
				lg: 'var(--radius-lg)',   // 16px — large panels, sheets
				xl: 'var(--radius-xl)',   // 20px — modals
				'2xl': '24px',
				full: 'var(--radius-full)',
			},
			boxShadow: {
				1: 'var(--shadow-1)',
				2: 'var(--shadow-2)',
				3: 'var(--shadow-3)',
				cinema: 'var(--shadow-1)',
				'cinema-lg': 'var(--shadow-2)',
				glow: 'var(--glow-sm)',
				'glow-md': 'var(--glow-md)',
				'glow-lg': 'var(--glow-lg)',
			},
			backgroundImage: {
				'gradient-brand': 'var(--gradient-brand)',
				'gradient-brand-soft': 'var(--gradient-brand-soft)',
			},
			transitionDuration: {
				fast: 'var(--dur-fast)',
				base: 'var(--dur-base)',
				slow: 'var(--dur-slow)',
			},
			keyframes: {
				'accordion-down': {
					from: {
						height: '0'
					},
					to: {
						height: 'var(--radix-accordion-content-height)'
					}
				},
				'accordion-up': {
					from: {
						height: 'var(--radix-accordion-content-height)'
					},
					to: {
						height: '0'
					}
				},
				'fade-in': {
					'0%': {
						opacity: '0',
						transform: 'translateY(8px)'
					},
					'100%': {
						opacity: '1',
						transform: 'translateY(0)'
					}
				},
				'fade-in-scale': {
					'0%': {
						opacity: '0',
						transform: 'scale(0.95)'
					},
					'100%': {
						opacity: '1',
						transform: 'scale(1)'
					}
				},
				'slide-in': {
					'0%': {
						transform: 'translateX(-100%)'
					},
					'100%': {
						transform: 'translateX(0)'
					}
				},
				'shimmer': {
					'0%': {
						backgroundPosition: '-200% 0'
					},
					'100%': {
						backgroundPosition: '200% 0'
					}
				}
			},
			animation: {
				'accordion-down': 'accordion-down 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
				'accordion-up': 'accordion-up 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
				'fade-in': 'fade-in 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
				'fade-in-scale': 'fade-in-scale 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
				'slide-in': 'slide-in 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
				'shimmer': 'shimmer 1.5s infinite'
			},
			transitionTimingFunction: {
				'smooth': 'cubic-bezier(0.4, 0, 0.2, 1)',
				'bounce-in': 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
				spring: 'var(--ease-spring)',
				'out-soft': 'var(--ease-out)',
			},
			// Enter/exit animations (tailwindcss-animate) default to the menu budget:
			// 150 ms, ease-out (UI-RULES §12).
			animationDuration: { DEFAULT: 'var(--dur-base)' },
			animationTimingFunction: { DEFAULT: 'var(--ease-out)' },
			// text-xs never computes under 12 px, even at his "Small" Text size (root 14 px).
			fontSize: { xs: ['max(0.75rem, 12px)', { lineHeight: '1rem' }] },
		}
	},
	// A static import: `import("…")` handed Tailwind a Promise, so the plugin never
	// loaded and every animate-in / animate-out class did nothing.
	plugins: [
		animate,
		// touch: any coarse pointer (phone, iPad). Touch targets grow to 44 px there.
		// Tailwind always emits sm:/md:/lg: after every other variant, so a plain media query lost
		// to them on an iPad (`md:h-12 touch:h-[44px]` gave 48, `sm:inline touch:hidden` showed).
		// `html &` adds one element to the selector, so touch: wins whatever the order.
		plugin(({ addVariant }) => { addVariant('touch', '@media (pointer: coarse) { html & }'); }),
	],
} satisfies Config;
