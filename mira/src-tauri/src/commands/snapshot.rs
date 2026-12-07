//! 年次レビュー / 四半期スナップショットの集計データを返す Tauri コマンド。
//! `pending_review` キー (`annual_YYYY` / `snapshot_YYYY-Qn`) から対象期間を決定し、
//! 該当期間の予定数とメモ統計 (日数・総文字数) を返す。

use tauri::State;

use crate::db::DbState;
use crate::messages;
pub use crate::models::SnapshotSummary;

/// `pending_review` キーから集計期間を決定し、その期間の予定/メモ統計を返す
///
/// 対応キー:
///   - `annual_YYYY`       => YYYY-01-01 〜 YYYY-12-31
///   - `snapshot_YYYY-Qn`  => 該当 Q の 3 ヶ月 (Q1=4-6, Q2=7-9, Q3=10-12, Q4=1-3)
#[tauri::command]
pub fn get_snapshot_summary(state: State<'_, DbState>, key: String) -> Result<SnapshotSummary, String> {
    let (period_start, period_end, label) = parse_key(&key).ok_or_else(|| messages::snapshot::UNSUPPORTED_KEY.to_string())?;
    let mira = crate::db::lock_mira(&state)?;
    Ok(get_snapshot_summary_parsed(&mira, key, period_start, period_end, label))
}

#[cfg(test)]
fn get_snapshot_summary_inner(mira: &rusqlite::Connection, key: String) -> Result<SnapshotSummary, String> {
    let (period_start, period_end, label) = parse_key(&key).ok_or_else(|| messages::snapshot::UNSUPPORTED_KEY.to_string())?;
    Ok(get_snapshot_summary_parsed(mira, key, period_start, period_end, label))
}

fn get_snapshot_summary_parsed(mira: &rusqlite::Connection, key: String, period_start: String, period_end: String, label: String) -> SnapshotSummary {
    // ISO 8601 文字列の辞書順を利用して半開区間 (>= ? AND < ?) でインデックス検索する。
    // 終端文字列に "z" を付けることで同日の "YYYY-MM-DD HH:MM:SS" まで含める。
    let period_end_exclusive = format!("{period_end}z");

    let event_count: i32 = mira
        .query_row(
            "SELECT COUNT(*) FROM mira_scheduled_events
             WHERE scheduled_at >= ?1 AND scheduled_at < ?2",
            rusqlite::params![period_start, period_end_exclusive],
            |row| row.get(0),
        )
        .unwrap_or(0);

    // メモ日数と文字数を SQL 集約で取得する (SQLite の length() は TEXT に対して文字数を返す)。
    let (memo_day_count, memo_char_total): (i32, i32) = mira
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(length(user_memo)), 0)
             FROM mira_journal_entries
             WHERE date >= ?1 AND date < ?2
               AND user_memo IS NOT NULL AND length(user_memo) > 0",
            rusqlite::params![period_start, period_end_exclusive],
            |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
        )
        .map_or((0, 0), |(d, c)| (i32::try_from(d).unwrap_or(i32::MAX), i32::try_from(c).unwrap_or(i32::MAX)));

    SnapshotSummary { key, label, period_start, period_end, event_count, memo_day_count, memo_char_total }
}

/// `pending_review` キーをパースし (start, end, ラベル) を返す
fn parse_key(key: &str) -> Option<(String, String, String)> {
    if let Some(rest) = key.strip_prefix("annual_") {
        let year: i32 = rest.parse().ok()?;
        return Some((format!("{year:04}-01-01"), format!("{year:04}-12-31"), messages::snapshot::annual_label(year)));
    }
    if let Some(rest) = key.strip_prefix("snapshot_") {
        // 形式: YYYY-Qn
        let parts: Vec<&str> = rest.splitn(2, '-').collect();
        if parts.len() != 2 {
            return None;
        }
        let year: i32 = parts[0].parse().ok()?;
        let q = parts[1].strip_prefix('Q').or_else(|| parts[1].strip_prefix('q'))?;
        let qn: u8 = q.parse().ok()?;
        let (start_m, end_m, end_day) = match qn {
            1 => (4, 6, 30),
            2 => (7, 9, 30),
            3 => (10, 12, 31),
            4 => (1, 3, 31),
            _ => return None,
        };
        return Some((
            format!("{year:04}-{start_m:02}-01"),
            format!("{year:04}-{end_m:02}-{end_day:02}"),
            // ユーザー認識のため月範囲をラベルに併記する
            messages::snapshot::quarter_label(year, qn, start_m, end_m),
        ));
    }
    None
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::too_many_lines)]
mod tests {
    include!("snapshot_tests.rs");
}
