# Lot 12B — Éclipse Focus (openings pilot)

## Base / branch

- Base SHA: `fd0f0fb` (`major-update/0.0.8` Lot 11)
- Branch: `cursor/lot12b-eclipse-focus-openings-c3c4`
- Scope: graphic / ergonomic only — no migrations, APK, EAS, versionCode, prod Supabase, Lot 12C

## Mechanism

- `constants/eclipseFocusTokens.ts` — charte palette + typography/radius
- `contexts/EclipseFocusTheme.tsx` — provider
- `hooks/useColors.ts` — returns Éclipse palette only under the provider
- `app/openings/_layout.tsx` — wraps the openings stack (contentStyle + root fill `#10141D`)
- Global `DesignTokens` / home / other modes unchanged (`#0B1728` / `#F5A623`)

## Screens treated

| Area | Status |
|---|---|
| Hub (01) — summary + amber training + 2-col grid | Done |
| Training (02) — programme card, row counters, compact schedule | Done |
| Review / learn / manage / folder / empty / guest | Soft restyle + tokens |
| Stats / line / attempt / distribution / calendar | Palette + Focus B surfaces |
| Tree knowledge / attempt colors | Shared visualTokens → Éclipse |
| Community / play / study / continue | Theme via provider; chrome inherits useColors |
| Modals / empty (18) | Empty/guest use scoped colors |

## Adaptations vs mockups

- Hub summary uses **folder/file counts** (cheap snapshot), not mastery % / due lines (would require heavy calc on hub).
- Training CTAs keep real filters/mode chips; programme counters are rows inside one card.
- Long lists stay hairline rows; cards reserved for menus/programme/essential groups.
- Illustrative mockup copy/numbers not shipped; i18n FR/EN keys preserved / extended.

## Verification run

- `eclipseFocusThemeLot12b.test.ts` — isolation + hub/training contracts
- `openingsHubLoadPerf.test.ts` — immediate shell
- i18n coverage, knowledge/tree palette assertions updated to Éclipse
- `tsc --noEmit` clean for mobile package after AppColors widening

## Not done / next

- Pixel Preview APK (await Florian validation of captures)
- Full device FR/EN screenshots at 320/360/412 (web verification captures attached when available)
- Lot 12C global theme
