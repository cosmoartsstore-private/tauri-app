/** 0始まりの列インデックス。-1 = 使わない */
export interface ColumnMapping {
  name: number;
  x_id: number;
  vrc_url: number;
  cast1: number;
  cast2: number;
  cast3: number;
  /** 応募リストに出す追加列(ラベル付きで raw_extra に入る) */
  extraColumns?: { columnIndex: number; label: string }[];
  /** 希望キャストの形式: 'multiple' = 複数指定可(カンマ区切り), 'single' = 単一項目 */
  castInputType: 'multiple' | 'single';
}

export interface ImportSourceRow {
  /** TSVのヘッダーを除いた元のデータ行番号。画面上で削除しても変えない。 */
  rowNumber: number;
  cells: string[];
}

export interface ImportPageInitialData {
  headers: string[];
  sourceRows: ImportSourceRow[];
  fileName: string;
  mapping: ColumnMapping;
}
