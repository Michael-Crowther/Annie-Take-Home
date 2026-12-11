# Theme tokens

Tailwind CSS 4. There is no `tailwind.config`. Tokens live in `packages/ui/src/styles/globals.css`. Fonts are loaded in `apps/web/src/app/layout.tsx` as Geist Sans and Geist Mono.

## Compact summary

### Color, light (`:root`)
- background: oklch(1 0 0) white
- foreground: oklch(0.145 0 0) near black
- card / popover: oklch(1 0 0)
- card-foreground / popover-foreground: oklch(0.145 0 0)
- primary: oklch(0.7 0.2 41.116) clay orange
- primary-foreground: oklch(0.985 0 0)
- secondary / muted / accent: oklch(0.97 0 0)
- secondary-foreground / accent-foreground: oklch(0.205 0 0)
- muted-foreground: oklch(0.556 0 0)
- destructive: oklch(0.577 0.245 27.325)
- border / input: oklch(0.922 0 0)
- ring: oklch(0.708 0 0)
- sidebar: oklch(0.985 0 0)
- sidebar-foreground: oklch(0.145 0 0)

### Color, dark (`.dark`, partial)
- background: oklch(0.145 0 0)
- foreground: oklch(0.985 0 0)
- card / popover: oklch(0.205 0 0)
- card-foreground / popover-foreground: oklch(0.985 0 0)
- primary: oklch(0.922 0 0)
- primary-foreground: oklch(0.205 0 0)

### Type
- sans: Geist Sans via `--font-geist-sans`
- mono: Geist Mono via `--font-geist-mono`
- No custom type scale. Tailwind defaults.

### Radius
- base `--radius`: 0.625rem
- sm: radius - 4px
- md: radius - 2px
- lg: radius
- xl: radius + 4px

### Shadow
- buttons and inputs: `shadow-xs`
- cards: `shadow-sm`
- select menu: `shadow-md`

### Breakpoints
- Tailwind defaults. Input text is `text-base` below `md` and `text-sm` from `md` up.

## Raw source

`packages/ui/src/styles/globals.css`

```css
@import 'tailwindcss';
@import 'tw-animate-css';

@source "../../../../packages/ui/src/**/*.{js,ts,jsx,tsx}";

@custom-variant dark (&:is(.dark *));

/* Design tokens */
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --font-sans: var(--font-geist-sans);
  --font-mono: var(--font-geist-mono);
  --color-sidebar-ring: var(--sidebar-ring);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar: var(--sidebar);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-ring: var(--ring);
  --color-input: var(--input);
  --color-border: var(--border);
  --color-destructive: var(--destructive);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);
}

/* Light theme */
:root {
  --radius: 0.625rem;
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0 0);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.145 0 0);
  --primary: oklch(0.7 0.2 41.116);
  --primary-foreground: oklch(0.985 0 0);
  --secondary: oklch(0.97 0 0);
  --secondary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.556 0 0);
  --accent: oklch(0.97 0 0);
  --accent-foreground: oklch(0.205 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --border: oklch(0.922 0 0);
  --input: oklch(0.922 0 0);
  --ring: oklch(0.708 0 0);
  --sidebar: oklch(0.985 0 0);
  --sidebar-foreground: oklch(0.145 0 0);
}

/* Dark theme */
.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
  --card: oklch(0.205 0 0);
  --card-foreground: oklch(0.985 0 0);
  --popover: oklch(0.205 0 0);
  --popover-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);
  --primary-foreground: oklch(0.205 0 0);
}
```
