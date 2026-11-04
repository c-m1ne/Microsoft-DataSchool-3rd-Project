// 2026-11-04(수) [화면설계서 POP-004 구현]으로 분야별 에이전트 고르기 팝업 추가
import { useState } from 'react';
import { Modal } from '../../components/Modal';
import type { AgentOption } from '../../data/types';

interface Props {
  options: AgentOption[];
  onClose: () => void;
  onConfirm: (id: string) => void | Promise<void>;
}

export function AgentPickerModal({ options, onClose, onConfirm }: Props) {
  const rec = options.find((o) => o.recommended);
  const [pick, setPick] = useState<string>(rec?.id ?? options[0]?.id ?? '');
  const cur = options.find((o) => o.id === pick);
  return (
    <Modal label="분야별 에이전트 고르기" width={720} onClose={onClose}>
      <div style={{ fontSize: 17, fontWeight: 600 }}>분야별 에이전트 고르기</div>
      <div style={{ fontSize: 13, color: 'var(--f6E6E73)', margin: '4px 0 16px' }}>AI가 추천한 분야를 확인하고, 다르면 직접 골라 주세요. 바꾼 내용은 결정 이력에 남아요.</div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))`, gap: 10 }}>
        {options.map((o) => {
          const on = o.id === pick;
          return (
            <button key={o.id} type="button" aria-pressed={on} onClick={() => setPick(o.id)} style={{ font: 'inherit', textAlign: 'left', padding: '12px 14px', borderRadius: 14, border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', background: on ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <b style={{ fontSize: 15 }}>{o.name}</b>
                {o.recommended && <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: on ? 'rgba(255,255,255,.2)' : 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>AI 추천</span>}
              </span>
              <span style={{ display: 'block', fontSize: 11.5, opacity: 0.75, marginTop: 4, minHeight: 32 }}>{o.description}</span>
              <span style={{ display: 'block', fontSize: 11.5, opacity: 0.75, marginTop: 8 }}>규칙 {o.ruleCount}개 · 민감 항목 {o.sensitiveCount}개</span>
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <button type="button" onClick={onClose} style={{ font: 'inherit', fontSize: 14, fontWeight: 500, minHeight: 40, padding: '0 18px', borderRadius: 11, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>취소</button>
        <button type="button" disabled={!cur} onClick={() => cur && void onConfirm(cur.id)} style={{ font: 'inherit', fontSize: 14, fontWeight: 500, minHeight: 40, padding: '0 18px', borderRadius: 11, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
          {cur ? `${cur.name} 에이전트로 진행` : '진행'}
        </button>
      </div>
    </Modal>
  );
}
