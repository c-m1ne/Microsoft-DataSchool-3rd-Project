// 2026-11-04(수) [화면설계서 ADM-001 · POP-005 구현]으로 회원사 관리 화면(목록 · 상세 · 보관 · 삭제 · 이력) 추가
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Navigate } from 'react-router-dom';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { useDataProvider } from '../../data/DataProviderContext';
import { CompanySaveError } from '../../data/memberErrors';
import type { Company, CompanyRun, Retention } from '../../data/types';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import { contactEmailBad, contactNameMissing, isUpn, MAX_ACCOUNTS, validateCompany, NAME_HINT, type CompanyErrors } from './validate';

const RETENTIONS: Retention[] = ['마이그레이션 직후 삭제', '완료 후 30일', '완료 후 90일', '계약 종료 시'];
const INDUSTRIES = ['금융', '보험', '의료', '교육', '유통', '화장품', '공공', '기타'];
const STATUSES = ['활성', '계약 대기', '중지', '종료'] as const;
const PAGE = 12;
// 2026-11-18(수) [서버가 돌려주는 입력 오류 이름을 화면 칸에 맞추려고] 서버 항목 이름과 화면 오류 칸 연결 추가
const SERVER_FIELD: Record<string, keyof CompanyErrors> = { name: 'name', bizNo: 'bizNo', contacts: 'contact', contractEnd: 'period', newPassword: 'password', entraAccounts: 'entraAccounts', pipelineName: 'pipelineName' };

