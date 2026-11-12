// 2026-11-12(목) [데이터 팀 요청으로 CSV 업로드 전 검사]를 하려고 헤더 · 열 개수 · 따옴표 · UTF-8 검사 추가
export interface CsvIssue {
  /** 문제가 시작된 줄 번호 (1부터). 0이면 특정 줄이 아님 */
  line: number;
  message: string;
}

export interface CsvResult {
  issues: CsvIssue[];
  /** 문제가 더 있지만 5개까지만 모으고 멈췄다 */
  more: boolean;
}

const MAX_ISSUES = 5;
const NUMERIC = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** 문자열 조각들을 이어서 읽으며 CSV(콤마 구분)를 검사한다. 파일 전체를 메모리에 올리지 않는다. */
export async function scanCsv(chunks: AsyncIterable<string>): Promise<CsvResult> {
  const issues: CsvIssue[] = [];
  let more = false;
  const add = (line: number, message: string) => {
    if (issues.length >= MAX_ISSUES) {
      more = true;
      return false;
    }
    issues.push({ line, message });
    return true;
  };

  let q = 0; // 0 따옴표 밖, 1 따옴표 안, 2 따옴표 안에서 따옴표를 하나 만난 직후
  let line = 1;
  let rowLine = 1;
  let openLine = 1;
  let cols = 0;
  let fieldStart = true;
  let fieldLen = 0;
  let quotedField = false;
  let text = '';
  let headers: string[] | null = null;
  const cur: string[] = [];
  let skipLF = false;
  let first = true;

  const endField = () => {
    if (headers === null) cur.push(text);
    cols++;
    text = '';
    fieldStart = true;
    fieldLen = 0;
    quotedField = false;
  };

  const checkHeader = (cells: string[], at: number) => {
    const trimmed = cells.map((c) => c.trim());
    const empty = trimmed.map((c, i) => (c === '' ? i + 1 : 0)).filter(Boolean);
    if (empty.length > 0 && !add(at, `헤더가 비어 있는 칸이 있어요 (${empty.slice(0, 3).map((n) => `${n}번째`).join(', ')}${empty.length > 3 ? ' 등' : ''})`)) return;
    const num = trimmed.findIndex((c) => NUMERIC.test(c));
    if (num >= 0 && !add(at, `첫 줄에 숫자뿐인 칸이 있어 헤더가 없는 것으로 보여요 (${num + 1}번째 칸: ${trimmed[num]})`)) return;
    const seen = new Map<string, number[]>();
    trimmed.forEach((c, i) => {
      if (c === '') return;
      const k = c.toLowerCase();
      seen.set(k, [...(seen.get(k) ?? []), i + 1]);
    });
    for (const [, at2] of seen) {
      if (at2.length > 1 && !add(at, `헤더 이름이 겹쳐요 (${at2.map((n) => `${n}번째`).join(', ')} 칸: ${trimmed[at2[0] - 1]})`)) return;
    }
  };

  const endRecord = (eof: boolean) => {
    const blank = cols === 0 && fieldLen === 0 && !quotedField;
    if (blank) {
      if (headers === null && rowLine === 1 && !eof) add(1, '첫 줄이 비어 있어요');
      return;
    }
    endField();
    if (headers === null) {
      headers = cur.slice();
      checkHeader(headers, rowLine);
    } else if (cols !== headers.length) {
      add(rowLine, `칸 수가 헤더와 달라요 (헤더 ${headers.length}칸, 이 줄 ${cols}칸)`);
    }
    cols = 0;
  };

  for await (const chunk of chunks) {
    let s = chunk;
    if (first) {
      first = false;
      if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    }
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (skipLF) {
        skipLF = false;
        if (c === 10) continue;
      }
      if (q === 2) {
        if (c === 34) {
          q = 1;
          fieldLen++;
          if (headers === null) text += '"';
          continue;
        }
        q = 0; // 따옴표가 닫혔다. 이 글자는 따옴표 밖 글자로 다룬다
      } else if (q === 1) {
        if (c === 34) q = 2;
        else {
          fieldLen++;
          if (headers === null) text += s[i];
          if (c === 10) line++;
        }
        continue;
      }
      // 따옴표 밖
      if (c === 34 && fieldStart) {
        q = 1;
        quotedField = true;
        fieldStart = false;
        openLine = line;
        continue;
      }
      if (c === 44) {
        endField();
      } else if (c === 10 || c === 13) {
        endRecord(false);
        if (issues.length >= MAX_ISSUES && more) return { issues, more };
        line++;
        rowLine = line;
        if (c === 13) skipLF = true;
      } else {
        fieldStart = false;
        fieldLen++;
        if (headers === null) text += s[i];
      }
    }
    if (more) return { issues, more };
  }

  if (q === 1) {
    add(openLine, '따옴표(")를 열고 닫지 않았어요');
  } else {
    endRecord(true);
  }
  if (headers === null && issues.length === 0) add(1, '첫 줄이 비어 있어요');
  return { issues, more };
}

async function* decode(file: File): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const reader = file.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    yield decoder.decode(value, { stream: true });
  }
  const tail = decoder.decode();
  if (tail) yield tail;
}

/** 브라우저에서 CSV 파일을 검사한다. 문제가 없으면 issues가 비어 있다. */
export async function checkCsv(file: File): Promise<CsvResult> {
  try {
    return await scanCsv(decode(file));
  } catch (e) {
    if (e instanceof TypeError) {
      return { issues: [{ line: 0, message: 'UTF-8로 저장된 파일이 아니에요. 엑셀에서는 "CSV UTF-8(쉼표로 분리)"로 저장해 주세요' }], more: false };
    }
    throw e;
  }
}
