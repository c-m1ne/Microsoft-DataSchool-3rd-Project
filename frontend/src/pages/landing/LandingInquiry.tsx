// 2026-11-24(화) [서버가 동의 여부를 확인하도록] 접수에 동의 값 전달 추가
// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 서비스 문의(회원사 가입 신청 · 문의하기) 화면 추가
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { sendInquiry, type InquiryPayload } from './inquiryApi';
import { Banner } from './LandingLayout';
import { DOWNLOAD, Icon } from './landingParts';

/** 신청 양식 파일이 정해지면 주소를 넣는다. 비어 있으면 내려받기 버튼을 숨긴다 */
const JOIN_FORM_FILE: string | null = null;

type Field = 'company' | 'name' | 'title' | 'tel' | 'email' | 'serviceType' | 'body' | 'consent';
type Errors = Partial<Record<Field, string>>;

const CONSENT_ROWS: ReadonlyArray<readonly [string, string]> = [
  ['수집·이용 목적', '서비스 문의 답변, 회원사 가입 신청 접수와 확인'],
  ['수집 항목', '회사명, 이름, 직급/직책, 연락처, 이메일, 문의 내용 (가입 신청은 서비스 유형과 요청 사항 포함)'],
  ['보유 및 이용 기간', '문의 처리 후 1개월'],
  ['동의 거부', '동의를 거부할 수 있으며, 거부하시면 서비스 문의와 가입 신청이 제한됩니다'],
];

function Req() {
  return (
    <span className="lp-req" aria-hidden="true">
      *
    </span>
  );
}