const field = { font: 'inherit', fontSize: 14, minHeight: 44, border: '1px solid var(--fE5E5EA)', borderRadius: 10, padding: '0 12px', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', width: '100%', boxSizing: 'border-box' } as const;
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '20px 24px', marginBottom: 14 } as const;
const label = { fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 4 } as const;
const pill = (on: boolean) => ({ font: 'inherit', fontSize: 13, border: 0, borderRadius: 8, minHeight: 30, padding: '0 14px', cursor: 'pointer', background: on ? 'var(--bFFFFFF)' : 'transparent', boxShadow: on ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: on ? 600 : 400 }) as const;
const primary = (enabled = true) => ({ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: enabled ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', cursor: enabled ? 'pointer' : 'not-allowed' }) as const;
const secondary = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' } as const;

// 2026-11-09(월) [서버가 시간대 없이 UTC로 내려줘 원문이 그대로 보여서] 한국 시간 표시 함수 추가
const kst = (s?: string) => (s ? new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : s + 'Z').toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const blank = (): Company => ({ id: '', name: '', bizNo: '', industry: '기타', status: '계약 대기', memo: '', archived: false, contacts: [{ name: '', role: '', email: '', tel: '' }], contractStart: '', contractEnd: '', retention: '마이그레이션 직후 삭제', consent: false, updatedAt: '', inProgressCount: 0 });

/** ADM-001 회원사 관리 (관리자) */
export function MembersPage() {
  const provider = useDataProvider();
  const { session } = useSession();
  const [list, setList] = useState<Company[] | undefined>(undefined);
  const [selId, setSelId] = useState<string | null>(null);

  const load = () => provider.getCompanies().then(setList);
  useEffect(() => {
    let alive = true;
    provider.getCompanies().then((r) => alive && setList(r));
    return () => {
      alive = false;
    };
  }, [provider]);

  if (session && session.role !== 'admin') return <Navigate to={ROUTES.progress} replace />;
  if (list === undefined) return null;

  const selected = selId === 'new' ? blank() : list.find((c) => c.id === selId);
  return selected ? (
    <Detail key={selected.id || 'new'} company={selected} all={list} onBack={() => setSelId(null)} onPick={setSelId} onChanged={async () => { await load(); }} />
  ) : (
    <ListView list={list} onOpen={setSelId} />
  );
}

function ListView({ list, onOpen }: { list: Company[]; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [ind, setInd] = useState('전체');
  const [tab, setTab] = useState<'use' | 'arch'>('use');
  const [sort, setSort] = useState<'name' | 'recent' | 'progress'>('name');
  const [shown, setShown] = useState(PAGE);

  const rows = useMemo(() => {
    let r = list.filter((c) => c.archived === (tab === 'arch'));
    if (q.trim()) r = r.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));
    if (ind !== '전체') r = r.filter((c) => c.industry === ind);
    return [...r].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'ko') : sort === 'recent' ? (b.lastUpload ?? '').localeCompare(a.lastUpload ?? '') : b.inProgressCount - a.inProgressCount));
  }, [list, q, ind, tab, sort]);

  // 2026-11-09(월) [팀 개념 제거]로 팀 열을 없애도록 수정
  const cols = 'minmax(0, 2fr) 80px 70px 90px 110px 90px';
  return (
    <main className="e-in e-pg" style={{ maxWidth: 1200, margin: '0 auto', padding: '32px 40px 110px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>회원사</h1>
          <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--f6E6E73)' }}>사용 중 {list.filter((c) => !c.archived).length}곳</p>
        </div>
        <button type="button" onClick={() => onOpen('new')} style={{ ...primary(), marginLeft: 'auto' }}>회원사 등록</button>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '20px 0 12px' }}>
        <input type="search" aria-label="회원사 검색" placeholder="회원사 검색" value={q} onChange={(e) => setQ(e.target.value)} className="e-field" style={{ ...field, flex: 1, minWidth: 200, maxWidth: 320, minHeight: 38, border: 0, background: 'var(--bF2F2F4)' }} />
        <select aria-label="업종" value={ind} onChange={(e) => setInd(e.target.value)} style={{ ...field, width: 'auto', minHeight: 38, border: 0, background: 'var(--bF2F2F4)' }}>
          {['전체', ...INDUSTRIES].map((o) => <option key={o}>{o}</option>)}
        </select>
        <div role="tablist" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 10, padding: 3 }}>
          <button type="button" role="tab" aria-selected={tab === 'use'} onClick={() => setTab('use')} style={pill(tab === 'use')}>사용 중</button>
          <button type="button" role="tab" aria-selected={tab === 'arch'} onClick={() => setTab('arch')} style={pill(tab === 'arch')}>보관함</button>
        </div>
        <div role="group" aria-label="정렬" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 10, padding: 3, marginLeft: 'auto' }}>
          {([['name', '이름순'], ['recent', '최근 업로드순'], ['progress', '진행 중 많은 순']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} style={pill(sort === k)}>{t}</button>)}
        </div>
      </div>
      <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '0 20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 14, minHeight: 40, alignItems: 'center', fontSize: 12, color: 'var(--f6E6E73)', borderBottom: '1px solid var(--fE5E5EA)' }}>
          <span>회원사</span><span>업종</span><span>진행 중</span><span>상태</span><span>내려받기 비밀번호</span><span>최근 업로드</span>
        </div>
        {rows.length === 0 && <div style={{ padding: '40px 0', textAlign: 'center', fontSize: 14, color: 'var(--f6E6E73)' }}>{list.length === 0 ? '아직 등록한 회원사가 없어요. 오른쪽 위 [회원사 등록]으로 시작하세요.' : '맞는 회원사가 없어요'}</div>}
        {rows.slice(0, shown).map((c) => (
          <button key={c.id} type="button" onClick={() => onOpen(c.id)} style={{ font: 'inherit', display: 'grid', gridTemplateColumns: cols, gap: 14, width: '100%', minHeight: 56, alignItems: 'center', border: 0, borderBottom: '1px solid var(--fF0F0F2)', background: 'none', color: 'var(--f1D1D1F)', textAlign: 'left', cursor: 'pointer', fontSize: 13 }}>
            <span style={{ minWidth: 0 }}>
              <b style={{ display: 'block', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</b>
              {/* 2026-11-18(수) [회원사 계정 연결 여부를 목록에서 바로 보려고] 이름 아래에 연결된 로그인 계정 표시 추가 */}
              <span style={{ display: 'block', fontSize: 12, fontWeight: 400, color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.entraLinked && c.entraAccounts?.length ? (c.entraAccounts.length > 1 ? `${c.entraAccounts[0]} 외 ${c.entraAccounts.length - 1}개` : c.entraAccounts[0]) : '로그인 계정 없음'}</span>
            </span>
            <span>{c.industry}</span><span>{c.inProgressCount}</span>
            <span><span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: c.status === '활성' ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: c.status === '활성' ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', border: c.status === '활성' ? '0' : '1px solid var(--fC7C7CC)' }}>{c.status}</span></span>
            <span>{c.passwordSetAt ? `설정됨 · ${kst(c.passwordSetAt)}` : '없음'}</span>
            <span style={{ color: 'var(--f6E6E73)' }}>{c.lastUpload ?? '—'}</span>
          </button>
        ))}
        {rows.length > shown && <button type="button" onClick={() => setShown((v) => v + PAGE)} style={{ ...secondary, margin: '12px 0', minHeight: 38, fontSize: 13 }}>{Math.min(PAGE, rows.length - shown)}곳 더 보기</button>}
      </section>
      <p style={{ marginTop: 12, fontSize: 13, color: 'var(--f6E6E73)' }}>회원사가 늘어나도 한 화면에서 찾고 비교할 수 있게 표로 보여 줘요. 행을 누르면 상세로 이동해요.</p>
    </main>
  );
}

function Detail({ company, all, onBack, onPick, onChanged }: { company: Company; all: Company[]; onBack: () => void; onPick: (id: string) => void; onChanged: () => Promise<void> }) {
  const provider = useDataProvider();
  const toast = useToast();
  const isNew = company.id === '';
  const [c, setC] = useState<Company>(company);
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<CompanyErrors>({});
  const [view, setView] = useState<'info' | 'runs'>('info');
  const [runs, setRuns] = useState<CompanyRun[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'use' | 'arch'>(company.archived ? 'arch' : 'use');

  const dirty = JSON.stringify(c) !== JSON.stringify(company) || !!pw || !!again;
  // 2026-11-09(월) [수정 버튼으로 수정 화면에 들어가는 흐름]을 위해 보기 · 수정 상태 추가 (새 회원사는 바로 수정 상태)
  const [editing, setEditing] = useState(isNew);
  const ro = c.archived || !editing;
  const canSave = !!provider.saveCompany && dirty && !ro;
  // 2026-11-18(수) [회원사 계정 연결 상태를 입력 중에도 사실대로 보여주려고] 저장된 계정과 같으면 연결됨, 바꿨으면 저장 때 확인, 비었으면 연결 안 됨으로 구분
  // 2026-11-23(월) [로그인 계정이 여러 개일 수 있어서] 입력한 계정 목록과 저장된 목록을 견주도록 수정
  const [newUpn, setNewUpn] = useState('');
  const accounts = c.entraAccounts ?? [];
  const norm = (list: string[]) => list.map((x) => x.trim().toLowerCase()).sort().join('|');
  const linkState: 'linked' | 'pending' | 'none' = accounts.length === 0 ? 'none' : company.entraLinked && norm(accounts) === norm(company.entraAccounts ?? []) ? 'linked' : 'pending';
  // 2026-11-09(월) [저장 뒤 최신 값과 달라 '변경 사항이 있어요'가 남아서] 서버에서 다시 받은 값으로 입력칸을 맞추도록 추가
  const serverKey = JSON.stringify(company);
  useEffect(() => { setC(company); setPw(''); setAgain(''); setErrors({}); }, [serverKey]);
  const cancelEdit = () => { setC(company); setPw(''); setAgain(''); setErrors({}); if (isNew) onBack(); else setEditing(false); };

  useEffect(() => {
    if (view === 'runs' && provider.getCompanyRuns && !isNew) provider.getCompanyRuns(company.id).then(setRuns);
  }, [view, provider, company.id, isNew]);

  // 2026-11-18(수) [고치는 중에도 빨간 표시가 남아 있으면 헷갈려서] 입력을 고치기 시작하면 그 칸의 오류 표시를 지우도록 수정
  const clearErr = (...keys: (keyof CompanyErrors)[]) => setErrors((p) => (keys.some((k) => p[k]) ? Object.fromEntries(Object.entries(p).filter(([k]) => !(keys as string[]).includes(k))) : p));
  const ERR_OF: Partial<Record<keyof Company, (keyof CompanyErrors)[]>> = { name: ['name'], bizNo: ['bizNo'], entraAccounts: ['entraAccounts'], pipelineName: ['pipelineName'], contacts: ['contact', 'email'], contractStart: ['period'], contractEnd: ['period'] };
  const set = <K extends keyof Company>(k: K, v: Company[K]) => {
    setC((p) => ({ ...p, [k]: v }));
    const keys = ERR_OF[k];
    if (keys) clearErr(...keys);
  };
  // 2026-11-23(월) [로그인 계정을 입력만 하고 추가를 누르지 않아도 저장되도록] 입력칸에 남은 계정을 목록에 넣는다
  const addUpn = (): string[] | null => {
    const v = newUpn.trim();
    if (!v) return accounts;
    if (!isUpn(v)) { setErrors((p) => ({ ...p, entraAccounts: '이메일 형식(UPN)으로 입력해 주세요' })); return null; }
    if (accounts.some((x) => x.toLowerCase() === v.toLowerCase())) { setNewUpn(''); return accounts; }
    if (accounts.length >= MAX_ACCOUNTS) { setErrors((p) => ({ ...p, entraAccounts: `로그인 계정은 ${MAX_ACCOUNTS}개까지 연결할 수 있어요` })); return null; }
    const next = [...accounts, v];
    set('entraAccounts', next);
    setNewUpn('');
    return next;
  };
  const save = async () => {
    const withTyped = addUpn();
    if (!withTyped) { focusFirstInvalid(); return; }
    // 2026-11-24(화) [일반 회원사로 바꿀 때 파이프라인 이름이 남지 않도록] 회원사 유형을 항상 함께 보내고 일반이면 이름을 비우도록 수정
    const toSave = { ...c, entraAccounts: withTyped, systemLinked: !!c.systemLinked, pipelineName: c.systemLinked ? (c.pipelineName ?? '').trim() : '' };
    const e = validateCompany(toSave, all, isNew, pw, again);
    setErrors(e);
    if (Object.keys(e).length) {
      // 2026-11-09(월) [오류 문구가 화면 아래에 있어 저장이 안 되는 것처럼 보여서] 안내 문구와 첫 오류 위치로 이동 추가
      toast.show('입력을 확인해 주세요');
      // 2026-11-18(수) [오류 문구만 보이고 입력칸은 그대로여서] 첫 번째 잘못된 입력칸으로 포커스를 옮기도록 수정
      focusFirstInvalid();
      return;
    }
    // 2026-11-09(월) [서버 저장 실패가 화면에 안 보여서] 실패 안내 추가
    try {
      await provider.saveCompany?.(toSave, pw || undefined);
    } catch (err) {
      // 2026-11-18(수) [Entra 계정을 못 찾았을 때 이유를 알려주려고] 서버가 항목별로 돌려준 오류는 해당 칸 아래에, 항목이 없는 안내(Entra 권한 없음 등)는 그대로 보여주도록 수정
      if (err instanceof CompanySaveError) {
        const shown: CompanyErrors = {};
        for (const [k, v] of Object.entries(err.fieldErrors)) {
          const key = SERVER_FIELD[k];
          if (key) shown[key] = v;
        }
        if (Object.keys(shown).length > 0) {
          setErrors(shown);
          toast.show('입력을 확인해 주세요');
          focusFirstInvalid();
          return;
        }
        if (err.message && Object.keys(err.fieldErrors).length === 0) {
          toast.show(err.message);
          return;
        }
      }
      toast.show('저장하지 못했어요. 잠시 뒤 다시 시도해 주세요');
      return;
    }
    toast.show('저장했어요');
    setEditing(false);
    await onChanged();
    if (isNew) onBack();
  };
  const rail = all.filter((x) => x.archived === (tab === 'arch') && (!q || x.name.includes(q)));

  return (
    <main className="e-in e-pg" style={{ maxWidth: 1200, margin: '0 auto', padding: '32px 40px 110px', display: 'grid', gridTemplateColumns: '260px minmax(0, 1fr)', gap: 20, alignItems: 'start' }}>
      <aside style={{ ...card, padding: 14, position: 'sticky', top: 120 }}>
        <button type="button" onClick={() => { if (!dirty) onBack(); else toast.show('저장하거나 취소한 뒤 이동해 주세요'); }} style={{ font: 'inherit', fontSize: 12, border: 0, background: 'none', color: 'var(--f6E6E73)', cursor: 'pointer', padding: 0 }}>‹ 전체 목록</button>
        <div style={{ display: 'flex', alignItems: 'center', margin: '6px 0 10px' }}>
          <b style={{ fontSize: 17 }}>회원사</b>
          <button type="button" onClick={() => { if (!dirty) onPick('new'); else toast.show('저장하거나 취소한 뒤 이동해 주세요'); }} style={{ ...primary(), minHeight: 30, fontSize: 12, padding: '0 10px', marginLeft: 'auto', borderRadius: 8 }}>등록</button>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="검색" className="e-field" style={{ ...field, minHeight: 34, background: 'var(--bF2F2F4)', border: 0, marginBottom: 8 }} />
        <div style={{ display: 'flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2, marginBottom: 8 }}>
          <button type="button" onClick={() => setTab('use')} style={{ ...pill(tab === 'use'), flex: 1 }}>사용 중</button>
          <button type="button" onClick={() => setTab('arch')} style={{ ...pill(tab === 'arch'), flex: 1 }}>보관함</button>
        </div>
        {isNew && <div style={{ padding: '10px', borderRadius: 10, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 13, marginBottom: 6 }}>새 회원사<br /><span style={{ fontSize: 11 }}>작성 중</span></div>}
        {rail.map((x) => (
          <button key={x.id} type="button" onClick={() => { if (!dirty) onPick(x.id); else toast.show('저장하거나 취소한 뒤 이동해 주세요'); }} style={{ font: 'inherit', width: '100%', display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', padding: 10, borderRadius: 10, border: 0, background: x.id === company.id ? 'var(--b1D1D1F)' : 'transparent', color: x.id === company.id ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer', fontSize: 13 }}>
            <span style={{ flex: 1 }}><b style={{ display: 'block' }}>{x.name}</b><span style={{ fontSize: 11, opacity: 0.7 }}>{x.industry}</span></span>
            <span style={{ fontSize: 11, padding: '2px 6px', borderRadius: 5, background: 'rgba(128,128,128,.25)' }}>{x.status}</span>
          </button>
        ))}
      </aside>

      <section style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600 }}>{isNew ? '새 회원사' : c.name}</h1>
          {editing && !c.archived && <span style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>수정 중</span>}
          {c.archived && <span style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)' }}>보관함</span>}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            {!isNew && !editing && (
              <>
                <button type="button" disabled={!provider.setCompanyArchived} onClick={async () => { await provider.setCompanyArchived?.(c.id, !c.archived); toast.show(c.archived ? '사용 중으로 되돌렸어요' : '보관함으로 옮겼어요'); await onChanged(); onBack(); }} style={{ ...secondary, opacity: provider.setCompanyArchived ? 1 : 0.5 }}>{c.archived ? '복원' : '보관'}</button>
                <button type="button" disabled={!provider.deleteCompany} onClick={() => setConfirmDel(true)} style={{ ...secondary, opacity: provider.deleteCompany ? 1 : 0.5 }}>삭제</button>
              </>
            )}
            {!isNew && !editing && !c.archived && <button type="button" disabled={!provider.saveCompany} onClick={() => setEditing(true)} style={primary(!!provider.saveCompany)}>수정</button>}
            {editing && !c.archived && (
              <>
                {!isNew && <button type="button" onClick={cancelEdit} style={secondary}>취소</button>}
                <button type="button" disabled={!canSave && !isNew} onClick={() => void save()} title={!provider.saveCompany ? '백엔드 연동 후 사용할 수 있어요' : undefined} style={primary(canSave || isNew)}>저장</button>
              </>
            )}
          </div>
        </div>
        {!isNew && <div style={{ fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 10 }}>최근 수정 {kst(c.updatedAt)}</div>}
        {!isNew && (
          <div role="tablist" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2, marginBottom: 14 }}>
            <button type="button" role="tab" aria-selected={view === 'info'} onClick={() => setView('info')} style={pill(view === 'info')}>회사 정보</button>
            <button type="button" role="tab" aria-selected={view === 'runs'} onClick={() => setView('runs')} style={pill(view === 'runs')}>데이터 · 파일 이력</button>
          </div>
        )}

        {view === 'runs' ? (
          <section style={card}>
            {/* 2026-11-18(수) [용어를 업로드 · 제출로 통일]하려고 빈 이력 안내 문구 수정 */}
            {runs.length === 0 && <div style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>아직 받은 데이터가 없어요. 회원사가 파일 업로드를 마치면 여기에 쌓여요.</div>}
            {/* 2026-11-12(목) [건수와 격리 수는 Fabric 적재 후에만 알 수 있어서] 값이 없으면 —로 표시하도록 수정 */}
            {runs.map((r) => (
              <div key={r.runId} style={{ borderTop: '1px solid var(--fF0F0F2)' }}>
                <button type="button" onClick={() => setOpen(open === r.runId ? null : r.runId)} style={{ font: 'inherit', width: '100%', display: 'grid', gridTemplateColumns: '90px 1fr 60px 90px 70px 80px 150px', gap: 10, minHeight: 52, alignItems: 'center', border: 0, background: 'none', color: 'var(--f1D1D1F)', textAlign: 'left', cursor: 'pointer', fontSize: 13 }}>
                  <span>{r.date}</span><span><b style={{ display: 'block' }}>{r.runId}</b></span><span>{r.fileCount}개</span><span>{r.rows === null ? '—' : `${r.rows.toLocaleString('ko-KR')}건`}</span><span>{r.quarantined ?? '—'}</span><span>{r.status}</span><span style={{ color: 'var(--f6E6E73)' }}>{r.sourceState}</span>
                </button>
                {open === r.runId && r.files.map((f) => <div key={f.name} style={{ display: 'flex', gap: 14, padding: '6px 12px', fontSize: 13, color: 'var(--f3A3A3C)' }}><span style={{ flex: 1 }}>{f.name}</span><span>{f.kind}</span><span>{f.rows === null ? '적재 후 확인' : `${f.rows.toLocaleString('ko-KR')}건`}</span></div>)}
              </div>
            ))}
          </section>
        ) : (
          <>
            {/* 2026-11-18(수) [꼭 입력해야 하는 항목을 입력 전에 알리려고] 수정 · 등록 화면 맨 위에 필수 표시 안내 추가 */}
            {!ro && <div style={{ fontSize: 13, color: 'var(--f6E6E73)', margin: '0 2px 10px' }}><span style={{ color: 'var(--danger)' }}>*</span> 표시는 꼭 입력해야 하는 항목이에요</div>}
            <section style={card}>
              <h2 style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 600 }}>기본 정보</h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div><div style={label}>회사명<Req /></div><input aria-label="회사명" aria-required="true" aria-invalid={errors.name ? true : undefined} disabled={ro} value={c.name} onChange={(e) => set('name', e.target.value)} style={{ ...field, ...bad(!!errors.name) }} />{errors.name ? <Err t={errors.name} /> : !ro && <div style={{ fontSize: 12, marginTop: 4, color: 'var(--f6E6E73)' }}>{NAME_HINT}</div>}</div>
                <div><div style={label}>사업자번호</div><input aria-label="사업자번호" aria-invalid={errors.bizNo ? true : undefined} disabled={ro} placeholder="000-00-00000" value={c.bizNo} onChange={(e) => set('bizNo', e.target.value)} style={{ ...field, ...bad(!!errors.bizNo) }} />{errors.bizNo && <Err t={errors.bizNo} />}</div>
                <div><div style={label}>업종</div><select aria-label="업종" disabled={ro} value={c.industry} onChange={(e) => set('industry', e.target.value)} style={field}>{INDUSTRIES.map((o) => <option key={o}>{o}</option>)}</select></div>
                <div><div style={label}>상태</div><select aria-label="상태" disabled={ro} value={c.status} onChange={(e) => set('status', e.target.value as Company['status'])} style={field}>{STATUSES.map((o) => <option key={o}>{o}</option>)}</select></div>
                {/* 2026-11-24(화) [팀장님 지시: 시스템 연동 회원사는 업로드 대신 파이프라인으로 가져오게 해서] 회원사 유형(일반 · 시스템 연동)과 파이프라인 이름 입력 추가 */}
                <div style={{ gridColumn: '1 / -1' }}>
                  <div style={label}>회원사 유형</div>
                  <div role="radiogroup" aria-label="회원사 유형" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 10, padding: 3 }}>
                    {([false, true] as const).map((v) => {
                      const on = !!c.systemLinked === v;
                      return (
                        <button key={String(v)} type="button" role="radio" aria-checked={on} disabled={ro} onClick={() => { set('systemLinked', v); if (!v) clearErr('pipelineName'); }}
                          style={{ font: 'inherit', fontSize: 14, fontWeight: 500, minHeight: 36, padding: '0 16px', border: 0, borderRadius: 8, cursor: ro ? 'default' : 'pointer', background: on ? 'var(--bFFFFFF)' : 'transparent', color: 'var(--f1D1D1F)' }}>
                          {v ? '시스템 연동' : '일반'}
                        </button>
                      );
                    })}
                  </div>
                  {c.systemLinked && (
                    <div style={{ marginTop: 12 }}>
                      <div style={label}>파이프라인 이름<Req /></div>
                      <input aria-label="파이프라인 이름" aria-required="true" aria-invalid={errors.pipelineName ? true : undefined} disabled={ro} autoComplete="off" placeholder="예: PL_SF_COMMON_INGEST" value={c.pipelineName ?? ''}
                        onChange={(e) => { set('pipelineName', e.target.value); clearErr('pipelineName'); }} style={{ ...field, ...bad(!!errors.pipelineName) }} />
                      {errors.pipelineName ? <Err t={errors.pipelineName} /> : !ro && <div style={{ fontSize: 12, marginTop: 4, color: 'var(--f6E6E73)' }}>진행 현황에서 연동 데이터 가져오기를 누르면 이 이름의 파이프라인을 실행해요</div>}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ ...label, marginTop: 14 }}>메모</div>
              <textarea aria-label="메모" disabled={ro} value={c.memo} onChange={(e) => set('memo', e.target.value)} style={{ ...field, minHeight: 80, padding: 12, resize: 'vertical' }} />
            </section>

            {/* 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 연결할 Entra 로그인 계정 입력 카드 추가 (화면설계서 ADM-001에 없는 항목) */}
            <section style={card}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>로그인 계정</h2>
                <span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: linkState === 'linked' ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: linkState === 'linked' ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', border: linkState === 'linked' ? '0' : '1px solid var(--fC7C7CC)' }}>{linkState === 'linked' ? '연결됨' : linkState === 'pending' ? '저장하면 확인해요' : '연결 안 됨'}</span>
              </div>
              <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginBottom: 14, lineHeight: 1.5 }}>이 계정으로 로그인하면 이 회원사로 연결돼요. 계정은 여러 개 넣을 수 있고, 같은 계정을 다른 회원사에도 넣을 수 있어요. 한 계정이 여러 회원사에 속하면 로그인한 뒤에 회원사를 골라요.</div>
              {accounts.length > 0 && (
                <ul aria-label="연결한 로그인 계정" style={{ listStyle: 'none', margin: '0 0 12px', padding: 0, display: 'grid', gap: 6 }}>
                  {accounts.map((x) => (
                    <li key={x} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, padding: '0 6px 0 12px', borderRadius: 10, border: '1px solid var(--fE5E5EA)', fontSize: 14 }}>
                      <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x}</span>
                      <button type="button" aria-label={`${x} 빼기`} disabled={ro} onClick={() => set('entraAccounts', accounts.filter((y) => y !== x))} style={{ ...secondary, minHeight: 32, fontSize: 13, padding: '0 10px' }}>빼기</button>
                    </li>
                  ))}
                </ul>
              )}
              <div style={label}>Entra 로그인 계정 추가</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input aria-label="Entra 로그인 계정" aria-invalid={errors.entraAccounts ? true : undefined} disabled={ro} placeholder="name@회사.onmicrosoft.com" autoComplete="off" value={newUpn}
                  onChange={(e) => { setNewUpn(e.target.value); clearErr('entraAccounts'); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addUpn(); } }}
                  style={{ ...field, ...bad(!!errors.entraAccounts), flex: 1 }} />
                <button type="button" disabled={ro || !newUpn.trim()} onClick={() => addUpn()} style={{ ...secondary, minHeight: 44 }}>추가</button>
              </div>
              {errors.entraAccounts ? <Err t={errors.entraAccounts} /> : !ro && <div style={{ fontSize: 12, marginTop: 4, color: 'var(--f6E6E73)' }}>저장할 때 Entra에서 계정을 확인해요. 모두 빼고 저장하면 연결이 풀려요.</div>}
            </section>

            <section style={card}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}><h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>담당자</h2><button type="button" disabled={ro} onClick={() => set('contacts', [...c.contacts, { name: '', role: '', email: '', tel: '' }])} style={{ ...secondary, minHeight: 32, fontSize: 13, marginLeft: 'auto' }}>추가</button></div>
              {/* 2026-11-18(수) [담당자 이름이 필수인 것을 입력 전에 알리려고] 열 이름 줄과 필수 표시 추가 */}
              {c.contacts.length > 0 && (
                <div aria-hidden="true" style={{ ...label, display: 'grid', gridTemplateColumns: '1fr 1fr 1.4fr 1.2fr 36px', gap: 10 }}>
                  <span>이름<Req /></span><span>역할</span><span>이메일</span><span>전화</span><span />
                </div>
              )}
              {c.contacts.map((p, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.4fr 1.2fr 36px', gap: 10, marginBottom: 8 }}>
                  {(['name', 'role', 'email', 'tel'] as const).map((k) => {
                    const invalid = (k === 'name' && !!errors.contact && contactNameMissing(p)) || (k === 'email' && !!errors.email && contactEmailBad(p));
                    return <input key={k} aria-label={`담당자 ${k}`} aria-required={k === 'name' ? true : undefined} aria-invalid={invalid ? true : undefined} disabled={ro} placeholder={{ name: '이름', role: '역할', email: '이메일', tel: '전화' }[k]} value={p[k]} onChange={(e) => set('contacts', c.contacts.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} style={{ ...field, ...bad(invalid) }} />;
                  })}
                  <button type="button" disabled={ro} aria-label="담당자 삭제" onClick={() => set('contacts', c.contacts.filter((_, j) => j !== i))} style={{ ...secondary, minHeight: 44, padding: 0 }}>×</button>
                </div>
              ))}
              {errors.contact && <Err t={errors.contact} />}{errors.email && <Err t={errors.email} />}
            </section>

            <section style={card}>
              <h2 style={{ margin: '0 0 12px', fontSize: 17, fontWeight: 600 }}>계약 및 데이터 보관</h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div><div style={label}>계약 시작일</div><input type="date" aria-label="계약 시작일" disabled={ro} value={c.contractStart} onChange={(e) => set('contractStart', e.target.value)} style={field} /></div>
                <div><div style={label}>계약 종료일</div><input type="date" aria-label="계약 종료일" aria-invalid={errors.period ? true : undefined} disabled={ro} value={c.contractEnd} onChange={(e) => set('contractEnd', e.target.value)} style={{ ...field, ...bad(!!errors.period) }} />{errors.period && <Err t={errors.period} />}</div>
              </div>
              <div style={{ ...label, margin: '14px 0 6px' }}>원천 · 이관 데이터 삭제 시점</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{RETENTIONS.map((r) => <button key={r} type="button" disabled={ro} aria-pressed={c.retention === r} onClick={() => set('retention', r)} style={{ font: 'inherit', fontSize: 13, minHeight: 36, padding: '0 14px', borderRadius: 9, border: '1px solid var(--fC7C7CC)', background: c.retention === r ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: c.retention === r ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer' }}>{r}</button>)}</div>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, fontSize: 14 }}><input type="checkbox" disabled={ro} checked={c.consent} onChange={(e) => set('consent', e.target.checked)} />개인정보 처리 위탁 동의 완료</label>
            </section>

            <section style={card}>
              <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 600 }}>내려받기 비밀번호{isNew && <Req />}</h2>
              <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginBottom: 12 }}>이 회원사 데이터를 내려받을 때 입력하고, 받은 파일을 열 때도 같은 비밀번호가 필요해요. 원문은 저장하지 않고 확인용 값(해시)만 저장해요.{c.passwordSetAt && ` 설정됨 · ${c.passwordSetAt} 변경`}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <input type="password" aria-label="새 비밀번호" aria-required={isNew ? true : undefined} aria-invalid={errors.password ? true : undefined} disabled={ro} placeholder="새 비밀번호" value={pw} onChange={(e) => { setPw(e.target.value); clearErr('password'); }} style={{ ...field, ...bad(!!errors.password) }} />
                <input type="password" aria-label="한 번 더 입력" aria-required={isNew ? true : undefined} aria-invalid={errors.password ? true : undefined} disabled={ro} placeholder="한 번 더 입력" value={again} onChange={(e) => { setAgain(e.target.value); clearErr('password'); }} style={{ ...field, ...bad(!!errors.password) }} />
              </div>
              <div style={{ fontSize: 12, color: 'var(--f6E6E73)', marginTop: 8 }}>{pw ? (pw.length >= 8 ? '✓ 8자 이상' : '8자 이상') : '8자 이상'} · {/[A-Za-z]/.test(pw) && /\d/.test(pw) ? '✓ 영문과 숫자 포함' : '영문과 숫자 포함'}</div>
              {errors.password && <Err t={errors.password} />}
            </section>
          </>
        )}
      </section>

      {dirty && !ro && (
        <div role="status" style={{ position: 'fixed', left: '50%', bottom: 28, transform: 'translateX(-50%)', zIndex: 9, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 12, padding: '6px 6px 6px 18px', display: 'flex', alignItems: 'center', gap: 10, fontSize: 14 }}>
          변경 사항이 있어요
          <button type="button" onClick={cancelEdit} style={{ ...secondary, minHeight: 34, fontSize: 13, background: 'rgba(var(--paper-rgb),.16)', color: 'var(--fFFFFFF)' }}>취소</button>
          <button type="button" disabled={!provider.saveCompany} onClick={() => void save()} style={{ ...secondary, minHeight: 34, fontSize: 13, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', opacity: provider.saveCompany ? 1 : 0.5 }}>저장</button>
        </div>
      )}

      {confirmDel && (
        <Modal label="회원사 삭제 확인" width={420} onClose={() => setConfirmDel(false)}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>{c.name}을(를) 삭제할까요?</div>
          <p style={{ fontSize: 13, color: 'var(--f3A3A3C)', lineHeight: 1.5 }}>회원사와 담당자 정보가 삭제되고 되돌릴 수 없어요. 기록이 필요하면 보관을 사용하세요.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={() => setConfirmDel(false)} style={secondary}>취소</button>
            <button type="button" onClick={async () => { await provider.deleteCompany?.(c.id); setConfirmDel(false); toast.show(`${c.name} 삭제했어요`); await onChanged(); onBack(); }} style={primary()}>삭제</button>
          </div>
        </Modal>
      )}
    </main>
  );
}

