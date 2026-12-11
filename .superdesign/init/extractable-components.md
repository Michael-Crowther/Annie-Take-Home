# Extractable components

No shared navigation, sidebar, header, or footer exists. The root layout is a bare document shell and is not worth extracting as a DraftComponent. Basic primitives stay inline in drafts.

## Button
- Source: `packages/ui/src/components/button.tsx`
- Category: basic
- Description: Clay primary button plus outline, ghost, and destructive variants.
- Extractable props: none for page generation
- Hardcoded: variant classes, radius, focus ring

## Input
- Source: `packages/ui/src/components/input.tsx`
- Category: basic
- Description: Single-line text field.
- Extractable props: none
- Hardcoded: border, height, radius

## Card
- Source: `packages/ui/src/components/card.tsx`
- Category: basic
- Description: Bordered surface with header, content, and footer slots.
- Extractable props: none
- Hardcoded: padding, radius, shadow
