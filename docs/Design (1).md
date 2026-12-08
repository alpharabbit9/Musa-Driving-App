# Design System --- Apple-Inspired Minimal UI

> **Purpose:** A reusable visual and interaction system for building
> clean, premium, mobile-first interfaces inspired by the two supplied
> references: a minimalist profile/settings screen and a high-contrast
> logistics dashboard.
>
> **Design direction:** Apple-inspired minimalism, not a reproduction of
> Apple's official Human Interface Guidelines. Values below are
> recommended starting tokens inferred from the references and should be
> validated against the product, platform, and accessibility
> requirements.

------------------------------------------------------------------------

## 1. Design Principles

### 1.1 Clarity before decoration

Every element should communicate its purpose quickly. Prefer familiar
patterns, concise labels, recognizable icons, and clear hierarchy.

### 1.2 Content is the interface

Give important information room to breathe. Avoid decorative elements
that compete with the user's task.

### 1.3 Calm, neutral surfaces

Use white, near-white, and neutral gray as the foundation. Reserve
strong contrast and color for primary actions, important information,
and meaningful status.

### 1.4 Consistency creates polish

Use shared spacing, typography, radii, icon sizes, and interaction
states. Repeated components should behave and look the same across the
product.

### 1.5 Progressive disclosure

Show the information needed for the current task. Place secondary
settings, metadata, and advanced controls in clearly separated sections
or deeper screens.

### 1.6 Functional minimalism

Do not remove useful information just to make a screen look empty. The
goal is an interface that feels simple while remaining complete and
practical.

------------------------------------------------------------------------

## 2. Visual Identity

  Attribute      Direction
  -------------- --------------------------------------------------------
  Design style   Apple-inspired, modern, minimal, premium
  Overall mood   Calm, confident, precise, approachable
  Layout         Spacious, structured, mobile-first
  Surfaces       White cards on a soft neutral background
  Contrast       Black primary actions and text; gray secondary content
  Shapes         Softly rounded cards, controls, and pills
  Iconography    Simple, consistent outline icons
  Decoration     Minimal; no unnecessary gradients or effects
  Motion         Subtle, purposeful, and quick

**Core rule:** The interface should feel light and quiet. Use contrast,
spacing, and alignment---not decoration---to establish hierarchy.

------------------------------------------------------------------------

## 3. Color System

The screenshots suggest a mostly monochromatic palette with limited
semantic accents. The following values are proposed tokens, not sampled
source values.

### 3.1 Neutral palette

  ---------------------------------------------------------------------------
  Token                       Hex                     Intended use
  --------------------------- ----------------------- -----------------------
  `color.canvas`              `#F5F5F7`               Main page background

  `color.surface`             `#FFFFFF`               Cards, sheets, menus

  `color.surface-secondary`   `#F2F2F4`               Secondary surfaces,
                                                      input backgrounds

  `color.surface-tertiary`    `#EAEAED`               Subtle grouped
                                                      backgrounds

  `color.text-primary`        `#171717`               Main text and headings

  `color.text-secondary`      `#6F6F73`               Supporting text and
                                                      metadata

  `color.text-tertiary`       `#96969B`               Placeholder and
                                                      low-emphasis text

  `color.separator`           `#E7E7EA`               Dividers and subtle
                                                      borders

  `color.border`              `#E5E5E8`               Outlines where needed

  `color.black`               `#000000`               High-emphasis actions
                                                      and panels

  `color.white`               `#FFFFFF`               Text on dark surfaces
  ---------------------------------------------------------------------------

### 3.2 Semantic colors

Use semantic colors sparingly and consistently. A semantic color must
always retain the same meaning.

  Token                Hex         Meaning
  -------------------- ----------- --------------------------------
  `color.success`      `#34A56A`   Completed, enabled, successful
  `color.success-bg`   `#EAF6EF`   Soft success surface
  `color.info`         `#3478D4`   Informational or in-progress
  `color.info-bg`      `#EAF1FC`   Soft information surface
  `color.warning`      `#C78A2C`   Attention required
  `color.warning-bg`   `#FBF3E5`   Soft warning surface
  `color.danger`       `#D65353`   Error, failed, destructive
  `color.danger-bg`    `#FCECEC`   Soft error surface

