// 2026-11-12(목) [데이터 팀 요청으로 CSV 업로드 전 검사]를 하려고 헤더 · 열 개수 · 따옴표 · UTF-8 검사 추가
// 2026-11-12(목) [어디가 문제인지 알기 어렵다는 피드백]으로 문제 줄 원문 · 해결 방법 · 헤더 줄 추가
// 2026-11-28(토) [TXT(탭 구분)도 받게 돼서] 구분자를 고르게 하고, 헤더만 있는 파일과 헤더 칸 목록을 알려 주도록 수정
export interface CsvIssue {
  /** 문제가 시작된 줄 번호 (1부터). 0이면 특정 줄이 아님 */
  line: number;
  message: string;
  /** 고치는 방법 */
  hint?: string;
  /** 칸 수 오류라서 헤더 줄과 비교해 보여 줘야 한다 */
  kind?: 'cols';
  /** 문제 줄의 원문 (300자까지) */
  text?: string;
}

export interface CsvResult {
  issues: CsvIssue[];
  /** 헤더 줄 번호와 원문 (헤더를 읽었을 때만) */
  headerLine?: number;
  headerText?: string;
  /** 헤더 칸 이름들 (헤더를 읽었을 때만) */
  headers?: string[];
  /** 문제가 더 있지만 5개까지만 모으고 멈췄다 */
  more: boolean;
}

const MAX_ISSUES = 5;
const NUMERIC = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** 문자열 조각들을 이어서 읽으며 CSV(기본 콤마 구분, TXT는 탭)를 검사한다. 파일 전체를 메모리에 올리지 않는다. */
export async function scanCsv(chunks: AsyncIterable<string>, delimiter: ',' | '\t' = ','): Promise<CsvResult> {
  const delim = delimiter.charCodeAt(0);
  const dName = delimiter === '\t' ? '탭' : '콤마(,)';
  const issues: CsvIssue[] = [];
  let more = false;
  const add = (line: number, message: string, hint?: string, kind?: 'cols') => {
    if (issues.length >= MAX_ISSUES) {
      more = true;
      return false;
    }
    issues.push({ line, message, hint, kind });
    return true;
  };
  let headerLine: number | undefined;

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
  let dataRows = 0;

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
    if (empty.length > 0 && !add(at, `헤더가 비어 있는 칸이 있어요 (${empty.slice(0, 3).map((n) => `${n}번째`).join(', ')}${empty.length > 3 ? ' 등' : ''})`, '헤더 칸마다 열 이름을 적어 주세요')) return;
    const num = trimmed.findIndex((c) => NUMERIC.test(c));
    if (num >= 0 && !add(at, `첫 줄에 숫자뿐인 칸이 있어 헤더가 없는 것으로 보여요 (${num + 1}번째 칸: ${trimmed[num]})`, '첫 줄이 데이터라면 맨 위에 헤더(열 이름) 줄을 추가해 주세요')) return;
    const seen = new Map<string, number[]>();
    trimmed.forEach((c, i) => {
      if (c === '') return;
      const k = c.toLowerCase();
      seen.set(k, [...(seen.get(k) ?? []), i + 1]);
    });
    for (const [, at2] of seen) {
      if (at2.length > 1 && !add(at, `헤더 이름이 겹쳐요 (${at2.map((n) => `${n}번째`).join(', ')} 칸: ${trimmed[at2[0] - 1]})`, '겹치는 이름 중 하나를 바꿔 주세요. 대소문자만 달라도 겹친 것으로 봐요')) return;
    }
  };

  const endRecord = (eof: boolean) => {
    const blank = cols === 0 && fieldLen === 0 && !quotedField;
    if (blank) {
      if (headers === null && rowLine === 1 && !eof) add(1, '첫 줄이 비어 있어요', '맨 위의 빈 줄을 지워 주세요');
      return;
    }
    endField();
    if (headers === null) {
      headers = cur.slice();
      headerLine = rowLine;
      checkHeader(headers, rowLine);
    } else if (dataRows++, cols !== headers.length) {
      add(rowLine, `이 줄은 ${cols}칸인데 헤더는 ${headers.length}칸이에요`, delimiter === ',' ? '값 안에 콤마가 있으면 "값, 값"처럼 따옴표로 감싸 주세요. 콤마가 빠졌거나 더 들어가지 않았는지도 확인해 주세요' : '값 안에 탭이 있으면 값을 따옴표로 감싸 주세요. 탭이 빠졌거나 더 들어가지 않았는지도 확인해 주세요', 'cols');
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
      if (c === delim) {
        endField();
      } else if (c === 10 || c === 13) {
        endRecord(false);
        if (issues.length >= MAX_ISSUES && more) return { issues, more, headerLine };
        line++;
        rowLine = line;
        if (c === 13) skipLF = true;
      } else {
        fieldStart = false;
        fieldLen++;
        if (headers === null) text += s[i];
      }
    }
    if (more) return { issues, more, headerLine };
  }

  if (q === 1) {
    add(openLine, '따옴표(")를 열고 닫지 않았어요', '이 줄에서 연 따옴표를 닫아 주세요. 값 안에 따옴표를 쓰려면 ""처럼 두 번 써요');
  } else {
    endRecord(true);
  }
  if (headers === null && issues.length === 0) add(1, '첫 줄이 비어 있어요');
  if (headers !== null && dataRows === 0 && issues.length === 0) add(headerLine ?? 1, '데이터가 없어요. 헤더만 있어요', `헤더 아래에 ${dName}로 구분한 데이터가 한 줄 이상 있어야 해요`);
  return { issues, more, headerLine, headers: headers ?? undefined };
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

