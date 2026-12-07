import { describe, expect, it } from 'vitest';
import { ERROR_CODE_MESSAGES } from '@/messages/ja';
import { errMessage } from './error';
import { escapeHtml } from './html';

describe('escapeHtml', () => {
  it('5 種類の HTML 特殊文字を実体参照へ置換する', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
    expect(escapeHtml(`<script>alert("x&'y'")</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&amp;&#39;y&#39;&quot;)&lt;/script&gt;',
    );
  });

  it('日本語・通常文字列・空文字は変更せずに返す', () => {
    expect(escapeHtml('今日のメモ 123')).toBe('今日のメモ 123');
    expect(escapeHtml('')).toBe('');
  });
});

describe('errMessage', () => {
  it('Error / string からメッセージを取り出し既知エラーコードを日本語文言へ変換する', () => {
    expect(errMessage(new Error('boom'))).toBe('boom');
    expect(errMessage(new Error('STELLA_UNAVAILABLE'))).toBe(
      ERROR_CODE_MESSAGES.STELLA_UNAVAILABLE,
    );
    expect(errMessage('raw error')).toBe('raw error');
    expect(errMessage('STELLA_UNAVAILABLE')).toBe(ERROR_CODE_MESSAGES.STELLA_UNAVAILABLE);
  });

  it('message / code を持つオブジェクトは message 優先で整形しマッピングも適用する', () => {
    expect(errMessage({ message: 'db locked' })).toBe('db locked');
    expect(errMessage({ code: 'IGNORED', message: 'STELLA_UNAVAILABLE' })).toBe(
      ERROR_CODE_MESSAGES.STELLA_UNAVAILABLE,
    );
    expect(errMessage({ message: 500 })).toBe('500');
    expect(errMessage({ code: 'STELLA_UNAVAILABLE' })).toBe(ERROR_CODE_MESSAGES.STELLA_UNAVAILABLE);
    expect(errMessage({ code: 'UNMAPPED_CODE' })).toBe('UNMAPPED_CODE');
    expect(errMessage({ code: 123 })).toBe('{"code":123}');
  });

  it('プリミティブや未知オブジェクトは JSON 化し循環参照時はフォールバック文字列を返す', () => {
    expect(errMessage(42)).toBe('42');
    expect(errMessage(null)).toBe('null');
    expect(errMessage({ detail: 'x' })).toBe('{"detail":"x"}');

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(errMessage(circular)).toBe('(unknown error)');
  });
});
