// 2026-11-28(토) [XLSX 업로드를 받게 돼서] XLSX 시트 개수 검사 타입 추가
export type XlsxInspect = { problem: string } | { sheets: number } | { unknown: true };
export function inspectXlsx(read: (start: number, end: number) => Promise<Uint8Array>, size: number): Promise<XlsxInspect>;