### 3.3 Color usage rules

-   Use `color.canvas` for the screen background and `color.surface` for
    grouped content.
-   Use primary black for the most important action on a screen.
-   Use secondary text for supporting details; never use low-contrast
    gray for essential information.
-   Use semantic colors only when they convey meaning.
-   Do not assign colors arbitrarily to different sections.
-   Avoid neon accents, multi-color gradients, and large saturated
    backgrounds.
-   Do not rely on color alone to communicate a state; pair it with text
    or an icon.

### 3.4 Suggested visual balance

As a starting point, keep the majority of the interface neutral. Strong
black surfaces and semantic colors should be limited to selected
actions, highlights, and states---not used as decoration.

------------------------------------------------------------------------

## 4. Typography

### 4.1 Font family

**Preferred platform-native approach** - iOS: SF Pro through the system
font stack. - Web: `-apple-system`, `BlinkMacSystemFont`, then a neutral
sans-serif fallback. - Cross-platform fallback: Inter or a similarly
legible sans-serif.

Do not bundle or imitate Apple's proprietary font assets without the
appropriate rights. Prefer the platform system font where available.

### 4.2 Type scale

  Token                      Size     Weight Typical use
  -------------------- ---------- ---------- -------------------------------
  `type.large-title`     30--34px   600--700 Rare, major page title
  `type.title`           22--28px        600 Main value or page heading
  `type.headline`        17--20px        600 Screen and section headings
  `type.body`            15--17px        400 Primary body content
  `type.callout`         14--16px   400--500 Supporting content
  `type.subheadline`     13--14px   400--500 Card and row descriptions
  `type.footnote`        11--12px        400 Metadata and timestamps
  `type.caption`         10--11px        400 Compact labels; use sparingly

### 4.3 Typography rules

-   Use sentence case for labels and headings.
-   Use weight to establish hierarchy before increasing size.
-   Keep body copy comfortable to read; do not shrink essential text to
    fit a card.
-   Use tabular numerals for balances, prices, IDs, and time values when
    alignment matters.
-   Use secondary text for metadata, not for primary instructions.
-   Avoid long all-caps labels.
-   Support dynamic type or user text scaling on native platforms.

------------------------------------------------------------------------

## 5. Spacing and Layout

Use a consistent 4px base spacing unit.

  Token          Value Usage
  ------------ ------- -----------------------------
  `space.1`        4px Tight icon/text gap
  `space.2`        8px Compact internal gap
  `space.3`       12px Dense row or card spacing
  `space.4`       16px Standard component padding
  `space.5`       20px Card padding and grouping
  `space.6`       24px Section separation
  `space.8`       32px Major content separation
  `space.10`      40px Large layout gap
  `space.12`      48px Screen-level breathing room

### 5.1 Screen layout

-   Use a consistent horizontal page inset, typically 16--20px on
    mobile.
-   Keep content aligned to a shared vertical grid.
-   Separate major content groups with 20--24px of space.
-   Prefer one clear column for settings and profile screens.
-   Use denser dashboard layouts only when the task requires them.
-   Respect safe areas, device insets, and the home indicator on mobile.
-   Avoid placing important actions too close to screen edges.

### 5.2 Responsive behavior

-   On narrow screens, stack content into a single column.
-   On wider screens, increase whitespace and constrain content width
    rather than stretching every card edge-to-edge.
-   Preserve hierarchy and reading order at every breakpoint.
-   Do not simply scale mobile UI up; adapt the layout to the available
    space.

------------------------------------------------------------------------

## 6. Shape, Radius, and Elevation

### 6.1 Radius tokens

  Token             Value Usage
  --------------- ------- ------------------------------------
  `radius.xs`         6px Small tags and compact elements
  `radius.sm`        10px Small controls
  `radius.md`        14px Inputs and buttons
  `radius.lg`        18px Standard cards
  `radius.xl`        22px Prominent cards and grouped panels
  `radius.2xl`       28px Large feature panels
  `radius.pill`     999px Pills, chips, circular controls

Use rounded corners consistently. Do not mix unrelated radius values on
components that belong to the same visual group.

### 6.2 Borders

