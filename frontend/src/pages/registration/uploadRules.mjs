// 2026-11-28(토) [파이프라인이 csv · txt · xlsx · json을 받게 돼서] 업로드 허용 확장자와 용량 한도를 한곳에 모음
export const MIB = 1024 * 1024;

/** 파이프라인(`001_bronze_load` settings.py SUPPORTED_EXTENSIONS)이 읽는 확장자. 다른 형식이 하나라도 섞이면 배치 전체가 실패한다 */
export const UPLOAD_EXTENSIONS = ['csv', 'txt', 'xlsx', 'json'];

/** 확장자별 파일 크기 한도(MiB). 문서상 잠정값이며 CSV · TXT는 파이프라인 코드에 한도가 없다. 백엔드 `Upload:MaxMiB`와 같이 고친다 */
export const MAX_MIB = { xlsx: 50, json: 50 };

export function extOf(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

/** 용량 한도를 넘으면 안내 문구, 아니면 null */
export function sizeProblem(ext, size) {
  const max = MAX_MIB[ext];
  if (max === undefined || size <= max * MIB) return null;
  return `파일이 너무 커요. ${ext.toUpperCase()}는 ${max} MiB까지 받아요`;
}
