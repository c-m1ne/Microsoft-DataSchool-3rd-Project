// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재 단계를 나눠서] 단계 이름 수정
// 2026-11-04(수) [화면설계서 SCR-005 구현]로 Bronze 적재 화면(요청사 확인 · 관리자 확인) 추가
// 2026-11-16(월) [결과를 기다리는 동안 지루하지 않도록] 대기 중 고양이 게임을 붙이고 결과가 준비돼도 게임이 끝날 때까지 알림과 버튼만 보여주도록 수정
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBronzeStart } from '../../components/BronzeStart';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { useToast } from '../../components/Toast';
import { WaitCompanion } from '../../components/WaitCompanion';
import { WaitingCard } from '../../components/WaitingCard';
import { useDataProvider } from '../../data/DataProviderContext';
import type { BronzeFile, BronzeResult } from '../../data/types';
import { StageFrame, type StageStep } from '../../layout/StageFrame';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 회원사를 아직 고르지 않았을 때 선택 버튼을 보여주려고 선택 상태와 팝업 연결 추가
import { useBatchPicker } from '../../components/BatchPicker';
import { useSelectedBatch } from '../../session/selectedBatch';
import { ICON } from '../landing/landingContent';

const MAX_COLS = 8;
// 2026-11-23(월) [화면 단계 이름을 맞추려고] 실버 적재를 실버 테이블 적재로, Gold를 골드 테이블 적재로 수정
const STAGE_TITLES = ['데이터 등록', '브론즈 테이블 적재', '프로파일링', '프로파일링 리뷰', '실버 테이블 적재', 'AI 매핑', '골드 테이블 적재'];

const FILE_ICON: Record<string, string> = { JSON: ICON.json };

function Check({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01" />
    </svg>
  );
}

