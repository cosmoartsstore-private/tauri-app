import { invoke } from '@tauri-apps/api/core';

interface StartupInputs { nonce: string; event_name: string; cleanup_error: string | null }
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }

// 本体runが登録したcommandへ接続する。SQL poolを開かず、利用者のapp_config_dirを作成しない。
async function run() {
  const text = document.getElementById('probe-input')?.textContent; assert(text, '専用の起動入力がありません。');
  const input = JSON.parse(text) as StartupInputs; let report: Record<string, unknown>;
  try {
    const cleanup = await invoke<string | null>('get_startup_session_cleanup_error');
    assert(cleanup === input.cleanup_error, `起動時の清掃通知が異なります: ${JSON.stringify(cleanup)}`);
    const events = await invoke<string[]>('list_events'); assert(JSON.stringify(events) === JSON.stringify([input.event_name]), '本体commandのイベント一覧が異なります。');
    const results = await invoke<{ label: string; winnerCount: number }[]>('list_event_saved_lottery_results', { eventName: input.event_name });
    assert(results.length === 1 && results[0].label === '保持する保存結果' && results[0].winnerCount === 2, '起動後の保存済み抽選が異なります。');
    const again = await invoke<string | null>('get_startup_session_cleanup_error'); assert(again === cleanup, '起動通知が読込後に失われました。');
    report = { ok: true, cleanup, events, saved_count: results.length };
  } catch (error) { report = { ok: false, error: String(error) }; }
  const response = await fetch(`/owned-startup-result/${input.nonce}`, { method: 'POST', body: JSON.stringify(report) });
  assert(response.ok, '専用の起動結果を記録できません。');
}
void run();
