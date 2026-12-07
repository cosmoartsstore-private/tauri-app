// 日本の祝日カレンダー描画用。
// 外部ライブラリを使わずに固定祝日 + ハッピーマンデー + 春分/秋分 + 振替/国民の休日 を計算する。

// 1日分の祝日情報（日付と名称）
export interface Holiday {
  day: number;
  name: string;
}

// 固定祝日マップを年に応じて返す。
// 天皇誕生日 (2019 改正で 12/23 -> 2/23) や山の日 (2016 新設) など年依存の祝日に対応する。
function getFixedHolidays(year: number): Record<string, string> {
  const map: Record<string, string> = {
    '1-1': '元日',
    '2-11': '建国記念の日',
    '4-29': '昭和の日',
    '5-3': '憲法記念日',
    '5-4': 'みどりの日',
    '5-5': 'こどもの日',
    '11-3': '文化の日',
    '11-23': '勤労感謝の日',
  };

  // 山の日: 2016 年に新設
  if (year >= 2016) {
    map['8-11'] = '山の日';
  }

  // 天皇誕生日: 1989-2018 は 12/23 (平成)、2019 はなし (改元年)、2020- は 2/23 (令和)
  if (year >= 1989 && year <= 2018) {
    map['12-23'] = '天皇誕生日';
  } else if (year >= 2020) {
    map['2-23'] = '天皇誕生日';
  }

  return map;
}

export function getJapaneseHolidays(year: number, month: number): Holiday[] {
  const holidays: Holiday[] = [];

  const fixed = getFixedHolidays(year);

  const key = `${month}-`;
  for (const [k, name] of Object.entries(fixed)) {
    if (k.startsWith(key)) {
      const day = Number.parseInt(k.split('-')[1], 10);
      holidays.push({ day, name });
    }
  }

  // ハッピーマンデー: 各月の第 n 月曜日が祝日になる制度（成人の日=1月第2月、海の日=7月第3月 ...）
  if (month === 1) holidays.push({ day: nthMonday(year, 1, 2), name: '成人の日' });
  if (month === 7) holidays.push({ day: nthMonday(year, 7, 3), name: '海の日' });
  if (month === 9) holidays.push({ day: nthMonday(year, 9, 3), name: '敬老の日' });
  if (month === 10) holidays.push({ day: nthMonday(year, 10, 2), name: 'スポーツの日' });

  // 春分・秋分の日 (年代別の近似式を使用)
  if (month === 3) holidays.push({ day: vernalEquinox(year), name: '春分の日' });
  if (month === 9) holidays.push({ day: autumnalEquinox(year), name: '秋分の日' });

  // 振替休日: 祝日が日曜日と重なった場合、直後の平日を休日にする。
  const holidayDays = new Set(holidays.map((h) => h.day));
  const substitutes: Holiday[] = [];
  for (const h of holidays) {
    const dow = new Date(year, month - 1, h.day).getDay();
    if (dow === 0) {
      let sub = h.day + 1;
      while (holidayDays.has(sub)) sub++;
      substitutes.push({ day: sub, name: '振替休日' });
    }
  }
  holidays.push(...substitutes);

  // 国民の休日: 当該月内で祝日に挟まれた平日を休日とする (月跨ぎ境界は対象外)。
  const allDays = new Set(holidays.map((h) => h.day));
  const daysInMonth = new Date(year, month, 0).getDate();
  for (let d = 2; d < daysInMonth; d++) {
    if (!allDays.has(d) && allDays.has(d - 1) && allDays.has(d + 1)) {
      const dow = new Date(year, month - 1, d).getDay();
      if (dow !== 0 && dow !== 6) {
        holidays.push({ day: d, name: '国民の休日' });
      }
    }
  }

  holidays.sort((a, b) => a.day - b.day);
  return holidays;
}

// 指定月の第 n 月曜日の日付を返す。
function nthMonday(year: number, month: number, n: number): number {
  const first = new Date(year, month - 1, 1);
  const dow = first.getDay();
  const firstMonday = dow <= 1 ? 1 + (1 - dow) : 1 + (8 - dow);
  return firstMonday + (n - 1) * 7;
}

// 春分の日 (国立天文台の近似式を年代範囲ごとに切替)
function vernalEquinox(year: number): number {
  if (year >= 1900 && year <= 1979) {
    return Math.floor(20.8357 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  }
  if (year >= 1980 && year <= 2099) {
    return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  }
  if (year >= 2100 && year <= 2199) {
    return Math.floor(21.851 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  }
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

// 秋分の日 (年代範囲ごとの近似式)
function autumnalEquinox(year: number): number {
  if (year >= 1900 && year <= 1979) {
    return Math.floor(23.2588 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  }
  if (year >= 1980 && year <= 2099) {
    return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  }
  if (year >= 2100 && year <= 2199) {
    return Math.floor(24.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  }
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}
