import type { MatchingWorkerMessage, MatchingWorkerRequest } from '@/features/matching/utils/matching.worker';
import { assert, equal } from './browser-dom';

type WorkerMode = 'normal' | 'hold' | 'worker-error' | 'asset-error' | 'clone-error';
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(settle => { resolve = settle; });
  return { promise, resolve };
}
export async function within<T>(promise: Promise<T>, milliseconds: number, label: string): Promise<T> {
  let timeout = 0;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => { timeout = window.setTimeout(() => reject(new Error(`${label}: ${milliseconds}ms以内に完了しません。`)), milliseconds); })]);
  } finally { window.clearTimeout(timeout); }
}

/** 計算・clone・終了はnative Workerへ委譲し、明示した故障入力と応答配送だけを制御する。 */
export function observeMatchingWorkers() {
  const NativeWorker = globalThis.Worker;
  const records: WorkerObservation[] = [];
  let pending: { mode: WorkerMode; created: ReturnType<typeof deferred<WorkerObservation>> } | null = null;
  class ObservedWorker extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      assert(pending, '予定していないWorkerが生成されました。');
      const plan = pending; pending = null;
      const productionUrl = new URL(String(url), location.href);
      assert(/\/probe-assets\/matching\.worker-[^/]+\.js$/.test(productionUrl.pathname) && options?.type === 'module', '本体のmodule Worker assetではありません。');
      const actualUrl = plan.mode === 'asset-error' ? new URL('__probe_missing_matching_worker__.js', productionUrl) : productionUrl;
      super(actualUrl, options);
      const response = deferred<MessageEvent<MatchingWorkerMessage> | ErrorEvent>(); const stopped = deferred<void>();
      const record: WorkerObservation = { worker: this, mode: plan.mode, productionUrl: productionUrl.href, actualUrl: actualUrl.href,
        postCalls: 0, terminateCalls: 0, nativeMessages: 0, nativeErrors: 0, relayedReplies: 0, cloneErrorName: null, postedAt: null, stoppedAt: null,
        request: null, message: null, held: null, response: response.promise, stopped: stopped.promise };
      records.push(record);
      // 登録済み本体handlerの前で実MessageEventを保持する。再配送は検証条件であり、自然な終了後配送とは扱わない。
      this.addEventListener('message', event => {
        assert(event.isTrusted && record.nativeMessages === 0, '実Workerの一度だけの応答ではありません。');
        record.nativeMessages += 1; record.message = event.data as MatchingWorkerMessage;
        if (plan.mode === 'hold') {
          assert(this.onmessage, '本体の応答handlerがありません。');
          record.held = { event: event as MessageEvent<MatchingWorkerMessage>, handler: this.onmessage }; event.stopImmediatePropagation();
        }
        response.resolve(event as MessageEvent<MatchingWorkerMessage>);
      });
      this.addEventListener('error', event => {
        assert(plan.mode === 'asset-error' && event.isTrusted, '想定した実asset読込失敗ではありません。');
        record.nativeErrors += 1; response.resolve(event);
        // 故障を本体onerrorへ渡した上で、検証全体のwindow errorへの伝播だけを止める。
        event.preventDefault();
      });
      const post = this.postMessage.bind(this); const terminate = this.terminate.bind(this);
      Object.defineProperty(this, 'postMessage', { value: (message: MatchingWorkerRequest, transfer?: Transferable[] | StructuredSerializeOptions) => {
        record.postCalls += 1; record.request = structuredClone(message); record.postedAt = performance.now();
        const payload = plan.mode === 'worker-error' ? { ...message, casts: null } : plan.mode === 'clone-error' ? { ...message, uncloneable: () => undefined } : message;
        try {
          if (transfer === undefined) post(payload); else if (Array.isArray(transfer)) post(payload, transfer); else post(payload, transfer);
        } catch (error) { record.cloneErrorName = error instanceof DOMException ? error.name : String(error); throw error; }
      } });
      Object.defineProperty(this, 'terminate', { value: () => { record.terminateCalls += 1; record.stoppedAt = performance.now(); terminate(); stopped.resolve(); } });
      plan.created.resolve(record);
    }
  }
  globalThis.Worker = ObservedWorker;
  return {
    records,
    expect(mode: WorkerMode) {
      assert(!pending, '前のWorker起動予定が残っています。');
      const created = deferred<WorkerObservation>(); pending = { mode, created }; return within(created.promise, 10000, '実Workerの生成');
    },
    relay(record: WorkerObservation) {
      assert(record.held && record.relayedReplies === 0, '保持した実応答の一度だけの再配送ではありません。');
      record.relayedReplies += 1; record.held.handler.call(record.worker, record.held.event);
    },
    restore() { globalThis.Worker = NativeWorker; for (const record of records) if (record.terminateCalls === 0) record.worker.terminate(); },
  };
}
export interface WorkerObservation {
  worker: Worker; mode: WorkerMode; productionUrl: string; actualUrl: string;
  postCalls: number; terminateCalls: number; nativeMessages: number; nativeErrors: number; relayedReplies: number;
  cloneErrorName: string | null; postedAt: number | null; stoppedAt: number | null;
  request: MatchingWorkerRequest | null; message: MatchingWorkerMessage | null;
  held: { event: MessageEvent<MatchingWorkerMessage>; handler: NonNullable<Worker['onmessage']> } | null;
  response: Promise<MessageEvent<MatchingWorkerMessage> | ErrorEvent>; stopped: Promise<void>;
}
export function assertNativeCompletion(record: WorkerObservation) {
  assert(record.message?.type === 'complete' && record.message.result.userMap instanceof Map, '実WorkerからMapを含む完了応答がありません。');
  const result = record.message.result;
  equal([...result.userMap.keys()].sort(), ['ui_alice', 'ui_bob'], '実structured clone後の応募者Map');
  equal([...result.userMap].map(([id, matches]) => ({ id, matches: matches.map(match => ({ cast: match.cast.name, rank: match.rank, round: match.rotationIndex, score: match.score, ng: match.isNGWarning })) })).sort((a, b) => a.id.localeCompare(b.id)), [
    { id: 'ui_alice', matches: [{ cast: 'Alpha', rank: 1, round: 0, score: 90, ng: false }] },
    { id: 'ui_bob', matches: [{ cast: 'Beta', rank: 1, round: 0, score: 90, ng: false }] },
  ], '実Workerが計算した割り当て');
  equal(result.scoreSummary, { totalScore: 180, averageScore: 90, firstChoiceCount: 2, secondChoiceCount: 0, thirdChoiceCount: 0, flatPreferenceCount: 0, unpreferredCount: 0, ngWarningCount: 0 }, '実Workerが計算したscore');
}
export function workerEvidence(records: WorkerObservation[]) {
  return records.map(record => ({ mode: record.mode, asset: new URL(record.actualUrl).pathname.split('/').pop(), actual_asset_same: record.productionUrl === record.actualUrl, post_calls: record.postCalls,
    terminate_calls: record.terminateCalls, native_messages: record.nativeMessages, native_errors: record.nativeErrors, relayed_replies: record.relayedReplies,
    clone_error_name: record.cloneErrorName, message_type: record.message?.type ?? null,
    elapsed_ms: record.postedAt === null || record.stoppedAt === null ? null : Math.round(record.stoppedAt - record.postedAt) }));
}

/** 本体の30秒timerをそのまま呼び、生成とclearの対応だけを観測する。 */
export function observeWorkerDeadlines() {
  const originalSet = window.setTimeout; const originalClear = window.clearTimeout;
  const records: Array<{ id: number; milliseconds: number; clearCalls: number }> = [];
  // ProxyでAPIのoverloadと引数を保持し、実Browserが返す数値IDだけを観測する。
  window.setTimeout = new Proxy(originalSet, { apply(target, receiver, args) {
    const id: unknown = Reflect.apply(target, receiver, args); assert(typeof id === 'number', '実Browserのtimer IDではありません。');
    if (args[1] === 30000) records.push({ id, milliseconds: 30000, clearCalls: 0 }); return id;
  } });
  window.clearTimeout = new Proxy(originalClear, { apply(target, receiver, args) {
    const record = records.find(item => item.id === args[0]); if (record) record.clearCalls += 1; return Reflect.apply(target, receiver, args);
  } });
  return { records, restore() { window.setTimeout = originalSet; window.clearTimeout = originalClear; for (const record of records) if (record.clearCalls === 0) originalClear.call(window, record.id); } };
}
