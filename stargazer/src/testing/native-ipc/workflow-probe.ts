import { invoke } from '@tauri-apps/api/core';
import { getCurrentEventName, getCurrentSessionTimestamp } from '@/lib/db/database';
import { loadApplicants } from '@/lib/db/repositories/applicantRepository';
import { updateCastFields } from '@/lib/db/repositories/castRepository';
import { captureSessionWriteActivity, getRequiredSessionContext } from '@/lib/db/repositories/commandContext';
import { getLotteryResults, listEventSavedLotteryResults } from '@/lib/db/repositories/lotteryRepository';
import { getEventSavedMatchingResult, listEventSavedMatchingResults, type MatchingResultSnapshot } from '@/lib/db/repositories/matchingRepository';
import { flushSessionWorkflowWrites, getSessionWorkflowSnapshot, persistSessionWorkflowState } from '@/lib/db/repositories/sessionWorkflowRepository';
import type { MatchingTypeCode } from '@/types/sessionWorkflow';
import { assert, createNativeUiProbe, equal, findButton, probeExecSql, probeSelectSql, textExists, visible } from './browser-dom';
import { assertNativeCompletion, observeMatchingWorkers, observeWorkerDeadlines, within, workerEvidence } from './worker-boundary';

interface WorkflowInputs { event_name: string; file_name: string; file_text: string; alpha_id: number; beta_id: number; inject_failures: boolean; worker_lifecycle: boolean; worker_deadline: boolean; worker_context: boolean; worker_unmount: boolean }
const { finish, waitFor, click, clickWhere, check } = createNativeUiProbe();
const sessions = new Set<string>();
const modeLabels = { M001: 'ランダム', M002: 'ローテーション', M003: 'グループ制マッチング', M000: '抽選のみ' } as const;
const defaultState = { matchingTypeCode: 'M001', lotteryCount: 1, rotationCount: 2, totalTables: 15, usersPerTable: 1, castsPerRotation: 1, reserveSameDaySlots: false, sameDaySlotCount: 0, sameDaySlotUnit: 'table' };
function sharedTarget() {
  const eventName = getCurrentEventName(); assert(eventName, '実event接続がありません。');
  return { target: 'shared' as const, eventName };
}
function sessionTarget() {
  const ctx = getRequiredSessionContext();
  return { target: 'session' as const, eventName: ctx.eventName, timestamp: ctx.timestamp };
}
async function rememberSession() {
  const timestamp = getCurrentSessionTimestamp(); assert(timestamp && /^\d{14}$/.test(timestamp), '実sessionのtimestampが不正です。');
  const rows = await probeSelectSql<{ token: string }>(sessionTarget(), 'SELECT session_token AS token FROM session_workflow_state WHERE id = 1');
  assert(rows.length === 1 && typeof rows[0].token === 'string' && rows[0].token.length > 0 && !sessions.has(rows[0].token), '固有の実session tokenがありません。');
  sessions.add(rows[0].token);
}
function oneButton(label: string, predicate: (button: HTMLButtonElement) => boolean) {
  const buttons = Array.from(document.querySelectorAll('button')).filter(button => visible(button) && predicate(button));
  assert(buttons.length <= 1, `操作対象が一意ではありません: ${label}`); return buttons[0];
}
async function openCard(title: string) {
  await clickWhere(title, () => oneButton(title, button => Array.from(button.querySelectorAll('span')).some(span => span.textContent?.trim() === title)));
}
async function openSavedResult(kind: 'matching' | 'lottery', id: number) {
  const actionId = `saved-${kind}-${id}-action`;
  await clickWhere(actionId, () => document.getElementById(actionId)?.closest<HTMLButtonElement>('button') ?? undefined);
}
function counter(label: string) {
  const controls = Array.from(document.querySelectorAll<HTMLElement>('[role="spinbutton"]')).filter(element => visible(element) && element.getAttribute('aria-label') === label);
  assert(controls.length <= 1, `数値欄が一意ではありません: ${label}`); return controls[0];
}
/** 本体CounterControlの公開keyboard操作で条件を変え、各更新後の値を照合する。 */
async function setCounter(label: string, value: number) {
  for (;;) {
    const control = await waitFor(label, () => { const candidate = counter(label); return candidate && candidate.getAttribute('aria-disabled') !== 'true' ? candidate : undefined; });
    const current = Number(control.getAttribute('aria-valuenow')); assert(Number.isInteger(current), `${label}: 現在値が不正です。`);
    if (current === value) return;
    const difference = value - current; const step = Math.abs(difference) >= 10 ? 10 : 1;
    const key = difference > 0 ? (step === 10 ? 'PageUp' : 'ArrowUp') : (step === 10 ? 'PageDown' : 'ArrowDown');
    control.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await waitFor(`${label}の更新`, () => counter(label)?.getAttribute('aria-valuenow') === String(current + Math.sign(difference) * step) ? true : undefined);
  }
}
async function assertApplicants(input: WorkflowInputs) {
  const applicants = await loadApplicants();
  equal(applicants.map(user => ({ name: user.name, xId: user.x_id, casts: user.casts, castIds: user.cast_ids, mode: user.preference_mode, guaranteed: user.is_guaranteed, extra: user.raw_extra })), [
    { name: '日本語アリス', xId: 'ui_alice', casts: ['Alpha'], castIds: [input.alpha_id], mode: 'ranked', guaranteed: false, extra: [{ key: '追加情報', value: '一行目\n引用符"保持"' }] },
    { name: '日本語ボブ', xId: 'ui_bob', casts: ['Beta'], castIds: [input.beta_id], mode: 'ranked', guaranteed: false, extra: [{ key: '追加情報', value: '補足' }] },
  ], '実TSV取込で保存した応募者・希望ID・追加列');
  assert(applicants.every(user => typeof user.id === 'number' && user.id > 0), 'nativeの応募者IDがありません。');
  equal(new Set(applicants.map(user => user.id)).size, 2, 'nativeの応募者ID重複');
}
async function assertLottery(mode: MatchingTypeCode) {
  const snapshot = await getSessionWorkflowSnapshot();
  equal(snapshot.state, { ...defaultState, matchingTypeCode: mode, lotteryCount: 2, rotationCount: mode === 'M000' ? 2 : 1, totalTables: mode === 'M000' ? 15 : 2 }, '画面から保存した条件');
  assert(snapshot.isLotteryResultCurrent && snapshot.conditionRevision > 0, '現行条件での抽選結果が確定していません。');
  equal((await getLotteryResults()).sort((left, right) => left.x_id.localeCompare(right.x_id)), [{ is_guaranteed: 0, x_id: 'ui_alice' }, { is_guaranteed: 0, x_id: 'ui_bob' }], 'nativeへ確定した抽選結果');
}
function assertMatchingDisplay() {
  const tables = Array.from(document.querySelectorAll('table')).filter(visible);
  const castTables = tables.filter(table => table.querySelector('th')?.textContent?.trim() === 'キャスト');
  assert(castTables.length === 1, 'キャスト別結果がありません。');
  equal(Array.from(castTables[0].querySelectorAll('tbody tr')).map(row => {
    const cells = Array.from(row.querySelectorAll('td')); const assignment = cells[1]?.querySelector('[role="group"]');
    return { cast: cells[0]?.textContent?.trim(), assignment: assignment?.getAttribute('aria-label'), id: assignment?.querySelectorAll('span')[1]?.textContent?.trim() };
  }).sort((left, right) => String(left.cast).localeCompare(String(right.cast))), [
    { cast: 'Alpha', assignment: '日本語アリス：第1希望', id: '@ui_alice' },
    { cast: 'Beta', assignment: '日本語ボブ：第1希望', id: '@ui_bob' },
  ], '実Workerからのキャスト別割り当て表示');
  const tableResults = tables.filter(table => table.querySelector('th')?.textContent?.trim() === 'テーブル');
  assert(tableResults.length === 1, 'テーブル別結果がありません。');
  equal(Array.from(tableResults[0].querySelectorAll('tbody tr')).map(row => {
    const cells = Array.from(row.querySelectorAll('td')); return { seat: cells[1]?.textContent?.trim(), name: cells[2]?.textContent?.trim(), id: cells[3]?.textContent?.trim(), cast: cells[4]?.querySelector('[role="group"]')?.getAttribute('aria-label') };
  }).sort((left, right) => String(left.id).localeCompare(String(right.id))), [
    { seat: '1', name: '日本語アリス', id: '@ui_alice', cast: 'Alpha：第1希望' },
    { seat: '1', name: '日本語ボブ', id: '@ui_bob', cast: 'Beta：第1希望' },
  ], '実Workerからのテーブル別割り当て表示');
  equal(Array.from(document.querySelectorAll('dl > div')).filter(visible).map(element => [element.querySelector('dt')?.textContent?.trim(), element.querySelector('dd')?.textContent?.trim()]), [
    ['割り当て総件数', '2件'], ['第1希望', '2件'], ['第2希望', '0件'], ['第3希望', '0件'], ['順位なし希望', '0件'], ['希望外', '0件'],
  ], '実Workerからの希望順位集計');
}
function assertMatchingSnapshot(snapshot: MatchingResultSnapshot, input: WorkflowInputs) {
  equal(snapshot.casts.map(cast => ({ id: cast.id, name: cast.name, present: cast.isPresent, ng: cast.ngEntries })).sort((left, right) => left.id - right.id), [
    { id: input.alpha_id, name: 'Alpha', present: true, ng: [{ username: null, accountId: 'ui_bob' }] },
    { id: input.beta_id, name: 'Beta', present: true, ng: [{ username: null, accountId: 'ui_alice' }] },
  ], 'native保存したcastとNG制約');
  const expected = [
    { user: { name: '日本語アリス', xId: 'ui_alice' }, matches: [{ castId: input.alpha_id, rank: 1, rotationIndex: 0, score: 90, isNgWarning: false, ngReason: null }] },
    { user: { name: '日本語ボブ', xId: 'ui_bob' }, matches: [{ castId: input.beta_id, rank: 1, rotationIndex: 0, score: 90, isNgWarning: false, ngReason: null }] },
  ];
  equal([...snapshot.applicants].sort((left, right) => left.user.xId.localeCompare(right.user.xId)), expected, 'native保存した応募者別割り当て');
  equal(snapshot.tableSlots.map(slot => ({ user: slot.user, matches: slot.matches })).sort((left, right) => String(left.user?.xId).localeCompare(String(right.user?.xId))), expected, 'native保存したテーブル別割り当て');
  equal(snapshot.tableSlots.map(slot => slot.tableIndex).sort((left, right) => left - right), [1, 2], '重複のないテーブル配置');
  equal(snapshot.scoreSummary, { totalScore: 180, averageScore: 90, firstChoiceCount: 2, secondChoiceCount: 0, thirdChoiceCount: 0, flatPreferenceCount: 0, unpreferredCount: 0, ngWarningCount: 0 }, 'native保存したscore集計');
}
async function backToLanding(fromMatching = false) {
  if (fromMatching) { await click('抽選へ戻る'); await waitFor('抽選画面へ戻る', () => findButton('応募データへ戻る') ? true : undefined); }
  await click('応募データへ戻る'); await waitFor('応募者画面へ戻る', () => findButton('応募管理へ戻る') ? true : undefined);
  await click('応募管理へ戻る');
  const dialog = await waitFor('作業破棄の確認', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
  assert(dialog.textContent?.includes('現在の作業を終了しますか？') && dialog.textContent.includes('明示保存済みの結果は残ります。'), '保存結果を残す作業破棄の確認がありません。');
  await click('破棄して応募管理へ戻る', dialog);
  await waitFor('応募管理開始へ戻る', () => textExists('開始する作業を選択してください。') ? true : undefined);
  equal(getCurrentSessionTimestamp(), null, '作業破棄後の実DB接続');
}
/** 故障前後の全業務行と採番値を読み、件数だけのrollback判定へ置き換えない。 */
async function sessionSnapshot() {
  const target = sessionTarget();
  return Promise.all(['applicants', 'applicant_casts', 'applicant_extra', 'lottery_results', 'session_workflow_state'].map(table => probeSelectSql<Record<string, unknown>>(target, `SELECT * FROM ${table} ORDER BY id`))
    .concat([probeSelectSql<Record<string, unknown>>(target, 'SELECT name, seq FROM sqlite_sequence ORDER BY name')]));
}
async function sharedSnapshot() {
  const target = sharedTarget();
  const saved = await probeSelectSql<Record<string, unknown>>(target, 'SELECT * FROM saved_results ORDER BY id');
  const data = await Promise.all(['meta', 'casts', 'cast_urls', 'cast_ng_entries', 'caution_users', 'cast_attendance', 'attendance_record_dates', 'cast_aliases', 'settings']
    .map(table => probeSelectSql<Record<string, unknown>>(target, `SELECT * FROM ${table} ORDER BY rowid`)));
  const sequence = await probeSelectSql<Record<string, unknown>>(target, 'SELECT name, seq FROM sqlite_sequence ORDER BY name');
  return { saved, data, sequence };
}
async function replaceLotteryThroughUi() {
  await click('抽選を実行'); const dialog = await waitFor('抽選結果の上書き確認', () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined);
  assert(dialog.textContent?.includes('抽選結果の上書き') && dialog.textContent.includes('画面上のマッチング結果も削除されます。'), '抽選の上書き確認が違います。');
  await click('上書き', dialog);
}
async function verifyLotteryReplacementFailure(input: WorkflowInputs) {
  await setCounter('抽選で選ぶ人数', 1); await replaceLotteryThroughUi();
  await waitFor('故障前の1名抽選確定', () => findButton('マッチングへ進む')?.disabled === false ? true : undefined);
  const oldResults = await getLotteryResults(); assert(oldResults.length === 1 && ['ui_alice', 'ui_bob'].includes(oldResults[0].x_id) && oldResults[0].is_guaranteed === 0, '故障前の旧抽選1名が違います。');
  await setCounter('抽選で選ぶ人数', 2);
  // rollback比較の基準は実条件保存後。通常経路では抽選処理自身がこのqueueを待つ。
  await flushSessionWorkflowWrites(getRequiredSessionContext());
  const beforeSession = await sessionSnapshot(); const beforeShared = await sharedSnapshot();
  // DELETEと1行目INSERTの後に2行目を失敗させ、transactionの途中状態を作る。
  await probeExecSql(sessionTarget(), "CREATE TRIGGER probe_fail_lottery_replace BEFORE INSERT ON lottery_results WHEN (SELECT count(*) FROM lottery_results) = 1 BEGIN SELECT RAISE(ABORT, 'probe_lottery_replace'); END");
  await replaceLotteryThroughUi();
  await waitFor('抽選結果の実書込失敗通知', () => textExists('抽選結果を保存できませんでした。直前の結果は保持されています。') ? true : undefined);
  equal(await sessionSnapshot(), beforeSession, '抽選置換失敗後の応募者・希望・追加列・旧結果・revision・採番値');
  equal(await sharedSnapshot(), beforeShared, '抽選置換失敗後の共有DB全業務行・固定snapshot・採番値'); await assertApplicants(input);
  equal(await getLotteryResults(), oldResults, '抽選置換失敗後に保持した旧当選者1名');
  assert(!(await getSessionWorkflowSnapshot()).isLotteryResultCurrent, '条件が変わった旧結果を現行結果として扱っています。');
  await click('閉じる');
  const resultTables = Array.from(document.querySelectorAll('table')).filter(table => visible(table) && table.querySelectorAll('th')[2]?.textContent?.trim() === '区分');
  assert(resultTables.length === 1, '故障後の抽選結果表がありません。');
  const expectedName = oldResults[0].x_id === 'ui_alice' ? '日本語アリス' : '日本語ボブ';
  equal(Array.from(resultTables[0].querySelectorAll('tbody tr')).map(row => Array.from(row.querySelectorAll('td')).slice(0, 3).map(cell => cell.textContent?.trim())), [[expectedName, '@' + oldResults[0].x_id, '抽選当選']], '復旧後の旧結果1名の表示');
  assert(findButton('マッチングへ進む')?.disabled === true && findButton('抽選結果を保存')?.disabled === true && findButton('抽選を実行')?.disabled === false, '故障後の旧結果で後続処理へ進めます。');
  await probeExecSql(sessionTarget(), 'DROP TRIGGER probe_fail_lottery_replace'); await replaceLotteryThroughUi();
  await waitFor('抽選置換の再試行完了', () => !document.querySelector('[role="dialog"]') && findButton('マッチングへ進む')?.disabled === false ? true : undefined);
  await assertApplicants(input); await assertLottery('M002'); equal(await sharedSnapshot(), beforeShared, '抽選置換再試行後の共有DB全業務行・固定snapshot・採番値');
}
async function verifyMatchingSaveFailure(input: WorkflowInputs) {
  const beforeSession = await sessionSnapshot(); const beforeShared = await sharedSnapshot();
  assert(beforeShared.saved.length === 1, 'matching故障前にM001の固定履歴がありません。'); await click('マッチング結果を保存');
  await waitFor('matchingの実書込失敗通知', () => textExists('マッチング結果を保存できませんでした。内容を確認して、もう一度お試しください。') ? true : undefined);
  equal(await sessionSnapshot(), beforeSession, 'matching保存失敗後の実session全業務行・revision・採番値');
  equal(await sharedSnapshot(), beforeShared, 'matching保存失敗後の共有DB全業務行・旧固定snapshot全文・採番値'); await assertLottery('M002');
  await click('閉じる'); assertMatchingDisplay();
  assert(findButton('マッチング結果を保存')?.disabled === false && findButton('結果のロックを解除')?.disabled === false && findButton('マッチングを実行')?.disabled === true && !findButton('保存済み'), 'matching保存失敗後の未保存・locked状態が違います。');
  assert(!textExists('この作業セッションでは結果を保存済みのため、マッチングの実行、結果の解除、再保存はできません。'), 'matching保存失敗を保存済みとして表示しています。');
  equal((await listEventSavedMatchingResults(input.event_name)).map(result => result.matchingTypeCode), ['M001'], 'matching保存失敗後の履歴一覧');
  await probeExecSql(sharedTarget(), 'DROP TRIGGER probe_fail_matching_save');
}
async function verifyLotterySaveFailure(input: WorkflowInputs) {
  const beforeSession = await sessionSnapshot(); const beforeShared = await sharedSnapshot();
  assert(beforeShared.saved.length === 3, 'lottery故障前に3方式の固定履歴がありません。'); await click('抽選結果を保存');
  await waitFor('lottery履歴の実書込失敗通知', () => textExists('抽選結果を保存できませんでした。') ? true : undefined);
  equal(await sessionSnapshot(), beforeSession, 'lottery履歴保存失敗後の実session全業務行・revision・採番値');
  equal(await sharedSnapshot(), beforeShared, 'lottery履歴保存失敗後の共有DB全業務行・旧固定snapshot全文・採番値'); await assertApplicants(input); await assertLottery('M000');
  equal(await listEventSavedLotteryResults(input.event_name), [], 'lottery保存失敗後の新規履歴なし'); await click('閉じる');
  assert(findButton('抽選結果を保存')?.disabled === false && findButton('抽選を実行')?.disabled === false && counter('抽選で選ぶ人数')?.getAttribute('aria-disabled') === 'false', 'lottery保存失敗後に再操作できません。');
  await probeExecSql(sharedTarget(), 'DROP TRIGGER probe_fail_lottery_save');
}
async function importAndDraw(input: WorkflowInputs, mode: MatchingTypeCode) {
  await openCard('応募データを新規で取り込む');
  const picker = await waitFor('本体のTSV input', () => document.querySelector<HTMLInputElement>('input[type="file"]') ?? undefined);
  assert(picker.accept === '.tsv,text/tab-separated-values', '本体のTSV選択境界が違います。');
  // OS dialogの操作は範囲外。選択後はnative File.text・実parser・本体callback・SQLを使う。
  const selected = new DataTransfer(); selected.items.add(new File([input.file_text], input.file_name, { type: 'text/tab-separated-values' }));
  picker.files = selected.files; picker.dispatchEvent(new Event('change', { bubbles: true }));
  await waitFor('本体の取込preview', () => textExists('2件を取り込めます') && textExists('日本語アリス') && textExists('日本語ボブ') ? true : undefined);
  assert(textExists('@ui_alice') && textExists('@ui_bob') && textExists('Alpha') && textExists('Beta'), '本体previewの本人情報・希望が違います。');
  await click('抽選へ進む'); await waitFor('新規sessionの抽選画面', () => findButton('抽選を実行') ? true : undefined);
  equal(getCurrentEventName(), input.event_name, '本体のevent接続');
  await rememberSession();
  await assertApplicants(input); equal((await getSessionWorkflowSnapshot()).state, defaultState, '本体の新規session初期条件');
  await click(modeLabels[mode]); await setCounter('抽選で選ぶ人数', 2);
  if (mode !== 'M000') { await setCounter('ラウンド数', 1); await setCounter('総テーブル数', 2); }
  await click('抽選を実行');
  const next = mode === 'M000' ? '抽選結果を保存' : 'マッチングへ進む';
  await waitFor('実抽選結果の確定', () => { const button = findButton(next); return button && !button.disabled ? true : undefined; });
  await assertLottery(mode);
}
async function runMatchingAndHistory(input: WorkflowInputs, mode: Exclude<MatchingTypeCode, 'M000'>, resultReady = false) {
  if (!resultReady) { await click('マッチングへ進む'); await click('マッチングを実行'); }
  await waitFor('実Workerからの結果', () => { const button = findButton('マッチング結果を保存'); return button && !button.disabled && textExists('希望順位の内訳') ? true : undefined; });
  assertMatchingDisplay();
  if (input.inject_failures && mode === 'M002') await check('actual-matching-save-failure-preserves-unsaved-result', () => verifyMatchingSaveFailure(input));
  await click('マッチング結果を保存');
  await waitFor('native matching保存通知', () => textExists('マッチング結果を保存しました。') ? true : undefined); await click('閉じる');
  await waitFor('matching保存後の操作制限', () => findButton('保存済み')?.disabled && findButton('マッチングを実行')?.disabled ? true : undefined);
  assert(!findButton('結果のロックを解除'), '保存後に結果を解除できます。');
  assert(textExists('この作業セッションでは結果を保存済みのため、マッチングの実行、結果の解除、再保存はできません。'), 'matching保存後のreadonly案内が違います。');
  const summaries = await listEventSavedMatchingResults(input.event_name); const saved = summaries[0];
  assert(saved?.matchingTypeCode === mode && saved.winnerCount === 2 && /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2} マッチング結果（2名）$/.test(saved.label), 'native matchingの保存見出しが違います。');
  const detail = await getEventSavedMatchingResult(input.event_name, { savedResultId: saved.savedResultId }); assertMatchingSnapshot(detail.snapshot, input);
  await backToLanding(true); await openCard('保存済みマッチング結果を見る'); await openSavedResult('matching', saved.savedResultId);
  await waitFor('native保存履歴の再表示', () => findButton('一覧へ戻る') && textExists('希望順位の内訳') ? true : undefined);
  assertMatchingDisplay(); assert(!findButton('マッチングを実行') && !findButton('マッチング結果を保存'), '履歴画面に作業操作が残っています。');
  await click('一覧へ戻る'); await waitFor('履歴一覧へ戻る', () => document.getElementById(`saved-matching-${saved.savedResultId}-action`) ? true : undefined);
  const header = document.querySelector('main header'); assert(header, '履歴画面のheaderがありません。'); await click('応募管理へ戻る', header);
  await waitFor('履歴から応募管理開始', () => textExists('開始する作業を選択してください。') ? true : undefined);
}
async function runLotterySaveAndRestore(input: WorkflowInputs) {
  assert(!findButton('マッチングへ進む'), '抽選のみでmatchingへ進めます。');
  if (input.inject_failures) await check('actual-lottery-save-failure-preserves-unsaved-result', () => verifyLotterySaveFailure(input));
  await click('抽選結果を保存');
  await waitFor('native lottery保存通知', () => textExists('抽選結果を保存しました。') ? true : undefined); await click('閉じる');
  await waitFor('lottery保存後の操作制限', () => findButton('抽選を実行')?.disabled && findButton('抽選結果を保存')?.disabled ? true : undefined);
  const results = await listEventSavedLotteryResults(input.event_name); equal(results.length, 1, 'native lottery保存数'); const saved = results[0];
  equal([saved.matchingTypeCode, saved.lotteryCount, saved.guaranteedCount, saved.winnerCount], ['M000', 2, 0, 2], 'native lottery保存見出し');
  await backToLanding(); await openCard('保存した抽選結果から開始'); await openSavedResult('lottery', saved.savedResultId);
  await waitFor('保存抽選の実session復元', () => findButton('抽選を実行')?.disabled && findButton('応募データへ戻る') ? true : undefined);
  await rememberSession();
  await assertApplicants(input); await assertLottery('M000');
  assert(counter('抽選で選ぶ人数')?.getAttribute('aria-disabled') === 'true' && findButton('抽選のみ')?.disabled && !findButton('マッチングへ進む'), '復元した抽選条件を変更できます。');
  assert(textExists('この取込データには保存済み結果があるため、応募データと抽選条件は変更できません。保存済みの抽選結果を確認できます。'), '保存抽選復元後のreadonly案内が違います。');
  await backToLanding();
}
async function matchingReady() {
  await waitFor('実Worker結果の画面復帰', () => findButton('マッチング結果を保存')?.disabled === false && textExists('希望順位の内訳') ? true : undefined);
  assertMatchingDisplay();
}
async function unlockMatching() { await click('結果のロックを解除'); await waitFor('同じ条件での再実行可能状態', () => findButton('マッチングを実行')?.disabled === false ? true : undefined); }
async function matchingFailed(message: string) {
  await waitFor('Worker事前確認・故障・中断の独立文言', () => textExists(message) ? true : undefined); await click('閉じる');
  await waitFor('Worker事前確認・故障・中断後の操作復帰', () => findButton('マッチングを実行')?.disabled === false ? true : undefined);
  assert(!findButton('マッチング結果を保存') && !findButton('結果のロックを解除') && !textExists('希望順位の内訳'), '失敗後に保存可能な結果が残っています。');
}
/** 実Workerの故障後も、抽選・応募者・共有DBを保持して同じ作業を再実行できることを確認する。 */
async function runWorkerLifecycle(input: WorkflowInputs) {
  const boundary = observeMatchingWorkers(); const deadlines = observeWorkerDeadlines();
  try {
    await check('actual-import-and-lottery-M001', () => importAndDraw(input, 'M001'));
    await click('マッチングへ進む'); await flushSessionWorkflowWrites(getRequiredSessionContext());
    const beforeSession = await sessionSnapshot(); const beforeShared = await sharedSnapshot();
    const preserved = async () => { equal(await sessionSnapshot(), beforeSession, 'Worker故障・中断後のsession全業務行と採番値'); equal(await sharedSnapshot(), beforeShared, 'Worker故障・中断後の共有DB全業務行と採番値'); };
    const resultReady = async () => { await matchingReady(); await preserved(); };
    const reset = unlockMatching;
    const failed = async (message: string) => { await matchingFailed(message); await preserved(); };
    // 実時間の30秒待機を他の故障操作と別caseへ分け、Browser監視60秒の条件を維持する。
    if (!input.worker_deadline) {
      let cancelled!: Awaited<ReturnType<typeof boundary.expect>>;
      await check('actual-worker-cancel-preserves-data', async () => {
        const started = boundary.expect('hold'); await click('マッチングを実行'); cancelled = await started;
        await within(cancelled.response, 10000, '中断前の実Worker応答'); assertNativeCompletion(cancelled);
        assert(textExists('マッチング中…（最長30秒）'), '中断前の実行中表示がありません。'); await click('キャンセル');
        await failed('マッチングをキャンセルしました。'); equal(cancelled.terminateCalls, 1, '中断による実Worker終了回数');
      });
      await check('controlled-old-worker-reply-does-not-replace-new-result', async () => {
        const started = boundary.expect('hold'); await click('マッチングを実行'); const current = await started;
        await within(current.response, 10000, '再実行した実Worker応答'); assertNativeCompletion(current);
        boundary.relay(cancelled); await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        assert(textExists('マッチング中…（最長30秒）') && !textExists('希望順位の内訳'), '旧Worker応答が新しい実行中状態を上書きしました。');
        equal([cancelled.terminateCalls, current.terminateCalls], [1, 0], '旧応答配送時の実Worker終了回数'); await preserved();
        boundary.relay(current); await resultReady(); equal(current.terminateCalls, 1, '現行応答での実Worker終了回数'); await reset();
      });
      for (const mode of ['worker-error', 'asset-error', 'clone-error'] as const) {
        await check(`actual-worker-${mode}-and-retry`, async () => {
          const started = boundary.expect(mode); await click('マッチングを実行'); const fault = await started;
          if (mode !== 'clone-error') await within(fault.response, 10000, '実Workerの故障通知');
          await failed('マッチングを完了できませんでした。画面を開き直してから再実行してください。');
          equal(fault.terminateCalls, 1, '実故障によるWorker終了回数');
          if (mode === 'worker-error') equal(fault.message, { type: 'error' }, '本体Workerが例外を処理した応答');
          else if (mode === 'asset-error') equal([fault.nativeErrors, fault.nativeMessages], [1, 0], '実asset読込失敗のErrorEvent');
          else equal([fault.cloneErrorName, fault.nativeMessages, fault.nativeErrors], ['DataCloneError', 0, 0], 'native postMessageのclone失敗');
          const retryStarted = boundary.expect('normal'); await click('マッチングを実行'); const retry = await retryStarted;
          await within(retry.response, 10000, '故障後の実Worker再試行'); assertNativeCompletion(retry); await resultReady();
          equal(retry.terminateCalls, 1, '再試行完了後の実Worker終了回数'); await reset();
        });
      }
    } else await check('actual-worker-30-second-deadline-and-retry', async () => {
      const started = boundary.expect('hold'); await click('マッチングを実行'); const timed = await started;
      await within(timed.response, 10000, '期限確認用の実Worker応答'); assertNativeCompletion(timed);
      // 本体の30秒timerを実時間で待つ。DOM待機10秒・Browser監視60秒・子process監視120秒は変更しない。
      await within(timed.stopped, 35000, '本体30秒期限による実Worker終了');
      assert(typeof timed.stoppedAt === 'number' && typeof timed.postedAt === 'number', 'Worker計測時刻が記録されていません。');
      const elapsed = timed.stoppedAt - timed.postedAt; assert(elapsed >= 29900 && elapsed < 35000, `本体30秒timerの実測値が違います: ${elapsed}`);
      await failed('マッチング処理が30秒以内に完了しませんでした。もう一度実行してください。');
      boundary.relay(timed); await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      assert(findButton('マッチングを実行')?.disabled === false && !textExists('希望順位の内訳'), '期限切れの旧応答で結果が復活しました。'); await preserved();
      const retryStarted = boundary.expect('normal'); await click('マッチングを実行'); const retry = await retryStarted;
      await within(retry.response, 10000, '期限切れ後の実Worker再試行'); assertNativeCompletion(retry); await resultReady();
    });
    if (!input.worker_deadline) {
      const retryStarted = boundary.expect('normal'); await click('マッチングを実行'); const retry = await retryStarted;
      await within(retry.response, 10000, '故障caseの保存前の実Worker再試行'); assertNativeCompletion(retry); await resultReady();
    }
    await check(input.worker_deadline ? 'actual-worker-deadline-recovered-save-and-history' : 'actual-worker-recovered-save-and-history', () => runMatchingAndHistory(input, 'M001', true));
    equal(sessions.size, 1, '故障・中断・再試行を同じsessionで行う');
    const modes = input.worker_deadline ? ['hold', 'normal'] : ['hold', 'hold', 'worker-error', 'normal', 'asset-error', 'normal', 'clone-error', 'normal', 'normal'];
    equal(boundary.records.map(record => [record.mode, record.postCalls, record.terminateCalls]), modes.map(mode => [mode, 1, 1]), '本体が生成・要求・終了した全Worker');
    equal(deadlines.records.map(record => [record.milliseconds, record.clearCalls]), modes.map(() => [30000, 1]), '中断・故障・正常完了・期限ごとの本体timer生成と解除');
    return { observations: workerEvidence(boundary.records), deadlines: deadlines.records, same_session_preserved: true, shared_rows_preserved: true, recovered_snapshot_verified: true,
      response_delivery_controlled: true, natural_post_termination_delivery_verified: false, active_computation_abort_verified: false, unmount_verified: false };
  } finally { boundary.restore(); deadlines.restore(); }
}
/** 実DBの読込故障・repository書込みと旧Worker結果の競合を、本体画面と独立SQLで照合する。 */
async function runWorkerContext(input: WorkflowInputs) {
  const boundary = observeMatchingWorkers();
  try {
    await check('actual-context-import-and-lottery-M001', () => importAndDraw(input, 'M001'));
    await click('マッチングへ進む'); const context = getRequiredSessionContext(); await flushSessionWorkflowWrites(context);
    const beforeSession = await sessionSnapshot(); const beforeShared = await sharedSnapshot();
    const preserved = async () => { equal(await sessionSnapshot(), beforeSession, 'Worker競合後のsession全業務行と採番値'); equal(await sharedSnapshot(), beforeShared, 'Worker競合後の共有DB全業務行と採番値'); };
    const start = async (mode: 'normal' | 'hold') => {
      const pending = boundary.expect(mode); await click('マッチングを実行'); const record = await pending;
      await within(record.response, 10000, '実Workerの競合確認用応答'); assertNativeCompletion(record); return record;
    };
    const retry = async (reset = true) => { const record = await start('normal'); await matchingReady(); equal(record.terminateCalls, 1, '再試行後の実Worker終了'); await preserved(); if (reset) await unlockMatching(); };
    const changedMessage = 'マッチング中に条件が変更されたため、結果を反映しませんでした。現在の条件で再実行してください。';
    await check('actual-preflight-sql-read-failure-and-retry', async () => {
      const target = sessionTarget(); const schemaSql = 'SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name';
      const schema = await probeSelectSql<{ type: string; name: string; tbl_name: string; sql: string | null }>(target, schemaSql);
      const workflowSchema = schema.find(row => row.type === 'table' && row.name === 'session_workflow_state');
      const workflowSql = workflowSchema?.sql;
      assert(typeof workflowSql === 'string' && workflowSql.startsWith('CREATE TABLE session_workflow_state ('), '現行workflowのDDLではありません。');
      // RENAMEでSQLiteが付けるtable名の引用符だけを独立した期待値へ反映する。列と制約のSQL全文は保持する。
      const expectedSchema = schema.map(row => row === workflowSchema ? { ...row, sql: workflowSql.replace('CREATE TABLE session_workflow_state (', 'CREATE TABLE "session_workflow_state" (') } : row);
      const columns = await probeSelectSql(target, 'PRAGMA table_xinfo(session_workflow_state)');
      await probeExecSql(target, 'ALTER TABLE session_workflow_state RENAME TO probe_unavailable_workflow');
      try {
        let readFailure = ''; try { await getSessionWorkflowSnapshot(); } catch (error) { readFailure = String(error); }
        assert(readFailure.includes("必要なテーブル 'session_workflow_state' がありません") || readFailure.includes('no such table: session_workflow_state'), '実SQLiteのworkflow読込故障ではありません。');
        await click('マッチングを実行'); await matchingFailed('抽選条件を確認できませんでした。抽選画面を開き直してください。');
        equal(boundary.records.length, 0, '事前読込故障時はWorkerを生成しない'); equal(await sharedSnapshot(), beforeShared, '事前読込故障時の共有DB保持');
      } finally { await probeExecSql(target, 'ALTER TABLE probe_unavailable_workflow RENAME TO session_workflow_state'); }
      equal(await probeSelectSql(target, schemaSql), expectedSchema, '故障除去後のtable名引用符以外のschema全文');
      equal(await probeSelectSql(target, 'PRAGMA table_xinfo(session_workflow_state)'), columns, '故障除去後の列・型・既定値・主key'); await preserved(); await retry();
    });
    await check('actual-session-write-rejects-old-worker-result-and-retry', async () => {
      const record = await start('hold'); const activity = captureSessionWriteActivity(context); const workflow = await getSessionWorkflowSnapshot();
      // 値を変えない実commandでも書込み世代は進む。DB行の保持と要求の鮮度を別々に確認する。
      await persistSessionWorkflowState(workflow.state, context); await flushSessionWorkflowWrites(context);
      equal(captureSessionWriteActivity(context), { ...activity, sessionVersion: activity.sessionVersion + 2 }, '実session commandの開始・完了による書込み世代'); await preserved();
      boundary.relay(record); await matchingFailed(changedMessage); equal(record.terminateCalls, 1, 'session書込み後の旧Worker終了'); await preserved(); await retry();
    });
    await check('actual-event-write-rejects-old-worker-result-and-retry', async () => {
      const record = await start('hold'); const activity = captureSessionWriteActivity(context); const expected = structuredClone(beforeShared);
      const casts = expected.data[1]; const alpha = casts.find(row => row.id === input.alpha_id); assert(alpha && alpha.memo === null, '共有DBの故障前cast行が違います。');
      alpha.memo = '競合検証のメモ';
      await updateCastFields(input.alpha_id, { memo: '競合検証のメモ' });
      equal(captureSessionWriteActivity(context), { ...activity, eventVersion: activity.eventVersion + 2 }, '実event commandの開始・完了による書込み世代');
      equal(await sharedSnapshot(), expected, '共有DBのmemoだけを更新する'); equal(await sessionSnapshot(), beforeSession, '共有書込み時のsession保持');
      boundary.relay(record); await matchingFailed(changedMessage); equal(record.terminateCalls, 1, 'event書込み後の旧Worker終了');
      equal(await sharedSnapshot(), expected, '旧結果拒否後の共有DB全業務行'); equal(await sessionSnapshot(), beforeSession, '旧結果拒否後のsession全業務行');
      await updateCastFields(input.alpha_id, { memo: undefined }); await preserved(); await retry();
    });
    await check('actual-cancel-navigation-remount-rejects-old-reply', async () => {
      const record = await start('hold');
      assert(textExists('マッチング中…（最長30秒）') && !findButton('抽選へ戻る'), '実行中modalの外へ通常操作で移動できます。');
      await click('キャンセル'); await matchingFailed('マッチングをキャンセルしました。'); equal(record.terminateCalls, 1, '画面移動前のWorker終了');
      await click('抽選へ戻る'); await waitFor('キャンセル後の抽選画面', () => findButton('応募データへ戻る') ? true : undefined);
      boundary.relay(record); await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      assert(!textExists('希望順位の内訳') && !findButton('マッチング結果を保存'), '画面を離れた後に旧結果が反映されました。'); await preserved();
      await click('マッチングへ進む'); await matchingFailed('マッチングをキャンセルしました。'); await preserved(); await retry(false);
    });
    await check('actual-context-recovered-save-and-history', () => runMatchingAndHistory(input, 'M001', true));
    equal(sessions.size, 1, 'DB故障と書込み競合を同じsessionで行う');
    equal(boundary.records.map(record => [record.mode, record.postCalls, record.terminateCalls]), [['normal', 1, 1], ['hold', 1, 1], ['normal', 1, 1], ['hold', 1, 1], ['normal', 1, 1], ['hold', 1, 1], ['normal', 1, 1]], '全Workerの生成・送信・終了');
    return { observations: workerEvidence(boundary.records), preflight_fault_recovered: true, session_write_rejected: true, event_write_rejected: true, cancel_then_navigation_verified: true,
      same_session_preserved: true, shared_rows_restored: true, recovered_snapshot_verified: true, response_delivery_controlled: true,
      natural_post_termination_delivery_verified: false, active_computation_abort_verified: false, unmount_during_active_request_verified: false };
  } finally { boundary.restore(); }
}
async function runWorkerUnmount(input: WorkflowInputs) {
  const lifetime = await import('./matching-lifetime-fixture'); const boundary = observeMatchingWorkers(); const deadlines = observeWorkerDeadlines();
  try {
    await check('actual-unmount-import-and-lottery-M001', () => importAndDraw(input, 'M001')); await click('マッチングへ進む');
    const context = getRequiredSessionContext(); await flushSessionWorkflowWrites(context);
    const beforeSession = await sessionSnapshot(); const beforeShared = await sharedSnapshot(); const beforeProvider = lifetime.matchingProviderState();
    equal(beforeProvider, { event: input.event_name, session: context.timestamp, lotteryCurrent: true, winners: ['ui_alice', 'ui_bob'], result: false, tables: false, summary: false, locked: false, saved: false, error: null }, '解除前の本体Provider状態');
    const preserved = async () => { equal(getRequiredSessionContext(), context, '同じsession接続と世代'); equal(await sessionSnapshot(), beforeSession, '解除前後のsession全行・採番値'); equal(await sharedSnapshot(), beforeShared, '解除前後の共有全行・採番値'); };
    const start = async (mode: 'normal' | 'hold') => { const pending = boundary.expect(mode); await click('マッチングを実行'); const record = await pending; await within(record.response, 10000, '解除確認用の実Worker応答'); assertNativeCompletion(record); return record; };
    let old!: Awaited<ReturnType<typeof start>>;
    await check('actual-active-request-unmount-stops-worker-and-deadline', async () => {
      old = await start('hold'); assert(textExists('マッチング中…（最長30秒）'), '解除前に有効な要求がありません。');
      equal([old.terminateCalls, deadlines.records.length, deadlines.records[0]?.clearCalls], [0, 1, 0], '解除前の実Workerと本体timer');
      equal(lifetime.matchingProviderState(), beforeProvider, '応答未反映の本体Provider'); await preserved();
      lifetime.setMatchingPageMounted(false); await within(old.stopped, 10000, 'React cleanupによる実Worker終了');
      await waitFor('本体MatchingPageの解除', () => !textExists('マッチング中…（最長30秒）') && !findButton('マッチングを実行') ? true : undefined);
      equal([old.terminateCalls, deadlines.records[0].clearCalls], [1, 1], 'cleanupで一度だけ終了・timer解除');
      equal(lifetime.matchingProviderState(), beforeProvider, 'Page解除後の本体Provider保持'); await preserved();
    });
    await check('actual-active-unmount-remount-rejects-old-reply', async () => {
      lifetime.setMatchingPageMounted(true); await waitFor('同じsessionのPage再表示', () => findButton('マッチングを実行')?.disabled === false ? true : undefined);
      equal(lifetime.matchingProviderState(), beforeProvider, '再表示時に結果・通知を作らない'); await preserved();
      const current = await start('hold'); boundary.relay(old); await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      equal(lifetime.matchingProviderState(), beforeProvider, '新要求待機中に旧結果を反映しない');
      equal([old.terminateCalls, current.terminateCalls, deadlines.records[0].clearCalls, deadlines.records[1]?.clearCalls], [1, 0, 1, 0], '旧応答が新Workerとtimerを停止しない');
      assert(textExists('マッチング中…（最長30秒）'), '旧応答で新要求の待機が解除されました。'); await preserved();
      boundary.relay(current); await matchingReady(); equal([current.terminateCalls, deadlines.records[1].clearCalls], [1, 1], '再表示後の本体完了処理'); await preserved(); await unlockMatching();
    });
    await check('actual-unmount-normal-retry-save-and-history', async () => { const record = await start('normal'); await matchingReady(); equal(record.terminateCalls, 1, '再表示後の通常Worker終了'); await preserved(); await runMatchingAndHistory(input, 'M001', true); });
    equal(sessions.size, 1, '解除と再試行を同じsessionで行う');
    equal(boundary.records.map(record => [record.mode, record.postCalls, record.terminateCalls]), [['hold', 1, 1], ['hold', 1, 1], ['normal', 1, 1]], '解除検証の実Worker送信・終了');
    equal(deadlines.records.map(record => [record.milliseconds, record.clearCalls]), [[30000, 1], [30000, 1], [30000, 1]], '本体timerの生成・解除対応');
    return { observations: workerEvidence(boundary.records), deadlines: deadlines.records, active_request_unmount_verified: true, provider_preserved: true, same_session_preserved: true,
      session_rows_preserved: true, shared_rows_preserved: true, old_reply_rejected_during_new_request: true, recovered_snapshot_verified: true, parent_unmount_controlled: true, response_delivery_controlled: true,
      natural_post_termination_delivery_verified: false, active_computation_abort_verified: false, whole_app_root_unmount_verified: false };
  } finally { boundary.restore(); deadlines.restore(); }
}
async function run() {
  const text = document.getElementById('probe-input')?.textContent; assert(text, '専用入力がありません。'); const input = JSON.parse(text) as WorkflowInputs;
  await invoke('set_device_setting', { key: 'stargazer:lastLocation', value: JSON.stringify({ eventName: input.event_name }) }); await import('@/main');
  await waitFor('本体のevent初期接続', () => textExists('開始する作業を選択してください。') ? true : undefined);
  if (input.worker_lifecycle || input.worker_deadline) { const worker = await runWorkerLifecycle(input); finish(true, '', { worker }); return; }
  if (input.worker_context) { const worker_context = await runWorkerContext(input); finish(true, '', { worker_context }); return; }
  if (input.worker_unmount) { const worker_unmount = await runWorkerUnmount(input); finish(true, '', { worker_unmount }); return; }
  for (const mode of ['M001', 'M002', 'M003', 'M000'] as const) {
    await check(`actual-import-and-lottery-${mode}`, () => importAndDraw(input, mode));
    if (input.inject_failures && mode === 'M002') await check('actual-lottery-replace-failure-preserves-and-retries', () => verifyLotteryReplacementFailure(input));
    await check(mode === 'M000' ? 'actual-lottery-save-and-restore' : `actual-worker-save-and-history-${mode}`, () => mode === 'M000' ? runLotterySaveAndRestore(input) : runMatchingAndHistory(input, mode));
  }
  equal(sessions.size, 5, '4方式の新規取込と保存抽選の復元session'); finish(true);
}
void run().catch(error => finish(false, error instanceof Error ? error.stack ?? error.message : String(error)));