/** SCR-005 Bronze 적재 (요청사 확인 · 관리자 확인) */
export function BronzePage() {
  const provider = useDataProvider();
  const { session } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const picker = useBatchPicker();
  const selected = useSelectedBatch();
  const [result, setResult] = useState<BronzeResult | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [gameActive, setGameActive] = useState(false);
  const [released, setReleased] = useState(false);
  // 2026-11-17(화) [결과를 끝내 못 읽었을 때 "등록된 데이터 없음"과 구분하려고] 조회 실패 상태와 다시 불러오기 횟수 추가
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 적재 전에는 이 화면에서도 시작 버튼을 보여주도록 추가
  const bronze = useBronzeStart({ onStarted: () => setAttempt((n) => n + 1) });
  const holding = result !== undefined && gameActive && !released;

  useEffect(() => {
    let alive = true;
    // 2026-11-16(월) [적재 결과 조회가 실패해도 화면이 계속 로딩 중으로 남지 않도록] 실패하면 빈 상태로 표시하도록 수정
    // 2026-11-16(월) [적재 결과가 늦게 보일 때 계속 기다리다 화면을 떠나면 조회를 멈추도록] 중단 신호를 넘기도록 수정
    const ctrl = new AbortController();
    setFailed(false);
    setResult(undefined);
    provider.getBronzeResult(ctrl.signal).then((r) => alive && setResult(r)).catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      ctrl.abort();
    };
  }, [provider, attempt]);

  const viewer = session?.role === 'viewer';
  const steps: StageStep[] = STAGE_TITLES.map((title, i) => ({
    title,
    state: i === 0 ? 'done' : i === 1 ? (result?.reviewedAt ? 'done' : 'now') : 'next',
  }));
  const hold = !!result && !result.reviewedAt;
  const canAct = !!provider.confirmBronze && !viewer;

  // 2026-11-23(월) [프로파일링을 프로파일링 화면에서 따로 시작하게 바뀌어서] 적재 확인을 기록한 뒤 프로파일링 화면으로 이동만 하도록 수정 (이미 확인한 건은 이동만 한다)
  const act = async () => {
    if (busy || !result) return;
    if (result.reviewedAt) {
      navigate(ROUTES.profiling);
      return;
    }
    setBusy(true);
    try {
      await provider.confirmBronze?.();
      navigate(ROUTES.profiling);
    } catch (err) {
      // 2026-11-18(수) [서버가 제출 · 확인을 거절한 이유를 알려주려고] 실패하면 서버 안내 문구를 토스트로 보여주도록 수정
      toast.show((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // 2026-11-27(금) [이 버튼이 가는 곳이 프로파일링 화면이라] 데이터 준비하러 가기를 프로파일링 하러 가기로 수정
  const actLabel = '프로파일링 하러 가기';
  const actions = result && !holding ? (
    <button
      type="button"
      disabled={hold ? !canAct || busy : busy}
      title={viewer && hold ? '조회 권한으로는 할 수 없어요' : hold && !canAct ? '백엔드 연동 후 사용할 수 있어요' : undefined}
      onClick={() => {
        if (viewer && hold) toast.show('조회 권한으로는 할 수 없어요');
        else void act();
      }}
      style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: !hold || canAct ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', cursor: !hold || canAct ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}
    >
      {actLabel}
    </button>
  ) : null;

  return (
    <StageFrame
      steps={steps}
      current={1}
      kicker="2단계 · 자동 · 확인"
      // 2026-11-23(월) [적재 전에 "완료"로 보이던 것을] 막으려고 결과가 없으면 시작 가능 여부에 따라 지금 할 일 · 대기 중으로 표시
      chip={result === null ? (bronze.canStart ? '지금 할 일' : '대기 중') : hold ? '지금 할 일' : '완료'}
      title="Bronze 적재"
      actions={actions}
    >
      {bronze.modal}
      {/* 2026-11-16(월) [적재 직후 결과가 늦게 보여도 빈 화면으로 보이지 않도록] 불러오는 동안 대기 카드 표시 */}
      {failed ? (
        <EmptyStage
          icon={INBOX_ICON}
          title="적재 결과를 아직 불러오지 못했어요"
          description="적재는 계속 진행 중일 수 있어요. 잠시 뒤 다시 불러와 주세요."
          actions={
            <button type="button" onClick={() => setAttempt((n) => n + 1)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 22px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
              다시 불러오기
            </button>
          }
        />
      ) : result === undefined || holding ? (
        <WaitingCard
          title={result === undefined ? '적재 결과를 불러오는 중이에요' : '적재 결과가 준비됐어요'}
          description={result === undefined ? '잠시만 기다려 주세요. 보통 1분 안에 끝나요, 길어지면 최대 5분까지 기다려요' : '게임을 마친 뒤 결과를 확인해 주세요'}
          minHeight={0}
          done={result !== undefined}
          action={
            result !== undefined ? (
              <button type="button" onClick={() => setReleased(true)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 22px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
                결과 보기
              </button>
            ) : undefined
          }
        >
          <WaitCompanion done={result !== undefined} nextLabel="결과 보기" onNext={() => setReleased(true)} onActiveChange={setGameActive} />
        </WaitingCard>
      ) : result === null ? (
        // 2026-11-18(수) [용어를 회원사 · 업로드 · 제출로 통일하고 관리자는 회원사를 먼저 고르게] 빈 화면 안내와 버튼 수정
        <EmptyStage
          icon={INBOX_ICON}
          title={bronze.canStart ? '아직 적재를 시작하지 않았어요' : selected ? '아직 적재 결과가 없어요' : '처리할 회원사를 선택해 주세요'}
          description={
            bronze.canStart
              ? '업로드된 파일을 브론즈 테이블에 적재해요. 시작하면 이 화면에 결과가 표시돼요.'
              : selected
                ? `${selected.company}의 적재가 끝나면, 이 화면에 결과가 표시돼요.`
                : '파일을 업로드한 회원사를 고르면, 이 화면에서 적재를 시작할 수 있어요.'
          }
          actions={
            bronze.canStart ? (
              <button type="button" onClick={bronze.open} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 22px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
                브론즈 적재 시작
              </button>
            ) : !selected ? (
              <button type="button" onClick={picker.open} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 22px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
                회원사 선택
              </button>
            ) : undefined
          }
        />
      ) : (
        <BronzeBody result={result} hold={hold} />
      )}
    </StageFrame>
  );
}

function BronzeBody({ result, hold }: { result: BronzeResult; hold: boolean }) {
  const kicker = hold ? '확인이 필요해요' : `확인 완료 · ${result.reviewedAt ?? result.submittedAt ?? ''}`;
  return (
    <>
      <section aria-label="적재 결과" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 28px', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          {/* 2026-11-26(목) [체크 배경을 동그라미로 해 달라는 요청]으로 모서리 수정 */}
          <span style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
            <svg className="e-draw" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{kicker}</div>
            <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: -0.4, marginTop: 2 }}>
              {/* 2026-11-26(목) [원본 건수가 파일 수로 오해돼 파일 수로 보여 달라는 요청]으로 제목과 통계를 파일 수로 수정 */}
              {`파일 ${result.fileCount.toLocaleString('ko-KR')}개가 모두 적재됐어요`}
            </div>
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 2 }}>
              {`Bronze 테이블 ${result.tableCount}개 · 오류 ${result.errorCount}건 · ${result.elapsed}`}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 28, flex: 'none' }}>
            {[
              { l: '파일', v: `${result.fileCount.toLocaleString('ko-KR')}개` },
              { l: 'Bronze 테이블', v: `${result.tableCount}개` },
              { l: '적재 오류', v: `${result.errorCount}건` },
            ].map((s) => (
              <div key={s.l}>
                <div style={{ fontSize: 12.5, color: 'var(--f6E6E73)' }}>{s.l}</div>
                <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: -0.4 }}>{s.v}</div>
              </div>
            ))}
          </div>
        </div>
        {hold && (
          <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 18, padding: '12px 16px', borderRadius: 12, background: 'var(--bF5F5F7)', fontSize: 14 }}>
            <Check />
            <span>
              아래 테이블을 확인한 뒤 오른쪽 위 <b>[프로파일링 하러 가기]</b>를 누르면 프로파일링 화면으로 가요. 프로파일링은 거기서 시작해요.
            </span>
          </div>
        )}
      </section>

      <section aria-label="데이터 구조" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '18px 24px 22px', marginBottom: 14 }}>
        <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 600 }}>받은 파일 → Bronze 테이블</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {result.files.map((f) => (
            <FileRow key={f.fileName} file={f} />
          ))}
        </div>
      </section>
    </>
  );
}

