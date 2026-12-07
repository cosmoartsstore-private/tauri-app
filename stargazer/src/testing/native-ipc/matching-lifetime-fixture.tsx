import React, { useLayoutEffect, useState } from 'react';
import { useAppContext } from '@/stores/useAppContext';
import { MatchingPage as ActualMatchingPage } from '../../features/matching/components/MatchingPage';
import { assert } from './browser-dom';

interface MatchingState { event: string | null; session: string | null; lotteryCurrent: boolean; winners: string[]; result: boolean; tables: boolean; summary: boolean; locked: boolean; saved: boolean; error: string | null }
let visibilityController: React.Dispatch<React.SetStateAction<boolean>> | null = null;
let committedState: MatchingState | null = null;

/** 本体Providerを保持し、検証で指示した時だけ本体MatchingPageをReactの親から解除する。 */
export function MatchingPage(props: React.ComponentProps<typeof ActualMatchingPage>) {
  const [mounted, setMounted] = useState(true); const context = useAppContext();
  useLayoutEffect(() => {
    visibilityController = setMounted;
    return () => { if (visibilityController === setMounted) visibilityController = null; };
  }, []);
  useLayoutEffect(() => {
    const state = context.matchingResultState;
    committedState = { event: context.currentEventName, session: context.currentSessionTimestamp, lotteryCurrent: context.isLotteryResultCurrent,
      winners: context.currentWinners.map(winner => winner.x_id).sort(), result: state.result !== null, tables: state.tableSlots !== undefined,
      summary: state.scoreSummary !== null, locked: state.isLocked, saved: state.isSaved, error: state.error };
  });
  return mounted ? React.createElement(ActualMatchingPage, props) : null;
}
export function setMatchingPageMounted(mounted: boolean) { assert(visibilityController, '本体MatchingPageの検証用親がありません。'); visibilityController(mounted); }
export function matchingProviderState() { assert(committedState, '本体Providerのcommit済み観測がありません。'); return structuredClone(committedState); }
