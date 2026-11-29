// 2026-11-28(토) [실버 테이블 적재 DQ 목업 반영]으로 DQ 검사 결과를 요약 카드 · 비율 · 탭(기술 경고 · 의미 타입 검사 · 격리 상세) 화면으로 추가 (확인 전 영역은 개발계에서 빨강 · 주황 박스로 표시)
// 2026-11-29(일) [DQ 결과 화면 2단계: 기술 경고 · 의미 타입 검사 탭을 서버 집계로 채워서] 프로파일링 조회를 없애고 서버가 준 경고 · 의미 타입 행을 쓰도록 수정
// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세를 실제 격리 행으로 보여주려고] 실제 제공자에서는 격리 상세 탭과 격리 보기 버튼이 격리 행 목록(DqQuarantineList)을 쓰도록 수정 (미리보기 제공자는 기존 분포 표 그대로)
import { useMemo, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqCheckResult } from '../../data/types';
import { ReviewMark, ReviewMarkLegend } from '../profiling/ReviewMark';
import { DqQuarantineList } from './DqQuarantineList';
import { ratePercent, semanticTable, warningRows } from './dqSemantic.mjs';

const n = (v: number) => v.toLocaleString('ko-KR');
const NONE = '데이터 없음';
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4 } as const;
const GRID = 'minmax(0, 1.3fr) minmax(0, 1fr) repeat(5, 92px)';
const WARN_GRID = 'minmax(0, 1.6fr) repeat(3, 120px)';
const UNKNOWN = '조회 불가';
type Tab = 'tech' | 'semantic' | 'quarantine';
const TABS: Array<[Tab, string]> = [['tech', '기술 경고'], ['semantic', '의미 타입 검사'], ['quarantine', '격리 상세']];

// 2026-11-29(일) [DQ 요약 카드에 실제 행 수를 보여주려고] 값이 없을 때 문구를 고르게 수정 (행 수를 저장하지 않은 실행은 조회 불가, 전체 합계를 못 낼 때는 —)
function Stat({ label, value, tint, empty }: { label: string; value: number | null; tint: string; empty: string }) {
  return (
    <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 16, padding: 20, width: '100%', boxSizing: 'border-box' }}>
      <span aria-hidden="true" style={{ width: 44, height: 44, flex: 'none', borderRadius: 4, background: tint }} />
      <span>
        <span style={{ display: 'block', fontSize: 13, color: 'var(--f6E6E73)' }}>{label}</span>
        {value === null
          ? <span style={{ display: 'block', fontSize: 16, fontWeight: 500, lineHeight: '33px', color: 'var(--f6E6E73)' }}>{empty}</span>
          : <span style={{ display: 'block', fontSize: 28, fontWeight: 800, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{n(value)}</span>}
      </span>
    </div>
  );
}

const cell = (v: number | null) => (v === null ? UNKNOWN : n(v));
const percent = (rate: number | null) => {
  const p = ratePercent(rate);
  return p === null ? '—' : `${p}%`;
};

