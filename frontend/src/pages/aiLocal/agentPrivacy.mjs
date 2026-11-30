// Detect common domestic identifier formats, without validating real identities.
const identifiers = /(?<![0-9])(?:(01[016789])[-.\s]?(\d{3,4}|\*{3,4})[-.\s]?(\d{4})|(\d{6})[-.\s]?([1-8]\d{6})|\*{6}-\*{7})(?![0-9])/gu;
const guidance = '실제 고객정보라면 테스트·검증에 사용하지 말고, 승인된 절차에 따라 처리해 주세요.';

export function prepareAgentQuestion(raw, scope = 'target') {
  const types = new Set();
  const masks = new Set();
  const display = raw.normalize('NFKC').replace(identifiers, (_value, prefix, middle, suffix) => {
    const type = prefix ? 'phone' : 'rrn';
    const mask = prefix ? prefix + '-' + '*'.repeat(middle.length) + '-' + suffix : '******-*******';
    types.add(type);
    masks.add(mask);
    return mask;
  });
  if (!types.size) return { display: raw, prompt: raw, notice: '', mixed: false };
  const mixed = types.size > 1;
  const concept = mixed ? '휴대전화번호 및 주민등록번호' : types.has('phone') ? '휴대전화번호' : '주민등록번호';
  const label = mixed ? '휴대폰 번호 및 주민등록번호' : types.has('phone') ? '휴대폰 번호' : '주민등록번호';
  const notice = label + '로 보이는 개인정보가 입력되었습니다. 개인정보 보호를 위해 화면과 응답에서는 ' + [...masks].join(', ') + '으로 표시합니다. ' + guidance;
  const prompt = mixed ? '' : scope === 'mapping' ? concept + ' 컬럼의 매핑 추천 근거를 알려줘' : concept + ' 컬럼 추천해줘';
  return { display, prompt, notice, mixed };
}

export function maskAgentText(text) {
  return prepareAgentQuestion(text).display;
}

export function sanitizeAgentHistory(text) {
  return text.normalize('NFKC').replace(identifiers, (_value, prefix) => prefix ? '[휴대전화번호]' : '[주민등록번호]');
}