-   Prefer a subtle separator or surface contrast over a heavy border.
-   Use a 1px border only when the component needs a clear boundary.
-   Use `color.separator` for list dividers.
-   Avoid outlining every card and every nested element.

### 6.3 Shadows

Use elevation only when it clarifies layering, such as a floating
navigation bar, popover, or modal.

Suggested subtle shadow:

``` css
box-shadow: 0 2px 12px rgba(0, 0, 0, 0.04);
```

Avoid heavy shadows, glowing edges, and stacked shadow effects. A card
should not look elevated if a simple surface contrast is enough.

------------------------------------------------------------------------

## 7. Component Specifications

### 7.1 Cards

**Appearance** - White surface on a soft neutral canvas. - 18--22px
corner radius for standard cards. - 16--20px internal padding. - Minimal
or no shadow. - Subtle border only when necessary.

**Behavior** - Entire card is clickable only when the whole card
represents one action. - If a card contains multiple actions, make each
action independently accessible. - Maintain consistent internal
alignment and spacing.

### 7.2 Buttons

  Variant       Appearance                          Use
  ------------- ----------------------------------- ---------------------
  Primary       Black background, white label       Main action
  Secondary     Light-gray background, dark label   Supporting action
  Tertiary      Transparent, dark label             Low-emphasis action
  Destructive   Semantic danger treatment           Destructive action

**Button rules** - Use a minimum interactive height of 44px on touch
interfaces. - Use 14--18px corner radius or a pill shape where
appropriate. - Keep labels short and action-oriented. - Use one dominant
primary action per content context. - Provide pressed, disabled,
loading, and focus states. - Do not use color alone to distinguish
destructive actions.

### 7.3 List rows

A standard settings or navigation row contains: 1. A leading icon, when
useful. 2. A concise label. 3. Optional supporting text or value. 4.
Optional trailing control or chevron. 5. A subtle separator between
related rows.

**Recommended dimensions** - Minimum touch height: 44px. - Typical row
height: 48--56px. - Horizontal padding: 16px. - Icon size: 18--21px. -
Label size: 14--16px.

Use grouped white containers for related settings. Do not put every row
in a separate floating card.

### 7.4 Inputs and search

-   Use a white or light-gray input surface.
-   Use a subtle border only when needed to distinguish the field.
-   Use 14--18px corner radius.
-   Place labels outside the field when clarity requires it.
-   Use clear placeholder text that describes expected input.
-   Provide visible focus, error, disabled, and filled states.
-   Keep search icons and clear controls aligned within the field.

### 7.5 Switches and toggles

-   Use a native switch on native platforms where possible.
-   Make the full control accessible and label it clearly.
-   Use a green or platform-appropriate success color for the enabled
    state.
-   Do not communicate the setting state through color alone.
-   Ensure the switch can be operated with assistive technology and
    keyboard input where applicable.

### 7.6 Badges and status pills

-   Use a light tinted background with a readable foreground.
-   Keep labels short: "In Transit", "Delivered", "Pending".
-   Use semantic colors consistently.
-   Use a dot or icon only when it adds clarity.
-   Do not use status pills as decoration.

### 7.7 Bottom navigation

-   Use a stable, simple navigation bar.
-   Keep the number of top-level destinations limited.
-   Use consistent outline icons.
-   Give the selected destination a clear active treatment.
-   Use labels when icon-only navigation may be ambiguous.
-   Respect the bottom safe area.
-   Avoid excessive floating effects; a subtle surface and shadow are
    sufficient.

### 7.8 Progress and timeline components

For delivery or multi-step workflows: - Use a clear line connecting
progress steps. - Distinguish completed, current, and upcoming steps. -
Pair each step with a text label. - Include timestamps as secondary
information. - Do not use color alone to indicate progress. - Keep the
timeline readable at small screen widths.

### 7.9 Profile header

-   Use a circular avatar with a consistent size.
-   Place the user's name in primary text.
-   Place email or secondary identity information below in secondary
    text.
-   Use a trailing chevron only if the profile row opens another screen.
-   Keep the row spacious and easy to tap.

### 7.10 Promotional or feature banner

-   Use a dark surface sparingly for a high-priority feature or
    subscription offer.
