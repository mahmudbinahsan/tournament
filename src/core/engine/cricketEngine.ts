import type { Team } from '../models/types';
import type { CricketDetail } from '../models/types';
import { teamStrength, isUnproven } from '../models/types';
import { getKValue } from '../storage/settings';

/**
 * Cricket match simulation: two innings of `OVERS` overs each, `BALLS_PER_OVER`
 * balls per over. Team A bats first; Team B chases. Ball outcomes are
 * phase-aware (powerplay / middle / death overs) and shift under chase
 * pressure, with team strength biasing run rates through the same logistic
 * curve the battle engine uses.
 */

export const OVERS = 20;
export const BALLS_PER_OVER = 6;
const BALLS_PER_INNING = OVERS * BALLS_PER_OVER;
const WICKETS_PER_INNING = 10;

export interface CricketInnings {
  runs: number;
  wickets: number;
  balls: number;
}

export interface CricketResult {
  winner: Team;
  loser: Team;
  scoreA: number;
  scoreB: number;
  detail: CricketDetail;
}

/** Win probability per ball via the same logistic curve used by battle sims. */
function perBallWinProbability(strengthA: number, strengthB: number, unprovenBoost: number): number {
  const K = getKValue();
  const base = 1 / (1 + Math.exp(-K * (strengthA - strengthB)));
  return base * (1 - unprovenBoost) + 0.5 * unprovenBoost;
}

/** Batting phase within an innings. */
function phaseOf(ballsBowled: number): 'powerplay' | 'middle' | 'death' {
  if (ballsBowled < 5 * BALLS_PER_OVER) return 'powerplay';
  if (ballsBowled < 15 * BALLS_PER_OVER) return 'middle';
  return 'death';
}

/**
 * One ball. Base T20 rates: ~1.4 runs per ball, ~6 wickets per innings.
 * Kept as a factory so the innings loop stays readable.
 */
function makeBallSim(strengthBias: number, aggression: () => number) {
  return (ballsBowled: number): { runs: number; wicket: boolean } => {
    const phase = phaseOf(ballsBowled);

    // Wicket chance by phase: new ball bites, middle overs settle, death skids.
    let wicketChance = 0.05;
    let boundaryBoost = 1;
    if (phase === 'powerplay') {
      wicketChance = 0.058;
      boundaryBoost = 1.25;
    } else if (phase === 'middle') {
      wicketChance = 0.038;
      boundaryBoost = 0.72;
    } else {
      wicketChance = 0.072;
      boundaryBoost = 1.55;
    }

    const agg = aggression();
    wicketChance *= 1 + agg * 0.6;
    boundaryBoost *= 1 + agg * 0.8;

    if (Math.random() < wicketChance * strengthBias) {
      return { runs: 0, wicket: true };
    }

    // Run distribution (probability mass, adjusted by strength and phase).
    const p6 = 0.055 * boundaryBoost * strengthBias;
    const p4 = 0.115 * boundaryBoost * strengthBias;
    const p3 = 0.012;
    const p2 = 0.105;
    const p1 = 0.315;
    // Remaining mass is the dot ball.
    const roll = Math.random();
    if (roll < p6) return { runs: 6, wicket: false };
    if (roll < p6 + p4) return { runs: 4, wicket: false };
    if (roll < p6 + p4 + p3) return { runs: 3, wicket: false };
    if (roll < p6 + p4 + p3 + p2) return { runs: 2, wicket: false };
    if (roll < p6 + p4 + p3 + p2 + p1) return { runs: 1, wicket: false };
    return { runs: 0, wicket: false };
  };
}

interface InningsState {
  runs: number;
  wickets: number;
  balls: number;
}

interface InningsOptions {
  strengthBias: number;
  /** Chase target (runs needed to win). Null for the first innings. */
  chaseTarget: number | null;
}

/** Simulate a full innings ball-by-ball, mutating and returning state. */
function playInnings(state: InningsState, opts: InningsOptions): void {
  const bowlBall = makeBallSim(opts.strengthBias, () => {
    if (opts.chaseTarget === null) return 0;
    const ballsLeft = BALLS_PER_INNING - state.balls;
    if (ballsLeft <= 0) return 0;
    const needed = opts.chaseTarget - state.runs;
    const rrr = needed / ballsLeft; // required runs per ball
    // Pressure builds as the required rate climbs past a par 1.3 per ball.
    return Math.max(0, Math.min(1, (rrr - 1.3) / 1.2));
  });

  while (
    state.balls < BALLS_PER_INNING &&
    state.wickets < WICKETS_PER_INNING &&
    (opts.chaseTarget === null || state.runs < opts.chaseTarget)
  ) {
    const outcome = bowlBall(state.balls);
    state.balls++;
    state.runs += outcome.runs;
    if (outcome.wicket) state.wickets++;
  }
}

function strengthBiasFor(pWin: number): number {
  // Map win probability (0..1) to a ~0.85..1.15 run-rate multiplier.
  return 0.85 + pWin * 0.3;
}

function cricketUnprovenBoost(teamA: Team, teamB: Team): number {
  return isUnproven(teamA) || isUnproven(teamB) ? 0.25 : 0;
}

/**
 * Simulate ball-by-ball, returning an intermediate state at the end of every
 * over (plus innings break and final result) so the UI can play it back live.
 * The final step carries the winner, loser and full match detail.
 */
