/** Errorと任意のthrow値を、元の表現を維持した詳細文字列へ変換する。 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
