// 2026-11-18(수) [같은 이름의 테스트 파일을 저장소와 대조하도록] 배치 ID와 저장소 경로를 복사하는 버튼 추가
import { CopyIcon } from '../layout/icons';
import { useToast } from './Toast';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 클립보드 권한이 없는 환경(http 등)에서는 임시 입력칸으로 복사한다
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  }
}

interface Props {
  value: string;
  /** 접근성 이름 (예: 배치 ID 복사) */
  label: string;
  /** 복사한 뒤 토스트 문구 (예: 배치 ID를 복사했어요) */
  done: string;
}

export function CopyButton({ value, label, done }: Props) {
  const toast = useToast();
  const click = async () => {
    toast.show((await copyText(value)) ? done : '복사하지 못했어요. 직접 선택해서 복사해 주세요');
  };
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => void click()}
      style={{ flex: 'none', width: 32, height: 32, border: 0, borderRadius: 16, background: 'transparent', color: 'var(--f6E6E73)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, cursor: 'pointer' }}
    >
      <CopyIcon size={15} />
    </button>
  );
}