const LINE_CAP = 300;

/** 지정한 줄 번호들의 원문을 읽는다 (줄 번호는 1부터, \r\n \n \r 모두 줄바꿈으로 본다) */
async function readLines(file: File, wanted: Set<number>): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const last = Math.max(...wanted);
  let line = 1;
  let cur = '';
  let skipLF = false;
  let first = true;
  for await (let chunk of decode(file)) {
    if (first) {
      first = false;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
    }
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk.charCodeAt(i);
      if (skipLF) {
        skipLF = false;
        if (c === 10) continue;
      }
      if (c === 10 || c === 13) {
        if (wanted.has(line)) out.set(line, cur.length > LINE_CAP ? `${cur.slice(0, LINE_CAP)}…` : cur);
        cur = '';
        line++;
        if (c === 13) skipLF = true;
        if (line > last) return out;
      } else if (wanted.has(line) && cur.length <= LINE_CAP) {
        cur += chunk[i];
      }
    }
  }
  if (wanted.has(line)) out.set(line, cur.length > LINE_CAP ? `${cur.slice(0, LINE_CAP)}…` : cur);
  return out;
}

/** 브라우저에서 CSV 파일을 검사한다. 문제가 없으면 issues가 비어 있다. */
export async function checkCsv(file: File, delimiter: ',' | '\t' = ','): Promise<CsvResult> {
  let r: CsvResult;
  try {
    r = await scanCsv(decode(file), delimiter);
  } catch (e) {
    if (e instanceof TypeError) {
      return { issues: [{ line: 0, message: 'UTF-8로 저장된 파일이 아니에요', hint: delimiter === ',' ? '엑셀에서는 "CSV UTF-8(쉼표로 분리)"로 저장해 주세요' : '텍스트 파일을 UTF-8로 저장해 주세요' }], more: false };
    }
    throw e;
  }
  if (r.issues.length === 0) return r;
  // 문제 줄의 원문을 한 번 더 읽어 붙인다. 실패해도 검사 결과는 그대로 쓴다
  try {
    const wanted = new Set(r.issues.map((i) => i.line).filter((n) => n > 0));
    if (r.headerLine && r.issues.some((i) => i.kind === 'cols')) wanted.add(r.headerLine);
    if (wanted.size > 0) {
      const lines = await readLines(file, wanted);
      for (const i of r.issues) if (i.line > 0) i.text = lines.get(i.line);
      if (r.headerLine) r.headerText = lines.get(r.headerLine);
    }
  } catch {
    /* 원문 없이 보여 준다 */
  }
  return r;
}
