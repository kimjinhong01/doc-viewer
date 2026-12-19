// 엔진은 옛 엑셀(.xls)에서 모르는 내용을 만나면 파일 전체를 거절한다.
// 보여 주는 데 필요 없는 부분(창 위치, 수식, 이름, 그림)을 차례로 비워서 다시 시도할 파일을 만든다.
const UNKNOWN = 0x0c01; // 엔진이 건너뛰는 기록 번호
const FORMULA = 0x06;
const NAME = 0x18;
const WINDOW1 = 0x3d;
const SHARED = new Set([0x4bc, 0x221, 0x236]); // 함께 쓰는 수식, 배열 수식, 데이터 표
const DRAWING = new Set([0x1c, 0x5d, 0xeb, 0xec, 0xed, 0x1b6, 0x1b0, 0x1b1, 0x1b2, 0x1be, 0x879, 0x87a]); // 그림·메모·조건부 서식·입력 검사

export const XLS_LEVELS = 3;

/** level 1: 창 위치만, 2: 수식과 이름도, 3: 그림과 조건부 서식도 비운다. 옛 엑셀 파일이 아니면 null. */
export async function relaxXls(bytes, level) {
  if (bytes[0] !== 0xd0 || bytes[1] !== 0xcf) return null;
  const { default: CFB } = await import('cfb');
  const file = CFB.read(bytes, { type: 'array' });
  const stream = CFB.find(file, '/Workbook');
  if (!stream) return null;
  const data = Uint8Array.from(stream.content);
  const view = new DataView(data.buffer);
  for (let at = 0; at + 4 <= data.length; ) {
    const type = view.getUint16(at, true);
    const size = view.getUint16(at + 2, true);
    const from = at + 4;
    if (from + size > data.length) break;
    if (type === WINDOW1 && size >= 10) view.setUint32(from, 0, true);
    if (level >= 2) {
      if (type === NAME || SHARED.has(type)) view.setUint16(at, UNKNOWN, true);
      if (type === FORMULA && size >= 25) {
        // 계산 결과는 앞쪽에 따로 적혀 있다. 수식은 길이를 그대로 두고 "0" 과 괄호로 채운다
        view.setUint16(from + 14, view.getUint16(from + 14, true) & ~0x0008, true); // 함께 쓰는 수식 표시를 끈다
        view.setUint16(from + 20, size - 22, true);
        data.fill(0x15, from + 22, from + size);
        data.set([0x1e, 0, 0], from + 22);
      }
    }
    if (level >= 3 && DRAWING.has(type)) view.setUint16(at, UNKNOWN, true);
    at = from + size;
  }
  stream.content = data;
  return new Uint8Array(CFB.write(file, { type: 'array' }));
}
