// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 서비스 소개 · 주요 기능 줄과 예시 그림 추가
import type { ReactNode } from 'react';

export function Icon({ d, size = 20, sw = 2 }: { d: string; size?: number; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
      <path d={d} />
    </svg>
  );
}

export const ARROW = 'M5 12h14M13 6l6 6-6 6';
export const DOWNLOAD = 'M12 4v11M7 11l5 5 5-5M4 20h16';

export function Chip({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return <span className={`lp-chip${dark ? ' dark' : ''}`}>{children}</span>;
}

function Lines({ text }: { text: string }) {
  const parts = text.split('\n');
  return (
    <>
      {parts.map((t, i) => (
        <span key={i}>
          {t}
          {i < parts.length - 1 && <br />}
        </span>
      ))}
    </>
  );
}

export interface RowProps {
  kind: string;
  title: string;
  desc: string;
  caption: string;
  visual: ReactNode;
  flip?: boolean;
}

export function FeatureRow({ kind, title, desc, caption, visual, flip }: RowProps) {
  return (
    <section className={`lp-frow lp-rv${flip ? ' flip' : ''}`}>
      <div className="txt">
        <div className="kind">{kind}</div>
        <h2>
          <Lines text={title} />
        </h2>
        <p>
          <Lines text={desc} />
        </p>
      </div>
      <div className="vis">
        <div className="lp-fcard">
          <div className="cap">{caption}</div>
          {visual}
        </div>
      </div>
    </section>
  );
}

export function FilesVisual() {
  const rows = [
    ['homepage_complaint.xlsx', '표'],
    ['salesforce_consult_20260928.csv', '표'],
    ['inbound_call_text_20260928.csv', '텍스트'],
    ['chatbot_log_20260928.json', 'JSON'],
  ];
  return (
    <>
      {rows.map(([n, k]) => (
        <div className="lp-item" key={n}>
          <span className="nm">{n}</span>
          <span style={{ fontSize: 13, color: 'var(--lp-sub)' }}>{k}</span>
        </div>
      ))}
    </>
  );
}

export function BronzeVisual() {
  const rows = [
    ['salesforce_consult_20260928.csv', '3,204건'],
    ['inbound_call_text_20260928.csv', '2,871건'],
    ['chatbot_log_20260928.json', '1,592건'],
  ];
  return (
    <>
      {rows.map(([n, c]) => (
        <div className="lp-item" key={n}>
          <span className="nm">{n}</span>
          <b style={{ fontSize: 15 }}>{c}</b>
        </div>
      ))}
      <div className="lp-note">원본 그대로 적재 합계 7,667건</div>
    </>
  );
}

export function BarsVisual() {
  const rows: Array<[string, string, number, boolean]> = [
    ['salesforce', '98.4%', 98.4, true],
    ['inbound', '97.1%', 97.1, true],
    ['outbound', '41.4%', 41.4, false],
  ];
  return (
    <>
      {rows.map(([k, v, p, s]) => (
        <div key={k} style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, marginBottom: 8 }}>
            <span style={{ fontWeight: 500 }}>{k}</span>
            <b style={{ color: s ? 'var(--lp-ink)' : 'var(--lp-sub)' }}>{v}</b>
          </div>
          <div style={{ height: 10, borderRadius: 999, background: 'var(--fE5E5EA)', overflow: 'hidden' }}>
            <div style={{ height: 10, width: `${p}%`, background: s ? 'var(--lp-ink)' : 'var(--fA1A1A6)', borderRadius: 999 }} />
          </div>
        </div>
      ))}
    </>
  );
}

export function ReviewVisual() {
  const rows: Array<[string, string]> = [
    ['salesforce', '실버 적재'],
    ['inbound', '실버 적재'],
    ['outbound', '보류'],
  ];
  return (
    <>
      {rows.map(([n, c]) => (
        <div className="lp-item" key={n}>
          <span className="nm">{n}</span>
          <Chip dark={c !== '보류'}>{c}</Chip>
        </div>
      ))}
    </>
  );
}

