import {
  createContext,
  useContext,
  useState,
  useRef,
  useCallback,
  useEffect,
  type ReactNode,
} from 'react';
import type { Match, Tournament, Team, CricketDetail } from '../core/models/types';
import {
  simulateMatchBattles,
  type AnySimStep,
} from '../core/engine/simulationEngine';
import { simulateCricketSteps } from '../core/engine/cricketEngine';
import { loadSettings, SIM_DURATIONS, getScoringSystem, type ScoringSystemId } from '../core/storage/settings';

/** Pre-computed final result for a single match, used by applySync
 *  so the persisted score is exactly what was shown during the animation. */
export interface MatchResult {
  matchId: string;
  scoreA: number;
  scoreB: number;
  winner: Team;
  loser: Team;
  /** Cricket specifics; absent for battle-scored matches. */
  detail?: CricketDetail;
}

export type SimStep = AnySimStep;

export interface MatchSimulationState {
  status: 'live' | 'done';
  scoreA: number;
  scoreB: number;
  steps: SimStep[];
  stepIndex: number;
  /** True when this simulation uses cricket scoring. */
  cricket: boolean;
}

/** Per-batch bookkeeping: which callbacks to run when this batch finishes. */
interface RunningBatch {
  applySync: (results: MatchResult[]) => Tournament | null;
  onComplete?: (tournament: Tournament | null) => void;
  matchIds: Set<string>;
}

export interface SimulationContextValue {
  /** Map of matchId → simulation state. Entries with status 'done' persist
   *  after completion so the UI can show final scores; they are pruned only
   *  when many newer simulations have run since. */
  liveStates: Map<string, MatchSimulationState>;
  /** Set of all match IDs currently being simulated (live only). */
  simulatingMatchIds: Set<string>;
  /** Whether any simulation is currently running. */
  isSimulating: boolean;
  /** Start simulating a set of matches as an independent batch. Multiple
   *  batches can run in parallel without interfering with each other —
   *  each batch persists and completes as soon as all of ITS matches finish.
   *  The applySync callback is called with the pre-computed results so the
   *  persisted scores exactly match what was animated. */
  startSimulation: (
    matches: Match[],
    flagId: string,
    applySync: (results: MatchResult[]) => Tournament | null,
    onComplete?: (tournament: Tournament | null) => void,
  ) => void;
  /** Cancel all running simulations. */
  cancelSimulation: () => void;
  /** Get the live score for a single match (a, b) or null if not simulating. */
  getLiveScore: (matchId: string) => { a: number; b: number } | null;
  /** Check if a specific match is currently being simulated. */
  isMatchSimulating: (matchId: string) => boolean;
  /** Get the full simulation state for a match (for the popup). */
  getMatchState: (matchId: string) => MatchSimulationState | null;
}

const SimulationContext = createContext<SimulationContextValue | null>(null);

export function useSimulation(): SimulationContextValue {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error('useSimulation must be used within SimulationProvider');
  return ctx;
}

function buildSteps(teamA: Team, teamB: Team, system: ScoringSystemId): SimStep[] {
  return system === 'cricket'
    ? simulateCricketSteps(teamA, teamB)
    : simulateMatchBattles(teamA, teamB);
}

function stepDetail(step: SimStep): CricketDetail | undefined {
  return 'detail' in step ? step.detail : undefined;
}

function stepScores(step: SimStep): { scoreA: number; scoreB: number } {
  return { scoreA: step.scoreA, scoreB: step.scoreB };
}

/** Battles end the moment a side reaches 4 wins; cricket steps carry a
 *  final flag on the result step. */
function stepIsFinal(state: MatchSimulationState, step: SimStep): boolean {
  if ('final' in step) return step.final;
  return state.scoreA >= 4 || state.scoreB >= 4;
}

/** How many finished (done) states to keep around for display after their
 *  batch completes. Older ones are pruned so the map cannot grow forever. */
const DONE_STATES_TO_KEEP = 20;

