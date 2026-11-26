// 2026-11-26(목) [회원사가 올린 파일을 확인할 페이지가 필요하다는 요청]으로 업로드 파일 확인 화면 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import type { UploadSummary } from '../../data/types';
import { ROUTES } from '../../routes';

function kindOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : '-';
}

/** 회원사가 이번에 올린 파일 목록 (요청사) */
export function UploadedFilesPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const [summary, setSummary] = useState<UploadSummary | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!provider.getUploadSummary) {
      setSummary(null);
      return;
    }
    provider
      .getUploadSummary()
      .then((r) => alive && setSummary(r))
      .catch(() => {
        if (!alive) return;
        setFailed(true);
        setSummary(null);
      });
    return () => {
      alive = false;
    };
  }, [provider]);

  const files = summary?.files ?? [];

  return (
    <main className="e-in e-pg" style={{ padding: '20px 24px 48px 8px', minWidth: 0 }}>
      <div style={{ margin: '0 0 16px' }}>
        <span style={{ fontSize: 12, fontWeight: 500, padding: '2px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>확인</span>
        <h1 style={{ margin: '6px 0 0', fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>업로드 파일 확인</h1>
        <p style={{ margin: '4px 0 0', fontSize: 14, color: 'var(--f6E6E73)' }}>이번에 올린 파일을 확인해요</p>
      </div>
      <div className="wa-card" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4, padding: 24, minWidth: 0 }}>
        {summary === undefined ? (
          <div role="status" style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>불러오는 중이에요</div>
        ) : files.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{failed ? '업로드한 파일을 불러오지 못했어요' : '아직 업로드한 파일이 없어요'}</div>
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>{failed ? '잠시 뒤 다시 열어 주세요' : '파일 업로드에서 파일을 올리면 여기에 나타나요'}</div>
            <button type="button" className="wa-btn" onClick={() => navigate(ROUTES.dataRegistration)} style={{ height: 36, padding: '0 14px', border: '1px solid var(--fE5E5EA)', borderRadius: 4, background: 'var(--bFFFFFF)', fontSize: 14 }}>
              파일 업로드로 가기
            </button>
          </div>
        ) : (
          <>
            <dl style={{ margin: '0 0 20px', display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 16 }}>
              {[
                ['회원사', summary?.company ?? ''],
                ['업로드한 파일', `${summary?.fileCount ?? files.length}개`],
                ['업로드 완료 시각', summary?.submittedAt ?? '업로드 중이에요'],
              ].map(([k, v]) => (
                <div key={k} style={{ padding: '12px 16px', borderRadius: 4, background: 'var(--bF5F5F7)' }}>
                  <dt style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>{k}</dt>
                  <dd style={{ margin: '4px 0 0', fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{v}</dd>
                </div>
              ))}
            </dl>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--f6E6E73)', fontSize: 12 }}>
                  <th style={{ width: 48, padding: '8px 8px 8px 0', fontWeight: 500 }}>번호</th>
                  <th style={{ padding: 8, fontWeight: 500 }}>파일 이름</th>
                  <th style={{ width: 80, padding: 8, fontWeight: 500 }}>형식</th>
                </tr>
              </thead>
              <tbody>
                {files.map((name, i) => (
                  <tr key={name} style={{ borderTop: '1px solid var(--fF0F0F2)' }}>
                    <td style={{ padding: '10px 8px 10px 0', color: 'var(--f6E6E73)' }}>{i + 1}</td>
                    <td style={{ padding: 10, overflowWrap: 'anywhere' }}>{name}</td>
                    <td style={{ padding: 10, color: 'var(--f6E6E73)' }}>{kindOf(name)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </main>
  );
}