export function DqResultBoard({ result, fileId, onFile, onQuarantine }: { result: DqCheckResult; fileId: string; onFile: (id: string) => void; onQuarantine: () => void }) {
  const provider = useDataProvider();
  const [tab, setTab] = useState<Tab>('semantic');

  const all = { id: 'all', label: '전체', total: result.total, ok: result.ok, quarantined: result.quarantined, excludedBlank: result.excludedBlank ?? null, rate: result.rate ?? null };
  const cur = fileId === 'all' ? all : result.files.find((f) => f.id === fileId) ?? all;
  const rate = ratePercent(cur.rate);
  // 2026-11-29(일) [Silver 격리 행 수 대조] 격리 행을 아직 반영하는 파일은 숫자 자리에 반영 중으로 보이도록 수정
  const empty = 'state' in cur && cur.state === 'counts_not_recorded' ? '조회 불가' : 'state' in cur && cur.state === 'detail_not_ready' ? '반영 중' : '—';
  const pending = result.pendingFiles ?? 0;
  const missing = result.countsMissingFiles ?? 0;
  const notReady = result.detailNotReadyFiles ?? 0;
  const warnings = useMemo(() => warningRows(result.warnings, cur.id), [result.warnings, cur.id]);
  const semantic = useMemo(() => semanticTable(result.semantic, cur.id, result.files), [result.semantic, result.files, cur.id]);
  const newer = cur.id === 'all' ? (result.newerAttemptFiles ?? 0) > 0 : 'newerAttempt' in cur && cur.newerAttempt === true;
  const cellMax = Math.max(1, ...result.matrix.flatMap((m) => m.counts));

  return (
    <>
      {provider.kind !== 'api' && <ReviewMarkLegend />}
      <label style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, fontSize: 13, color: 'var(--f6E6E73)' }}>
        파일
        <select value={cur.id} onChange={(e) => onFile(e.target.value)} style={{ font: 'inherit', fontSize: 14, minHeight: 38, minWidth: 260, padding: '0 12px', border: '1px solid var(--fD1D1D6)', borderRadius: 4, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }}>
          <option value="all">전체</option>
          {result.files.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
      </label>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 16, marginBottom: 16 }}>
        <Stat label="입력 행" value={cur.total} tint="var(--bF2F2F4)" empty={empty} />
        <Stat label="Silver 후보" value={cur.ok} tint="#E3F4EC" empty={empty} />
        <Stat label="격리" value={cur.quarantined} tint="#FDECEA" empty={empty} />
        <Stat label="빈 행 제외" value={cur.excludedBlank ?? null} tint="var(--bF2F2F4)" empty={empty} />
      </div>
      {cur.id === 'all' && (pending > 0 || missing > 0 || notReady > 0) && (
        <p role="status" style={{ margin: '-4px 0 16px', fontSize: 13, color: 'var(--f6E6E73)' }}>
          {pending > 0 && `검사가 끝나지 않은 파일이 ${n(pending)}개 있어 전체 합계는 끝난 뒤에 보여요. `}
          {missing > 0 && `행 수를 저장하지 않은 실행이 ${n(missing)}개 파일에 있어 전체 합계를 보여줄 수 없어요. `}
          {notReady > 0 && `결과를 반영하는 중인 파일이 ${n(notReady)}개 있어 전체 합계는 반영이 끝난 뒤에 보여요. 계속되면 데이터 팀에 확인해 주세요.`}
        </p>
      )}

      {cur.id !== 'all' && notReady > 0 && 'state' in cur && cur.state === 'detail_not_ready' && (
        <p role="status" style={{ margin: '-4px 0 16px', fontSize: 13, color: 'var(--f6E6E73)' }}>
          결과를 반영하는 중이에요. 계속되면 데이터 팀에 확인해 주세요.
        </p>
      )}
      {newer && (
        <p role="status" style={{ margin: '-4px 0 16px', fontSize: 13, color: 'var(--f6E6E73)' }}>
          더 새로운 검사가 아직 끝나지 않았어요. 지금은 끝난 검사 결과를 보여줘요.
        </p>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
        <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 10, padding: '8px 16px', borderRadius: 4, background: 'var(--bF2F2F4)', fontSize: 14 }}>
          Silver 후보 비율
          <b style={{ fontSize: 22, fontVariantNumeric: 'tabular-nums' }}>{rate === null ? empty : `${rate}%`}</b>
        </span>
        <button type="button" onClick={() => (provider.kind === 'api' ? setTab('quarantine') : onQuarantine())} style={{ font: 'inherit', fontSize: 14, fontWeight: 600, minHeight: 40, padding: '0 18px', borderRadius: 4, border: '1px solid var(--f1D1D1F)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
          {cur.quarantined === null ? '격리 데이터 보기' : `격리 ${n(cur.quarantined)}행 보기`}
        </button>
      </div>

      <div role="tablist" aria-label="DQ 검사 결과 종류" style={{ display: 'flex', gap: 28, borderBottom: '1px solid var(--fE5E5EA)', marginBottom: 16 }}>
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={{ font: 'inherit', fontSize: 15, fontWeight: tab === k ? 700 : 500, padding: '10px 2px', border: 0, borderBottom: `2px solid ${tab === k ? 'var(--f1D1D1F)' : 'transparent'}`, marginBottom: -1, background: 'transparent', color: tab === k ? 'var(--f1D1D1F)' : 'var(--f6E6E73)', cursor: 'pointer' }}>{label}</button>
        ))}
      </div>

      {tab === 'tech' && (
        <section aria-label="기술 경고" style={{ ...card, padding: 20, overflowX: 'auto' }}>
          <div style={{ minWidth: 560 }}>
            <div style={{ display: 'grid', gridTemplateColumns: WARN_GRID, gap: 12, alignItems: 'center', minHeight: 40, padding: '0 12px', background: 'var(--bF5F5F7)', borderRadius: 4, fontSize: 12, fontWeight: 700, color: 'var(--f6E6E73)' }}>
              <span>규칙</span>
              {['영향 행', '검사 행', '경고 비율'].map((h) => <span key={h} style={{ textAlign: 'right' }}>{h}</span>)}
            </div>
            {warnings.map((w) => (
              <div key={w.ruleId} style={{ display: 'grid', gridTemplateColumns: WARN_GRID, gap: 12, alignItems: 'center', minHeight: 52, padding: '0 12px', borderBottom: '1px solid var(--fF0F0F2)', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{w.name}</span>
                  <span style={{ display: 'block', fontSize: 11, color: 'var(--f6E6E73)' }}>{w.ruleId}</span>
                </span>
                {w.affected === 0
                  ? <span style={{ textAlign: 'right', color: 'var(--f6E6E73)' }}>경고 없음</span>
                  : <span style={{ textAlign: 'right', fontWeight: 600 }}>{cell(w.affected)}</span>}
                <span style={{ textAlign: 'right' }}>{cell(w.evaluated)}</span>
                <span style={{ textAlign: 'right' }}>{w.affected === null || w.evaluated === null ? UNKNOWN : percent(w.rate)}</span>
              </div>
            ))}
            {warnings.length === 0 && <div style={{ padding: '32px 12px', fontSize: 13, color: 'var(--f6E6E73)' }}>{NONE}</div>}
          </div>
        </section>
      )}

      {tab === 'semantic' && (
        <section aria-label="의미 타입 검사" style={{ ...card, padding: 20, overflowX: 'auto' }}>
          <div style={{ minWidth: 760 }}>
            <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: 12, alignItems: 'center', minHeight: 40, padding: '0 12px', background: 'var(--bF5F5F7)', borderRadius: 4, fontSize: 12, fontWeight: 700, color: 'var(--f6E6E73)' }}>
              <span>컬럼</span><span>의미 타입</span>
              {['검사값', '누락값', '최초 실패', '정제 후 통과', '최종 실패'].map((h) => <span key={h} style={{ textAlign: 'right' }}>{h}</span>)}
            </div>
            {semantic.map((r) => (
              <div key={r.key} style={{ display: 'grid', gridTemplateColumns: GRID, gap: 12, alignItems: 'center', minHeight: 52, padding: '0 12px', borderBottom: '1px solid var(--fF0F0F2)', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.column}</span>
                  {/* 2026-11-29(일) [전체 보기에서 긴 파일 이름이 옆 열을 덮어서] 파일 이름을 한 줄 말줄임으로 수정 */}
                  {cur.id === 'all' && <span title={r.file} style={{ display: 'block', fontSize: 11, color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.file}</span>}
                </span>
                <span>{r.type}<span style={{ marginLeft: 6, fontSize: 11, color: 'var(--f6E6E73)' }}>자동 판정 확정</span></span>
                <span style={{ textAlign: 'right' }}>{cell(r.checked)}</span>
                <span style={{ textAlign: 'right' }}>{cell(r.missing)}</span>
                <span style={{ textAlign: 'right' }}>{cell(r.firstFail)}</span>
                <span style={{ textAlign: 'right' }}>{cell(r.passAfterClean)}</span>
                <span style={{ textAlign: 'right', fontWeight: (r.finalFail ?? 0) > 0 ? 700 : 400, color: (r.finalFail ?? 0) > 0 ? 'var(--danger)' : 'var(--f1D1D1F)' }}>{cell(r.finalFail)}</span>
              </div>
            ))}
            {semantic.length === 0 && <div style={{ padding: '32px 12px', fontSize: 13, color: 'var(--f6E6E73)' }}>검사 대상 컬럼이 없어요.</div>}
          </div>
        </section>
      )}

      {tab === 'quarantine' && provider.kind === 'api' && <DqQuarantineList key={cur.id} fileId={cur.id} />}

      {tab === 'quarantine' && provider.kind !== 'api' && (
        <ReviewMark kind="orange" note="파일 × 규칙 격리 분포를 격리 상세로 보여줌. 목업에 이 탭의 내용이 없어 기존 분포를 옮김">
          <section aria-label="격리 상세" style={{ ...card, padding: 20, overflowX: 'auto' }}>
            <div style={{ minWidth: 760 }}>
              <div style={{ display: 'grid', gridTemplateColumns: `150px repeat(${result.reasons.length}, minmax(0, 1fr)) 80px`, gap: 4, fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 4 }}>
                <span />
                {result.reasons.map((v) => <span key={v.id} style={{ textAlign: 'center' }}>{v.title}</span>)}
                <span style={{ textAlign: 'right' }}>합계</span>
              </div>
              {result.matrix.map((m) => {
                const f = result.files.find((x) => x.id === m.fileId);
                return (
                  <div key={m.fileId} style={{ display: 'grid', gridTemplateColumns: `150px repeat(${result.reasons.length}, minmax(0, 1fr)) 80px`, gap: 4, marginBottom: 4, alignItems: 'center' }}>
                    <span style={{ fontSize: 14, fontWeight: 500 }}>{f?.label ?? m.fileId}</span>
                    {m.counts.map((c, i) => {
                      const t = c / cellMax;
                      return (
                        <span key={i} style={{ height: 40, borderRadius: 4, boxSizing: 'border-box', background: c === 0 ? 'var(--bF5F5F7)' : `rgba(var(--ink-rgb), ${(0.12 + t * 0.78).toFixed(2)})`, color: c === 0 ? 'var(--f6E6E73)' : t > 0.45 ? 'var(--on-strong)' : 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 500 }}>{c}</span>
                      );
                    })}
                    <span style={{ textAlign: 'right', fontSize: 15, fontWeight: 500 }}>{n(m.counts.reduce((a, b) => a + b, 0))}</span>
                  </div>
                );
              })}
              {result.matrix.length === 0 && <div style={{ padding: '24px 0', fontSize: 13, color: 'var(--f6E6E73)' }}>{NONE}</div>}
            </div>
          </section>
        </ReviewMark>
      )}
      <p style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--f6E6E73)' }}>한 행이 여러 규칙에서 실패할 수 있어요.</p>
    </>
  );
}
