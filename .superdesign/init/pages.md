# Pages

The booking screens are not built. The only rendered page is the placeholder home.

## / (Home)
Entry: `apps/web/src/app/page.tsx`
Dependencies:
- `apps/web/src/app/layout.tsx`
  - `packages/ui/src/styles/globals.css`
  - `packages/ui/src/components/sonner.tsx`

The page itself imports nothing. It is a centered heading.

## /bookings (planned)
Entry: not created
Will reuse:
- `apps/web/src/app/layout.tsx`
- `packages/ui/src/components/button.tsx`
- `packages/ui/src/components/input.tsx`
- `packages/ui/src/components/label.tsx`
- `packages/ui/src/components/card.tsx`
- `packages/ui/src/components/select.tsx`
