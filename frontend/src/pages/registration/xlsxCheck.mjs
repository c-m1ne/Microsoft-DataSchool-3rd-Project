// 2026-11-28(토) [XLSX 업로드를 받게 돼서] 파이프라인이 반려하는 "시트가 하나가 아닌 파일 · 암호 파일 · 엑셀이 아닌 파일"을 올리기 전에 거르는 함수 추가
// 헤더 · 수식 · 오류 셀 조건은 여기서 확인하지 않는다 (파이프라인이 확인함)

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * 파일의 바이트를 `read(start, end)`로 나눠 읽어 시트 개수를 센다.
 * 결과: { problem } 문제가 있음 / { sheets } 시트 개수를 셌고 문제 없음 / { unknown: true } 읽지 못해 판단하지 않음
 */
export async function inspectXlsx(read, size) {
  try {
    if (size < 22) return { problem: '엑셀(.xlsx) 파일이 아니거나 손상된 파일이에요' };
    const head = await read(0, 4);
    if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
      return { problem: '암호가 걸려 있거나 옛 형식의 파일이에요. 암호를 풀고 .xlsx로 저장해 주세요' };
    }
    if (!(head[0] === 0x50 && head[1] === 0x4b)) return { problem: '엑셀(.xlsx) 파일이 아니거나 손상된 파일이에요' };

    const tailStart = Math.max(0, size - 65557);
    const tail = await read(tailStart, size);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (u32(tail, i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return { problem: '엑셀(.xlsx) 파일이 아니거나 손상된 파일이에요' };
    const cdSize = u32(tail, eocd + 12);
    const cdOffset = u32(tail, eocd + 16);
    if (cdSize === 0xffffffff || cdOffset === 0xffffffff) return { unknown: true };

    const cd = await read(cdOffset, cdOffset + cdSize);
    let workbook = null;
    for (let p = 0; p + 46 <= cd.length && u32(cd, p) === 0x02014b50; ) {
      const method = u16(cd, p + 10);
      const compSize = u32(cd, p + 20);
      const nameLen = u16(cd, p + 28);
      const extraLen = u16(cd, p + 30);
      const commentLen = u16(cd, p + 32);
      const localOffset = u32(cd, p + 42);
      const name = new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nameLen));
      if (name === 'xl/workbook.xml') workbook = { method, compSize, localOffset };
      p += 46 + nameLen + extraLen + commentLen;
    }
    if (!workbook) return { problem: '엑셀(.xlsx) 파일이 아니에요. 통합 문서 정보가 없어요' };

    const lh = await read(workbook.localOffset, workbook.localOffset + 30);
    if (u32(lh, 0) !== 0x04034b50) return { unknown: true };
    const dataStart = workbook.localOffset + 30 + u16(lh, 26) + u16(lh, 28);
    const raw = await read(dataStart, dataStart + workbook.compSize);
    const xml = new TextDecoder().decode(workbook.method === 8 ? await inflateRaw(raw) : raw);
    const sheets = (xml.match(/<sheet\s/g) ?? []).length;
    if (sheets === 0) return { unknown: true };
    if (sheets !== 1) return { problem: `시트가 ${sheets}개예요. 시트가 하나뿐인 파일만 받아요 (숨긴 시트도 개수에 들어가요)` };
    return { sheets };
  } catch {
    return { unknown: true };
  }
}
