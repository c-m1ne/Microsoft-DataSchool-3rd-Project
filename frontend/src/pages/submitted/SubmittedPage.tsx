// 2026-11-04(수) [화면설계서 SCR-012 구현]로 제출 완료 화면 추가
import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useToast } from '../../components/Toast';
import { CenterLoading } from '../../components/WaitingCard';
import { useDataProvider } from '../../data/DataProviderContext';
import type { BronzeResult } from '../../data/types';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';

type Target = 'admin' | 'requester';

/** SCR-012 제출 완료 (요청사) */
export function SubmittedPage() {
  const provider = useDataProvider();
  const { signOut } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [result, setResult] = useState<BronzeResult | null | undefined>(undefined);
  const [sent, setSent] = useState<Partial<Record<Target, string>>>({});

  useEffect(() => {
    let alive = true;
    // 2026-11-16(월) [적재 결과 조회가 실패해도 화면이 계속 로딩 중으로 남지 않도록] 실패하면 빈 상태로 표시하도록 수정
    // 2026-11-16(월) [적재 결과가 늦게 보일 때 계속 기다리다 화면을 떠나면 조회를 멈추도록] 중단 신호를 넘기도록 수정
    const ctrl = new AbortController();
    provider.getBronzeResult(ctrl.signal).then((r) => alive && setResult(r)).catch(() => alive && setResult(null));
    return () => {
      alive = false;
      ctrl.abort();
    };
  }, [provider]);

  // 2026-11-16(월) [제출 완료 화면 진입 시 결과를 읽는 동안 빈 화면으로 보이지 않도록] 대기 카드 표시
  if (result === undefined)
    return (
      <main className="e-in" style={{ maxWidth: 460, margin: '0 auto', padding: '0 24px' }}>
        <CenterLoading fill title="제출 내용을 불러오는 중이에요" description="잠시만 기다려 주세요" />
      </main>
    );
  if (!result || !result.submittedAt) return <Navigate to={ROUTES.dataRegistration} replace />;

  const send = async (target: Target) => {
    if (!provider.sendTeamsNotice || sent[target]) return;
    // 2026-11-16(월) [Teams 알림 API 연결]로 보내기에 실패하면 서버 안내 문구를 토스트로 보여주도록 수정
    try {
      const r = await provider.sendTeamsNotice(target);
      setSent((p) => ({ ...p, [target]: r.sentAt }));
      // 2026-11-18(수) [용어를 회원사로 통일]하려고 알림 문구 수정
      toast.show(`${target === 'admin' ? '관리자' : '회원사'}에게 Teams 알림을 보냈어요 · ${r.sentAt}`);
    } catch (err) {
      toast.show((err as Error).message);
    }
  };

  const rows = [
    ['회원사', result.company],
    // 2026-11-18(수) [회원사 화면은 업로드 · 제출 용어만 쓰려고] 파일 · 적재 항목 이름을 제출 용어로 수정
    ['제출한 파일', `${result.fileCount}개`],
    ['제출한 데이터', `원본 ${result.originalRows.toLocaleString('ko-KR')}건 · 오류 ${result.errorCount}건`],
    ['제출 시각', result.submittedAt],
  ];

  const notice = (target: Target, title: string, sub: string) => (
    <button
      key={target}
      type="button"
      onClick={() => void send(target)}
      disabled={!provider.sendTeamsNotice || !!sent[target]}
      title={provider.sendTeamsNotice ? undefined : 'Teams 알림 방식이 정해진 뒤 사용할 수 있어요'}
      style={{ font: 'inherit', flex: 1, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, padding: '8px 14px', borderRadius: 12, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: provider.sendTeamsNotice && !sent[target] ? 'pointer' : 'not-allowed', opacity: provider.sendTeamsNotice ? 1 : 0.5 }}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
      </svg>
      <span>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{sent[target] ? `${title.replace('에게 알림', '')}에게 보냄 · ${sent[target]}` : title}</span>
        <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>{sub}</span>
      </span>
    </button>
  );

  return (
    <main className="e-in" style={{ maxWidth: 460, margin: '0 auto', padding: '80px 24px 64px', textAlign: 'center' }}>
      <span style={{ width: 56, height: 56, borderRadius: 28, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg className="e-draw" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
      <h1 style={{ margin: '20px 0 6px', fontSize: 28, fontWeight: 700, letterSpacing: -0.4 }}>감사합니다</h1>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--f6E6E73)', lineHeight: 1.6 }}>
        {/* 2026-11-18(수) [회원사 화면은 업로드 · 제출 용어만 쓰려고] 완료 안내 문구 수정 */}
        업로드해 주신 데이터를 제출했어요.<br />관리자가 검토한 뒤 마이그레이션을 진행할게요.
      </p>
      <div style={{ marginTop: 24, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '4px 18px', textAlign: 'left' }}>
        {rows.map(([k, v], i) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, minHeight: 44, alignItems: 'center', borderTop: i ? '1px solid var(--fF0F0F2)' : 0, fontSize: 14 }}>
            <span style={{ color: 'var(--f6E6E73)' }}>{k}</span>
            <span style={{ fontWeight: 600 }}>{v}</span>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 18, textAlign: 'left' }}>
        <div style={{ fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 6 }}>Teams로 알리기</div>
        <div style={{ display: 'flex', gap: 8 }}>
          {notice('admin', '관리자에게 알림', '마이그레이션 관리자')}
          {notice('requester', '회원사에게 알림', `${result.company} 담당자`)}
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          signOut();
          navigate(ROUTES.landing);
        }}
        style={{ font: 'inherit', width: '100%', marginTop: 14, minHeight: 48, borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 15, fontWeight: 500, cursor: 'pointer' }}
      >
        메인 화면으로 이동
      </button>
    </main>
  );
}
