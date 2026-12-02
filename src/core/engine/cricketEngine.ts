import type { Team } from '../models/types';
import { teamStrength, isUnproven } from '../models/types';
import { getKValue } from '../storage/settings';

/**
 * Cricket match simulation: two innings of `OVERS` overs each, `BALLS_PER_OVER`
 * balls per over. Each ball produces runs, a wicket, or a dot. Team A bats
 * first; Team B chases.
 */

export const OVERS = 20;
export const BALLS_PER_OVER = 6;
const BALLS_PER_INNING = OVERS * BALLS_PER_OVER;

export interface CricketInnings {
  runs: number;
  wickets: number;
  balls: number;
}

export interface CricketResult {
  winner: Team;
  loser: Team;
  /** Runs scored by team A (batting first). */
  scoreA: number;
  /** Runs scored by team B (chasing). */
  scoreB: number;
  wicketsA: number;
  wicketsB: number;
  ballsA: number;
  ballsB: number;
  inningsA: CricketInnings;
  inningsB: CricketInnings;
}

/** Win probability per ball via the same logistic curve used by battle sims. */
function perBallWinProbability(strengthA: number, strengthB: number, unprovenBoost: number): number {
  const K = getKValue();
  const base = 1 / (1 + Math.exp(-K * (strengthA - strengthB)));
  return base * (1 - unprovenBoost) + 0.5 * unprovenBoost;
}

/** Map a strength win-probability into per-ball outcomes. Wicket chance is
 *  fixed; the remaining probability mass splits between runs and dot balls,
 *  with the stronger batting side finding boundaries more often. */
function ballOutcome(pWin: number): { runs: number; wicket: boolean } {
  const WICKET_CHANCE = 0.05; // ~2 wickets per 20-over innings on average
  if (Math.random() < WICKET_CHANCE) return { runs: 0, wicket: true };

  const roll = Math.random();
  if (roll < pWin * 0.18) return { runs: 6, wicket: false };
  if (roll < pWin * 0.18 + 0.14) return { runs: 4, wicket: false };
  if (roll < pWin * 0.18 + 0.14 + 0.26) return { runs: 1 + Math.floor(Math.random() * 3), wicket: false };
  return { runs: 0, wicket: false };
}

function simulateInnings(pWin: number, chaseTarget: number | null): CricketInnings {
  let runs = 0;
  let wickets = 0;
  let balls = 0;

  for (let i = 0; i < BALLS_PER_INNING; i++) {
    if (wickets >= 10) break;
    if (chaseTarget !== null && runs >= chaseTarget) break;
    const outcome = ballOutcome(pWin);
    balls++;
    runs += outcome.runs;
    if (outcome.wicket) wickets++;
  }

  return { runs, wickets, balls };
}

export function simulateCricketMatch(teamA: Team, teamB: Team): CricketResult {
  const strengthA = teamStrength(teamA);
  const strengthB = teamStrength(teamB);
  const unprovenBoost = isUnproven(teamA) || isUnproven(teamB) ? 0.25 : 0;
  const pA = perBallWinProbability(strengthA, strengthB, unprovenBoost);
  const pB = 1 - pA;

  const innA = simulateInnings(pA, null);
  const chaseTarget = innA.runs + 1;
  const innB = simulateInnings(pB, chaseTarget);

  const aWins = innB.runs < chaseTarget;
  const winner = aWins ? teamA : teamB;
  const loser = aWins ? teamB : teamA;

  return {
    winner,
    loser,
    scoreA: innA.runs,
    scoreB: innB.runs,
    wicketsA: innA.wickets,
    wicketsB: innB.wickets,
    ballsA: innA.balls,
    ballsB: innB.balls,
    inningsA: innA,
    inningsB: innB,
  };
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
}

function formatOvers(balls: number): string {
  return `${Math.floor(balls / BALLS_PER_OVER)}.${balls % BALLS_PER_OVER}`;
}

/**
 * Simulate ball-by-ball, returning an intermediate state at the end of every
 * over (plus innings break and final result) so the UI can play it back live.
 */
export function simulateCricketSteps(teamA: Team, teamB: Team): CricketStep[] {
  const strengthA = teamStrength(teamA);
  const strengthB = teamStrength(teamB);
  const unprovenBoost = isUnproven(teamA) || isUnproven(teamB) ? 0.25 : 0;
  const pA = perBallWinProbability(strengthA, strengthB, unprovenBoost);
  const pB = 1 - pA;

  const steps: CricketStep[] = [];
  const innA = { runs: 0, wickets: 0, balls: 0 };
  const innB = { runs: 0, wickets: 0, balls: 0 };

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
    });
  };

  // Innings 1: team A bats.
  while (innA.balls < BALLS_PER_INNING && innA.wickets < 10) {
    const outcome = ballOutcome(pA);
    innA.balls++;
    innA.runs += outcome.runs;
    if (outcome.wicket) innA.wickets++;
    if (innA.balls % BALLS_PER_OVER === 0) {
      pushStep(`Over ${formatOvers(innA.balls)} — ${teamA.name} ${innA.runs}/${innA.wickets}`, false);
    }
  }
  pushStep(`Innings break — ${teamA.name} finished on ${innA.runs}/${innA.wickets}`, false);

  // Innings 2: team B chases.
  const chaseTarget = innA.runs + 1;
  while (innB.balls < BALLS_PER_INNING && innB.wickets < 10 && innB.runs < chaseTarget) {
    const outcome = ballOutcome(pB);
    innB.balls++;
    innB.runs += outcome.runs;
    if (outcome.wicket) innB.wickets++;
    if (innB.balls % BALLS_PER_OVER === 0 || innB.runs >= chaseTarget) {
      pushStep(
        `Over ${formatOvers(innB.balls)} — ${teamB.name} ${innB.runs}/${innB.wickets}, need ${chaseTarget - innB.runs}`,
        false,
      );
    }
  }

  const aWins = innB.runs < chaseTarget;
  const winner = aWins ? teamA : teamB;
  const loser = aWins ? teamB : teamA;
  const margin = aWins
    ? chaseTarget - 1 - innB.runs
    : 10 - innB.wickets;
  const summary = aWins
    ? `${winner.name} wins by ${margin} run${margin === 1 ? '' : 's'}`
    : `${winner.name} wins by ${margin} wicket${margin === 1 ? '' : 's'}`;
  pushStep(summary, true, winner, loser);

  return steps;
}
