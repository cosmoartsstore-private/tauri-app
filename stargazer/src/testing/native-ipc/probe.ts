import { invoke } from '@tauri-apps/api/core';
import * as connection from '@/lib/db/database';
import * as applicants from '@/lib/db/repositories/applicantRepository';
import * as casts from '@/lib/db/repositories/castRepository';
import { getRequiredSessionContext } from '@/lib/db/repositories/commandContext';
import * as events from '@/lib/db/repositories/eventRepository';
import * as lottery from '@/lib/db/repositories/lotteryRepository';
import * as workflow from '@/lib/db/repositories/sessionWorkflowRepository';
import { initializeDeviceSettingsStorage } from '@/lib/deviceSettingsStorage';
import { cancelPreparedDataBackupRestore, commitPreparedDataBackupRestore, createDataBackupArchive, getDataBackupDeviceSettings, prepareDataBackupRestore } from '@/lib/tauri';
import type { UserBean } from '@/types/entities';
import { createNativeUiProbe, equal, probeExecSql, probeSelectSql } from './browser-dom';

interface ProbeInputs { event_name: string; other_event_name: string; data_root: string; backup_cancel_path: string | null }
const { checks, finish } = createNativeUiProbe();
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
async function rejected(action: () => Promise<unknown>, expected?: string) {
  try { await action(); } catch (error) { if (expected !== undefined) equal(String(error), expected, '拒否メッセージが異なります'); return; }
  throw new Error('失敗すべき操作が成功しました。');
}
async function check(name: string, action: () => Promise<void>) { await action(); checks.push(name); }
function windowsPath(path: string) { return path.replace(/^\\\\\?\\/, '').replace(/\\/g, '/').toLowerCase(); }

/** 接続を閉じた後に比較できるよう、両イベントの全業務行と採番値を実SQLiteから読む。 */
async function backupRows(event: string) {
  await connection.openEvent(event);
  try {
    const shared = { target: 'shared' as const, eventName: event };
    return await Promise.all(['meta', 'casts', 'cast_urls', 'cast_ng_entries', 'caution_users', 'cast_attendance', 'attendance_record_dates', 'cast_aliases', 'settings', 'saved_results', 'sqlite_sequence'].map(table => probeSelectSql(shared, `SELECT * FROM ${table} ORDER BY rowid`)));
  } finally { await connection.closeEvent(); }
}

/** SDK呼出しの完了後だけ、専用native observerでData・ZIP・pending・stagingの実状態を読む。 */
async function backupObservation(stage: string) {
  const endpoint = document.querySelector<HTMLMetaElement>('meta[name="stargazer-backup-observation"]')?.content;
  assert(endpoint, '準備取消しの専用観測先がありません。');
  const response = await fetch(endpoint, { method: 'POST', body: stage }); assert(response.ok, '準備取消しのnative観測が失敗しました。');
  return await response.json() as { data: unknown; zip_bytes: number[]; pending_token: string | null; staging: Record<string, unknown> };
}

