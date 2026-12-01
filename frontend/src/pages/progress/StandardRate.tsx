// 2026-12-01(화) [회원사를 고르기 전 화면의 요약 카드에 전체 데이터 표준 적용률을 보여 달라는 요청]으로 표준 적용률 도넛 · 표준단어 · 표준용어 보유량 추가
import type { CSSProperties } from 'react';
import './standardRate.css';

// 발표용 고정값: 확정 타겟 컬럼은 건마다 따로 저장돼 전체 합계를 구하는 API가 아직 없어 화면에 고정해 둔다
const TOTAL = 1200;
const SEGMENTS = [
  { label: '공공표준', pct: 65, color: '#0A2A55', text: '#0A2A55' },
  { label: '기존 프로젝트 표준', pct: 20, color: '#1B6FC0', text: '#1B6FC0' },
  { label: '신규 표준 등록·적용', pct: 10, color: '#6EC3EE', text: '#2F94CF' },
  { label: '표준 미적용', pct: 5, color: '#CFEFF8', text: '#5F8DA3' },
] as const;
const APPLIED_PCT = SEGMENTS.slice(0, 3).reduce((sum, s) => sum + s.pct, 0);
const STATS = [
  { title: '표준단어 보유량', total: 3482, pub: 2904, prj: 578 },
  { title: '표준용어 보유량', total: 12906, pub: 10731, prj: 2175 },
];

const fmt = (n: number) => n.toLocaleString('ko-KR');
const css = (v: Record<string, string | number>) => v as CSSProperties;

export function StandardRate() {
  let start = 0;
  const arcs = SEGMENTS.map((s) => {
    const arc = { ...s, offset: -start };
    start += s.pct;
    return arc;
  });
  const label = `전체 데이터 표준 적용률 ${APPLIED_PCT}퍼센트. ${SEGMENTS.map((s) => `${s.label} ${s.pct}퍼센트`).join(', ')}`;

  return (
    <div className="sr">
      <div className="sr-top">
        <div className="sr-donut">
          <div className="sr-ringmask"><div className="sr-ring" /></div>
          <svg viewBox="0 0 176 176" width="176" height="176" role="img" aria-label={label} className="sr-hit">
            {arcs.map((a, i) => (
              <circle key={a.label} className={`sr-seg sr-hv${i + 1}`} cx="88" cy="88" r="71" pathLength="100" transform="rotate(-90 88 88)" style={css({ strokeDasharray: `${a.pct} 100`, strokeDashoffset: a.offset })} />
            ))}
          </svg>
          <div className="sr-ctr sr-ctr-def">
            <b className="sr-big"><span className="sr-pct" style={css({ '--to': APPLIED_PCT })} /></b>
            <span className="sr-cap">표준 적용률</span>
          </div>
          {SEGMENTS.map((s, i) => (
            <div key={s.label} className={`sr-ctr sr-ctr-h sr-ctr-${i + 1}`}>
              <b className="sr-big" style={{ color: s.text }}>{s.pct}%</b>
              <span className="sr-cap sr-cap-h">{s.label}</span>
            </div>
          ))}
        </div>

        <div className="sr-legend">
          {SEGMENTS.map((s, i) => (
            <div key={s.label} className={`sr-row sr-hv${i + 1}`} tabIndex={0} style={css({ '--rd': `${0.25 + 0.09 * i}s` })}>
              <i className="sr-dot" style={{ background: s.color }} />
              <span className="sr-name">
                <span className="sr-label">{s.label}</span>
                <span className="sr-count">{fmt(Math.round((TOTAL * s.pct) / 100))}개</span>
              </span>
              <b className="sr-val">{s.pct}%</b>
            </div>
          ))}
        </div>
      </div>

      <div className="sr-stats">
        {STATS.map((k) => (
          <div key={k.title} className="sr-stat">
            <div className="sr-stat-title">{k.title}</div>
            <div className="sr-stat-val">{fmt(k.total)}<span>개</span></div>
            <div className="sr-bar"><span style={{ width: `${(k.pub / k.total) * 100}%` }} /><span style={{ flex: 1 }} /></div>
            <div className="sr-split"><span>공공 {fmt(k.pub)}</span><span>프로젝트 {fmt(k.prj)}</span></div>
          </div>
        ))}
      </div>
    </div>
  );
}
