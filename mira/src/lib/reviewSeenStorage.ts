// localStorage アクセスの集約モジュール。
// `pending_mark_review_seen` は markReviewSeen 失敗時のリトライキューを保持する。
// localStorage の破損や読み書き例外時は安全にフォールバックする。

const PENDING_MARK_REVIEW_SEEN_KEY = 'pending_mark_review_seen';

// 失敗した markReviewSeen キーのリトライキューを読む。
export function getPendingMarkReviewSeen(): string[] {
  try {
    const raw = localStorage.getItem(PENDING_MARK_REVIEW_SEEN_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

// 失敗した markReviewSeen キーのリトライキューを書き戻す。空配列ならキーごと削除する。
export function setPendingMarkReviewSeen(list: string[]): void {
  try {
    if (list.length === 0) {
      localStorage.removeItem(PENDING_MARK_REVIEW_SEEN_KEY);
      return;
    }
    localStorage.setItem(PENDING_MARK_REVIEW_SEEN_KEY, JSON.stringify(list));
  } catch (err) {
    console.error('[storage] setPendingMarkReviewSeen failed:', err);
  }
}