/** ファイル選択取消しとは別に、実SDKから準備済みDataを取り消し、同じZIPで再準備・commitする。 */
async function runBackupCancellation(input: ProbeInputs) {
  const backupCancelPath = input.backup_cancel_path;
  assert(backupCancelPath, '準備取消しの専用ZIP pathがありません。');
  const settings = { stargazer_theme_id: 'dark', stargazer_theme_customization: null, stargazer_import_column_mappings: null, stargazer_applicant_display_columns: null, 'stargazer:lastLocation': JSON.stringify({ eventName: input.event_name }) };
  await initializeDeviceSettingsStorage();
  for (const [key, value] of Object.entries(settings)) await invoke('set_device_setting', { key, value });
  localStorage.setItem('stargazer-native-cancel-unrelated', '取消し対象外の日本語と"引用符"');
  const storage = Object.entries(localStorage).sort(([left], [right]) => left.localeCompare(right));
  const rows = await backupRows(input.event_name); const otherRows = await backupRows(input.other_event_name);
  let baseline!: Awaited<ReturnType<typeof backupObservation>>; let prepared!: Awaited<ReturnType<typeof prepareDataBackupRestore>>;
  let firstState!: Awaited<ReturnType<typeof backupObservation>>; let retry!: Awaited<ReturnType<typeof prepareDataBackupRestore>>;
  let retryState!: Awaited<ReturnType<typeof backupObservation>>;
  const storagePreserved = () => equal(Object.entries(localStorage).sort(([left], [right]) => left.localeCompare(right)), storage, '実SDK操作前後の対象外を含む全storage保持');
  await check('backup-through-real-sdk', async () => {
    equal(await getDataBackupDeviceSettings(), settings, '取得した端末設定5keyの独立期待値');
    await createDataBackupArchive(backupCancelPath, await getDataBackupDeviceSettings());
    baseline = await backupObservation('before-prepare'); assert(baseline.zip_bytes.length > 0 && baseline.pending_token === null, '保存したZIPまたは初期pendingが違います。');
    equal(baseline.staging, {}, '初期の一時Dataなし'); storagePreserved();
  });
  await check('prepared-restore-keeps-current-data', async () => {
    prepared = await prepareDataBackupRestore(backupCancelPath); assert(typeof prepared.restore_token === 'string' && prepared.restore_token.length > 0, '復元準備のtokenがありません。');
    firstState = await backupObservation('prepared'); equal(firstState.data, baseline.data, '復元準備後の現Data全byteとdirectory保持'); equal(firstState.zip_bytes, baseline.zip_bytes, '復元準備後の元ZIP保持');
    equal(firstState.pending_token, prepared.restore_token, 'SDK返却tokenと実pending'); equal(Object.keys(firstState.staging), [`.Data.restoring-${prepared.restore_token}`], '準備した一時Dataだけが存在する'); storagePreserved();
  });
  await check('wrong-cancel-token-keeps-prepared-data', async () => {
    await rejected(() => cancelPreparedDataBackupRestore(`wrong-${prepared.restore_token}`), '復元処理の識別情報が一致しません');
    equal(await backupObservation('wrong-cancel'), firstState, '誤token取消し後のData・ZIP・pending・staging全保持'); storagePreserved();
  });
  await check('second-prepare-keeps-original-token', async () => {
    await rejected(() => prepareDataBackupRestore(backupCancelPath), '別のバックアップが復元準備中です');
    equal(await backupObservation('second-prepare'), firstState, '二重prepare拒否後の元の準備状態保持');
  });
  await check('wrong-commit-token-keeps-prepared-data', async () => {
    await rejected(() => commitPreparedDataBackupRestore(`wrong-${prepared.restore_token}`), '復元処理の識別情報が一致しません');
    equal(await backupObservation('wrong-commit'), firstState, '誤token commit拒否後の全準備状態保持');
  });
  await check('cancel-restores-empty-pending-state', async () => {
    await cancelPreparedDataBackupRestore(prepared.restore_token); equal(await backupObservation('cancelled'), baseline, '正常取消し後の現Data・ZIP保持とpending・staging除去'); storagePreserved();
  });
  await check('cancelled-token-commit-rejected', async () => {
    await rejected(() => commitPreparedDataBackupRestore(prepared.restore_token), '検証済みの復元用Dataがありません');
    equal(await backupObservation('cancelled-commit'), baseline, '取消し済みcommit拒否後の保存状態保持');
  });
  await check('empty-pending-cancel-is-idempotent', async () => {
    await cancelPreparedDataBackupRestore(prepared.restore_token); equal(await backupObservation('empty-cancel'), baseline, 'pendingなしの再取消しで保存状態を変更しない');
  });
  await check('reprepare-after-cancel', async () => {
    retry = await prepareDataBackupRestore(backupCancelPath); assert(retry.restore_token !== prepared.restore_token, '再準備で旧tokenを再使用しています。');
    retryState = await backupObservation('reprepared'); equal(retryState.data, baseline.data, '再準備でも現Dataを保持'); equal(retryState.zip_bytes, baseline.zip_bytes, '再準備でも元ZIPを保持');
    equal(retryState.pending_token, retry.restore_token, '再準備のSDK tokenと実pending'); equal(Object.keys(retryState.staging), ['.Data.restoring-' + retry.restore_token], '再準備した一時Dataだけが存在する');
  });
  await check('stale-token-keeps-new-prepared-data', async () => {
    await rejected(() => cancelPreparedDataBackupRestore(prepared.restore_token), '復元処理の識別情報が一致しません');
    equal(await backupObservation('stale-cancel'), retryState, '旧token拒否後に新しいpendingとstagingを保持');
  });
  await check('commit-after-cancel-and-reprepare', async () => {
    equal(await commitPreparedDataBackupRestore(retry.restore_token), { settings, cleanup_warning: null }, '再準備後の実commit返却値');
    equal(await backupRows(input.event_name), rows, '再準備・commit後の全業務行と採番値'); equal(await backupRows(input.other_event_name), otherRows, '別イベントの全業務行保持');
    const expected = JSON.parse(JSON.stringify(baseline)) as Awaited<ReturnType<typeof backupObservation>> & { data: { files: Record<string, number[]> } };
    expected.data.files['.stargazer-settings-restore-token'] = Array.from(new TextEncoder().encode(retry.restore_token));
    const committed = await backupObservation('committed');
    equal(await getDataBackupDeviceSettings(), settings, '再準備・commit後の永続設定5種');
    expected.data.files['device-settings.db'] = (committed.data as { files: Record<string, number[]> }).files['device-settings.db'];
    equal(committed, expected, '業務Dataの全byte・ZIPを保持し、検証済みの設定DBと確定識別子を置換する'); storagePreserved();
    equal(await invoke('get_data_restore_token'), retry.restore_token, '復元したDataと一致する確定識別子');
    equal(await events.listEvents(), [input.event_name, input.other_event_name].sort(), '実commit後の2イベント');
  });
  finish(true, '', { backup_cancel: { actual_sdk: true, original_data_preserved: true, wrong_token_preserved: true, reprepare_and_commit_verified: true, all_storage_preserved: true, os_picker_verified: false, actual_frontend_main: false } });
}