-   Keep the message concise.
-   Use one clear call to action.
-   Avoid excessive gradients, glow, or decorative illustration.
-   Ensure text contrast remains accessible.

------------------------------------------------------------------------

## 8. Iconography

### Recommended library

Use **Lucide** for web projects or native platform icons for iOS
applications. The supplied references use a restrained outline-icon
style.

### Icon rules

-   Default size: 18--22px.
-   Use consistent stroke weight, approximately 1.5--2px.
-   Prefer outline icons for inactive and secondary elements.
-   Use filled icons only for selected states when appropriate.
-   Keep icons optically aligned with their labels.
-   Do not mix multiple icon families on the same screen.
-   Pair unfamiliar icons with text labels.

Common icon concepts: - Back, search, settings, profile,
notifications. - Credit card, bank, privacy, help, feedback. - Package,
truck, location, timeline, phone, message. - Check, alert, info, close,
and chevron.

------------------------------------------------------------------------

## 9. Interaction and Motion

Motion should make the interface feel responsive without calling
attention to itself.

### 9.1 Motion principles

-   Keep transitions short and purposeful.
-   Use motion to communicate state changes, hierarchy, and navigation.
-   Avoid animation that delays a user's task.
-   Respect reduced-motion preferences.
-   Never use motion as the only way to communicate important
    information.

### 9.2 Suggested motion tokens

  Token                   Duration Use
  --------------------- ---------- -----------------------------------
  `motion.fast`              120ms Press and small state changes
  `motion.standard`          200ms Toggles, chips, and card feedback
  `motion.emphasized`        280ms Sheets and larger transitions

Suggested easing:

``` css
cubic-bezier(0.2, 0, 0, 1)
```

### 9.3 Interaction states

Every interactive component should define: - Default - Pressed /
active - Focus-visible - Disabled - Loading, where applicable - Success
or error feedback, where applicable

Use clear focus indicators for keyboard users. Do not remove browser or
platform focus behavior without providing an equivalent.

------------------------------------------------------------------------

## 10. Accessibility Requirements

Accessibility is part of the design system, not a final polish step.

-   Maintain readable contrast for text and controls.
-   Aim for WCAG 2.2 AA contrast: 4.5:1 for normal text and 3:1 for
    large text and relevant UI graphics.
-   Provide at least 44×44px touch targets where practical on mobile.
-   Support text resizing and dynamic type.
-   Provide accessible names for icon-only buttons.
-   Ensure controls work with keyboard and assistive technology.
-   Do not rely on color alone for status, selection, or errors.
-   Use clear error messages and associate them with their fields.
-   Respect reduced-motion preferences.
-   Keep reading and focus order logical.

------------------------------------------------------------------------

## 11. Screen Composition Patterns

These patterns are based on the supplied references. They are examples
of how to apply the system, not mandatory templates.

### 11.1 Profile and settings screen

Recommended hierarchy:

1.  Navigation header with back action, centered title, and optional
    search.
2.  Profile identity card.
3.  Optional premium or feature banner.
4.  First grouped settings card.
5.  Preferences and privacy group.
6.  Support and feedback group.
7.  Language or other secondary settings.

**Design intent:** Calm, organized, scannable. Use grouped white cards,
concise rows, subtle separators, and generous space between groups.

### 11.2 Logistics dashboard

Recommended hierarchy:

1.  Greeting and profile / notification controls.
2.  High-contrast balance or summary card.
3.  Main actions, such as create shipment and track shipment.
4.  Search and filter row.
5.  Current tracking card with status and route summary.
6.  Recent activity list.
7.  Bottom navigation.

**Design intent:** Make the most important operational information
visible immediately. Use black for the key summary/action area and
neutral cards for supporting details.

### 11.3 Tracking details screen

Recommended hierarchy:

1.  Back navigation and screen title.
2.  Tracking identifier and current status.
3.  Progress indicator.
4.  Primary tracking action, if relevant.
5.  Delivery details card.
6.  Contact / courier card.
7.  Chronological delivery timeline.

**Design intent:** Prioritize current status, destination details, and
the next useful action. Keep timestamps and metadata visually secondary.

------------------------------------------------------------------------

## 12. Do and Don't

### Do

