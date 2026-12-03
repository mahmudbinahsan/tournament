# Project memory

## Product intent & audience

- Tournament simulation web app where users set up tournaments, simulate matches, and view live results and final scores.
- Supports concurrent match simulations (new matches/rounds/groups run without cancelling in-progress ones).
- Audience likely general users interested in tournament/sports simulation; no authentication or multiplayer inferred.

## Brand personality & voice

- Beautiful, production-worthy, non-cookie-cutter designs.
- UI communicates sports/tournament context clearly; live play feels dynamic and animated.

## Visual design & UX direction

- React + Vite + JSX + Tailwind CSS + Lucide React icons; no extra UI/icon packages.
- Component patterns: screen components (e.g., TournamentScreen), reusable modals, match cards, settings sections, live score popups.
- Live popup shows real-time score and winner banner; match cards show scores (battle-style or cricket runs/wickets + overs, e.g. "15.4 ov") live during and after simulation.
- Settings screen organized into sections (e.g., "Simulation" → "Scoring System" selector).

## Decisions, constraints & rationale

- Each match simulation runs as its own batch with its own timer; results saved independently — new simulations never cancel in-progress ones.
- Live popup reads latest saved match result; live score memory not wiped on save — prevents blank final score.
- Two scoring systems:
  - **Classic Battles** — best-of-7, default, untouched by cricket additions.
  - **Cricket** — two innings of 20 overs, ball-by-ball T20-style engine: powerplay (more boundaries, riskier), middle overs (settled), death overs (boundary/wicket surge), chase pressure scaling with required run rate, team strength mildly boosts run rate while allowing upsets; over-by-over display.
- Scoring choice applies to new simulations only; past results retain original scoring.
- Cricket match `detail` (wickets lost, balls bowled per side) is persisted with batch results via the tournaments hook and preserved through the serialization layer, so overs display works both live and after completion.
- TypeScript strictness enforced; unused props removed; production build must pass before marking work complete (build currently passes; pre-existing MatchCard type errors fixed).
- No reliance on `.bolt/prompt` content restated here; those are authoritative global rules.

## Open questions & assumptions

- Live concurrent-simulation animation behavior not manually verified in browser.
- State management likely React hooks/local state + timers; confirm if a global store is needed.
- Persistence layer unspecified (localStorage vs. backend).
- Routing details unconfirmed beyond screen names (TournamentScreen, Settings).
- Accessibility requirements and exact color/typography system not yet specified.