// 2026-11-18(수) [관리자가 막혔거나 잘못 올라온 제출을 정리하도록] 반려 다이얼로그 추가 (사유 필수, 반려 뒤 Teams 알림)
import { Fragment, useState, type CSSProperties } from 'react';
import { CopyButton } from './CopyButton';
import { DangerNotice } from './DangerNotice';
import { Modal } from './Modal';
import { useToast } from './Toast';
import { useDataProvider } from '../data/DataProviderContext';
import type { RejectResult } from '../data/types';

export interface RejectTarget {
  id: string;
  runId: string;
  company: string;
  fileCount: number;
  // 2026-11-18(수) [같은 이름의 테스트 파일을 저장소와 대조하도록] 지워질 파일 이름과 저장소 폴더 경로 추가
  files: string[];
  folder: string;
  /** 목록에서 보이던 상태 문구 (예: 확인 대기, 적재 실패) */
  statusText: string;
}

interface Props {
  target: RejectTarget;
  /** 반려가 끝났는지 알려주며 닫는다 (끝났으면 목록을 다시 받아야 한다) */
  onClose: (rejected: boolean) => void;
}

const MAX_REASON = 500;

const mono: CSSProperties = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' };

const base: CSSProperties = { font: 'inherit', fontSize: 15, minHeight: 48, padding: '0 22px', borderRadius: 24, cursor: 'pointer' };