-   Use a neutral canvas and white grouped surfaces.
-   Maintain consistent page insets and spacing.
-   Use typography to establish hierarchy.
-   Use black for the primary action.
-   Keep cards and controls softly rounded.
-   Use outline icons consistently.
-   Use semantic accent colors sparingly.
-   Make interactive states visible.
-   Preserve enough whitespace for comfortable scanning.
-   Design for accessibility and responsive behavior.

### Don't

-   Add gradients to every card.
-   Use neon colors or multiple competing accents.
-   Add heavy shadows to all surfaces.
-   Put every row inside its own card.
-   Use tiny text to fit more content.
-   Use icon-only actions without accessible labels.
-   Mix unrelated corner radii and icon styles.
-   Use color as the only status indicator.
-   Add animation that slows down common tasks.
-   Copy Apple's branding or present this as Apple's official design
    system.

------------------------------------------------------------------------

## 13. Implementation Tokens

The following CSS variables provide a practical starting point for a web
implementation.

``` css
:root {
  /* Color */
  --color-canvas: #F5F5F7;
  --color-surface: #FFFFFF;
  --color-surface-secondary: #F2F2F4;
  --color-surface-tertiary: #EAEAED;

  --color-text-primary: #171717;
  --color-text-secondary: #6F6F73;
  --color-text-tertiary: #96969B;

  --color-separator: #E7E7EA;
  --color-border: #E5E5E8;

  --color-primary: #000000;
  --color-on-primary: #FFFFFF;

  --color-success: #34A56A;
  --color-success-bg: #EAF6EF;
  --color-info: #3478D4;
  --color-info-bg: #EAF1FC;
  --color-warning: #C78A2C;
  --color-warning-bg: #FBF3E5;
  --color-danger: #D65353;
  --color-danger-bg: #FCECEC;

  /* Typography */
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;

  /* Spacing */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;
  --space-10: 40px;
  --space-12: 48px;

  /* Radius */
  --radius-xs: 6px;
  --radius-sm: 10px;
  --radius-md: 14px;
  --radius-lg: 18px;
  --radius-xl: 22px;
  --radius-2xl: 28px;
  --radius-pill: 999px;

  /* Elevation */
  --shadow-card: 0 2px 12px rgba(0, 0, 0, 0.04);

  /* Motion */
  --motion-fast: 120ms;
  --motion-standard: 200ms;
  --motion-emphasized: 280ms;
  --motion-easing: cubic-bezier(0.2, 0, 0, 1);
}

body {
  margin: 0;
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
}
```

------------------------------------------------------------------------

## 14. Design Review Checklist

Before considering a screen complete, verify:

### Visual consistency

-   [ ] The screen uses the shared neutral palette.
-   [ ] Typography follows the defined hierarchy.
-   [ ] Spacing and alignment are consistent.
-   [ ] Card and control radii follow the token system.
-   [ ] Icons come from one consistent icon family.
-   [ ] Shadows and borders are subtle and purposeful.

### Usability

-   [ ] The primary action is immediately identifiable.
-   [ ] Labels are concise and understandable.
-   [ ] Important information is visible without unnecessary navigation.
-   [ ] Interactive controls have clear states.
-   [ ] Touch targets are comfortably sized.
-   [ ] Empty, loading, error, and success states are considered.

### Accessibility

-   [ ] Text and control contrast is sufficient.
-   [ ] Icon-only controls have accessible names.
-   [ ] Status is not communicated by color alone.
-   [ ] Text can scale without breaking the layout.
-   [ ] Keyboard and assistive-technology use is supported where
    applicable.
-   [ ] Reduced-motion preferences are respected.

### Final quality

-   [ ] The screen feels calm rather than empty.
-   [ ] No decorative effect competes with the content.
-   [ ] The layout works on narrow and wide screens.
-   [ ] The implementation uses shared design tokens and reusable
    components.

------------------------------------------------------------------------

## 15. North Star

**Make the interface feel effortless.**

Use the simplicity and spacing of the profile reference as the
foundation. Use the logistics reference's strong black actions and clear
information hierarchy when the product needs a dashboard or operational
workflow.

The result should be a consistent, premium, Apple-inspired interface:
quiet by default, clear when it matters, and functional at every level.
