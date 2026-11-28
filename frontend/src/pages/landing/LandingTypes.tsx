// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 서비스 유형 화면 추가
import { Link } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { Banner } from './LandingLayout';

function TypeCard({ title, steps, note }: { title: string; steps: string[]; note: string }) {
  return (
    <article className="lp-type lp-rv">
      <h2>{title}</h2>
      <ol>
        {steps.map((t, i) => (
          <li key={t}>
            <b aria-hidden="true">{i + 1}</b>
            <span>{t}</span>
          </li>
        ))}
      </ol>
      <div className="note">
        <div>{note}</div>
      </div>
    </article>
  );
}

const ROWS = [
  ['데이터 전달 방법', '파일 업로드', 'Salesforce 연동'],
  ['시작하는 사람', '요청사', '관리자'],
  // 2026-11-28(토) [ZIP은 받지 않기로 해서] 지원 형식 문구에서 ZIP 제거
  ['가져오는 형식', 'CSV · XLSX · JSON · TXT', '연동된 Salesforce 데이터'],
  ['이후 단계', '적재 · 검사 · 표준화 · 승인', '일반회원사와 같습니다'],
];

export function LandingTypes() {
  return (
    <>
      <Banner title="서비스 유형" seed={41} />
      <div className="lp-wrap">
        <section className="lp-types">
          <TypeCard title="일반회원사" steps={['회원사가 직접 파일을 업로드합니다', '업로드한 파일은 관리자가 마이그레이션을 진행합니다']} note="요청사가 직접 파일을 업로드해야 합니다" />
          <TypeCard title="서비스 연동 회원사" steps={['회원사를 서비스 연동 유형으로 등록합니다', '관리자가 연동된 서비스의 데이터를 가져와 마이그레이션을 진행합니다']} note="파일 업로드 없이 연동으로 데이터를 가져옵니다" />
        </section>
        <section className="lp-table lp-rv">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span style={{ position: 'absolute', left: -9999 }}>구분</span>
                </th>
                <th scope="col">일반회원사</th>
                <th scope="col">서비스 연동 회원사</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([a, b, c]) => (
                <tr key={a}>
                  <th scope="row">{a}</th>
                  <td>{b}</td>
                  <td>{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="lp-ctaband lp-rv">
          <div>
            <h2>어떤 유형이 맞는지 고민되시나요</h2>
            <p>서비스 문의로 남겨 주시면 안내해 드립니다</p>
          </div>
          <Link className="lp-btn light" to={ROUTES.landingAsk} style={{ fontSize: 16 }}>
            서비스 문의 바로가기
          </Link>
        </section>
      </div>
      <div style={{ height: 90, flex: 'none' }} />
    </>
  );
}
