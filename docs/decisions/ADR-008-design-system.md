# ADR-008: Design System Based on Design.md, with Light and Dark Themes

- **Status:** Accepted (dark palette values need product-owner sign-off before Phase 3)
- **Date:** 2026-12-08

## Context

The PRD described a green/mint palette; `Design (1).md` describes a minimal monochrome system (neutral canvas, white surfaces, black primary actions, semantic colours only). The product owner chose Design.md (plan.md D1) and asked for light and dark mode with an animated circular reveal (D10, plan.md §2.6). The client's logo is a full-colour badge (navy, gold, red). The product owner also requires the design skills on every UI task (plan.md §2.4).

## Decision

1. **Design.md is the visual authority.** Tokens are layered: primitives (`Palette`) → semantic (`AppColors`, `AppTypography` as `ThemeExtension`s) → components (`lib/core/widgets`). Widgets use semantic tokens only, never raw hex values.
2. **Accessibility adjustments.** Where Design.md values fail WCAG AA, darker or lighter variants are added rather than changing the palette's look: `*Text` colours for status text (4.5:1 on their soft backgrounds) and a stronger input border (3:1).
3. **Dark theme.** Built from the same token names with dark values. No new hues, gradients or accents. Primary actions invert (white button, black label). The card shadow is replaced by a surface-lightness step. Values are proposed in Phase 1 and signed off before Phase 3.
4. **Theme switching.** Light, Dark and System (default: System), stored on the device and applied before the first frame. A user-initiated switch is revealed by a circle growing from the bottom-left corner to the top-right corner (~600 ms). With the OS "reduce motion" setting on, it cross-fades instead. A System-driven change switches without animation.
5. **Logo.** The client's logo is used as an image only (app icon, splash, start screen). Its colours do not enter the UI palette, so it stays the one colourful element.
6. **Typography and icons.** The platform system font (SF Pro / Roboto); Lucide outline icons only.

## Implementation requirements

- Every component and screen is tested in both themes; the dev gallery has the theme toggle.
- Touch targets are at least 48dp; state is never shown by colour alone; layouts are checked at 200% text size.
- Motion follows Design.md tokens; press feedback scales to 0.96 and is skipped when reduce motion is on.

## Consequences

### Positive

- A consistent, calm UI where the logo and status colours stand out.
- Dark mode costs only a second token set, because no widget hard-codes colours.

### Negative

- Every new component must be checked twice (light and dark).
- The dark palette is derived, not designed by the original author, so it needs explicit sign-off.

## Alternatives considered

### PRD green/mint palette

Rejected by the product owner (D1).

### Material 3 dynamic colour

Rejected: it would tint the UI from the user's wallpaper, which breaks the monochrome brand.
