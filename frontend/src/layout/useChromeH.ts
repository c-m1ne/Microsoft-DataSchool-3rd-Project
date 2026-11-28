// 2026-11-28(토) [하단바가 요청사에게는 없어서] 역할별 상단 고정 영역 높이를 읽는 훅 추가
import { useSession } from '../session/SessionContext';
import { chromeHeight } from './chrome';

export function useChromeH(): number {
  const { session } = useSession();
  return chromeHeight(session?.role === 'requester');
}
