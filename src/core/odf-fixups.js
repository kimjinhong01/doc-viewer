// "mimetype" 이 압축 없이 맨 앞에 온다
const isOdf = (bytes, kind) => new RegExp(`^PK\\x03\\x04[\\s\\S]*mimetypeapplication/vnd\\.oasis\\.opendocument\\.${kind}`).test(new TextDecoder('latin1').decode(bytes.subarray(0, 120)));

// ODS 는 오류 칸을 "값 0, 글자 #DIV/0!" 로 적는다. 값만 읽으면 0 으로 보이므로 글자 칸으로 바꾼다.
export async function fixOds(bytes) {
  if (!isOdf(bytes, 'spreadsheet') || bytes.length > 100e6) return bytes;
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  const xml = (await zip.file('content.xml')?.async('string')) ?? '';
  const fixed = xml.replace(/<table:table-cell\b([^>]*)>(?=<text:p[^>]*>(?:#[A-Z/0]+[!?]?|Err:\d+)<\/text:p>)/g, (tag, attrs) =>
    / office:value="0"/.test(attrs) || / office:value-type="float"/.test(attrs)
      ? `<table:table-cell${attrs.replace(/ (?:office|calcext):value(?:-type)?="[^"]*"/g, '').replace(/ table:formula="[^"]*"/, '')} office:value-type="string">`
      : tag,
  );
  if (fixed === xml) return bytes;
  zip.file('content.xml', fixed);
  return zip.generateAsync({ type: 'uint8array' });
}

// 파워포인트가 저장한 ODP 는 들여쓰기를 문단과 목록 양쪽에 같은 값으로 적는다.
// 규격대로 더하면 두 배로 들어가므로, 파워포인트가 만든 파일은 목록 쪽 값을 비운다.
export async function fixOdp(bytes) {
  if (!isOdf(bytes, 'presentation')) return bytes;
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  const meta = (await zip.file('meta.xml')?.async('string')) ?? '';
  if (!/<meta:generator>[^<]*Microsoft/i.test(meta)) return bytes;
  let changed = false;
  for (const part of ['content.xml', 'styles.xml']) {
    const xml = await zip.file(part)?.async('string');
    if (!xml) continue;
    const fixed = xml.replace(/<style:list-level-properties\b[^>]*>/g, (tag) =>
      tag.replace(/\btext:(space-before|min-label-width)="[^"]*"/g, 'text:$1="0in"'),
    );
    if (fixed === xml) continue;
    zip.file(part, fixed);
    changed = true;
  }
  return changed ? zip.generateAsync({ type: 'uint8array' }) : bytes;
}
