// 2026-11-04(수) [화면설계서 POP-006 구현]으로 격리 데이터 보기 팝업 추가
import { useEffect, useState } from 'react';
import { Modal } from '../../components/Modal';
import { useDataProvider } from '../../data/DataProviderContext';
import type { QuarantineDetail, QuarantineRow } from '../../data/types';
import { maskName, maskPhone, useMasking } from '../../masking/MaskingContext';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

export function QuarantineModal({ onClose }: { onClose: () => void }) {
  const provider = useDataProvider();
  const { maskPii, setMaskPii } = useMasking();
  const [detail, setDetail] = useState<QuarantineDetail | null | undefined>(undefined);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [rows, setRows] = useState<QuarantineRow[]>([]);

  useEffect(() => {
    let alive = true;
    provider.getQuarantineDetail().then((d) => alive && setDetail(d));
    return () => {
      alive = false;
    };
  }, [provider]);

  useEffect(() => {
    if (!reasonId) return;
    let alive = true;
    provider.getQuarantineRows(reasonId).then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, [provider, reasonId]);

  if (detail === undefined) return null;
  if (detail === null) {
    return (
      <Modal label="격리 데이터" width={560} onClose={onClose}>
        {/* 2026-11-19(목) [격리 방식을 2026-11-20 회의에서 정해서 Fabric에서 읽을 곳이 아직 없어] 데이터 없음 안내로 문구 수정 */}
        <div style={{ fontSize: 16, fontWeight: 600 }}>데이터 없음</div>
        <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 6 }}>격리 데이터는 아직 연결되지 않았어요.</div>
      </Modal>
    );
  }

  const max = Math.max(1, ...detail.reasons.map((r) => r.count));
  const current = detail.reasons.find((r) => r.id === reasonId);
  const canDownload = !!provider.downloadQuarantine;

  return (
    <Modal label="격리 데이터" width={980} radius={28} padding="32px 36px 30px" onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 24 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>격리 데이터 · 보기 전용</div>
          <h2 style={{ margin: '4px 0 2px', fontSize: 26, fontWeight: 700, letterSpacing: -0.4 }}>{detail.company}</h2>
          <div style={{ fontSize: 13, color: 'var(--f6E6E73)', fontFamily: mono }}>{detail.runId} · {detail.date}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="닫기" style={{ width: 36, height: 36, borderRadius: 18, border: 0, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 6 6 18 M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '330px minmax(0, 1fr)', gap: 28, alignItems: 'start' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{ fontSize: 44, fontWeight: 700, letterSpacing: -1.2, lineHeight: 1 }}>{detail.total.toLocaleString('ko-KR')}</span>
            <span style={{ fontSize: 15, color: 'var(--f6E6E73)' }}>건 격리</span>
          </div>
          <div style={{ fontSize: 14, color: 'var(--f6E6E73)', margin: '8px 0 22px' }}>처리 여부는 회원사와 협의해서 정해요.</div>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 600 }}>사유별</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {detail.reasons.map((r) => {
              const on = r.id === reasonId;
              return (
                <div key={r.id} style={{ padding: '10px 12px', borderRadius: 14, background: on ? 'var(--bF5F5F7)' : 'transparent', transition: 'background .15s' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 14.5 }}>{r.title}</span>
                    <span style={{ fontSize: 15, fontWeight: 600 }}>{r.count.toLocaleString('ko-KR')}</span>
                    {!detail.sourceDeleted && (
                      <button type="button" aria-pressed={on} onClick={() => setReasonId(on ? null : r.id)} style={{ font: 'inherit', fontSize: 12.5, fontWeight: 500, minHeight: 30, padding: '0 11px', borderRadius: 8, border: 0, background: on ? 'var(--b1D1D1F)' : 'var(--bE8E8ED)', color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer', whiteSpace: 'nowrap' }}>미리보기</button>
                    )}
                  </div>
                  <div style={{ height: 5, borderRadius: 3, background: 'var(--fEDEDF0)', overflow: 'hidden', marginTop: 8 }}>
                    <span className="e-bar" style={{ display: 'block', height: '100%', width: `${(r.count / max) * 100}%`, background: 'var(--b1D1D1F)' }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ border: '1px solid var(--fE5E5EA)', borderRadius: 20, minHeight: 420, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {detail.sourceDeleted ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 32 }}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>원천 데이터를 삭제했어요</div>
              <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 6 }}>{detail.sourceDeletedNote ?? '보관 정책에 따라 원천을 삭제한 회차는 건수와 사유만 볼 수 있어요.'}</div>
            </div>
          ) : !current ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 32 }}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>격리된 행을 미리 볼 수 있어요</div>
              <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>왼쪽 사유의 [미리보기]를 눌러 주세요.</div>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--fF0F0F2)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 600 }}>{current.title}</div>
                  <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{current.count.toLocaleString('ko-KR')}건 중 {rows.length}건 미리보기</div>
                </div>
                <button type="button" role="switch" aria-checked={maskPii} onClick={() => setMaskPii(!maskPii)} style={{ font: 'inherit', display: 'flex', alignItems: 'center', gap: 10, border: 0, background: 'none', padding: 0, cursor: 'pointer', color: 'var(--f1D1D1F)', fontSize: 14 }}>
                  개인정보 가리기
                  <span style={{ width: 44, height: 26, borderRadius: 13, background: maskPii ? 'var(--b1D1D1F)' : 'var(--bC7C7CC)', position: 'relative', transition: 'background .2s' }}>
                    <span style={{ position: 'absolute', top: 3, left: maskPii ? 21 : 3, width: 20, height: 20, borderRadius: 10, background: 'var(--bFFFFFF)', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transition: 'left .2s' }} />
                  </span>
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 72px 136px minmax(0, 1.3fr)', gap: 12, padding: '0 20px', minHeight: 38, alignItems: 'center', fontSize: 12.5, color: 'var(--f6E6E73)', background: 'var(--bF5F5F7)' }}>
                <span>파일 · 행</span><span>고객명</span><span>전화번호</span><span>격리 컬럼 · 값</span>
              </div>
              {rows.map((x) => (
                <div key={x.recordKey} className="e-it" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 72px 136px minmax(0, 1.3fr)', gap: 12, padding: '10px 20px', alignItems: 'center', borderBottom: '1px solid var(--fF0F0F2)' }}>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 14, fontWeight: 500 }}>{x.recordKey}</span>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.fileName}</span>
                  </span>
                  <span style={{ fontSize: 14 }}>{maskPii ? maskName(x.customerName) : x.customerName}</span>
                  <span style={{ fontSize: 14, whiteSpace: 'nowrap' }}>{maskPii ? maskPhone(x.phone) : x.phone}</span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', fontFamily: mono }}>{x.column}</span>
                    <span style={{ display: 'inline-block', marginTop: 2, fontSize: 14, fontWeight: 600, padding: '2px 8px', borderRadius: 6, background: 'var(--bF2F2F4)', whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'top' }}>{/* 2026-11-04(수) [화면설계서 POP-006 개인정보 가리기 값 표시]로 전화번호 값 가림 수정 */}{maskPii && x.value === x.phone ? maskPhone(x.value) : x.value}</span>
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, marginTop: 24, paddingTop: 20, borderTop: '1px solid var(--fF0F0F2)' }}>
        <span style={{ marginRight: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>
          {detail.sourceDeleted ? '원천 데이터를 삭제해서 사유별 건수만 내려받아요' : maskPii ? 'CSV를 내려받아요 · 개인정보 가림 · 엑셀 파일을 내려받아요' : 'CSV를 내려받아요 · 엑셀 파일을 내려받아요'}
        </span>
        {(['csv', 'xlsx'] as const).map((f) => (
          <button key={f} type="button" disabled={!canDownload} title={canDownload ? undefined : '백엔드 연동 후 사용할 수 있어요'} onClick={() => void provider.downloadQuarantine?.(f, maskPii)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: f === 'csv' ? 'var(--bE8E8ED)' : 'var(--b1D1D1F)', color: f === 'csv' ? 'var(--f1D1D1F)' : 'var(--fFFFFFF)', cursor: canDownload ? 'pointer' : 'not-allowed', opacity: canDownload ? 1 : 0.5 }}>
            {f === 'csv' ? 'CSV 내려받기' : '엑셀 내려받기'}
          </button>
        ))}
      </div>
    </Modal>
  );
}
