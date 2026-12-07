import { invoke } from '@tauri-apps/api/core';
import { messages } from '@/messages/ja';

// 2接続モデル:
//   - 共有DB: イベント情報、キャスト、NG、要注意人物、出欠履歴、設定、保存済み結果を保持する。
//   - セッションDB: 現在の応募者、希望、追加列、抽選条件、抽選結果を保持する。
// セッションは必ずイベントに属するため、共有DBを先に開く。イベントを閉じると両接続を閉じる。
// SQLite アクセス自体はすべて Rust 側の型付き IPC command (rusqlite) が実行する。

let _eventName: string | null = null;
let _sessionTs: string | null = null;
let _connectionGeneration = 0;
let _eventConnectionGeneration = 0;

export async function openEvent(eventName: string): Promise<void> {
  await invoke<void>('verify_event_shared_db', { eventName });
  // 切替先を開けることを確認してから現在接続を閉じ、切替失敗による作業セッション喪失を防ぐ。
  if (_sessionTs !== null || _eventName !== null) await closeEvent();
  _eventName = eventName;
  _connectionGeneration += 1;
  _eventConnectionGeneration += 1;
}

export async function openSession(timestamp: string): Promise<void> {
  if (_eventName === null) {
    throw new Error(messages.database.eventNotOpen);
  }
  if (_sessionTs !== null) await closeSession();
  await invoke<void>('verify_session_db', { eventName: _eventName, timestamp });
  _sessionTs = timestamp;
  _connectionGeneration += 1;
}

export async function closeSession(): Promise<void> {
  if (_sessionTs === null) return;
  _sessionTs = null;
  _connectionGeneration += 1;
}

export async function closeEvent(): Promise<void> {
  if (_sessionTs !== null) await closeSession();
  if (_eventName === null) return;
  _eventName = null;
  _connectionGeneration += 1;
  _eventConnectionGeneration += 1;
}

export function getCurrentEventName(): string | null {
  return _eventName;
}

export function getCurrentSessionTimestamp(): string | null {
  return _sessionTs;
}

/** 同じイベント・timestampを開き直した場合も区別できる、接続世代番号を返す。 */
export function getCurrentConnectionGeneration(): number {
  return _connectionGeneration;
}

/** セッション接続の開閉では変化しない、イベント共有DB接続の世代番号を返す。 */
export function getCurrentEventConnectionGeneration(): number {
  return _eventConnectionGeneration;
}
