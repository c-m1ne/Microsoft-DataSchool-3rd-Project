// 2026-11-26(목) [제출 전에 실제 파일 내용을 30행까지 보여 달라는 요청]으로 CSV 미리보기 읽기 추가
// 2026-11-28(토) [TXT(탭 구분)도 받게 돼서] 구분자를 고를 수 있게 수정
export interface CsvPreview {
  headers: string[];
  rows: string[][];
  /** 파일에 미리 보인 행보다 더 있을 수 있다 */
  more: boolean;
}

const READ_LIMIT = 512 * 1024;

/** 앞부분만 읽어 헤더와 최대 maxRows행을 만든다. 따옴표 안의 콤마와 줄바꿈을 지킨다. */
export async function previewCsv(file: File, maxRows = 30, delimiter: ',' | '\t' = ','): Promise<CsvPreview> {
  const cut = file.size > READ_LIMIT;
  let text = await file.slice(0, READ_LIMIT).text();
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let done = false;
  const endRow = () => {
    row.push(cell);
    cell = '';
    records.push(row);
    row = [];
    if (records.length > maxRows) done = true;
  };
  for (let i = 0; i < text.length && !done; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') endRow();
    else if (c === '\r') {
      if (text[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
  }
  let more = done;
  if (!done) {
    if (cell !== '' || row.length > 0) {
      // 끝까지 읽지 못하고 잘린 마지막 줄은 버린다
      if (!cut) endRow();
      else more = true;
    }
    if (cut) more = true;
  }
  const [headers = [], ...rows] = records;
  return { headers, rows: rows.slice(0, maxRows), more };
}