export function SimulationProvider({ children }: { children: ReactNode }) {
  const [liveStates, setLiveStates] = useState<Map<string, MatchSimulationState>>(new Map());
  const [simulatingMatchIds, setSimulatingMatchIds] = useState<Set<string>>(new Set());
  const timeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const cancelledRef = useRef(false);
  // Mutable refs so tick callbacks can access the latest without
  // re-creating timers.
  const statesRef = useRef<Map<string, MatchSimulationState>>(new Map());
  const batchesRef = useRef<Map<string, RunningBatch>>(new Map());

  const isSimulating = simulatingMatchIds.size > 0;

  const getDurationMs = useCallback((): number => {
    const dur = loadSettings().simDuration;
    return SIM_DURATIONS.find((d) => d.id === dur)?.ms ?? 0;
  }, []);

  const syncToState = useCallback(() => {
    setLiveStates(new Map(statesRef.current));
    const live = new Set<string>();
    for (const [id, s] of statesRef.current) {
      if (s.status === 'live') live.add(id);
    }
    setSimulatingMatchIds(live);
  }, []);

  const clearAll = useCallback(() => {
    statesRef.current = new Map();
    batchesRef.current = new Map();
    setLiveStates(new Map());
    setSimulatingMatchIds(new Set());
  }, []);

  const cancelSimulation = useCallback(() => {
    cancelledRef.current = true;
    for (const [, handle] of timeoutsRef.current) clearTimeout(handle);
    timeoutsRef.current = new Map();
    clearAll();
  }, [clearAll]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      for (const [, handle] of timeoutsRef.current) clearTimeout(handle);
    };
  }, []);

  function buildBatchResults(batchIds: Set<string>): MatchResult[] {
    const results: MatchResult[] = [];
    for (const id of batchIds) {
      const state = statesRef.current.get(id);
      if (!state || state.steps.length === 0) continue;
      const final = state.steps[state.steps.length - 1];
      if (!final.winner || !final.loser) continue;
      results.push({
        matchId: id,
        ...stepScores(final),
        winner: final.winner,
        loser: final.loser,
        detail: stepDetail(final),
      });
    }
    return results;
  }

  const startSimulation = useCallback<SimulationContextValue['startSimulation']>(
    (matches, _flagId, applySync, onComplete) => {
      const playable = matches.filter(
        (m) => m.status === 'pending' && m.teamA && m.teamB && !m.isBye,
      );
      if (playable.length === 0) {
        const t = applySync([]);
        onComplete?.(t);
        return;
      }

      const durationMs = getDurationMs();
      const scoringSystem = getScoringSystem();
      cancelledRef.current = false;

      // Register the new batch. Crucially, this does NOT touch any state for
      // matches outside this batch, so other in-flight batches keep running.
      const batchIds = new Set<string>();
      for (const m of playable) {
        batchIds.add(m.id);
        const steps = buildSteps(m.teamA!, m.teamB!, scoringSystem);
        statesRef.current.set(m.id, {
          status: 'live',
          scoreA: 0,
          scoreB: 0,
          steps,
          stepIndex: -1,
          cricket: scoringSystem === 'cricket',
        });
      }
      const batch: RunningBatch = { applySync, onComplete: onComplete ?? undefined, matchIds: batchIds };
      for (const id of batchIds) batchesRef.current.set(id, batch);
      syncToState();

      const finishBatch = (batch: RunningBatch) => {
        for (const id of batch.matchIds) {
          const state = statesRef.current.get(id);
          if (state) state.status = 'done';
          batchesRef.current.delete(id);
        }
        syncToState();
        const results = buildBatchResults(batch.matchIds);
        const updated = batch.applySync(results);
        batch.onComplete?.(updated);
        // Keep the done states so the UI can display final scores; just
        // prune old ones beyond the display window.
        pruneDoneStates();
        syncToState();
      };

      // Instant mode: jump straight to the final step for every new match.
      if (durationMs === 0) {
        for (const id of batchIds) {
          const state = statesRef.current.get(id);
          if (!state) continue;
          state.stepIndex = state.steps.length - 1;
          const final = state.steps[state.stepIndex];
          Object.assign(state, stepScores(final));
          state.status = 'done';
        }
        finishBatch(batch);
        return;
      }

      const MIN_TICK_MS = 4000;
      const MAX_TICK_MS = 10000;
      const randomTick = () =>
        MIN_TICK_MS + Math.random() * (MAX_TICK_MS - MIN_TICK_MS);

      const tickMatch = (matchId: string) => {
        if (cancelledRef.current) {
          timeoutsRef.current.delete(matchId);
          return;
        }

        const state = statesRef.current.get(matchId);
        const batch = batchesRef.current.get(matchId);
        if (!state || !batch) {
          timeoutsRef.current.delete(matchId);
          return;
        }

        // Advance exactly one step (one battle or one over).
        if (state.stepIndex < state.steps.length - 1) {
          state.stepIndex++;
          const step = state.steps[state.stepIndex];
          Object.assign(state, stepScores(step));

          if (stepIsFinal(state, step)) {
            state.stepIndex = state.steps.length - 1;
            const final = state.steps[state.stepIndex];
            Object.assign(state, stepScores(final));
          }
        }

        syncToState();

        if (state.stepIndex >= state.steps.length - 1) {
          // This match is finished — no more timers for it.
          timeoutsRef.current.delete(matchId);
          // Complete this batch once all of ITS matches are done. Other
          // batches (and their timers) are unaffected.
          const allDone = [...batch.matchIds].every((id) => {
            const s = statesRef.current.get(id);
            return s && s.stepIndex >= s.steps.length - 1;
          });
          if (allDone) finishBatch(batch);
        } else {
          timeoutsRef.current.set(
            matchId,
            setTimeout(() => tickMatch(matchId), randomTick()),
          );
        }
      };

      // Start an independent timer for each new match.
      for (const id of batchIds) {
        timeoutsRef.current.set(
          id,
          setTimeout(() => tickMatch(id), randomTick()),
        );
      }
    },
    [getDurationMs, syncToState, clearAll],
  );

  function pruneDoneStates() {
    const doneIds: string[] = [];
    for (const [id, s] of statesRef.current) {
      if (s.status === 'done') doneIds.push(id);
    }
    const toPrune = doneIds
      .slice(0, Math.max(0, doneIds.length - DONE_STATES_TO_KEEP));
    for (const id of toPrune) statesRef.current.delete(id);
  }

  const getLiveScore = useCallback(
    (matchId: string): { a: number; b: number } | null => {
      const s = statesRef.current.get(matchId);
      if (!s) return null;
      return { a: s.scoreA, b: s.scoreB };
    },
    [],
  );

  const isMatchSimulating = useCallback(
    (matchId: string): boolean => {
      const s = statesRef.current.get(matchId);
      return !!s && s.status === 'live';
    },
    [],
  );

  const getMatchState = useCallback(
    (matchId: string): MatchSimulationState | null =>
      statesRef.current.get(matchId) ?? null,
    [],
  );

  return (
    <SimulationContext.Provider
      value={{
        liveStates,
        simulatingMatchIds,
        isSimulating,
        startSimulation,
        cancelSimulation,
        getLiveScore,
        isMatchSimulating,
        getMatchState,
      }}
    >
      {children}
    </SimulationContext.Provider>
  );
}
