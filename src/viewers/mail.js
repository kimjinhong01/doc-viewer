// 메일 파일: EML(대부분의 메일 프로그램)과 MSG(아웃룩)
import { createHtmlFrame } from '../core/html-frame.js';
import { decodeText } from '../detect.js';
import { fileIcon, formatSize } from '../ui/format.js';

const WIDTH = 820;
const unescapeId = (s) => {
  try {
    return decodeURIComponent(s.replace(/&amp;/g, '&'));
  } catch {
    return s;
  }
};
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// 문자 방식을 적지 않고 한글을 그대로 넣은 첨부 이름
function repairName(name) {
  if (!/[\x80-\xff]/.test(name) || /[^\x00-\xff]/.test(name)) return name;
  const fixed = decodeText(Uint8Array.from(name, (c) => c.charCodeAt(0)));
  return /[가-힣]/.test(fixed) ? fixed : name;
}
const person = (p) => (!p ? '' : p.name && p.address && p.name !== p.address ? `${p.name} <${p.address}>` : p.name || p.address || '');

// 문자 방식을 적지 않은 옛 한국 메일(EUC-KR)은 읽기 전에 UTF-8 로 바꿔 준다
function repairCharset(bytes) {
  let gap = -1;
  for (let i = 0; i + 3 < bytes.length && gap < 0; i++) {
    if (bytes[i] === 10 && bytes[i + 1] === 10) gap = i + 2;
    else if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) gap = i + 4;
  }
  if (gap < 0) gap = bytes.length;
  const convert = (part) => {
    const text = decodeText(part);
    return new TextEncoder().encode(text);
  };
  const head = convert(bytes.subarray(0, gap));
  const body = bytes.subarray(gap);
  const declared = /charset\s*=/i.test(new TextDecoder('latin1').decode(bytes));
  const rest = declared ? body : convert(body);
  const out = new Uint8Array(head.length + rest.length);
  out.set(head);
  out.set(rest, head.length);
  return out;
}

async function readEml(bytes) {
  const { default: PostalMime } = await import('postal-mime');
  const m = await PostalMime.parse(repairCharset(bytes), { attachmentEncoding: 'arraybuffer' });
  if (!m.headers?.length) throw new Error('no headers');
  const people = (list) => (list ?? []).flatMap((p) => p.group ?? [p]).map(person).filter(Boolean).join(', ');
  return {
    subject: m.subject,
    from: m.from ?? m.sender,
    to: people(m.to),
    cc: people(m.cc),
    date: m.date ? new Date(m.date) : null,
    html: m.html,
    text: m.text,
    attachments: (m.attachments ?? []).map((a) => ({
      name: (a.filename && repairName(a.filename)) || (a.mimeType === 'message/rfc822' ? '첨부된 메일.eml' : '이름 없는 첨부'),
      cid: a.contentId?.replace(/^<|>$/g, ''),
      type: a.mimeType,
      data: typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content),
    })),
  };
}

export default async function openMail({ container, scroller, bytes, openNested }) {
  let mail;
  try {
    mail = bytes[0] === 0xd0 && bytes[1] === 0xcf ? await (await import('../core/msg.js')).readMsg(bytes) : await readEml(bytes);
  } catch (err) {
    console.warn(err);
    throw Object.assign(new Error('메일 파일이 손상됐거나 읽을 수 없는 구성이에요.'), { userFacing: true });
  }

  const card = document.createElement('section');
  card.className = 'mail-card';
  const head = document.createElement('header');
  const title = document.createElement('h1');
  title.textContent = mail.subject || '(제목 없음)';
  const table = document.createElement('dl');
  const row = (key, text) => {
    if (!text) return;
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = key;
    dd.textContent = text;
    table.append(dt, dd);
  };
  row('보낸 사람', person(mail.from));
  row('받는 사람', mail.to);
  row('참조', mail.cc);
  if (mail.date && !Number.isNaN(mail.date.getTime())) row('날짜', mail.date.toLocaleString('ko-KR', { dateStyle: 'full', timeStyle: 'short' }));
  head.append(title, table);

  // 본문에 끼워 넣은 그림은 본문에, 나머지는 첨부 목록에 보여 준다
  const urls = [];
  const used = new Set();
  const html = (mail.html || '').replace(/cid:([^"'\s)>]+)/gi, (m, id) => {
    const a = mail.attachments.find((x) => x.cid && (x.cid === id || x.cid.toLowerCase() === unescapeId(id).toLowerCase()));
    if (!a) return m;
    used.add(a);
    if (!a.url) urls.push((a.url = URL.createObjectURL(new Blob([a.data], { type: a.type || 'image/png' }))));
    return a.url;
  });
  const files = mail.attachments.filter((a) => !used.has(a));
  if (files.length) {
    const list = document.createElement('ul');
    list.className = 'attachments';
    for (const a of files) {
      const button = document.createElement('button');
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = a.name;
      const info = document.createElement('span');
      info.className = 'info';
      info.textContent = formatSize(a.data.length);
      button.append(fileIcon(a.name), label, info);
      button.addEventListener('click', () => openNested({ name: a.name, read: async () => a.data }));
      const li = document.createElement('li');
      li.append(button);
      list.append(li);
    }
    head.append(list);
  }
  if (/<img[^>]+src=["']?https?:/i.test(html)) {
    const note = document.createElement('p');
    note.className = 'mail-note';
    note.textContent = '메일을 열어 봤다는 사실이 보낸 쪽에 알려지지 않도록 인터넷 그림은 불러오지 않았어요.';
    head.append(note);
  }
  card.append(head);
  container.append(card);

  const { api, doc } = await createHtmlFrame({
    container: card,
    scroller,
    html: html || `<pre>${escape(mail.text || '(내용 없음)')}</pre>`,
    width: WIDTH,
    onResize: (w) => (card.style.width = `${w}px`),
    css: '@media(max-width:600px){body{padding:18px 16px!important}}body{margin:0;padding:24px 28px;font:15px/1.65 "Pretendard","Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#1d2330;background:#fff}pre{white-space:pre-wrap;font:inherit;margin:0}',
  });
  return {
    ...api,
    textRoots: () => [head, api.textRoot()],
    // 인쇄는 본문 틀만 찍히므로 제목·보낸 사람을 잠깐 본문 앞에 넣는다
    print() {
      doc.querySelector('.print-head')?.remove();
      const top = doc.createElement('div');
      top.className = 'print-head';
      top.innerHTML = `<style>.print-head{display:none}@media print{.print-head{display:block;margin:0 0 18px;padding:0 0 14px;border-bottom:1px solid #999}.print-head b{display:block;font-size:17px;margin-bottom:8px}.print-head p{margin:2px 0;font-size:13px}}</style><b>${escape(title.textContent)}</b>${[...table.querySelectorAll('dt')]
        .map((dt) => `<p>${escape(dt.textContent)}: ${escape(dt.nextElementSibling.textContent)}</p>`)
        .join('')}${files.length ? `<p>첨부: ${escape(files.map((a) => a.name).join(', '))}</p>` : ''}`;
      doc.body.prepend(top);
      doc.defaultView.addEventListener('afterprint', () => top.remove(), { once: true });
      api.print();
    },
    destroy() {
      api.destroy();
      urls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}