function Row({ id, label, req = true, children, error }: { id: string; label: string; req?: boolean; children: ReactNode; error?: string }) {
  return (
    <div className="lp-row">
      <div className="lb">
        <label htmlFor={id}>
          {label}
          {req && <Req />}
        </label>
      </div>
      <div className="in">
        {children}
        {error && (
          <div className="lp-err" id={`${id}-err`} role="alert">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}

function Cell({ id, label, children, error }: { id: string; label: string; children: ReactNode; error?: string }) {
  return (
    <>
      <div className="lb">
        <label htmlFor={id}>
          {label}
          <Req />
        </label>
      </div>
      <div className="in">
        {children}
        {error && (
          <div className="lp-err" id={`${id}-err`} role="alert">
            {error}
          </div>
        )}
      </div>
    </>
  );
}

const EMPTY = { company: '', name: '', title: '', tel: '', email: '', body: '', website: '' };

function validate(kind: 'join' | 'ask', v: typeof EMPTY, serviceType: string, consent: boolean): Errors {
  const e: Errors = {};
  if (!v.company.trim()) e.company = '회사명을 입력해 주세요';
  if (!v.name.trim()) e.name = '이름을 입력해 주세요';
  if (!v.title.trim()) e.title = '직급/직책을 입력해 주세요';
  if (!v.tel.trim()) e.tel = '연락처를 입력해 주세요';
  else if (v.tel.replace(/\D/g, '').length < 8) e.tel = '연락처를 다시 확인해 주세요';
  if (!v.email.trim()) e.email = '이메일을 입력해 주세요';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) e.email = '이메일 형식을 다시 확인해 주세요';
  if (kind === 'join' && !serviceType) e.serviceType = '서비스 유형을 선택해 주세요';
  if (kind === 'ask' && !v.body.trim()) e.body = '문의 내용을 입력해 주세요';
  if (!consent) e.consent = '개인정보 수집 · 이용에 동의해 주세요';
  return e;
}

export function LandingInquiry({ kind }: { kind: 'join' | 'ask' }) {
  const [v, setV] = useState(EMPTY);
  const [serviceType, setServiceType] = useState<'general' | 'linked' | ''>('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [done, setDone] = useState(false);
  const join = kind === 'join';
  const p = join ? 'j' : 'a';

  const bind = (k: keyof typeof EMPTY) => ({
    id: `${p}-${k}`,
    value: v[k],
    onChange: (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value })),
    'aria-invalid': !!errors[k as Field],
    'aria-describedby': errors[k as Field] ? `${p}-${k}-err` : undefined,
  });

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const e = validate(kind, v, serviceType, consent);
    setErrors(e);
    setFailed('');
    const first = Object.keys(e)[0];
    if (first) {
      document.getElementById(first === 'consent' ? `${p}-consent` : first === 'serviceType' ? 'svc-general' : `${p}-${first}`)?.focus();
      return;
    }
    setBusy(true);
    const payload: InquiryPayload = {
      kind,
      company: v.company.trim(),
      name: v.name.trim(),
      title: v.title.trim(),
      tel: v.tel.trim(),
      email: v.email.trim(),
      serviceType: join ? (serviceType as 'general' | 'linked') : undefined,
      body: v.body.trim(),
      consent,
      website: v.website,
    };
    try {
      await sendInquiry(payload);
      setDone(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setFailed(err instanceof Error ? err.message : '접수하지 못했습니다. 잠시 뒤에 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Banner title="서비스 문의" seed={51} />
      <div className="lp-tabs">
        <div>
          <NavLink to={ROUTES.landingJoin}>회원사 가입 신청</NavLink>
          <NavLink to={ROUTES.landingAsk}>문의하기</NavLink>
        </div>
      </div>
      <section className="lp-wrap lp-formwrap">
        {done ? (
          <div className="lp-done" role="status">
            <h2>{join ? '가입 신청을 접수했습니다' : '문의를 접수했습니다'}</h2>
            <p>
              담당자가 내용을 확인한 뒤
              <br />
              남겨 주신 연락처로 안내해 드리겠습니다
            </p>
          </div>
        ) : (
          <form onSubmit={submit} noValidate>
            {join && (
              <div className="lp-notice">
                <div>
                  <h2>회원사 가입은 신청서를 보내 주시면 진행합니다</h2>
                  <p>{JOIN_FORM_FILE ? '아래에 바로 작성하시거나 신청 양식 파일을 내려받아 작성하실 수 있습니다' : '아래 내용을 작성해 주시면 확인한 뒤 연락드립니다'}</p>
                </div>
                {JOIN_FORM_FILE && (
                  <a className="lp-btn light" href={JOIN_FORM_FILE} download style={{ fontSize: 15, padding: '13px 22px' }}>
                    <Icon d={DOWNLOAD} size={18} />
                    신청 양식 내려받기
                  </a>
                )}
              </div>
            )}
            <div className="lp-form">
              <div className="lp-row two">
                {join ? (
                  <>
                    <Cell id="j-company" label="회사명" error={errors.company}>
                      <input className="lp-input" placeholder="회사명을 입력해 주세요" autoComplete="organization" {...bind('company')} />
                    </Cell>
                    <Cell id="j-name" label="담당자 이름" error={errors.name}>
                      <input className="lp-input" placeholder="이름을 입력해 주세요" autoComplete="name" {...bind('name')} />
                    </Cell>
                  </>
                ) : (
                  <>
                    <Cell id="a-name" label="이름" error={errors.name}>
                      <input className="lp-input" placeholder="이름을 입력해 주세요" autoComplete="name" {...bind('name')} />
                    </Cell>
                    <Cell id="a-company" label="회사명" error={errors.company}>
                      <input className="lp-input" placeholder="회사명을 입력해 주세요" autoComplete="organization" {...bind('company')} />
                    </Cell>
                  </>
                )}
              </div>
              <div className="lp-row two">
                <Cell id={`${p}-title`} label="직급/직책" error={errors.title}>
                  <input className="lp-input" placeholder="직급/직책을 입력해 주세요" autoComplete="organization-title" {...bind('title')} />
                </Cell>
                <Cell id={`${p}-tel`} label="연락처" error={errors.tel}>
                  <input className="lp-input" type="tel" placeholder="연락처를 입력해 주세요" autoComplete="tel" {...bind('tel')} />
                </Cell>
              </div>
              <Row id={`${p}-email`} label="이메일" error={errors.email}>
                <input className="lp-input" type="email" placeholder="이메일을 입력해 주세요" autoComplete="email" {...bind('email')} />
              </Row>
              {join && (
                <Row id="svc-general" label="서비스 유형" error={errors.serviceType}>
                  <div className="lp-radios" role="radiogroup" aria-label="서비스 유형">
                    <label>
                      <input id="svc-general" type="radio" name="svc" checked={serviceType === 'general'} onChange={() => setServiceType('general')} />
                      일반회원사 (파일 업로드)
                    </label>
                    <label>
                      <input type="radio" name="svc" checked={serviceType === 'linked'} onChange={() => setServiceType('linked')} />
                      서비스 연동 회원사 (Salesforce 연동)
                    </label>
                  </div>
                </Row>
              )}
              <Row id={`${p}-body`} label={join ? '요청 사항' : '내용'} req={!join} error={errors.body}>
                <textarea
                  className="lp-area"
                  rows={join ? 5 : 9}
                  placeholder={join ? '전달하실 내용이 있으면 적어 주세요' : '문의하실 내용을 적어 주세요'}
                  {...bind('body')}
                />
              </Row>
              <div className="lp-row">
                <div className="lb">
                  <span>
                    개인정보 수집 · 이용 동의
                    <Req />
                  </span>
                </div>
                <div className="in">
                  <div className="lp-consent">
                    {CONSENT_ROWS.map(([k, t]) => (
                      <div key={k}>
                        <b>{k}</b>
                        <span>{t}</span>
                      </div>
                    ))}
                  </div>
                  {/* 2026-11-24(화) [개인정보 처리방침 게시]로 동의 문구에 처리방침 전체 보기 링크 추가 */}
                  <Link className="lp-consent-more" to={ROUTES.landingPrivacy} target="_blank" rel="noopener">
                    개인정보 처리방침 전체 보기
                  </Link>
                  <label className="lp-check">
                    <input id={`${p}-consent`} type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={!!errors.consent} />
                    위 내용에 동의합니다(필수)
                    <Req />
                  </label>
                  {errors.consent && (
                    <div className="lp-err" role="alert">
                      {errors.consent}
                    </div>
                  )}
                </div>
              </div>
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                value={v.website}
                onChange={(e) => setV((s) => ({ ...s, website: e.target.value }))}
                style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }}
              />
              <div className="lp-formend" />
            </div>
            <div className="lp-submit">
              <button type="submit" className="lp-btn dark" disabled={busy}>
                {busy ? '보내는 중' : join ? '가입 신청하기' : '문의하기'}
              </button>
              {failed && (
                <div className="lp-formerr" role="alert">
                  {failed}
                </div>
              )}
              {join && !failed && <p>신청 내용을 확인한 뒤 연락드리겠습니다</p>}
            </div>
          </form>
        )}
      </section>
      <div style={{ height: 90, flex: 'none' }} />
    </>
  );
}
