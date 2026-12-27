# Use `@m3e/web` for Material 3 Expressive components

Decided 2026-12-27. Use existing components instead of hand-building them. `@m3e/web` (MIT) covers the Expressive set, themes from a seed colour with light/dark, and works from vanilla JS. Vendor a pinned `all.min.js` (about 374 KB gzipped): no build step, works offline. This replaces the hand-built CSS components proposed in `documentation/06-material3-ui-rework-proposal.md`.

Risks: single maintainer, fast release churn; accessibility and on-device behaviour not yet verified.

## Fallback

If `@m3e/web` fails, drop Expressive and use Google's `@material/web` (Apache-2.0). It is in maintenance mode, its Expressive parts are experimental, and it needs a bundler or CDN.

## Rejected

- Beer CSS: small, but several Expressive components would be hand-built.
- mdui: not Expressive yet.
- MUI: no Material 3.
- m3-svelte and other framework ports: need a framework rewrite, young or small.
