import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectedMessage } from '@/testing/messages/expectedMessages';

// 実際の接続管理を通し、nativeのDB検証commandだけを置換する。実DBの接続確認は別途必要。
const boundary = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: boundary.invoke }));
type Connections = typeof import('./database');
let connections: Connections;
let steps: string[];

function snapshot() {
  return { event: connections.getCurrentEventName(), session: connections.getCurrentSessionTimestamp(), generation: connections.getCurrentConnectionGeneration(), eventGeneration: connections.getCurrentEventConnectionGeneration() };
}
async function activePair() { await connections.openEvent('Event A'); await connections.openSession('Session A'); return { state: snapshot() }; }

beforeEach(async () => {
  vi.resetModules(); boundary.invoke.mockReset(); steps = [];
  boundary.invoke.mockImplementation(async (command: string, args: { eventName: string; timestamp?: string }) => {
    steps.push(`invoke:${command}:${args.eventName}${args.timestamp ? `:${args.timestamp}` : ''}`);
    if (command === 'verify_event_shared_db' || command === 'verify_session_db') return;
    throw new Error(`未登録のfixture command: ${command}`);
  });
  connections = await import('./database');
});

describe('共有DBとsession DBの接続管理', () => {
  it('初期状態では識別子と世代番号を初期値で返す', () => {
    expect(snapshot()).toEqual({ event: null, session: null, generation: 0, eventGeneration: 0 });
  });
  it('イベント未接続のsession開始はnative呼出し前に拒否する', async () => {
    await expect(connections.openSession('Session A')).rejects.toThrow(expectedMessage('database.eventNotOpen')); expect(boundary.invoke).not.toHaveBeenCalled(); expect(snapshot().generation).toBe(0);
  });
  it('未接続の終了操作は繰返しても世代番号を進めない', async () => {
    await connections.closeSession(); await connections.closeEvent(); await connections.closeEvent(); expect(snapshot()).toEqual({ event: null, session: null, generation: 0, eventGeneration: 0 }); expect(boundary.invoke).not.toHaveBeenCalled();
  });
  it('共有DBの存在と現行schemaをnativeで検証してから公開する', async () => {
    await connections.openEvent('Event A'); expect(boundary.invoke).toHaveBeenCalledExactlyOnceWith('verify_event_shared_db', { eventName: 'Event A' });
    expect(snapshot()).toEqual({ event: 'Event A', session: null, generation: 1, eventGeneration: 1 });
  });
  it('session開始は現在イベントで検証し、共有DBの世代番号を維持する', async () => {
    await activePair(); expect(boundary.invoke).toHaveBeenLastCalledWith('verify_session_db', { eventName: 'Event A', timestamp: 'Session A' });
    expect(snapshot()).toEqual({ event: 'Event A', session: 'Session A', generation: 2, eventGeneration: 1 });
  });
  it('session終了はsession識別子だけを解除し、イベント識別子と共有DB世代番号を保持する', async () => {
    await activePair(); await connections.closeSession(); await connections.closeSession();
    expect(snapshot()).toEqual({ event: 'Event A', session: null, generation: 3, eventGeneration: 1 });
  });
  it('イベント終了はsession、共有DBの順に解除し、両世代番号を進める', async () => {
    await activePair(); await connections.closeEvent(); await connections.closeEvent();
    expect(snapshot()).toEqual({ event: null, session: null, generation: 4, eventGeneration: 2 });
  });
  it('sessionのないイベント終了は共有DBだけを解除する', async () => {
    await connections.openEvent('Event A'); await connections.closeEvent();
    expect(snapshot()).toEqual({ event: null, session: null, generation: 2, eventGeneration: 2 });
  });
  it('イベント切替は新接続の検証後に現在の2接続を閉じる', async () => {
    await activePair(); steps = []; await connections.openEvent('Event B');
    expect(steps).toEqual(['invoke:verify_event_shared_db:Event B']);
    expect(snapshot()).toEqual({ event: 'Event B', session: null, generation: 5, eventGeneration: 3 });
  });
  it('同名イベントの再接続でも共有接続の世代番号を更新する', async () => {
    await connections.openEvent('Event A'); await connections.openEvent('Event A');
    expect(snapshot()).toEqual({ event: 'Event A', session: null, generation: 3, eventGeneration: 3 });
  });
  it('同一timestampのsession再接続は共有DB世代を維持してsession世代を更新する', async () => {
    await activePair(); steps = []; await connections.openSession('Session A');
    expect(steps).toEqual(['invoke:verify_session_db:Event A:Session A']);
    expect(snapshot()).toEqual({ event: 'Event A', session: 'Session A', generation: 4, eventGeneration: 1 });
  });
  it('イベント切替のDB検証失敗では現在のイベントとsessionを失わない', async () => {
    const { state } = await activePair(); const error = new Error('共有DB検証失敗');
    boundary.invoke.mockRejectedValueOnce(error);
    await expect(connections.openEvent('Event B')).rejects.toBe(error); expect(snapshot()).toEqual(state);
  });
  it('session開始のDB検証失敗ではイベント接続を保持する', async () => {
    await connections.openEvent('Event A'); const state = snapshot(); const error = new Error('session検証失敗');
    boundary.invoke.mockRejectedValueOnce(error);
    await expect(connections.openSession('Session A')).rejects.toBe(error); expect(snapshot()).toEqual(state);
  });
  it('session切替のDB検証失敗では先に閉じた旧sessionは戻らず、共有DBを保持する', async () => {
    const { state } = await activePair(); const error = new Error('session切替検証失敗');
    boundary.invoke.mockRejectedValueOnce(error);
    await expect(connections.openSession('Session B')).rejects.toBe(error);
    expect(snapshot()).toEqual({ ...state, session: null, generation: state.generation + 1 });
  });
});