export function RejectDialog({ target, onClose }: Props) {
  const provider = useDataProvider();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RejectResult | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [noticeError, setNoticeError] = useState('');
  // 2026-11-25(수) [반려는 되돌릴 수 없어서] 반려를 누르면 지워지는 것을 알리는 경고 팝업을 한 번 더 띄우도록 추가
  const [confirming, setConfirming] = useState(false);

  const done = result !== null;
  const canReject = reason.trim().length > 0 && !busy && !done && !!provider.rejectBatch;
  const close = () => !busy && notice !== 'sending' && onClose(done);

  const reject = async () => {
    if (!canReject || !provider.rejectBatch) return;
    setConfirming(false);
    setBusy(true);
    setError('');
    try {
      setResult(await provider.rejectBatch(target.id, reason.trim()));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendNotice = async () => {
    if (!provider.sendRejectionNotice) return;
    setNotice('sending');
    setNoticeError('');
    try {
      await provider.sendRejectionNotice(target.id);
      setNotice('sent');
      toast.show('회원사에 Teams로 알렸어요');
    } catch (err) {
      setNotice('idle');
      setNoticeError((err as Error).message);
    }
  };

  return (
    <>
    <Modal label="제출 반려 확인" width={520} radius={24} padding="28px" onClose={() => !confirming && close()}>
      <div>
        <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: -0.3 }}>{done ? `${target.company} 건을 반려했어요` : `${target.company} 건을 반려할까요?`}</div>
        <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 4 }}>
          {target.runId} · 파일 {target.fileCount}개 · {target.statusText}
        </div>

        {done ? (
          <div role="status" style={{ marginTop: 16, padding: '12px 16px', borderRadius: 12, background: 'var(--bF2F2F4)', fontSize: 14, lineHeight: 1.6 }}>
            {notice === 'sent' ? (
              '회원사에 Teams로 알렸어요.'
            ) : (
              <>
                반려를 마쳤어요. 회원사에 알리려면 <b style={{ fontWeight: 600 }}>Teams 알림</b>을 눌러 주세요.
              </>
            )}
            {result.files === 'failed' && <div style={{ marginTop: 6, color: 'var(--danger)' }}>저장소 파일은 지우지 못했어요. 데이터 팀에 확인을 요청해 주세요.</div>}
          </div>
        ) : (
          <p style={{ margin: '16px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>사유를 적고 반려를 누르면 한 번 더 확인해요.</p>
        )}

        {/* 2026-11-18(수) [같은 이름의 테스트 파일을 저장소와 대조하도록] 반려할 건의 배치 ID · 저장소 폴더 · 파일 이름과 복사 버튼 추가 */}
        <div style={{ marginTop: 16, padding: '10px 14px', borderRadius: 12, background: 'var(--bF2F2F4)', fontSize: 12, lineHeight: 1.6 }}>
          <Detail label="배치 ID" value={target.id} copyLabel="배치 ID 복사" copyDone="배치 ID를 복사했어요" />
          <Detail label="저장소 폴더" value={target.folder} copyLabel="저장소 폴더 경로 복사" copyDone="저장소 폴더 경로를 복사했어요" />
          <div style={{ display: 'flex', gap: 10 }}>
            <span style={{ flex: 'none', width: 72, color: 'var(--f6E6E73)' }}>파일</span>
            <span style={{ minWidth: 0, wordBreak: 'break-all' }}>{target.files.length > 0 ? target.files.join(', ') : '없음'}</span>
          </div>
        </div>

        <label style={{ display: 'block', marginTop: 16, fontSize: 13, fontWeight: 500 }}>
          반려 사유 (필수)
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            readOnly={done}
            maxLength={MAX_REASON}
            rows={3}
            placeholder="회원사에 Teams로 그대로 전달돼요"
            style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 6, minHeight: 76, padding: '12px 14px', border: 0, borderRadius: 12, background: done ? 'var(--bFAFAFA)' : 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', font: 'inherit', fontSize: 14, fontWeight: 400, lineHeight: 1.5, resize: 'vertical' }}
          />
        </label>

        {error && (
          <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
            {error}
          </div>
        )}
        {noticeError && (
          <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
            {noticeError}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 22 }}>
          <button type="button" onClick={close} disabled={busy || notice === 'sending'} style={{ ...base, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontWeight: 500 }}>
            {done ? '닫기' : '돌아가기'}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={!canReject}
            style={{ ...base, border: 0, fontWeight: 600, background: done ? 'var(--bE8E8ED)' : 'var(--danger-solid)', color: done ? 'var(--f6E6E73)' : '#FFFFFF', opacity: canReject || done ? 1 : 0.4, cursor: canReject ? 'pointer' : 'not-allowed' }}
          >
            {busy ? '반려하는 중이에요' : done ? '반려됨' : '반려'}
          </button>
          <button
            type="button"
            onClick={() => void sendNotice()}
            disabled={!done || notice !== 'idle' || !provider.sendRejectionNotice}
            style={{ ...base, fontWeight: 600, border: done && notice !== 'sent' ? 0 : '1px solid var(--fE5E5EA)', background: done && notice !== 'sent' ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: done && notice !== 'sent' ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', opacity: done ? 1 : 0.4, cursor: done && notice === 'idle' ? 'pointer' : 'not-allowed' }}
          >
            {notice === 'sending' ? '보내는 중이에요' : notice === 'sent' ? 'Teams 알림 보냄' : 'Teams 알림'}
          </button>
        </div>
      </div>
    </Modal>
      {confirming && (
        <Modal label="제출 반려 경고" width={460} radius={24} padding="28px" onClose={() => setConfirming(false)}>
          <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: -0.3 }}>{target.company} 건을 정말 반려할까요?</div>
          <DangerNotice
            title="반려하면 되돌릴 수 없어요"
            items={[
              <>업로드한 파일 {target.fileCount}개를 삭제해요. 저장소의 일시 삭제 기간에는 복구할 수 있어요.</>,
              '이 건은 목록에서 빠지고, 해당 회원사는 새로 업로드할 수 있어요.',
              '반려 기록이 결정 이력에 남아요.',
            ]}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 22 }}>
            <button type="button" onClick={() => setConfirming(false)} style={{ ...base, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontWeight: 500 }}>
              돌아가기
            </button>
            <button type="button" onClick={() => void reject()} style={{ ...base, border: 0, background: 'var(--danger-solid)', color: '#FFFFFF', fontWeight: 600 }}>
              반려하기
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Detail({ label, value, copyLabel, copyDone }: { label: string; value: string; copyLabel: string; copyDone: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <span style={{ flex: 'none', width: 72, color: 'var(--f6E6E73)' }}>{label}</span>
      <span style={{ ...mono, flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
        {value.split('/').map((part, i) => (
          <Fragment key={i}>
            {i > 0 && (
              <>
                /<wbr />
              </>
            )}
            {part}
          </Fragment>
        ))}
      </span>
      <CopyButton value={value} label={copyLabel} done={copyDone} />
    </div>
  );
}
