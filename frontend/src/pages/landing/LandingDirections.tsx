// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 찾아오는길 화면 추가
import { useState } from 'react';
import { Banner } from './LandingLayout';

const SEARCH = '서울 종로구 종로1길 50';
const NAVER_URL = `https://map.naver.com/p/search/${encodeURIComponent(SEARCH)}`;
const GOOGLE_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(SEARCH)}`;
// 키 없이 쓰는 구글 지도 삽입 주소는 공식 API가 아니라서, 막히면 지도 열기 버튼으로 안내한다
const GOOGLE_EMBED = `https://maps.google.com/maps?q=${encodeURIComponent(SEARCH)}&z=17&output=embed`;

type Provider = 'naver' | 'google';

export function LandingDirections() {
  const [p, setP] = useState<Provider>('google');
  return (
    <>
      <Banner title="찾아오는길" seed={61} />
      <section className="lp-wrap lp-dir">
        <div className="info">
          <div className="box">
            <div className="k">회사</div>
            <div className="co">한국마이크로소프트</div>
            <div className="g">
              <div className="k">주소</div>
              <div className="v">
                서울 종로구 종로1길 50
                <br />
                더 케이트윈타워 A동 13층
              </div>
            </div>
            <div className="g">
              <div className="k">전화번호</div>
              <div className="v">
                <a href="tel:01054107361">010-5410-7361</a>
              </div>
            </div>
          </div>
          <div className="btns">
            <a className="lp-btn dark" href={NAVER_URL} target="_blank" rel="noopener noreferrer">
              네이버 지도에서 보기
            </a>
            <a className="lp-btn light" href={GOOGLE_URL} target="_blank" rel="noopener noreferrer">
              구글 지도에서 보기
            </a>
          </div>
        </div>
        <div>
          <div className="lp-toggle" role="group" aria-label="지도 선택">
            <button type="button" aria-pressed={p === 'naver'} onClick={() => setP('naver')}>
              네이버 지도
            </button>
            <button type="button" aria-pressed={p === 'google'} onClick={() => setP('google')}>
              구글 지도
            </button>
          </div>
          <div className="lp-map">
            {p === 'google' ? (
              <iframe title="한국마이크로소프트 위치 (구글 지도)" src={GOOGLE_EMBED} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
            ) : (
              <div className="empty">
                <span>네이버 지도는 이 화면에 넣지 못했습니다</span>
                <a className="lp-btn dark" href={NAVER_URL} target="_blank" rel="noopener noreferrer" style={{ fontSize: 16 }}>
                  네이버 지도에서 보기
                </a>
              </div>
            )}
          </div>
        </div>
      </section>
      <div style={{ height: 100, flex: 'none' }} />
    </>
  );
}
