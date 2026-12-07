// ISO/SQL 日時文字列から "HH:MM" を抽出する (24 時間表記、ゼロ埋め)。
// 失敗時は空文字を返す。`new Date` が Invalid Date を返した場合も NaN チェックで弾く。
export function formatTime(isoStr: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours().toString().padStart(2, '0');
  const m = d.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}`;
}

// ISO/SQL 日時文字列から「時 + 分/60」の小数で時刻を返す (0..24)。
// レーン縦座標計算用に秒も考慮する。失敗時は NaN を返すので呼び出し側で要判定。
export function parseHourFraction(isoStr: string): number {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return Number.NaN;
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

// 小数時刻 (14.5 など) を 24 時間表記の "HH:MM" 形式 (ゼロ埋め) に整形する。
// 60 分への繰り上がりや 24 時以上の深夜越えも総分数ベースで 00:00〜23:59 へ丸める。
export function formatHourMinute(hour: number): string {
  const totalMinutes = ((Math.round(hour * 60) % 1440) + 1440) % 1440;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

// Date を "M/D" 形式 (日本ロケールの短縮日付) で返す。
export function formatDate(date: Date): string {
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

// "YYYY-MM-DD" の所属週の月曜日 (ISO 週始まり) をローカル日付の "YYYY-MM-DD" で返す。
export function getMondayOfWeek(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dayOfWeek = new Date(y, m - 1, d).getDay();
  const mondayOffset = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const weekStart = new Date(y, m - 1, d - mondayOffset);
  const wy = weekStart.getFullYear();
  const wm = String(weekStart.getMonth() + 1).padStart(2, '0');
  const wd = String(weekStart.getDate()).padStart(2, '0');
  return `${wy}-${wm}-${wd}`;
}

// 分数を「X時間Y分」(1 時間未満は「Y分」) の日本語形式で整形する。負値や非有限値は "0分" を返す。
export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0分';
  const total = Math.floor(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0 && m > 0) return `${h}時間${m}分`;
  if (h > 0) return `${h}時間`;
  return `${m}分`;
}

// 数値を ja-JP ロケールで桁区切り整形する (例: 1234 → "1,234")。
const NUMBER_FORMAT_JP = new Intl.NumberFormat('ja-JP');
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return NUMBER_FORMAT_JP.format(n);
}
