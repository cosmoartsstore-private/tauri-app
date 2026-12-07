import { invoke } from '@tauri-apps/api/core';
import { getRequiredEventContext, waitForEventWritesToSettle } from '@/lib/db/repositories/commandContext';
import { assert, createNativeUiProbe, equal, findButton, probeExecSql, probeSelectSql, setField, textExists, visible } from './browser-dom';

interface ManagementInputs { event_name: string; alpha_id: number; beta_id: number }
const { finish, waitFor, click, clickWhere, check } = createNativeUiProbe();

function findField(label: string, scope: ParentNode = document): HTMLInputElement | undefined {
  const fields = Array.from(scope.querySelectorAll<HTMLInputElement>('input')).filter(input => visible(input) && (input.getAttribute('aria-label') === label || input.placeholder === label));
  assert(fields.length <= 1, `入力欄が一意ではありません: ${label} 件数=${fields.length}`); return fields[0];
}
function field(label: string, scope: ParentNode = document): HTMLInputElement {
  const input = findField(label, scope); assert(input, `入力欄がありません: ${label} ${document.body.innerText.slice(-2500)}`); return input;
}
function clearedField(label: string) {
  const input = findField(label); return input && !input.disabled && input.value === '' ? true : undefined;
}
function castButton(name: string) {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-pressed],button[aria-selected]')).filter(button => visible(button) && Array.from(button.querySelectorAll('span')).some(span => span.textContent?.trim() === name));
  assert(buttons.length <= 1, `キャストが一意ではありません: ${name}`); return buttons[0];
}
async function notice(message: string) {
  await waitFor(message, () => textExists(message) ? true : undefined); await click('閉じる');
  await waitFor('通知を閉じる', () => !document.querySelector('[role="dialog"]') ? true : undefined);
}
function sharedTarget() { return { target: 'shared' as const, eventName: getRequiredEventContext().eventName }; }
async function settle() { await waitForEventWritesToSettle(getRequiredEventContext()); }
async function rows<T = Record<string, unknown>>(sql: string): Promise<T[]> { await settle(); return probeSelectSql<T>(sharedTarget(), sql); }
async function execShared(sql: string) { await probeExecSql(sharedTarget(), sql); }
// 失敗時には対象行だけでなく、他の業務行・採番値も比較し、途中のDELETEや部分保存を検出する。
async function snapshot() {
  await settle(); return Promise.all(['meta', 'casts', 'cast_urls', 'cast_aliases', 'cast_ng_entries', 'caution_users', 'cast_attendance', 'attendance_record_dates', 'settings', 'saved_results', 'sqlite_sequence']
    .map(table => probeSelectSql<Record<string, unknown>>(sharedTarget(), `SELECT * FROM ${table} ORDER BY rowid`)));
}
async function openTab(label: string) {
  await click(label); await waitFor(`${label}を表示`, () => findButton(label)?.getAttribute('aria-selected') === 'true' ? true : undefined);
}
async function record(date: string, overwrite = false) {
  await click('出席を記録'); const dialog = await waitFor('記録日確認', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
  const input = dialog.querySelector<HTMLInputElement>('input[placeholder="YYYY-MM-DD"]'); assert(input, '記録日入力がありません。'); setField(input, date);
  await click(overwrite ? '上書きして保存' : '保存', dialog);
}

async function run() {
  const text = document.getElementById('probe-input')?.textContent; assert(text, '専用入力がありません。'); const input = JSON.parse(text) as ManagementInputs;
  await invoke('set_device_setting', { key: 'stargazer:lastLocation', value: JSON.stringify({ eventName: input.event_name }) }); await import('@/main');
  await waitFor('本体のイベント接続', () => textExists('開始する作業を選択してください。') ? true : undefined);
  await click('内部管理', document.querySelector('nav') ?? document);
  await waitFor('本体のキャスト名簿', () => castButton('Alpha') && castButton('Beta') ? true : undefined);
  let gammaId = 0;

  await check('actual-cast-create-failure-and-retry', async () => {
    const before = await snapshot(); await execShared("CREATE TRIGGER probe_fail_cast_add BEFORE INSERT ON casts WHEN NEW.name = 'Gamma' BEGIN SELECT RAISE(ABORT, 'owned cast add fault'); END");
    const form = document.querySelector('main form'); assert(form, 'キャスト追加formがありません。'); setField(field('キャスト名を入力', form), '  Gamma  '); await click('キャストを追加');
    await notice('キャストを追加できませんでした。'); equal(await snapshot(), before, 'キャスト追加失敗後の全業務行と採番値');
    equal(field('キャスト名を入力', form).value, '  Gamma  ', '失敗後の入力保持'); await execShared('DROP TRIGGER probe_fail_cast_add');
    await click('キャストを追加'); await waitFor('追加したキャストを選択', () => castButton('Gamma')?.getAttribute('aria-pressed') === 'true' ? true : undefined);
    const added = await rows<{ id: number; name: string }>("SELECT id, name FROM casts WHERE name = 'Gamma'"); assert(added.length === 1 && added[0].id > input.beta_id, 'trimしたキャストを固有IDで保存していません。'); gammaId = added[0].id;
    equal((await rows<{ name: string }>('SELECT name FROM casts ORDER BY id')).map(row => row.name), ['Alpha', 'Beta', 'Gamma'], '追加後の既存名簿保持');
  });
  await check('actual-cast-details-and-reopen', async () => {
    const name = document.querySelector<HTMLInputElement>('main input[aria-label="キャスト名を入力"]:not(form input)'); assert(name, '正式名の編集欄がありません。'); name.focus(); setField(name, '  Gamma改名  '); name.blur();
    await waitFor('正式名変更の表示', () => castButton('Gamma改名') ? true : undefined);
    const group = field('所属グループを入力'); group.focus(); setField(group, '  日本語一期  '); group.blur(); await settle();
    await click('プロフィールを編集'); const memo = await waitFor('プロフィール編集', () => document.querySelector<HTMLTextAreaElement>('main textarea') ?? undefined); setField(memo, '紹介\n引用符"保持"'); memo.blur();
    await waitFor('プロフィール確定', () => textExists('紹介\n引用符"保持"') ? true : undefined);
    setField(field('別名義を追加'), '  Gamma別名  '); await click('追加'); await waitFor('別名義保存後の再操作', () => clearedField('別名義を追加'));
    const contact = await waitFor('連絡先の入力可能状態', () => { const current = findField('連絡先1'); return current && !current.disabled ? current : undefined; });
    setField(contact, '@gamma_contact'); await settle(); await openTab('出席管理'); await openTab('キャスト名簿');
    await clickWhere('改名したキャストを再選択', () => castButton('Gamma改名'));
    await waitFor('再選択後のキャスト詳細', () => castButton('Gamma改名')?.getAttribute('aria-pressed') === 'true' && findField('所属グループを入力') ? true : undefined);
    equal(field('所属グループを入力').value, '日本語一期', '再表示した所属'); assert(textExists('紹介\n引用符"保持"'), '再表示したプロフィールが違います。'); equal(field('連絡先1').value, '@gamma_contact', '再表示した連絡先');
    equal(await rows('SELECT id, name, group_name, memo FROM casts WHERE id = ' + gammaId), [{ id: gammaId, name: 'Gamma改名', group_name: '日本語一期', memo: '紹介\n引用符"保持"' }], '実commandのキャスト保存内容');
    equal(await rows('SELECT cast_id, alias FROM cast_aliases'), [{ cast_id: gammaId, alias: 'Gamma別名' }], '実commandの別名義');
    equal(await rows('SELECT cast_id, url FROM cast_urls'), [{ cast_id: gammaId, url: '@gamma_contact' }], '実commandの連絡先');
  });
  await check('actual-ng-insert-failure-and-case-insensitive-duplicate', async () => {
    await openTab('NG管理'); await clickWhere('NG対象のキャスト', () => castButton('Gamma改名'));
    await waitFor('選択したキャストのNG詳細', () => textExists('Gamma改名のNGユーザー') ? true : undefined);
    setField(field('ユーザー名'), '  日本語ユーザー  '); setField(field('username または @username'), '@shared_user'); setField(field('理由・メモ（任意）'), '  登録理由"保持"  ');
    const before = await snapshot(); await execShared("CREATE TRIGGER probe_fail_ng_add BEFORE INSERT ON cast_ng_entries BEGIN SELECT RAISE(ABORT, 'owned NG insert fault'); END");
    await click('追加'); await notice('NG登録を追加できませんでした。入力した内容は残してあります。'); equal(await snapshot(), before, '実NG書込失敗後の全業務行・採番値'); equal(field('username または @username').value, '@shared_user', 'NG失敗後の入力保持');
    await execShared('DROP TRIGGER probe_fail_ng_add'); await click('追加'); await waitFor('NG入力の保存完了', () => clearedField('username または @username'));
    equal(await rows('SELECT cast_id, username, userid, notes FROM cast_ng_entries'), [{ cast_id: gammaId, username: '日本語ユーザー', userid: 'shared_user', notes: '登録理由"保持"' }], '実NG保存の正規化');
    const saved = await snapshot(); setField(field('username または @username'), '@SHARED_USER'); await click('追加'); await notice('同じX IDのNG登録があります。'); equal(await snapshot(), saved, '大文字小文字が異なる重複登録の拒否');
    setField(field('username または @username'), ''); await clickWhere('2人目のNG対象', () => castButton('Beta')); await waitFor('2人目のNG詳細', () => textExists('BetaのNGユーザー') ? true : undefined);
    setField(field('ユーザー名'), '日本語ユーザー'); setField(field('username または @username'), 'shared_user'); await click('追加');
    await waitFor('2人目のNG保存', () => clearedField('username または @username')); equal((await rows<{ cast_id: number }>('SELECT cast_id FROM cast_ng_entries ORDER BY cast_id')).map(row => row.cast_id), [input.beta_id, gammaId], '異なるキャストの同一X ID登録');
  });
  await check('actual-caution-candidate-failure-register-and-unregister', async () => {
    await openTab('要注意人物'); const threshold = document.querySelector<HTMLInputElement>('main input[type="number"]'); assert(threshold, 'NG人数の基準欄がありません。'); threshold.focus(); setField(threshold, '2'); threshold.blur();
    await waitFor('2名のNGからの候補表示', () => findButton('@shared_user 要注意人物に登録') ? true : undefined);
    const before = await snapshot(); await execShared("CREATE TRIGGER probe_fail_caution_add BEFORE INSERT ON caution_users BEGIN SELECT RAISE(ABORT, 'owned caution insert fault'); END");
    await click('@shared_user 要注意人物に登録'); await notice('候補を要注意人物として登録できませんでした。'); equal(await snapshot(), before, '要注意人物の実書込失敗と既存NGの保持'); assert(findButton('@shared_user 要注意人物に登録'), '失敗後に候補が消失しました。');
    await execShared('DROP TRIGGER probe_fail_caution_add'); await click('@shared_user 要注意人物に登録');
    await waitFor('候補の固定登録', () => findButton('@shared_userの要注意人物登録を解除') ? true : undefined);
    equal(await rows('SELECT username, account_id, notes, ng_cast_count FROM caution_users'), [{ username: '@shared_user', account_id: 'shared_user', notes: '2名のキャストからNG登録。候補名: 日本語ユーザー', ng_cast_count: 2 }], '候補から固定した実保存内容');
    const beforeDelete = await snapshot(); await click('@shared_userの要注意人物登録を解除'); await click('キャンセル'); equal(await snapshot(), beforeDelete, '登録解除の取消し');
    await click('@shared_userの要注意人物登録を解除'); await click('登録解除'); await waitFor('解除後の候補再表示', () => findButton('@shared_user 要注意人物に登録') ? true : undefined);
    equal(await rows('SELECT * FROM caution_users'), [], '固定登録だけの解除'); equal((await rows('SELECT * FROM cast_ng_entries')).length, 2, '解除後のキャストNG保持');
  });
  await check('actual-attendance-presence-failure-and-retry', async () => {
    await openTab('出席管理'); await click('全員を未出席にする'); await waitFor('一括未出席の表示', () => textExists('0名が出席中') ? true : undefined); await settle();
    const before = await snapshot(); await execShared(`CREATE TRIGGER probe_fail_presence BEFORE UPDATE OF is_attend ON casts WHEN NEW.id = ${input.beta_id} BEGIN SELECT RAISE(ABORT, 'owned presence fault'); END`);
    await click('Betaを出席にする'); await notice('出席状態を保存できなかったため、変更前の状態に戻しました。'); equal(await snapshot(), before, '個別出席変更失敗後の全業務行'); assert(findButton('Betaを出席にする'), '失敗後に未出席へ復元していません。');
    await execShared('DROP TRIGGER probe_fail_presence'); await click('Alphaを出席にする'); await click('Gamma改名を出席にする'); await waitFor('2名の出席表示', () => textExists('2名が出席中') ? true : undefined);
    equal(await rows('SELECT id, is_attend FROM casts ORDER BY id'), [{ id: input.alpha_id, is_attend: 1 }, { id: input.beta_id, is_attend: 0 }, { id: gammaId, is_attend: 1 }], '個別出席の実保存');
  });
  await check('actual-attendance-record-rollback-and-overwrite', async () => {
    await record('2026-10-08'); await notice('出席記録を保存しました。'); equal(await rows('SELECT cast_id, recorded_at FROM cast_attendance ORDER BY cast_id'), [{ cast_id: input.alpha_id, recorded_at: '2026-10-08' }, { cast_id: gammaId, recorded_at: '2026-10-08' }], '最初の出席履歴');
    await click('Alphaを未出席にする'); await click('Betaを出席にする'); await waitFor('変更後の出席名簿', () => findButton('Betaを未出席にする') && findButton('Alphaを出席にする') ? true : undefined);
    const before = await snapshot(); await execShared(`CREATE TRIGGER probe_fail_attendance BEFORE INSERT ON cast_attendance WHEN NEW.cast_id = ${input.beta_id} BEGIN SELECT RAISE(ABORT, 'owned attendance insert fault'); END`);
    await record('2026-10-08', true); await notice('出席記録を保存できませんでした。もう一度お試しください。'); equal(await snapshot(), before, '出席履歴上書き失敗時の旧履歴・記録日・採番値のrollback');
    await execShared('DROP TRIGGER probe_fail_attendance'); await record('2026-10-08', true); await notice('出席記録を保存しました。');
    equal(await rows('SELECT cast_id, recorded_at FROM cast_attendance ORDER BY cast_id'), [{ cast_id: input.beta_id, recorded_at: '2026-10-08' }, { cast_id: gammaId, recorded_at: '2026-10-08' }], '同じ日付の再試行による完全な置換');
    await click('全員を未出席にする'); await waitFor('0名の出席設定', () => textExists('0名が出席中') ? true : undefined); await record('2026-10-09'); await notice('出席記録を保存しました。');
    equal(await rows('SELECT recorded_at FROM attendance_record_dates ORDER BY recorded_at'), [{ recorded_at: '2026-10-08' }, { recorded_at: '2026-10-09' }], '出席0名の日の永続化');
    await openTab('出席履歴'); await waitFor('実DBからの履歴描画', () => textExists('キャスト3名・記録2日') ? true : undefined);
    assert(document.querySelector('td[aria-label="2026-10-08 Beta 出席"]') && document.querySelector('td[aria-label="2026-10-09 Beta 未出席"]'), '実履歴の出席・未出席表示が違います。');
  });
  await check('actual-cast-delete-cascade-confirmation', async () => {
    await openTab('キャスト名簿'); await clickWhere('削除対象の選択', () => castButton('Gamma改名'));
    await waitFor('削除対象の詳細', () => castButton('Gamma改名')?.getAttribute('aria-pressed') === 'true' && findButton('キャストを削除') ? true : undefined); const before = await snapshot();
    await click('キャストを削除'); await click('キャンセル'); equal(await snapshot(), before, 'キャスト削除の取消しと関連データ保持');
    // 関連履歴のcascadeで故障させ、キャスト本体と他の関連行まで元に戻ることを確認する。
    await execShared(`CREATE TRIGGER probe_fail_cast_delete BEFORE DELETE ON cast_attendance WHEN OLD.cast_id = ${gammaId} BEGIN SELECT RAISE(ABORT, 'owned cast cascade fault'); END`);
    await click('キャストを削除'); await click('削除'); await notice('キャストを削除できませんでした。');
    equal(await snapshot(), before, 'cascade失敗後の全業務行・採番値と他キャストの保持');
    assert(castButton('Gamma改名')?.getAttribute('aria-pressed') === 'true', '削除失敗後に選択したキャストを保持していません。');
    equal(field('所属グループを入力').value, '日本語一期', '削除失敗後の詳細表示');
    equal(field('連絡先1').value, '@gamma_contact', '削除失敗後の連絡先表示');
    await execShared('DROP TRIGGER probe_fail_cast_delete');
    await click('キャストを削除'); await click('削除'); await waitFor('削除後の名簿', () => !castButton('Gamma改名') && castButton('Alpha') && castButton('Beta') ? true : undefined);
    equal((await rows<{ name: string }>('SELECT name FROM casts ORDER BY id')).map(row => row.name), ['Alpha', 'Beta'], '対象だけの削除');
    for (const table of ['cast_urls', 'cast_aliases', 'cast_ng_entries', 'cast_attendance']) equal(await rows(`SELECT * FROM ${table} WHERE cast_id = ${gammaId}`), [], `削除後の${table}のcascade`);
    equal(await rows('SELECT cast_id, recorded_at FROM cast_attendance'), [{ cast_id: input.beta_id, recorded_at: '2026-10-08' }], '他キャストの履歴保持');
    await openTab('出席管理'); await openTab('出席履歴'); await waitFor('削除後の履歴再表示', () => textExists('キャスト2名・記録2日') ? true : undefined);
  });
  finish(true);
}

void run().catch(error => finish(false, error instanceof Error ? error.stack ?? error.message : String(error)));