async function run() {
  const text = document.getElementById('probe-input')?.textContent; assert(text, '専用のprobe入力がありません。');
  const input = JSON.parse(text) as ProbeInputs; let castId = 0; let otherCastId = 0; let timestamp = ''; let savedId = 0;
  if (input.backup_cancel_path !== null) { await runBackupCancellation(input); return; }
  await check('events-and-sql', async () => {
    equal(await events.listEvents(), [], '初期のイベント一覧');
    await rejected(() => events.createEvent('../outside'), 'イベント名には半角英数字・ハイフン・アンダースコアだけを使用できます');
    await events.createEvent(input.event_name); await events.createEvent(input.other_event_name);
    equal(await events.listEvents(), [input.event_name, input.other_event_name].sort(), '作成したイベント一覧');
    await connection.openEvent(input.event_name); equal(connection.getCurrentEventName(), input.event_name, '現在のイベント');
    const shared = { target: 'shared' as const, eventName: input.event_name };
    const files = await probeSelectSql<{ name: string; file: string }>(shared, 'PRAGMA database_list');
    equal(windowsPath(files.find(file => file.name === 'main')?.file ?? ''), windowsPath(input.data_root + '/' + input.event_name + '/shared/db/stargazer.db'), '共有DBの実接続先');
    equal(await probeSelectSql<{ foreign_keys: number }>(shared, 'PRAGMA foreign_keys'), [{ foreign_keys: 1 }], '外部キーの有効化');
    await events.setEventMeta({ notes: '日本語のメモ\n"保持"', photo_data_url: 'data:image/png;base64,AQ==' });
    await events.setEventMeta({ photo_data_url: null });
    equal(await events.getEventMeta(), { notes: '日本語のメモ\n"保持"', photo_data_url: null }, '型付きIPC経由のメモ');
    equal(await events.getEventMetaReadOnly(input.event_name), { notes: '日本語のメモ\n"保持"', photo_data_url: null }, 'read-only command経由のメモ');
  });
  await check('cast-repository', async () => {
    castId = await casts.insertCast({ name: '希望キャスト', aliases: ['別名義'], is_present: true, memo: '初期メモ',
      contact_urls: ['https://example.com/owned', '@contact'], ng_entries: [{ username: '対象者', accountId: '@blocked', notes: '保持する理由' }] });
    otherCastId = await casts.insertCast({ name: '別のキャスト', is_present: false });
    assert(Number.isInteger(castId) && otherCastId > castId, 'キャストの安定IDが返っていません。');
    await casts.updateCastFields(castId, { memo: '更新したメモ' });
    const registered = (await casts.getAllCasts()).find(cast => cast.id === castId); assert(registered, '保存したキャストがありません。');
    equal([registered.name, registered.aliases, registered.is_present, registered.memo, registered.contact_urls, registered.ng_entries],
      ['希望キャスト', ['別名義'], true, '更新したメモ', ['https://example.com/owned', '@contact'], [{ username: '対象者', accountId: 'blocked', notes: '保持する理由' }]], '関連行と部分更新の保持');
  });
  await check('session-repository', async () => {
    const users: UserBean[] = [
      { name: '確定応募者', x_id: '@guaranteed', casts: ['希望キャスト'], cast_ids: [castId], preference_mode: 'ranked', is_guaranteed: true, raw_extra: [{ key: '追加列', value: '日本語\n"保持"' }] },
      { name: '抽選応募者', x_id: '@lottery', casts: ['別のキャスト', '希望キャスト'], cast_ids: [otherCastId, castId], preference_mode: 'flat', raw_extra: [] },
    ];
    timestamp = await events.createImportSession(input.event_name, users); assert(/^\d{14}$/.test(timestamp), 'sessionのtimestampが不正です。');
    await connection.openSession(timestamp); const session = { target: 'session' as const, eventName: input.event_name, timestamp };
    const files = await probeSelectSql<{ name: string; file: string }>(session, 'PRAGMA database_list');
    equal(windowsPath(files.find(file => file.name === 'main')?.file ?? ''), windowsPath(input.data_root + '/' + input.event_name + '/' + timestamp + '/db/stargazer.db'), 'sessionの実接続先');
    const loaded = await applicants.loadApplicants(); equal(loaded.map(user => [user.name, user.x_id, user.casts, user.cast_ids, user.preference_mode, user.is_guaranteed, user.raw_extra]),
      [['確定応募者', 'guaranteed', ['希望キャスト'], [castId], 'ranked', true, [{ key: '追加列', value: '日本語\n"保持"' }]], ['抽選応募者', 'lottery', ['別のキャスト', '希望キャスト'], [otherCastId, castId], 'flat', false, []]], '応募者の現行保存形式');
    const first = loaded[0].id; assert(first !== undefined, '応募者の安定IDがありません。'); const context = getRequiredSessionContext();
    const before = await applicants.loadApplicants(); await rejected(() => applicants.updateApplicantCastPreferences(first, [999_999], context));
    equal(await applicants.loadApplicants(), before, '不正な希望ID拒否後の保存保持');
    const tables = ['applicants', 'applicant_casts', 'applicant_extra', 'lottery_results', 'session_workflow_state', 'sqlite_sequence'];
    const snapshot = () => Promise.all(tables.map(table => probeSelectSql(session, `SELECT * FROM ${table} ORDER BY rowid`)));
    const storedBefore = await snapshot();
    await probeExecSql(session, "CREATE TRIGGER browser_preference_failure AFTER INSERT ON applicant_casts BEGIN SELECT RAISE(ABORT, '専用の希望保存失敗'); END");
    try {
      await rejected(() => applicants.updateApplicantCastPreferences(first, [otherCastId], context), '希望キャストの保存に失敗しました: 専用の希望保存失敗');
      equal(await snapshot(), storedBefore, '希望保存の実失敗で削除・挿入・採番を全てrollback');
      equal(await applicants.loadApplicants(), before, '実保存失敗後のrepository再読込');
    } finally { await probeExecSql(session, 'DROP TRIGGER browser_preference_failure'); }
    const firstWrite = applicants.updateApplicantCastPreferences(first, [otherCastId], context);
    const lastWrite = applicants.updateApplicantCastPreferences(first, [castId], context); await Promise.all([firstWrite, lastWrite]);
    equal((await applicants.loadApplicants())[0].cast_ids, [castId], 'repository queueの呼出順');
  });
  await check('workflow-and-lottery', async () => {
    const context = getRequiredSessionContext(); const state = { matchingTypeCode: 'M001' as const, lotteryCount: 1, rotationCount: 3, totalTables: 2,
      usersPerTable: 1, castsPerRotation: 1, reserveSameDaySlots: false, sameDaySlotCount: 0, sameDaySlotUnit: 'table' as const };
    await workflow.persistSessionWorkflowState(state, context); const before = await workflow.getSessionWorkflowSnapshot();
    equal(before.state, state, '条件DTOの保存'); equal(before.isLotteryResultCurrent, false, '抽選前の状態');
    await rejected(() => workflow.persistSessionWorkflowState({ ...state, lotteryCount: 0 }, context), '抽選・マッチング条件の数値が範囲外です');
    equal(await workflow.getSessionWorkflowSnapshot(), before, '条件拒否後の保存保持');
    const winners = [{ x_id: '@guaranteed', is_guaranteed: true }, { x_id: '@lottery', is_guaranteed: false }];
    await rejected(() => lottery.replaceLotteryResults(winners, before.conditionRevision - 1, context));
    equal(await lottery.getLotteryResults(), [], '旧revisionの拒否後に結果を保存しない');
    await lottery.replaceLotteryResults(winners, before.conditionRevision, context);
    equal(await lottery.getLotteryResults(), [{ is_guaranteed: 1, x_id: 'guaranteed' }, { is_guaranteed: 0, x_id: 'lottery' }], '実SQLで読み込んだ当選者');
    equal((await workflow.getSessionWorkflowSnapshot()).isLotteryResultCurrent, true, '現在の条件に対応した抽選結果');
    savedId = await lottery.saveLotteryResult('保存した抽選', context); assert(savedId > 0, '保存結果IDが返っていません。');
    const summaries = await lottery.listEventSavedLotteryResults(input.event_name); equal(summaries.length, 1, '保存結果の件数');
    equal([summaries[0].savedResultId, summaries[0].label, summaries[0].matchingTypeCode, summaries[0].lotteryCount, summaries[0].guaranteedCount, summaries[0].winnerCount],
      [savedId, '保存した抽選', 'M001', 1, 1, 2], '保存結果の実返却DTO');
  });
  await check('saved-snapshot-and-close', async () => {
    await connection.closeSession();
    equal(connection.getCurrentSessionTimestamp(), null, 'sessionの解除'); await rejected(() => applicants.loadApplicants());
    equal((await casts.getAllCasts()).length, 2, 'session解除後も共有接続を保持');
    await events.discardSession(input.event_name, timestamp); await casts.renameCast(castId, '改名済みキャスト');
    const restored = await lottery.createSessionFromSavedLotteryForLifecycle(input.event_name, { savedResultId: savedId }); await connection.openSession(restored);
    equal((await applicants.loadApplicants())[0].casts, ['改名済みキャスト'], '安定IDから現在のキャスト名を解決');
    equal(await lottery.getLotteryResults(), [{ is_guaranteed: 1, x_id: 'guaranteed' }, { is_guaranteed: 0, x_id: 'lottery' }], '保存snapshotの当選者');
    equal(await probeSelectSql<{ is_lottery_read_only: number }>({ target: 'session', eventName: input.event_name, timestamp: restored }, 'SELECT is_lottery_read_only FROM session_workflow_state'), [{ is_lottery_read_only: 1 }], '復元sessionの読取専用状態');
    const before = await applicants.loadApplicants(); const first = before[0].id; assert(first !== undefined, '復元した応募者IDがありません。');
    await rejected(() => applicants.updateApplicantCastPreferences(first, [otherCastId], getRequiredSessionContext()));
    equal(await applicants.loadApplicants(), before, '読取専用sessionの更新拒否後の保存保持');
    await connection.closeSession(); await events.discardSession(input.event_name, restored);
    equal((await lottery.listEventSavedLotteryResults(input.event_name))[0].savedResultId, savedId, '作業破棄後も保存snapshotを保持');
  });
  await check('event-lifecycle-and-invalid-ipc', async () => {
    await rejected(() => invoke('rename_event', { old_name: input.other_event_name, new_name: 'unexpected' }));
    equal(await events.listEvents(), [input.event_name, input.other_event_name].sort(), '誤った引数でイベントを変更しない');
    const generation = connection.getCurrentConnectionGeneration(); await connection.closeEvent();
    equal([connection.getCurrentEventName(), connection.getCurrentSessionTimestamp()], [null, null], '接続stateの解除');
    assert(connection.getCurrentConnectionGeneration() > generation, '接続解除で世代が更新されていません。');
    await rejected(() => casts.getAllCasts());
    await events.renameEvent(input.other_event_name, 'BrowserRenamed'); await events.deleteEvent('BrowserRenamed');
    equal(await events.listEvents(), [input.event_name], '接続解除後の改名・削除');
  });
  finish(true);
}

window.addEventListener('error', event => finish(false, event.error instanceof Error ? event.error.stack ?? event.error.message : event.message));
window.addEventListener('unhandledrejection', event => finish(false, String(event.reason)));
run().catch(error => finish(false, error instanceof Error ? error.stack ?? error.message : String(error)));
