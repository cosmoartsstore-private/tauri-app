// `unknown` 例外を toast/ログで使える文字列に正規化する。
// バックエンドが返すエラーコード ("STELLA_UNAVAILABLE" 等) を `ERROR_CODE_MESSAGES` で利用者向け文言に置換する。
import { ERROR_CODE_MESSAGES } from '@/messages/ja';

function mapErrorCode(raw: string): string {
  return ERROR_CODE_MESSAGES[raw] ?? raw;
}

export function errMessage(e: unknown): string {
  if (e instanceof Error) return mapErrorCode(e.message);
  if (typeof e === 'string') return mapErrorCode(e);
  if (typeof e === 'object' && e !== null) {
    if ('message' in e) {
      const msg = e.message;
      if (typeof msg === 'string') return mapErrorCode(msg);
      return String(msg);
    }
    if ('code' in e) {
      const code = e.code;
      if (typeof code === 'string') return mapErrorCode(code);
    }
  }
  try {
    return JSON.stringify(e);
  } catch {
    return '(unknown error)';
  }
}