function FileRow({ file }: { file: BronzeFile }) {
  const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 170px minmax(0, 1.35fr)', alignItems: 'center' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', borderRadius: 14, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', minWidth: 0 }}>
        <span style={{ width: 32, height: 32, borderRadius: 9, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={FILE_ICON[file.format] ?? ICON.table} />
          </svg>
        </span>
        <span style={{ minWidth: 0, flex: 1 }}>
          <b style={{ display: 'block', fontSize: 14.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.label}</b>
          <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', fontFamily: mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.fileName}</span>
        </span>
        <span style={{ fontSize: 12.5, color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{file.format} · {file.rowCountText}</span>
      </div>
      {(
      <div aria-hidden="true" style={{ display: 'flex', alignItems: 'center', padding: '0 8px' }}>
        <span style={{ flex: 1, height: 1.5, background: 'var(--bC7C7CC)' }} />
        <span style={{ fontSize: 11.5, color: 'var(--f6E6E73)', padding: '2px 8px', border: '1px solid var(--fC7C7CC)', borderRadius: 7, background: 'var(--bFFFFFF)', whiteSpace: 'nowrap' }}>{file.how}</span>
        <span style={{ flex: 1, height: 1.5, background: 'var(--bC7C7CC)' }} />
        <svg width="8" height="12" viewBox="0 0 8 12">
          <path style={{ stroke: 'var(--fAEAEB2)' }} d="M1 1l6 5-6 5" fill="none" strokeWidth={1.6} strokeLinejoin="round" />
        </svg>
      </div>
      )}
      {(
      <div style={{ display: 'flex', gap: 8, minWidth: 0 }}>
        {file.tables.map((t) => (
          <div key={t.name} style={{ flex: 1, minWidth: 0, padding: '10px 14px', borderRadius: 14, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)' }}>
            <b style={{ display: 'block', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.label}</b>
            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--f6E6E73)', fontFamily: mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--f6E6E73)' }}>
              {t.rowCount.toLocaleString('ko-KR')}행 · 컬럼 {t.columns.length}개
              {t.columns.length > MAX_COLS ? ` (+${t.columns.length - MAX_COLS})` : ''}
            </span>
          </div>
        ))}
      </div>
      )}
    </div>
  );
}
