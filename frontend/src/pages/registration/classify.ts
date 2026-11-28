// 2026-11-04(수) [화면설계서 SCR-004 형식 판별과 MSG-30 구현]로 파일 형식 판별 추가
import { checkCsv, type CsvIssue } from './csvCheck';
import { jsonShapeProblem } from './jsonCheck.mjs';
import { UPLOAD_EXTENSIONS, extOf, sizeProblem } from './uploadRules.mjs';
import { inspectXlsx } from './xlsxCheck.mjs';
// 2026-11-28(토) [ZIP은 받지 않기로 해서] 압축 종류 제거
export type FileKind = 'table' | 'json' | 'text' | 'error';

export interface UploadFile {
  id: number;
  name: string;
  fmt: string;
  size: string;
  kind: FileKind;
  note: string;
  /** 오류 파일의 문제 위치 주변 줄 (JSON 구문 오류일 때만) */
  errorContext?: { line: number; lines: Array<{ no: number; text: string; bad: boolean }> };
  /** CSV 검사에서 찾은 문제 (2026-11-12 추가) */
  issues?: CsvIssue[];
  issuesMore?: boolean;
  headerLine?: number;
  headerText?: string;
  file: File;
  // 2026-11-10(화) [업로드를 저장소로 연결]하려고 데이터 종류와 올리기 상태 추가
  // 2026-11-12(목) [원본 파일명 그대로 저장]해서 데이터 종류를 제거
  upload?: { state: 'uploading' | 'done' | 'exists' | 'failed'; ratio?: number; message?: string };
}

export const KIND_LABEL: Record<FileKind, string> = {
  table: '표',
  json: 'JSON',
  text: '텍스트',
  error: '오류',
};

/** 한 파일을 통째로 읽어 구문을 검사하는 상한. 이보다 크면 검사하지 않는다 (확인 안 됨으로 둠). */
const JSON_CHECK_LIMIT = 20 * 1024 * 1024;

const AUDIO = ['wav', 'mp3', 'm4a', 'flac'];

function fmtSize(b: number): string {
  if (b >= 1e9) return `${(b / 1e9).toFixed(1)} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} KB`;
}

/** JSON.parse 오류 메시지에서 문자 위치를 꺼낸다 (브라우저마다 문구가 달라 실패할 수 있다) */
function errorPosition(message: string): number | null {
  const m = /position (\d+)/.exec(message);
  return m ? Number(m[1]) : null;
}

async function checkJson(file: File): Promise<UploadFile['errorContext'] | 'ok' | 'unknown'> {
  if (file.size > JSON_CHECK_LIMIT) return 'unknown';
  const text = await file.text();
  try {
    JSON.parse(text);
    return 'ok';
  } catch (e) {
    const pos = errorPosition(e instanceof Error ? e.message : '');
    if (pos === null) return { line: 0, lines: [] };
    const before = text.slice(0, pos);
    const line = before.split('\n').length;
    const all = text.split('\n');
    const from = Math.max(1, line - 2);
    const to = Math.min(all.length, line + 2);
    const lines = [];
    for (let n = from; n <= to; n++) lines.push({ no: n, text: all[n - 1], bad: n === line });
    return { line, lines };
  }
}

// 2026-11-28(토) [파이프라인이 csv · txt · xlsx · json을 받게 돼서] 허용 확장자를 CSV 하나에서 네 가지로 넓힘 (목록과 용량 한도는 uploadRules.mjs)
const XLS_OLD = 'xls';

async function readJson(file: File): Promise<{ problem: string; context?: UploadFile['errorContext'] } | null | 'unknown'> {
  const r = await checkJson(file);
  if (r === 'unknown') return 'unknown';
  if (typeof r === 'object') {
    return { problem: r.line > 0 ? `${r.line.toLocaleString('ko-KR')}번째 줄에서 JSON 형식이 깨졌어요` : 'JSON 형식이 맞지 않아요', context: r };
  }
  const shape = jsonShapeProblem(JSON.parse(await file.text()));
  return shape ? { problem: shape } : null;
}

/** 확장자와 내용으로 파일 형식을 판별한다 (화면설계서 SCR-004 · MSG-30) */
export async function classifyFile(file: File, id: number): Promise<UploadFile> {
  const ext = extOf(file.name);
  const base = { id, name: file.name, fmt: ext.toUpperCase(), size: fmtSize(file.size), file };
  if (file.size === 0) return { ...base, kind: 'error', note: '빈 파일이에요' };
  // 2026-11-28(토) [허용 확장자를 넓혀서] 허용하지 않는 형식의 안내를 형식별로 나눔 (음성 · 옛 엑셀 · 그 외)
  if (!UPLOAD_EXTENSIONS.includes(ext)) {
    const note = AUDIO.includes(ext)
      ? '음성 파일은 받지 않아요 · 텍스트로 변환한 파일(CSV · JSON · TXT)을 업로드해 주세요'
      : ext === XLS_OLD
        ? '옛 엑셀 형식(.xls)은 받지 않아요 · 엑셀에서 .xlsx로 저장해 주세요'
        : '지원하지 않는 형식이에요 (CSV, XLSX, JSON, TXT)';
    return { ...base, kind: 'error', note };
  }
  const tooBig = sizeProblem(ext, file.size);
  if (tooBig) return { ...base, kind: 'error', note: tooBig };

  // 2026-11-12(목) [데이터 팀 요청으로 CSV 업로드 전 검사]를 하려고 헤더 · 열 개수 · 따옴표 · UTF-8 검사 추가
  // 2026-11-28(토) [TXT는 탭 구분이라] CSV와 같은 검사를 탭 구분으로 실행
  if (ext === 'csv' || ext === 'txt') {
    const r = await checkCsv(file, ext === 'txt' ? '\t' : ',');
    if (r.issues.length > 0) {
      const first = r.issues[0];
      const rest = r.issues.length - 1;
      const where = first.line > 0 ? `${first.line.toLocaleString('ko-KR')}번째 줄: ` : '';
      const extra = r.more ? ' 외 문제가 더 있어요' : rest > 0 ? ` 외 ${rest}곳` : '';
      return { ...base, kind: 'error', note: `${where}${first.message}${extra}`, issues: r.issues, issuesMore: r.more, headerLine: r.headerLine, headerText: r.headerText };
    }
    // 파이프라인은 구분자가 다른 파일을 반려하지 않고 컬럼 1개로 적재해 버린다
    if (ext === 'txt' && r.headers?.length === 1 && r.headers[0].includes(',')) {
      return { ...base, kind: 'error', note: '탭으로 구분된 파일이 아닌 것 같아요 · 첫 줄이 쉼표로 구분돼 있어요. 탭으로 구분해 저장하거나 CSV로 올려 주세요' };
    }
    return { ...base, kind: ext === 'txt' ? 'text' : 'table', note: ext === 'txt' ? '' : '행 수는 업로드 후 확인' };
  }
  if (ext === 'json') {
    const r = await readJson(file);
    if (r === 'unknown') return { ...base, kind: 'json', note: '건수와 구조는 업로드 후 확인' };
    if (r) return { ...base, kind: 'error', note: r.problem, errorContext: r.context };
    return { ...base, kind: 'json', note: '건수는 업로드 후 확인' };
  }
  // xlsx
  const x = await inspectXlsx(async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()), file.size);
  if ('problem' in x) return { ...base, kind: 'error', note: x.problem };
  return { ...base, kind: 'table', note: '행 수는 업로드 후 확인' };
}
