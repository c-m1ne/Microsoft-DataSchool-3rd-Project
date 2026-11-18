import { useEffect, useState, type ReactNode } from 'react';
import { CustomerMaterialUpload } from './CustomerMaterialUpload';
import { useDataProvider } from '../../data/DataProviderContext';
import { useSession } from '../../session/SessionContext';
import type { SelectableMember } from '../../data/types';
import { MemberPicker } from './MemberPicker';
type MaterialKind = 'raw' | 'metadata' | 'business';
import './registrationHub.css';

const materials: Array<{ kind: MaterialKind; title: string; detail: string; next: string }> = [
  { kind: 'raw', title: '원본데이터', detail: '실제 이관할 데이터', next: '원본 상세 등록' },
  { kind: 'metadata', title: '메타데이터', detail: '테이블·컬럼·자료형·설명', next: '구조 상세 등록' },
  { kind: 'business', title: '업무개념데이터', detail: '고객의 업무 정의와 문맥', next: '업무개념 상세 등록' },
];

export function RegistrationHub({ children }: { children: ReactNode }) {
  const provider = useDataProvider();
  const { session } = useSession();
  const [kind, setKind] = useState<MaterialKind | null>(null);
  const [members, setMembers] = useState<SelectableMember[]>([]);
  const [member, setMember] = useState<SelectableMember | null>(null);
  const [fileCount, setFileCount] = useState(0);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    provider.getSelectableMembers()
      .then(value => { if (active) { setMembers(value); setMessage(''); } })
      .catch(() => { if (active) setMessage('회원사 목록을 불러오지 못했어요. 연결 상태를 확인해 주세요.'); });
    return () => { active = false; };
  }, [provider]);

  if (session?.role !== 'requester') {
    return <main className="reg-hub"><h1>자료 등록</h1><p>자료 등록은 요청사 계정에서 사용할 수 있어요.</p></main>;
  }

  return <>
    <main className="reg-hub">
      <div className="reg-header"><h1 className="reg-visually-hidden">고객 자료 등록</h1><p>등록할 데이터 종류를 선택해 주세요.</p></div>
      <div className="reg-card-grid" role="group" aria-label="고객 자료 종류 선택">
        {materials.map(item => <button key={item.kind} type="button" className="reg-material-card"
          aria-pressed={kind === item.kind} onClick={() => { setKind(item.kind); setFileCount(0); }}>
          <strong>{item.title}</strong><span>{item.detail}</span><small>{item.next} →</small>
        </button>)}
      </div>
      {!kind && <p className="reg-muted">카드에서 데이터 종류를 선택하면 상세 등록 화면이 열립니다.</p>}
    </main>
    {kind === 'raw' && children}
    {(kind === 'metadata' || kind === 'business') && <CustomerMaterialUpload
      key={(member?.id ?? 'none') + ':' + kind} companyId={member?.id ?? null}
      kind={kind === 'metadata' ? 'customer_metadata' : 'business_concept'}
      onFileCountChange={setFileCount}
      onBack={() => { setKind(null); setFileCount(0); }}>
      <MemberPicker members={members} selected={member} fileCount={fileCount}
        onSelect={value => { setMember(value); setFileCount(0); }} />
      {message && <p role="alert">{message}</p>}
    </CustomerMaterialUpload>}
  </>;
}
