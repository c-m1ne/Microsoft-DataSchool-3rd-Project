// 2026-11-04(수) [화면설계서 SCR-004 형식 판별과 MSG-30 구현]로 파일 형식 판별 추가
import type { DatasetCode } from '../../data/upload';
export type FileKind = 'table' | 'json' | 'text' | 'archive' | 'error';

export interface UploadFile {
  id: number;
  name: string;
  fmt: string;
  size: string;
  kind: FileKind;
  note: string;
  /** 오류 파일의 문제 위치 주변 줄 (JSON 구문 오류일 때만) */
  errorContext?: { line: number; lines: Array<{ no: number; text: string; bad: boolean }> };
  file: File;
  // 2026-11-10(화) [업로드를 저장소로 연결]하려고 데이터 종류와 올리기 상태 추가
  dataset?: DatasetCode;
  upload?: { state: 'uploading' | 'done' | 'exists' | 'failed'; ratio?: number; message?: string };
}

export const KIND_LABEL: Record<FileKind, string> = {
  table: '표',
  json: 'JSON',
  text: '텍스트',
  archive: '압축',
  error: '오류',
};

/** 한 파일을 통째로 읽어 구문을 검사하는 상한. 이보다 크면 검사하지 않는다 (확인 안 됨으로 둠). */
const JSON_CHECK_LIMIT = 20 * 1024 * 1024;

const TABLE = ['csv', 'tsv', 'xlsx', 'xls', 'parquet'];
const AUDIO = ['wav', 'mp3', 'm4a', 'flac'];
const JSON_EXT = ['json', 'jsonl'];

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

/** 확장자와 내용으로 파일 형식을 판별한다 (화면설계서 SCR-004 · MSG-30) */
export async function classifyFile(file: File, id: number): Promise<UploadFile> {
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  const base = { id, name: file.name, fmt: ext.toUpperCase(), size: fmtSize(file.size), file };
  if (file.size === 0) return { ...base, kind: 'error', note: '빈 파일이에요' };
  if (TABLE.includes(ext)) return { ...base, kind: 'table', note: '행 수는 적재 후 확인' };
  if (AUDIO.includes(ext)) {
    return { ...base, kind: 'error', note: '음성 파일은 받지 않아요 · 텍스트로 변환한 파일(CSV · JSON · TXT)을 올려 주세요' };
  }
  if (JSON_EXT.includes(ext)) {
    if (ext === 'json') {
      const r = await checkJson(file);
      if (typeof r === 'object') {
        const note = r.line > 0 ? `${r.line.toLocaleString('ko-KR')}번째 줄에서 JSON 형식이 깨졌어요` : 'JSON 형식이 맞지 않아요';
        return { ...base, kind: 'error', note, errorContext: r };
      }
    }
    return { ...base, kind: 'json', note: '건수는 적재 후 확인' };
  }
  if (ext === 'txt') return { ...base, kind: 'text', note: '' };
  if (ext === 'zip') return { ...base, kind: 'archive', note: '압축 안의 파일을 풀어서 확인' };
  return { ...base, kind: 'error', note: '지원하지 않는 형식이에요 (CSV, XLSX, JSON, TXT, ZIP)' };
}
