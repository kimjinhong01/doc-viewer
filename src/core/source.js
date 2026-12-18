// 여는 파일 하나. 어디서 왔든(선택, 끌어 놓기, 공유, 윈도우 앱, 압축 파일 안) 같은 모양으로 다룬다.
//   name, size
//   read()      내용 전체
//   head(n)     앞부분만 (형식을 알아볼 때)
//   blob / url  통째로 읽지 않고 넘길 수 있는 경우 (큰 동영상)
//   siblings()  같은 폴더·같은 묶음의 파일들 (이전/다음 파일)

const unreadable = () =>
  Object.assign(new Error('파일이 옮겨지거나 지워졌거나, 다른 프로그램이 잡고 있어요. 다시 골라 주세요.'), { userFacing: true, title: '파일을 읽지 못했어요' });

export function fromFile(file, handle = null) {
  const bytesOf = async (blob) => {
    try {
      return new Uint8Array(await blob.arrayBuffer());
    } catch (err) {
      console.warn(err);
      throw unreadable();
    }
  };
  return { name: file.name, size: file.size, blob: file, handle, read: () => bytesOf(file), head: (n) => bytesOf(file.slice(0, n)) };
}

export function fromBytes(name, bytes, siblings) {
  return { name, size: bytes.length, read: async () => bytes, head: async (n) => bytes.subarray(0, n), siblings };
}

export function fromUrl({ name, size, url, ...more }) {
  const get = async (headers) => {
    const res = await fetch(url, { headers }).catch(() => null);
    if (!res?.ok) throw unreadable();
    return new Uint8Array(await res.arrayBuffer());
  };
  return { name, size, url, read: () => get(), head: async (n) => (await get({ Range: `bytes=0-${n - 1}` })).subarray(0, n), ...more };
}

// 이어보기에서 같은 파일인지 알아보는 열쇠
export const keyOf = (source) => `${source.name}|${source.size ?? ''}`;
