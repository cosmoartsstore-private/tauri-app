import { describe, expect, it } from 'vitest';
import { getJapaneseHolidays } from './holidays';

describe('getJapaneseHolidays', () => {
  it('固定祝日・ハッピーマンデー・祝日なし月を日付昇順で返す', () => {
    // 2026年1月: 元日 (1/1 木), 成人の日 (第2月曜 = 1/12)
    expect(getJapaneseHolidays(2026, 1)).toEqual([
      { day: 1, name: '元日' },
      { day: 12, name: '成人の日' },
    ]);

    // 2026年7月: 海の日 (第3月曜 = 7/20)
    expect(getJapaneseHolidays(2026, 7)).toEqual([{ day: 20, name: '海の日' }]);

    // 2026年10月: スポーツの日 (第2月曜 = 10/12)
    expect(getJapaneseHolidays(2026, 10)).toEqual([{ day: 12, name: 'スポーツの日' }]);

    // 2026年11月: 文化の日 (11/3), 勤労感謝の日 (11/23)
    expect(getJapaneseHolidays(2026, 11)).toEqual([
      { day: 3, name: '文化の日' },
      { day: 23, name: '勤労感謝の日' },
    ]);

    // 6月は祝日なし
    expect(getJapaneseHolidays(2026, 6)).toEqual([]);
  });

  it('年依存ルール (山の日・天皇誕生日) を年代別に切り替える', () => {
    // 山の日: 2015年は未施行、2016年から 8/11
    expect(getJapaneseHolidays(2015, 8)).toEqual([]);
    expect(getJapaneseHolidays(2016, 8)).toEqual([{ day: 11, name: '山の日' }]);

    // 天皇誕生日: 2018年は 12/23 (日曜のため 12/24 が振替休日)
    expect(getJapaneseHolidays(2018, 12)).toEqual([
      { day: 23, name: '天皇誕生日' },
      { day: 24, name: '振替休日' },
    ]);

    // 2019年 (改元年) は 2月・12月とも天皇誕生日なし
    expect(getJapaneseHolidays(2019, 2)).toEqual([{ day: 11, name: '建国記念の日' }]);
    expect(getJapaneseHolidays(2019, 12)).toEqual([]);

    // 2020年以降は 2/23 (2020-02-23 は日曜のため 2/24 が振替休日)
    expect(getJapaneseHolidays(2020, 2)).toEqual([
      { day: 11, name: '建国記念の日' },
      { day: 23, name: '天皇誕生日' },
      { day: 24, name: '振替休日' },
    ]);
  });

  it('春分の日・秋分の日の年代別近似式が機能する', () => {
    expect(getJapaneseHolidays(1975, 3)).toEqual([{ day: 21, name: '春分の日' }]);
    expect(getJapaneseHolidays(1975, 9)).toContainEqual({ day: 24, name: '秋分の日' });

    expect(getJapaneseHolidays(2026, 3)).toEqual([{ day: 20, name: '春分の日' }]);
    expect(getJapaneseHolidays(2026, 9)).toContainEqual({ day: 23, name: '秋分の日' });

    expect(getJapaneseHolidays(2100, 3)).toEqual([{ day: 20, name: '春分の日' }]);
    expect(getJapaneseHolidays(2100, 9)).toContainEqual({ day: 23, name: '秋分の日' });
  });

  it('ゴールデンウィークの連続祝日で日曜分の振替休日を直後の平日 (5/6) へ送る', () => {
    expect(getJapaneseHolidays(2026, 5)).toEqual([
      { day: 3, name: '憲法記念日' },
      { day: 4, name: 'みどりの日' },
      { day: 5, name: 'こどもの日' },
      { day: 6, name: '振替休日' },
    ]);
  });

  it('祝日に挟まれた平日 (2026-09-22) を国民の休日として算出し昇順で返す', () => {
    const sep = getJapaneseHolidays(2026, 9);
    expect(sep).toEqual([
      { day: 21, name: '敬老の日' },
      { day: 22, name: '国民の休日' },
      { day: 23, name: '秋分の日' },
    ]);
    for (let i = 1; i < sep.length; i++) {
      expect(sep[i].day).toBeGreaterThan(sep[i - 1].day);
    }
  });
});
