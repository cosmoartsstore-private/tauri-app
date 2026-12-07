import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CastBean, UserBean } from '@/types/entities';
import type { MatchingWorkerMessage, MatchingWorkerRequest } from './matching.worker';

// Workerのtransportだけを置き換え、登録された入口と実際のmatching処理を接続する。
const sent: MatchingWorkerMessage[] = [];
const endpoint = { onmessage: null as ((event: MessageEvent<MatchingWorkerRequest>) => void) | null, postMessage: vi.fn((message: MatchingWorkerMessage) => { sent.push(structuredClone(message)); }) };
function request(): MatchingWorkerRequest {
  const winner: UserBean = { id: 1, name: '応募者', x_id: 'owned_user', casts: ['Alpha', 'Beta'], cast_ids: [1, 2], preference_mode: 'ranked', raw_extra: [] };
  const casts: CastBean[] = [{ id: 1, name: 'Alpha', is_present: true }, { id: 2, name: 'Beta', is_present: true }, { id: 3, name: '欠席', is_present: false }];
  return { winners: [winner], casts, matchingTypeCode: 'M002', options: { rotationCount: 1, totalTables: 1 } };
}
function dispatch(value: MatchingWorkerRequest) { expect(endpoint.onmessage).toBeTypeOf('function'); endpoint.onmessage?.(new MessageEvent('message', { data: value })); }
function complete(index = 0) { const value = sent[index]; expect(value?.type).toBe('complete'); if (value?.type !== 'complete') throw new Error('完了messageがありません'); return value.result; }
beforeEach(async () => {
  vi.resetModules(); sent.length = 0; endpoint.onmessage = null; endpoint.postMessage.mockReset().mockImplementation((message) => { sent.push(structuredClone(message)); });
  vi.stubGlobal('self', endpoint); await import('./matching.worker');
});
afterEach(() => vi.unstubAllGlobals());

describe('matching Workerの要求と応答の契約', () => {
  it.each(['M001', 'M002'] as const)('%sは実際の割当を完了応答へ返し、structured clone後もMapと評価を保持する', (code) => {
    const input = request(); input.matchingTypeCode = code;
    // M001はランダム順のため、入口の検証では出席者を一人に限定する。
    if (code === 'M001') input.casts[1].is_present = false;
    dispatch(input); const result = complete();
    expect(endpoint.postMessage).toHaveBeenCalledTimes(1); expect(result.userMap).toBeInstanceOf(Map);
    expect(result.userMap.get('owned_user')?.[0]).toMatchObject({ cast: { id: 1 }, rank: 1, rotationIndex: 0, score: 90 });
    expect(result.scoreSummary).toMatchObject({ firstChoiceCount: 1, totalScore: 90, ngWarningCount: 0 });
    expect(result.userMap.get('owned_user')?.[0].cast).not.toBe(input.casts[0]);
  });

  it('M003のグループ条件を処理へ渡し、欠席者を割り当てない', () => {
    const input = request(); input.matchingTypeCode = 'M003'; input.options = { rotationCount: 1, totalTables: 1, usersPerTable: 1, castsPerRotation: 2 }; dispatch(input);
    expect(complete().userMap.get('owned_user')?.map((match) => match.cast.id).sort()).toEqual([1, 2]);
  });

  it.each(['no-winners', 'no-casts', 'lottery-only'] as const)('%sは空のMapを完了応答に含め、例外通知に置き換えない', (kind) => {
    const input = request(); if (kind === 'no-winners') input.winners = []; else if (kind === 'no-casts') input.casts = []; else input.matchingTypeCode = 'M000'; dispatch(input);
    expect(complete().userMap.size).toBe(0); expect(complete().scoreSummary?.totalScore).toBe(0); expect(sent).toHaveLength(1);
  });

  it('解決不能なNGは業務上の失敗結果として返し、Worker例外と区別する', () => {
    const input = request(); input.casts = [{ id: 1, name: 'Alpha', is_present: true, ng_entries: [{ accountId: 'owned_user' }] }]; dispatch(input);
    expect(complete()).toMatchObject({ ngConflict: true, failureReason: 'ng-conflict' }); expect(complete().scoreSummary).toBeUndefined();
  });

  it('壊れた要求で処理が例外になった場合は結果を含めずerrorだけを返す', () => {
    const input = request();
    // @ts-expect-error 外部messageの欠損を意図的に注入し、入口の例外応答を確認する。
    input.casts = null;
    dispatch(input); expect(sent).toEqual([{ type: 'error' }]);
  });

  it('同じWorkerへの次の要求へ前回のMapを残さない', () => {
    dispatch(request()); const input = request(); input.winners = []; dispatch(input);
    expect(complete(0).userMap.size).toBe(1); expect(complete(1).userMap.size).toBe(0); expect(sent).toHaveLength(2);
  });

  it('完了messageの転送に失敗した場合もerror応答を試みる', () => {
    endpoint.postMessage.mockImplementationOnce(() => { throw new Error('転送失敗'); }); dispatch(request());
    expect(endpoint.postMessage).toHaveBeenCalledTimes(2); expect(sent).toEqual([{ type: 'error' }]);
  });
});
