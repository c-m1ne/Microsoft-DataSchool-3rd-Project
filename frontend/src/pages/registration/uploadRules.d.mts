// 2026-11-28(토) [파이프라인이 csv · txt · xlsx · json을 받게 돼서] 업로드 허용 확장자와 용량 한도 타입 추가
export const MIB: number;
export const UPLOAD_EXTENSIONS: string[];
export const MAX_MIB: Record<string, number>;
export function extOf(name: string): string;
export function sizeProblem(ext: string, size: number): string | null;