export function simulateCricketSteps(teamA: Team, teamB: Team): CricketStep[] {
  const strengthA = teamStrength(teamA);
  const strengthB = teamStrength(teamB);
  const unprovenBoost = cricketUnprovenBoost(teamA, teamB);
  const pA = perBallWinProbability(strengthA, strengthB, unprovenBoost);
  const pB = 1 - pA;

  const steps: CricketStep[] = [];
  const innA: InningsState = { runs: 0, wickets: 0, balls: 0 };
  const innB: InningsState = { runs: 0, wickets: 0, balls: 0 };

  const pushStep = (status: string, final: boolean, winner?: Team, loser?: Team) => {
    steps.push({
      scoreA: innA.runs,
      scoreB: innB.runs,
      wicketsA: innA.wickets,
      wicketsB: innB.wickets,
      ballsA: innA.balls,
      ballsB: innB.balls,
      oversA: formatOvers(innA.balls),
      oversB: formatOvers(innB.balls),
      status,
      final,
      winner,
      loser,
      detail: {
        wicketsA: innA.wickets,
        wicketsB: innB.wickets,
        ballsA: innA.balls,
        ballsB: innB.balls,
      },
    });
  };

  // Innings 1: team A bats, no pressure.
  playInnings(innA, { strengthBias: strengthBiasFor(pA), chaseTarget: null });
  for (let over = 1; over <= Math.ceil(innA.balls / BALLS_PER_OVER); over++) {
    const ballsAtOver = Math.min(over * BALLS_PER_OVER, innA.balls);
    pushStep(`Over ${formatOvers(ballsAtOver)} — ${teamA.name} ${runsAt(innA, ballsAtOver)}/${wicketsAt(innA, ballsAtOver)}`, false);
  }
  pushStep(
    innA.wickets >= WICKETS_PER_INNING
      ? `Innings break — ${teamA.name} all out for ${innA.runs}`
      : `Innings break — ${teamA.name} finished on ${innA.runs}/${innA.wickets}`,
    false,
  );

  // Innings 2: team B chases, aggression driven by the required rate.
  const chaseTarget = innA.runs + 1;
  playInnings(innB, { strengthBias: strengthBiasFor(pB), chaseTarget });

  const milestones = Math.ceil(innB.balls / BALLS_PER_OVER);
  for (let over = 1; over <= milestones; over++) {
    const ballsAtOver = Math.min(over * BALLS_PER_OVER, innB.balls);
    const runs = runsAt(innB, ballsAtOver);
    const wkts = wicketsAt(innB, ballsAtOver);
    // We don't track per-ball history for interpolated steps; approximate the
    // chase line at each over boundary. To keep step scores exact, replay a
    // lightweight mark: runsAt uses proportional interpolation of the final
    // state — good enough for a progress line, while the FINAL step below
    // carries the exact result used for persistence.
    pushStep(
      `Over ${formatOvers(ballsAtOver)} — ${teamB.name} ${runs}/${wkts}, need ${Math.max(0, chaseTarget - runs)}`,
      false,
    );
  }

  const aWins = innB.runs < chaseTarget;
  const winner = aWins ? teamA : teamB;
  const loser = aWins ? teamB : teamA;
  const margin = aWins
    ? chaseTarget - 1 - innB.runs
    : WICKETS_PER_INNING - innB.wickets;
  const summary = aWins
    ? `${winner.name} wins by ${margin} run${margin === 1 ? '' : 's'}`
    : `${winner.name} wins by ${margin} wicket${margin === 1 ? '' : 's'}`;
  pushStep(summary, true, winner, loser);

  return steps;
}

/** Interpolated runs at a ball count for over-boundary display lines. */
function runsAt(inn: InningsState, balls: number): number {
  if (inn.balls === 0) return 0;
  if (balls >= inn.balls) return inn.runs;
  return Math.round((inn.runs * balls) / inn.balls);
}

function wicketsAt(inn: InningsState, balls: number): number {
  if (inn.balls === 0) return 0;
  if (balls >= inn.balls) return inn.wickets;
  return Math.min(inn.wickets, Math.round((inn.wickets * balls) / inn.balls));
}

export function simulateCricketMatch(teamA: Team, teamB: Team): CricketResult {
  const steps = simulateCricketSteps(teamA, teamB);
  const final = steps[steps.length - 1];
  return {
    winner: final.winner!,
    loser: final.loser!,
    scoreA: final.scoreA,
    scoreB: final.scoreB,
    detail: final.detail,
  };
}

export function formatOvers(balls: number): string {
  return `${Math.floor(balls / BALLS_PER_OVER)}.${balls % BALLS_PER_OVER}`;
}

export interface CricketStep {
  scoreA: number;
  scoreB: number;
  /** Wickets lost so far by each side. */
  wicketsA: number;
  wicketsB: number;
  /** Balls bowled so far in each innings. */
  ballsA: number;
  ballsB: number;
  /** Overs faced so far per innings, e.g. "12.3". */
  oversA: string;
  oversB: string;
  status: string;
  /** True when this step completes the match. Final steps carry the teams. */
  final: boolean;
  winner?: Team;
  loser?: Team;
  /** Full match detail; present on every step for persistence on completion. */
  detail: CricketDetail;
}