export function MapsVisual() {
  const rows = [
    ['LANG_CD', 'LANG_CD', '0.92'],
    ['COMPLAINT_TP', 'CMPL_TYPE_CD', '0.88'],
    ['CONTACT_TEL', 'RCV_CNTC_TEL_NO', '0.75'],
  ];
  return (
    <>
      {rows.map(([a, b, s]) => (
        <div className="lp-item mono" key={a} style={{ fontSize: 14, gap: 12, padding: '16px 18px', fontFamily: 'ui-monospace,Menlo,monospace' }}>
          <span>{a}</span>
          <span style={{ color: 'var(--lp-sub)', display: 'flex' }}>
            <Icon d={ARROW} size={16} />
          </span>
          <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{b}</span>
          <span style={{ background: 'var(--lp-soft)', borderRadius: 999, padding: '4px 12px', fontFamily: 'inherit', fontWeight: 700 }}>{s}</span>
        </div>
      ))}
    </>
  );
}

export function GoldVisual() {
  const box = (k: string, n: string) => (
    <div style={{ background: '#fff', borderRadius: 14, padding: 22 }}>
      <div style={{ fontSize: 14, color: 'var(--lp-sub)' }}>{k}</div>
      <div style={{ fontSize: 34, fontWeight: 700, marginTop: 6 }}>
        {n}
        <span style={{ fontSize: 16, fontWeight: 500, color: 'var(--lp-sub)' }}>건</span>
      </div>
    </div>
  );
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {box('골드 반영', '6,956')}
        {box('격리 (사유와 함께 보관)', '711')}
      </div>
      <div style={{ marginTop: 16, fontSize: 14, color: 'var(--lp-text2)' }}>승인된 규칙으로만 변환합니다</div>
    </>
  );
}

export function ProfileVisual() {
  const rows: Array<[string, string, number[]]> = [
    ['접수일자', '날짜', [30, 52, 70, 44, 60]],
    ['고객구분', '문자', [64, 30, 20]],
    ['처리시간', '숫자', [18, 40, 62, 50, 28, 14]],
  ];
  return (
    <>
      {rows.map(([n, t, hs]) => (
        <div className="lp-item" key={n}>
          <span className="nm">{n}</span>
          <Chip>{t}</Chip>
          <span style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 36, width: 90, justifyContent: 'flex-end' }} aria-hidden="true">
            {hs.map((h, i) => (
              <span key={i} style={{ width: 10, height: h * 0.5, background: 'var(--fC7C7CC)', borderRadius: 3 }} />
            ))}
          </span>
        </div>
      ))}
    </>
  );
}

export function QualityVisual() {
  return (
    <>
      {[
        ['필수값 확인', <Chip dark key="a">통과</Chip>],
        ['형식 확인', <Chip dark key="b">통과</Chip>],
        ['값 범위 확인', <Chip key="c">격리 3건</Chip>],
      ].map(([n, c]) => (
        <div className="lp-item" key={n as string}>
          <span className="nm">{n}</span>
          {c}
        </div>
      ))}
    </>
  );
}

export function MaskVisual() {
  const rows = [
    ['이름', '홍*동'],
    ['연락처', '010-****-5678'],
    ['이메일', 'ab****@example.com'],
  ];
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <Chip dark>가림 중</Chip>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--lp-sub)' }}>가림 해제</span>
      </div>
      {rows.map(([n, v]) => (
        <div className="lp-item" key={n}>
          <span style={{ width: 70, fontSize: 14, color: 'var(--lp-sub)' }}>{n}</span>
          <span className="nm mono">{v}</span>
        </div>
      ))}
    </>
  );
}

export function ExportVisual() {
  const box = (a: string, b: string) => (
    <div style={{ flex: 1, background: '#fff', borderRadius: 14, padding: '22px 20px', textAlign: 'center' }}>
      <div style={{ fontSize: 17, fontWeight: 700 }}>{a}</div>
      <div style={{ fontSize: 13, color: 'var(--lp-sub)', marginTop: 6 }}>{b}</div>
    </div>
  );
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      {box('골드 테이블', '승인된 데이터')}
      <span style={{ color: 'var(--lp-sub)', display: 'flex' }}>
        <Icon d={ARROW} size={22} />
      </span>
      {box('다른 DB', '내보내기 대상')}
    </div>
  );
}

export function FormatsVisual() {
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {/* 2026-11-28(토) [ZIP은 받지 않기로 해서] 지원 형식 칩에서 ZIP 제거 */}
        {['CSV', 'XLSX', 'JSON', 'TXT'].map((t) => (
          <span key={t} style={{ background: '#fff', border: '1px solid var(--lp-line)', fontSize: 15, fontWeight: 700, padding: '10px 20px', borderRadius: 999 }}>
            {t}
          </span>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 18, fontSize: 14, color: 'var(--lp-sub)' }}>
        음성 파일
        <Chip>받지 않음</Chip>
      </div>
    </>
  );
}

