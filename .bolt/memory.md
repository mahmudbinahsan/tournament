# Project memory

## Product intent & audience

- Tournament simulation web app where users set up tournaments, simulate matches, and view live results and final scores.
- Supports concurrent match simulations (starting new matches/rounds/groups while others run without cancelling them).
- Audience likely general users interested in tournament/sports simulation; no authentication or multiplayer inferred.

## Brand personality & voice

- Beautiful, production-worthy, non-cookie-cutter designs per user's global preference.
- UI communicates sports/tournament context clearly; live play feels dynamic and animated.

## Visual design & UX direction

- React + Vite + JSX + Tailwind CSS + Lucide React icons; no extra UI/icon packages.
- Component patterns: screen components (e.g., TournamentScreen), reusable modal components, match cards, settings sections, live score popups.
- Live match popup shows real-time score and winner banner; match cards show scores (battle-style or cricket runs/wickets format).
- Settings screen organized into sections (e.g., "Simulation" with "Scoring System" selector).
- Match results persist after completion; live animations play during simulation.
- Responsive behavior inferred standard; accessibility not explicitly constrained yet.

## Decisions, constraints & rationale

- Each match simulation runs as its own independent batch with its own timer; results saved independently when each batch finishes — prevents new simulations from cancelling in-progress ones.
- Live popup reads latest saved match result rather than a stale snapshot; live score memory is not wiped on save — prevents blank final score.
- Two scoring systems coexist:
  - **Classic Battles** — best-of-7 format, default, untouched by cricket additions.
  - **Cricket** — two innings of 20 overs each, ball-by-ball simulation with runs, wickets, second-innings chase; displayed over-by-over.
- Scoring system selection applies to new simulations only; past results retain original scoring.
- TypeScript strictness enforced; unused props/props removed from interfaces and call sites; production build must pass before marking work complete.
- No reliance on `.bolt/prompt` content restated here; those are authoritative global rules.

## Open questions & assumptions

- Live animation behavior in browser not verified for concurrent simulations — needs manual testing.
- No inferred state-management library; likely React hooks/local state + timers. Confirm if scaling needs a global store.
- No persistence layer details known (localStorage vs. backend); results "saved" but destination unspecified.
- No routing details confirmed beyond screen names (TournamentScreen, Settings).
- Accessibility requirements and exact color/typography system not yet specified by user.