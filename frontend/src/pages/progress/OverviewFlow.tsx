// 2026-12-01(화) [브론즈 적재 밑의 작은 설명 문구를 지워 달라는 요청]으로 브론즈 카드 설명 삭제
// 2026-12-01(화) [단계 이름이 줄 바뀜하던 칸별 건수를 빼 달라는 요청]으로 카드 제목 옆 건수 삭제
// 2026-12-01(화) [관리자가 회원사를 고르기 전에도 모든 건이 어느 단계인지 보려고] 전체 회원사 진행 현황(7단계 카드 안에 건별 칩) 추가
import { useCallback, useEffect, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { BatchOverviewItem, OverviewState } from '../../data/types';
import { WORK_ITEMS } from '../../layout/workArea';
import { setSelectedBatch } from '../../session/selectedBatch';
import './overview.css';

/** 카드 설명. 데이터 등록과 브론즈 적재는 비워 둔다 */
const DESC = ['', '', '컬럼 특성과 DQ를 검사하고 결과를 확인해요', '정제된 테이블로 적재해요', '옮겨 갈 타겟 테이블 구조를 설계해요', '타깃 구조에 맞춰 매핑해요', '승인된 규칙으로 변환'];
/** 격자 위치와 이어지는 선. 브론즈는 프로파일링과 타겟 모델 설계 두 곳으로 이어진다 */
const PLACE = ['ov-g1 ov-l50', 'ov-g2 ov-l2', 'ov-g3 ov-l50', 'ov-g4 ov-l50', 'ov-g5 ov-l50', 'ov-g6 ov-l50', 'ov-g7'];
/** 서버 상태를 화면 네 가지로 묶는다: 확인 필요(now · err) / 진행 중 / 대기 중 / 완료 */
type Bucket = 'c' | 'p' | 'w' | 'd';
const BUCKET: Record<OverviewState, Bucket> = { now: 'c', err: 'c', run: 'p', next: 'w', done: 'd' };
const LABEL: Record<Bucket, string> = { c: '확인 필요', p: '진행 중', w: '대기 중', d: '완료' };
const POLL_MS = 15000;

function StateIcon({ b, size = 16, className }: { b: Bucket; size?: number; className?: string }) {
  if (b === 'c')
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" style={{ flex: 'none' }}>
        <circle cx="11" cy="11" r="10" fill="var(--ov-warn)" />
        <path d="M11 6v6" stroke="#1F1500" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="11" cy="15.5" r="1.3" fill="#1F1500" />
      </svg>
    );
  if (b === 'p')
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" style={{ flex: 'none' }}>
        <circle cx="11" cy="11" r="9" fill="var(--bFFFFFF)" stroke="var(--ov-prog)" strokeWidth="2" />
        <circle cx="11" cy="11" r="4" fill="var(--ov-prog)" />
      </svg>
    );
  if (b === 'd')
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" style={{ flex: 'none' }}>
        <circle cx="11" cy="11" r="10" fill="var(--ov-done)" />
        <path d="M6.5 11.5l3 3 6-7" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" style={{ flex: 'none' }}>
      <circle cx="11" cy="11" r="9" fill="none" stroke="var(--f8E8E93)" strokeWidth="2" strokeDasharray="3 3" />
    </svg>
  );
}

function fileLabel(files: string[]): string {
  if (files.length <= 2) return files.join(', ');
  return `${files.slice(0, 2).join(', ')} 외 ${files.length - 2}개`;
}

/** 회원사를 고르지 않았을 때 보이는 전체 회원사 진행 현황 */
export function OverviewFlow() {
  const provider = useDataProvider();
  const [items, setItems] = useState<BatchOverviewItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!provider.getBatchOverview) return;
    try {
      const r = await provider.getBatchOverview();
      setItems(r.items);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [provider]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const count = (b: Bucket) => (items ?? []).filter((x) => BUCKET[x.state] === b).length;

  return (
    <div style={{ marginTop: 14 }}>
      <div className="ov-head">
        <h2 className="ov-title">전체 회원사 진행 현황</h2>
        {items && (
          <div className="ov-pills">
            {(['c', 'p', 'w', 'd'] as Bucket[]).map((b) => (
              <div key={b} className="ov-pill">
                <StateIcon b={b} />
                {LABEL[b]} <b>{count(b)}건</b>
              </div>
            ))}
          </div>
        )}
      </div>
      {failed && (
        <p role="alert" className="ov-note">
          {items ? '최신 현황을 불러오지 못했어요. 이전에 불러온 내용을 보여 드려요' : '전체 현황을 불러오지 못했어요'}
        </p>
      )}
      <div className="ov-board">
        <div className="ov-grid">
          {WORK_ITEMS.map((w, i) => {
            const here = (items ?? []).filter((x) => x.stage === i);
            return (
              <section key={w.title} className={`ov-card ${PLACE[i]}`}>
                <div className="ov-card-head">
                  <h3>{w.title}</h3>
                </div>
                {DESC[i] && <p className="ov-desc">{DESC[i]}</p>}
                <div className="ov-list" tabIndex={0} role="region" aria-label={`${w.title} 단계 목록`}>
                  {!items && !failed && <p className="ov-empty">불러오는 중이에요</p>}
                  {items && here.length === 0 && <p className="ov-empty">해당하는 파일이 없어요</p>}
                  {here.map((x) => {
                    const b = BUCKET[x.state];
                    const blink = i >= 2 && (b === 'p' || b === 'c') ? (b === 'c' ? 'ov-blink-c' : 'ov-blink-p') : '';
                    return (
                      <button
                        key={x.id}
                        type="button"
                        className={`ov-chip ${blink}`}
                        title={`${x.company} · ${fileLabel(x.files)} · ${LABEL[b]}`}
                        onClick={() => setSelectedBatch({ id: x.id, runId: x.runId, companyId: x.companyId, company: x.company })}
                      >
                        {b === 'c' && <StateIcon b="c" size={18} className={blink ? 'ov-dot' : ''} />}
                        <span className="ov-chip-text">
                          <span className="ov-chip-name">{x.company}</span>
                          <span className="ov-chip-file">{fileLabel(x.files)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
