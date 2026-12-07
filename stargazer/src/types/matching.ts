import type { CastBean, CautionUser, UserBean } from './entities';

export type { CautionUser };

export interface CautionUserSettings {
  candidateThreshold: number;
  cautionUsers: CautionUser[];
}

export interface MatchedCast {
  cast: CastBean;
  rank: number;
  /** 0-based ローテーション番号。画面では 1-based で表示する。 */
  rotationIndex: number;
  score: number;
  isNGWarning: boolean;
  ngReason: string | null;
}

export interface TableSlot {
  user: UserBean | null;
  matches: MatchedCast[];
  /** 1-based テーブル番号。 */
  tableIndex: number;
}

export type MatchingFailureReason =
  | 'ng-conflict'
  | 'time-limit'
  | 'invalid-settings'
  | 'insufficient-capacity';

export interface MatchingScoreSummary {
  totalScore: number;
  averageScore: number;
  firstChoiceCount: number;
  secondChoiceCount: number;
  thirdChoiceCount: number;
  flatPreferenceCount: number;
  unpreferredCount: number;
  ngWarningCount: number;
}

export type MatchingResult = {
  userMap: Map<string, MatchedCast[]>;
  tableSlots?: TableSlot[];
  /** NG排除が不可能な組み合わせが検出された場合 true（UIで警告表示用） */
  ngConflict?: boolean;
  failureReason?: MatchingFailureReason;
  scoreSummary?: MatchingScoreSummary;
};

export interface MatchingRunOptions {
  rotationCount: number;
  totalTables?: number;
  usersPerTable?: number;
  castsPerRotation?: number;
}
