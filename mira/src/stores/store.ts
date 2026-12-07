import type { MiraSettings, ScheduleNotification, TabId } from '@/types/mira';

// ストア変更時のコールバック型（新値・旧値を受け取る）
type Listener<T> = (value: T, prev: T) => void;

// 値を保持しつつ変更を購読できるシンプルなリアクティブストア。
export class Store<T> {
  private value: T;
  private listeners = new Set<Listener<T>>();

  constructor(initial: T) {
    this.value = initial;
  }

  // 現在の値を返す（同期的・副作用なし）
  get(): T {
    return this.value;
  }

  // 値を更新して全リスナーに新値・旧値を通知する。
  // 参照同一 (Object.is) の場合は通知をスキップし、例外を投げたリスナーは自動解除して後続を継続する。
  set(next: T): void {
    if (Object.is(next, this.value)) return;
    const prev = this.value;
    this.value = next;
    this.notify(next, prev);
  }

  // 複数フィールドを 1 回の通知でまとめて更新する (オブジェクト型 T 限定)。
  batchSet(updates: Partial<T>): void {
    if (this.value === null || typeof this.value !== 'object') {
      throw new TypeError('[Store] batchSet requires an object-typed Store value');
    }
    const prev = this.value;
    let changed = false;
    for (const key of Object.keys(updates) as (keyof T)[]) {
      const nextVal = updates[key];
      if (nextVal !== undefined && !Object.is((prev as T)[key], nextVal)) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    const filtered: Partial<T> = {};
    for (const key of Object.keys(updates) as (keyof T)[]) {
      if (updates[key] !== undefined) {
        filtered[key] = updates[key];
      }
    }
    const next = { ...prev, ...filtered } as T;
    this.value = next;
    this.notify(next, prev);
  }

  // listeners への通知共通処理。throw した listener は console.error に記録して自動解除する。
  private notify(next: T, prev: T): void {
    let toRemove: Set<Listener<T>> | undefined;
    for (const fn of this.listeners) {
      try {
        fn(next, prev);
      } catch (err) {
        console.error('[Store] listener threw, auto-unsubscribing:', err);
        toRemove ??= new Set();
        toRemove.add(fn);
      }
    }
    if (toRemove) {
      for (const fn of toRemove) {
        this.listeners.delete(fn);
      }
    }
  }

  // 変更を購読し、解除関数を返す。
  subscribe(fn: Listener<T>): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

// 今週の月曜日（ISO週始まり）のローカル日付文字列を返す
export function getMonday(): string {
  const d = new Date();
  const day = d.getDay();
  // 日曜(0)を週末扱いにし、月曜始まりへのオフセットを計算
  const offset = day === 0 ? 6 : day - 1;
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - offset);
  const y = monday.getFullYear();
  const MM = String(monday.getMonth() + 1).padStart(2, '0');
  const dd = String(monday.getDate()).padStart(2, '0');
  return `${y}-${MM}-${dd}`;
}

// 現在アクティブなナビゲーションタブ
export const activeTab = new Store<TabId>('home');

// HomePage でフォーカス中の日付（null なら週ビュー、文字列なら詳細ビュー）
export const focusedDate = new Store<string | null>(null);

// 表示中の週の開始日（月曜始まり、YYYY-MM-DD）。DEV では固定の月曜日を既定にしている。
export const currentWeekStart = new Store<string>(import.meta.env.DEV ? '2026-04-20' : getMonday());

// CalendarPage で表示中の年月
export const currentMonth = new Store<{ year: number; month: number }>({
  year: new Date().getFullYear(),
  month: new Date().getMonth() + 1,
});

// アプリ全体設定。getSettings() で DB から差し替わるまでの暫定値。
export const settings = new Store<MiraSettings>({
  font_family: 'Yomogi',
  font_scope: 'content_only',
  memo_max_length: 1000,
  transition_enabled: true,
  snapshot_enabled: true,
  onboarding_completed: false,
  reminder_sound_enabled: true,
  view_hour_start: 0,
  view_hour_end: 24,
  remind_minutes_before_default: 15,
});

// StellaRecord DB に接続できているか（HomePage の空状態判定に使う）
export const stellaConnected = new Store<boolean>(false);

// 起動時に取得した今日〜1 週間以内の予定通知。レーン上のピン表示に使う。
export const notifications = new Store<ScheduleNotification[]>([]);