// 2026-11-18(수) [잘못 입력한 곳을 한눈에 알아보게] 오류 문구를 빨간 박스(아이콘 포함)로, 잘못된 입력칸은 빨간 테두리로 바꾸는 표시 추가
function Err({ t }: { t: string }) {
  return (
    <div role="alert" style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginTop: 6, padding: '8px 10px', borderRadius: 8, background: 'var(--danger-bg)', border: '1px solid var(--danger)', color: 'var(--danger)', fontSize: 12.5, fontWeight: 600, lineHeight: 1.45 }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none', marginTop: 1 }}>
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v4 M12 16h.01" />
      </svg>
      <span>{t}</span>
    </div>
  );
}

const bad = (on: boolean): CSSProperties => (on ? { border: '1px solid var(--danger)', background: 'var(--danger-bg)', boxShadow: '0 0 0 3px var(--danger-bg)' } : {});

// 2026-11-18(수) [꼭 입력해야 하는 항목을 입력 전에 알리려고] 필수 표시(빨간 *) 추가
function Req() {
  return <span aria-hidden="true" style={{ color: 'var(--danger)', marginLeft: 3 }}>*</span>;
}

// 2026-11-18(수) [오류가 화면 아래쪽에 있어도 바로 고칠 수 있게] 첫 번째 잘못된 입력칸으로 스크롤하고 포커스를 옮기는 함수 추가
function focusFirstInvalid() {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!el) return;
    el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
  });
}
