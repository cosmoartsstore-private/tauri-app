import { invoke } from '@tauri-apps/api/core';
import { getSetting } from '@/lib/db/repositories/settingsRepository';
import { assert, createNativeUiProbe, equal, probeExecSql, setField, visible } from './browser-dom';

const { finish, waitFor, click, clickWhere, check } = createNativeUiProbe();
const artifacts: Array<{ filename: string; bytes: number[] }> = [];
const copies: string[] = [];
async function saved(value: string) {
  const deadline = performance.now() + 10000;
  while (await getSetting('tweet_template') !== value) {
    assert(performance.now() < deadline, '投稿テンプレートの実SQLite保存が完了しません。');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
async function outputCount(count: number) {
  const deadline = performance.now() + 10000;
  while (artifacts.length < count) {
    assert(performance.now() < deadline, '出力した実Blobを取得できません。');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
async function editor() { return await waitFor('投稿テンプレートの編集欄', () => { const field = document.getElementById('tweet-template'); return field instanceof HTMLTextAreaElement && visible(field) && !field.disabled ? field : undefined; }); }
async function run() {
  const probeText = document.getElementById('probe-input')?.textContent;
  assert(probeText, '専用入力がありません。');
  const input = JSON.parse(probeText) as { event_name: string; saved_id: number };
  await invoke('set_device_setting', { key: 'stargazer:lastLocation', value: JSON.stringify({ eventName: input.event_name }) });
  await import('@/main');
  await waitFor('本体開始画面', () => document.body.textContent?.includes('開始する作業を選択してください。') ? true : undefined);
  await click('内部管理'); await clickWhere('投稿tab', () => document.getElementById('internal-tab-tweet') as HTMLButtonElement | undefined);
  await check('actual-template-save-blur-and-reopen', async () => {
    const field = await editor(); field.focus(); setField(field, '保存前 {event_name} / {casts}'); field.blur();
    await saved('保存前 {event_name} / {casts}');
    await clickWhere('cast tab', () => document.getElementById('internal-tab-cast') as HTMLButtonElement | undefined);
    await clickWhere('投稿tab', () => document.getElementById('internal-tab-tweet') as HTMLButtonElement | undefined);
    equal((await editor()).value, '保存前 {event_name} / {casts}', '実DBから開き直した投稿テンプレート');
  });
  await check('actual-template-failed-write-restores-saved-value-and-retries-navigation', async () => {
    const shared = { target: 'shared' as const, eventName: input.event_name };
    await probeExecSql(shared, "CREATE TRIGGER headless_template_failure BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'headless-template-write-failure'); END");
    const field = await editor(); field.focus(); setField(field, '再試行 {event_name} / {casts}');
    await clickWhere('cast tabへの移動を試行', () => document.getElementById('internal-tab-cast') as HTMLButtonElement | undefined);
    await waitFor('保存失敗通知', () => document.querySelector('[role="dialog"]')?.textContent?.includes('テンプレートを保存できなかったため、保存前の内容へ戻しました。') ? true : undefined);
    equal(await getSetting('tweet_template'), '保存前 {event_name} / {casts}', '実SQL失敗で旧保存値を保持');
    equal((document.getElementById('tweet-template') as HTMLTextAreaElement).value, '保存前 {event_name} / {casts}', '通知どおり実保存値へ復元');
    await click('閉じる'); await probeExecSql(shared, 'DROP TRIGGER headless_template_failure');
    const retry = await editor(); retry.focus(); setField(retry, '再試行 {event_name} / {casts}');
    await clickWhere('保存再試行とcast tabへ移動', () => document.getElementById('internal-tab-cast') as HTMLButtonElement | undefined);
    await saved('再試行 {event_name} / {casts}');
    await clickWhere('投稿tabへ戻る', () => document.getElementById('internal-tab-tweet') as HTMLButtonElement | undefined);
    equal((await editor()).value, '再試行 {event_name} / {casts}', '再試行後の再表示で確定値を保持');
  });
  await check('actual-template-preview-and-clipboard-payload', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copies.push(text); } } });
    await click('クリップボードにコピー');
    equal(copies, [`再試行 ${input.event_name} / 現在のキャスト`], '実画面の出席castとeventを置換したコピー内容');
  });
  await click('応募管理');
  await clickWhere('履歴card', () => Array.from(document.querySelectorAll('button')).find(button => visible(button) && Array.from(button.querySelectorAll('span')).some(span => span.textContent?.trim() === '保存済みマッチング結果を見る')));
  await clickWhere('保存履歴', () => document.getElementById(`saved-matching-${input.saved_id}-action`)?.closest<HTMLButtonElement>('button') ?? undefined);
  await waitFor('保存時の結果表', () => Array.from(document.querySelectorAll('table')).filter(visible).length === 2 ? true : undefined);
  const originalClick = HTMLAnchorElement.prototype.click;
  const pending: Promise<void>[] = [];
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) { originalClick.call(this); return; }
    const filename = this.download;
    pending.push(fetch(this.href).then(response => response.arrayBuffer()).then(buffer => { artifacts.push({ filename, bytes: Array.from(new Uint8Array(buffer)) }); }));
  };
  try {
    await check('actual-saved-history-tsv-and-real-png-artifacts', async () => {
      await click('TSVで保存'); await Promise.all(pending);
      const content = new TextDecoder().decode(Uint8Array.from(artifacts[0].bytes));
      equal(content, 'キャスト名\t第1ラウンド\r\n保存時のキャスト\t確定当選者 (@guaranteed / 第1希望), 抽選当選者 (@lottery / 第1希望)', '保存時snapshotから作った実TSV全内容');
      await click('キャスト別結果をPNGで保存');
      await outputCount(2);
      await click('テーブル別結果をPNGで保存');
      await outputCount(3);
      await Promise.all(pending);
      for (const image of artifacts.slice(1)) equal(image.bytes.slice(0, 8), [137, 80, 78, 71, 13, 10, 26, 10], '実html-to-imageのPNG signature');
    });
  } finally { HTMLAnchorElement.prototype.click = originalClick; }
  finish(true, '', { headless_outputs: { copies, artifacts, native_clipboard_replaced: true, os_download_intercepted: true, actual_html_to_image: true } });
}
void run().catch(error => finish(false, error instanceof Error ? error.stack ?? error.message : String(error)));
