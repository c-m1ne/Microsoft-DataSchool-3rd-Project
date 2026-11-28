// 2026-11-26(목) [업로드 > 업로드 확인 > 제출 흐름으로 바꿔 달라는 요청]으로 제출 전 파일명 · 테이블명 · 30행 미리보기 확인 화면 추가
import { useEffect, useState } from 'react';
import { useMasking } from '../../masking/MaskingContext';
import type { SelectableMember } from '../../data/types';
import type { UploadFile } from './classify';
import { previewCsv, type CsvPreview } from './csvPreview';
import { extOf } from './uploadRules.mjs';

const PREVIEW_ROWS = 30;
const JSON_PREVIEW_LIMIT = 20 * 1024 * 1024;

// 2026-11-28(토) [JSON도 업로드를 받게 돼서] 최상위 배열의 앞쪽 객체를 표로 보여 주는 미리보기 추가
async function previewJson(file: File): Promise<CsvPreview | null> {
  if (file.size > JSON_PREVIEW_LIMIT) return null;
  const v: unknown = JSON.parse(await file.text());
  if (!Array.isArray(v)) return null;
  const objs = v.filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x));
  const headers: string[] = [];
  for (const o of objs.slice(0, PREVIEW_ROWS)) for (const k of Object.keys(o)) if (!headers.includes(k)) headers.push(k);
  const rows = objs.slice(0, PREVIEW_ROWS).map((o) => headers.map((h) => (o[h] === undefined || o[h] === null ? '' : String(o[h]))));
  return { headers, rows, more: v.length > PREVIEW_ROWS };
}

// 2026-11-28(토) [형식마다 미리보기 방법이 달라서] 확장자별로 CSV · TXT · JSON은 표로, XLSX는 미리보기 없음으로 분기
function previewOf(file: File): Promise<CsvPreview | null> {
  const ext = extOf(file.name);
  if (ext === 'csv') return previewCsv(file, PREVIEW_ROWS);
  if (ext === 'txt') return previewCsv(file, PREVIEW_ROWS, '\t');
  if (ext === 'json') return previewJson(file);
  return Promise.resolve(null);
}

function tableNameOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function statusOf(f: UploadFile): { text: string; strong: boolean } | null {
  const u = f.upload;
  if (!u) return null;
  if (u.state === 'uploading') return { text: `업로드 중 ${Math.round((u.ratio ?? 0) * 100)}%`, strong: false };
  if (u.state === 'done') return { text: '업로드했어요', strong: false };
  if (u.state === 'exists') return { text: '이미 있어요', strong: true };
  return { text: '실패', strong: true };
}

function FilePreview({ file, blur }: { file: UploadFile; blur: boolean }) {
  const [data, setData] = useState<CsvPreview | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setData(undefined);
    previewOf(file.file)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [file.file]);

  if (data === undefined) return <div role="status" style={{ padding: '14px 0 4px', fontSize: 14, color: 'var(--f6E6E73)' }}>미리보기를 불러오는 중이에요</div>;
  if (data === null) return <div style={{ padding: '14px 0 4px', fontSize: 14, color: 'var(--f6E6E73)' }}>이 파일은 미리보기를 지원하지 않아요. 파일은 그대로 제출할 수 있어요</div>;
  if (data.headers.length === 0) return <div style={{ padding: '14px 0 4px', fontSize: 14, color: 'var(--f6E6E73)' }}>보여 줄 내용이 없어요</div>;

  const cell = { padding: '6px 10px', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', borderBottom: '1px solid var(--fF0F0F2)', filter: blur ? 'blur(5px)' : undefined, userSelect: blur ? 'none' : undefined } as const;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 6 }}>
        {data.rows.length}행 미리보기{data.more ? ` · 최대 ${PREVIEW_ROWS}행까지 보여요` : ''}
      </div>
      <div style={{ maxHeight: 340, overflow: 'auto', border: '1px solid var(--fE5E5EA)', borderRadius: 4 }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%' }}>
          <thead>
            <tr>
              <th style={{ position: 'sticky', top: 0, background: 'var(--bF5F5F7)', padding: '6px 10px', textAlign: 'right', fontWeight: 500, color: 'var(--f6E6E73)', borderBottom: '1px solid var(--fE5E5EA)' }}>#</th>
              {data.headers.map((h, i) => (
                <th key={i} title={h} style={{ position: 'sticky', top: 0, background: 'var(--bF5F5F7)', padding: '6px 10px', textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap', borderBottom: '1px solid var(--fE5E5EA)' }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r, ri) => (
              <tr key={ri}>
                <td style={{ ...cell, filter: undefined, textAlign: 'right', color: 'var(--f6E6E73)' }}>{ri + 1}</td>
                {data.headers.map((_, ci) => (
                  <td key={ci} title={blur ? undefined : r[ci]} style={cell}>
                    {r[ci] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 업로드 확인: 제출 전에 파일 이름 · 테이블 이름 · 앞부분 30행을 보여 준다 */
export function ConfirmSection({ member, files, uploading }: { member: SelectableMember; files: UploadFile[]; uploading: boolean }) {
  const { maskPii, setMaskPii } = useMasking();
  return (
    <section aria-label="업로드 파일 확인">
      <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
        {member.company} · 파일 {files.length}개
      </div>
      <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: -0.3, marginTop: 2 }}>제출할 파일을 확인해 주세요</div>
      <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '12px 16px', borderRadius: 4, background: 'var(--bF5F5F7)', fontSize: 14 }}>
        <span>{uploading ? '파일을 올리고 제출하는 중이에요. 잠시만 기다려 주세요.' : '아직 올라가지 않았어요. 맞는지 확인한 뒤 제출하기를 누르면 업로드와 제출이 함께 진행돼요.'}</span>
      </div>
      {maskPii && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, padding: '10px 16px', borderRadius: 4, border: '1px solid var(--fE5E5EA)', fontSize: 13 }}>
          <span style={{ flex: 1 }}>개인정보 가림이 켜져 있어 미리보기 값이 흐리게 보여요.</span>
          <button type="button" onClick={() => setMaskPii(false)} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, height: 28, padding: '0 10px', border: '1px solid var(--fC7C7CC)', borderRadius: 4, background: 'var(--bFFFFFF)', cursor: 'pointer' }}>
            가림 해제
          </button>
        </div>
      )}
      <div style={{ display: 'grid', gap: 16, marginTop: 16 }}>
        {files.map((f) => {
          const st = statusOf(f);
          return (
            <article key={f.id} style={{ border: '1px solid var(--fE5E5EA)', borderRadius: 4, padding: '16px 18px', minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>파일 이름</div>
                  <div style={{ fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{f.name}</div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>테이블 이름</div>
                  <div style={{ fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{tableNameOf(f.name)}</div>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>크기</div>
                  <div style={{ fontSize: 15 }}>{f.size}</div>
                </div>
                {st && (
                  <span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: st.strong ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', color: st.strong ? 'var(--fFFFFFF)' : 'var(--f3A3A3C)', whiteSpace: 'nowrap' }}>{st.text}</span>
                )}
              </div>
              {f.upload?.state === 'failed' && f.upload.message && <div style={{ marginTop: 8, fontSize: 13, color: 'var(--f3A3A3C)' }}>{f.upload.message}</div>}
              <FilePreview file={f} blur={maskPii} />
            </article>
          );
        })}
      </div>
    </section>
  );
}
