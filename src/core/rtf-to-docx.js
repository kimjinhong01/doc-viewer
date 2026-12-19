// RTF(서식 있는 텍스트)를 docx 로 바꾼다. 워드 엔진 하나로 그리므로 쪽 나눔·표·글꼴이 docx 와 똑같이 나온다.
// 지원: 글자·문단 서식, 표(중첩·병합), 그림, 글상자·기본 도형, 머리말/꼬리말, 각주, 필드(쪽 번호·링크), 구역.
import JSZip from 'jszip';

const CHARSET = {
  77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 130: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253',
  162: 'windows-1254', 163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257',
  204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250',
};
const CODEPAGE = {
  874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1361: 'euc-kr', 10000: 'macintosh', 65001: 'utf-8',
};
const MULTIBYTE = new Set(['shift_jis', 'euc-kr', 'gbk', 'big5']);

// 내용이 본문에 나오면 안 되는 부분
const SKIP = new Set([
  'stylesheet', 'info', 'listtable', 'listoverridetable', 'rsidtbl', 'revtbl', 'generator', 'themedata', 'colorschememapping',
  'datastore', 'latentstyles', 'xmlnstbl', 'mmathPr', 'nonshppict', 'nonesttables', 'shprslt', 'objdata', 'objclass', 'objname',
  'filetbl', 'template', 'userprops', 'docvar', 'fchars', 'lchars', 'pgdsctbl', 'ftnsep', 'ftnsepc', 'ftncn', 'aftnsep', 'aftnsepc',
  'aftncn', 'private', 'passwordhash', 'annotation', 'atnid', 'atnauthor', 'atrfstart', 'atrfend', 'xe', 'tc', 'bkmkend', 'picprop',
  'blipuid', 'datafield', 'formfield', 'ffdeftext', 'factoidname', 'wgrffmtfilter', 'pnseclvl', 'pn', 'sp_ignored', 'panose',
]);
const SYMBOLS = {
  emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•',
  emspace: ' ', enspace: ' ', qmspace: ' ', zwj: '‍', zwnj: '‌', ltrmark: '‎', rtlmark: '‏',
};
const UNDERLINE = {
  ul: 'single', uldb: 'double', ulth: 'thick', uld: 'dotted', uldash: 'dash', uldashd: 'dotDash', uldashdd: 'dotDotDash',
  ulw: 'words', ulwave: 'wave', ulhwave: 'wavyHeavy', ululdbwave: 'wavyDouble', ulldash: 'dashLong', ulthd: 'dottedHeavy', ulthdash: 'dashedHeavy',
};
const BORDER = {
  brdrs: 'single', brdrth: 'thick', brdrdb: 'double', brdrdot: 'dotted', brdrdash: 'dashed', brdrdashsm: 'dashSmallGap', brdrdashd: 'dotDash',
  brdrdashdd: 'dotDotDash', brdrtriple: 'triple', brdrhair: 'single', brdrwavy: 'wave', brdrnone: 'none', brdrnil: 'nil', brdrtnthsg: 'thinThickSmallGap',
  brdrthtnsg: 'thickThinSmallGap', brdrsh: 'single', brdrinset: 'inset', brdroutset: 'outset',
};
const HIGHLIGHT = [
  null, 'black', 'blue', 'cyan', 'green', 'magenta', 'red', 'yellow', 'white', 'darkBlue', 'darkCyan', 'darkGreen', 'darkMagenta',
  'darkRed', 'darkYellow', 'darkGray', 'lightGray',
];
const SHAPES = {
  1: 'rect', 2: 'roundRect', 3: 'ellipse', 4: 'diamond', 5: 'triangle', 6: 'rtTriangle', 7: 'parallelogram', 8: 'trapezoid', 9: 'hexagon',
  10: 'octagon', 11: 'plus', 12: 'star5', 13: 'rightArrow', 15: 'homePlate', 16: 'cube', 20: 'line', 22: 'can', 23: 'donut', 32: 'straightConnector1',
  34: 'bentConnector3', 38: 'curvedConnector3', 55: 'chevron', 56: 'pentagon', 61: 'wedgeRectCallout', 62: 'wedgeRoundRectCallout', 63: 'wedgeEllipseCallout',
  65: 'foldedCorner', 66: 'leftArrow', 67: 'downArrow', 68: 'upArrow', 69: 'leftRightArrow', 70: 'upDownArrow', 75: 'rect', 85: 'leftBracket', 86: 'rightBracket',
  87: 'leftBrace', 88: 'rightBrace', 109: 'flowChartProcess', 110: 'flowChartDecision', 114: 'flowChartDocument', 116: 'flowChartTerminator', 202: 'rect',
};

const esc = (s) =>
  String(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const EMU = 635; // twip → EMU
const on = (v) => v !== 0;

const newChar = () => ({ fs: 24, fonts: {} });
const newPara = () => ({ align: 'left', tabs: [] });
const newRow = () => ({ cells: [], cell: {}, left: 0, gap: 108, borders: {} });

class Converter {
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0;
    this.encoding = 'windows-1252';
    this.fonts = new Map();
    this.colors = [];
    this.deff = 0;
    // 여백이 안 적힌 파일은 한국어 워드의 기본 여백(위 3cm, 나머지 2.54cm)으로 보인다
    this.doc = { w: 12240, h: 15840, l: 1440, r: 1440, t: 1701, b: 1440, gutter: 0, header: 720, footer: 720 };
    this.media = [];
    this.rels = [];
    this.notes = [];
    this.parts = [];
    this.decoders = new Map();
    this.ids = 1;
    this.deftab = 720;
    this.styles = new Set([0]);
  }

  decoder(label) {
    if (!this.decoders.has(label)) this.decoders.set(label, new TextDecoder(label));
    return this.decoders.get(label);
  }

  /* ── 읽기 ── */

  async convert() {
    this.state = { char: newChar(), para: newPara(), uc: 1, dest: 'body', cls: null };
    this.stack = [];
    this.flowStack = [];
    this.flow = this.newFlow();
    this.section = { ...this.doc, refs: {} };
    this.skipChars = 0;
    this.pending = [];
    this.parse();
    this.endPara(true);
    const body = this.closeFlow(this.flow);
    return this.pack(body);
  }

  newFlow() {
    return { levels: [{ blocks: [] }], runs: [], row: newRow(), nestRow: null };
  }

  parse() {
    const b = this.bytes;
    const n = b.length;
    while (this.pos < n) {
      const c = b[this.pos++];
      if (c === 0x7b) this.open();
      else if (c === 0x7d) {
        if (!this.stack.length) break;
        this.close();
        if (!this.stack.length) break; // 문서가 끝났다. 뒤에 붙은 것은 워드도 읽지 않는다
      } else if (c === 0x5c) this.control();
      else if (c === 0x0d || c === 0x0a || c === 0) continue;
      else this.byte(c);
    }
    this.flushBytes();
    while (this.stack.length) this.close();
  }

  open() {
    this.flushBytes();
    this.skipChars = 0;
    this.stack.push(this.state);
    const s = this.state;
    this.state = { ...s, char: { ...s.char, fonts: { ...s.char.fonts } }, para: s.para, star: false, onClose: null, own: true };
  }

  close() {
    this.flushBytes();
    this.skipChars = 0;
    const done = this.state;
    const parent = this.stack.pop();
    done.onClose?.();
    // 문단 서식은 그룹을 벗어나면 되돌아간다
    this.state = parent;
  }

  control() {
    const b = this.bytes;
    const c = b[this.pos];
    const letter = (x) => (x >= 0x61 && x <= 0x7a) || (x >= 0x41 && x <= 0x5a);
    if (!letter(c)) {
      this.pos++;
      if (c === 0x27) {
        const hex = parseInt(String.fromCharCode(b[this.pos], b[this.pos + 1]), 16);
        this.pos += 2;
        if (!Number.isNaN(hex)) this.byte(hex);
        return;
      }
      this.flushBytes();
      if (c === 0x2a) this.state.star = true;
      else if (c === 0x7e) this.text(' ');
      else if (c === 0x5f) this.text('‑');
      else if (c === 0x2d) this.text('­');
      else if (c === 0x5c || c === 0x7b || c === 0x7d) this.byte(c);
      else if (c === 0x0d || c === 0x0a) this.word('par', null);
      return;
    }
    let start = this.pos;
    while (letter(b[this.pos])) this.pos++;
    const word = String.fromCharCode(...b.subarray(start, Math.min(this.pos, start + 40)));
    start = this.pos;
    if (b[this.pos] === 0x2d) this.pos++;
    while (b[this.pos] >= 0x30 && b[this.pos] <= 0x39) this.pos++;
    const num = this.pos > start ? parseInt(String.fromCharCode(...b.subarray(start, Math.min(this.pos, start + 12))), 10) : null;
    if (b[this.pos] === 0x20) this.pos++;
    if (word === 'bin') {
      const data = b.subarray(this.pos, this.pos + Math.max(0, num || 0));
      this.pos += data.length;
      if (this.state.dest === 'pict') this.state.pict.bin = data;
      return;
    }
    if (word === 'u') {
      this.flushBytes();
      this.text(String.fromCharCode(num < 0 ? num + 65536 : num));
      this.skipChars = this.state.uc;
      return;
    }
    this.flushBytes();
    this.skipChars = 0;
    this.word(word, Number.isNaN(num) ? null : num);
  }

  byte(c) {
    if (this.skipChars > 0) {
      this.skipChars--;
      return;
    }
    if (this.state.dest === 'pict') {
      this.state.pict.hex.push(c);
      return;
    }
    if (this.state.dest !== 'skip') this.pending.push(c);
  }

  flushBytes() {
    if (!this.pending.length) return;
    const bytes = Uint8Array.from(this.pending);
    this.pending = [];
    this.text(this.decode(bytes));
  }

  decode(bytes) {
    const s = this.state;
    const font = s.dest === 'fonttbl' ? s.font : this.fonts.get(this.currentFont());
    const charset = font?.charset;
    if (charset === 2 && s.dest === 'body') return Array.from(bytes, (c) => String.fromCharCode(c <= 0x20 ? c : 0xf000 + c)).join('');
    if (bytes.every((c) => c < 0x80)) return String.fromCharCode(...bytes.slice(0, 60000)) + (bytes.length > 60000 ? this.decode(bytes.slice(60000)) : '');
    const label = CHARSET[charset];
    if (label) return this.decoder(label).decode(bytes);
    // 영문 글꼴로 표시돼 있어도 실제로는 문서 기본 언어(한글 등)로 적힌 파일이 많다.
    if (MULTIBYTE.has(this.encoding) || this.encoding === 'utf-8') {
      const text = this.decoder(this.encoding).decode(bytes);
      if (!text.includes('�')) return text;
    }
    return this.decoder(charset === 0 || MULTIBYTE.has(this.encoding) ? 'windows-1252' : this.encoding).decode(bytes);
  }

  currentFont() {
    const { char, cls } = this.state;
    return char.fonts[cls] ?? char.f ?? this.deff;
  }

  /* ── 명령어 ── */

  word(w, n) {
    const s = this.state;
    if (s.dest === 'skip') return;
    if (SKIP.has(w)) {
      s.dest = 'skip';
      return;
    }
    if (this.destination(w, n)) return;
    if (s.star && s.own) {
      // 모르는 "\*" 그룹은 통째로 무시하는 것이 규칙이다
      s.star = false;
      if (!['shppict', 'nesttableprops', 'shpinst', 'shpgrp'].includes(w)) {
        s.dest = 'skip';
        return;
      }
    }
    if (s.dest === 'fonttbl') return this.fontWord(w, n);
    if (s.dest === 'colortbl') {
      if (w === 'red' || w === 'green' || w === 'blue') (this.color ??= {})[w] = n ?? 0;
      return;
    }
    if (s.dest === 'pict') return this.pictWord(w, n);
    if (s.old && this.oldShapeWord(w, n)) return;
    if (s.shape && this.shapeWord(w, n)) return;
    if (this.docWord(w, n) || this.charWord(w, n) || this.paraWord(w, n) || this.rowWord(w, n)) return;
    if (SYMBOLS[w]) this.text(SYMBOLS[w]);
  }

  destination(w, n) {
    const s = this.state;
    switch (w) {
      case 'fonttbl':
        s.dest = 'fonttbl';
        s.font = null;
        return true;
      case 'falt':
        s.dest = 'skip';
        return true;
      case 'colortbl':
        s.dest = 'colortbl';
        this.color = null;
        return true;
      case 'pict':
        s.dest = 'pict';
        s.star = false;
        s.pict = { hex: [], sx: 100, sy: 100 };
        s.onClose = () => this.endPict(s.pict, s.shapeValue);
        return true;
      case 'fldinst': {
        s.dest = 'instr';
        s.star = false;
        s.instr = { text: '' };
        s.onClose = () => {
          const char = s.instr.char ?? this.snapshot();
          this.flow.runs.push({ raw: '<w:fldChar w:fldCharType="begin"/>', char }, { raw: `<w:instrText xml:space="preserve">${esc(s.instr.text)}</w:instrText>`, char }, { raw: '<w:fldChar w:fldCharType="separate"/>', char });
          if (s.fieldOwner) s.fieldOwner.started = true;
        };
        return true;
      }
      case 'field': {
        const owner = { started: false };
        s.fieldOwner = owner;
        s.onClose = () => owner.started && this.flow.runs.push({ raw: '<w:fldChar w:fldCharType="end"/>' });
        return true;
      }
      case 'fldrslt':
        return true;
      case 'header': case 'headerr': case 'headerl': case 'headerf':
      case 'footer': case 'footerr': case 'footerl': case 'footerf':
        this.subFlow((blocks) => {
          const kind = w.startsWith('header') ? 'header' : 'footer';
          const type = w.endsWith('f') ? 'first' : w.endsWith('l') ? 'even' : 'default';
          this.section.refs = { ...this.section.refs, [`${kind}:${type}`]: this.addPart(kind, blocks) };
        });
        return true;
      case 'footnote': {
        const id = this.notes.length + 1;
        this.notes.push('');
        this.flow.runs.push({ raw: `<w:footnoteReference w:id="${id}"/>`, sup: true });
        this.subFlow((blocks) => (this.notes[id - 1] = blocks));
        return true;
      }
      case 'bkmkstart':
        s.dest = 'bookmark';
        s.star = false;
        s.name = { text: '' };
        s.onClose = () => {
          const id = this.ids++;
          this.flow.runs.push({ bare: `<w:bookmarkStart w:id="${id}" w:name="${esc(s.name.text.trim())}"/><w:bookmarkEnd w:id="${id}"/>` });
        };
        return true;
      case 'shp': {
        const shape = { props: {}, group: s.shape?.isGroup ? s.shape : null };
        s.shape = shape;
        s.star = false;
        s.onClose = () => this.endShape(shape);
        return true;
      }
      case 'do': {
        // 워드 6/95 의 도형. 묶음은 바깥 자리를 더해 가며 하나씩 그린다
        s.old = { shape: null, at: { l: 0, t: 0 }, groups: [], hRel: 'column', vRel: 'paragraph' };
        const old = s.old;
        s.star = false;
        s.onClose = () => this.endOldShape(old);
        return true;
      }
      case 'dptxbxtext': {
        const shape = s.old?.shape;
        if (!shape) return false;
        this.subFlow((blocks) => (shape.text = blocks));
        this.state.old = null;
        return true;
      }
      case 'shpgrp': {
        const shape = { props: {}, isGroup: true, group: s.shape?.isGroup ? s.shape : null };
        s.shape = shape;
        s.star = false;
        return true;
      }
      case 'shptxt':
        if (!s.shape) return false;
        {
          const shape = s.shape;
          this.subFlow((blocks) => (shape.text = blocks));
          this.state.shape = null;
        }
        return true;
      case 'sn':
        if (!s.shape) return false;
        s.dest = 'sn';
        s.shape.name = '';
        return true;
      case 'sv':
        if (!s.shape) return false;
        s.dest = 'sv';
        s.shapeValue = s.shape;
        s.shape.value = '';
        s.onClose = () => (s.shape.props[s.shape.name.trim()] = s.shape.value.trim());
        return true;
      case 'nesttableprops':
        s.star = false;
        this.flow.nestRow ??= newRow();
        s.nestProps = true;
        return true;
      case 'object':
      case 'result':
        s.star = false;
        return true;
      case 'listtext':
      case 'pntext':
        s.star = false;
        return true;
      case 'uc':
        s.uc = n ?? 1;
        return true;
      default:
        return false;
    }
  }

  // 머리말·각주·글상자처럼 본문과 따로 흐르는 내용
  subFlow(done) {
    const s = this.state;
    this.flowStack.push(this.flow);
    this.flow = this.newFlow();
    s.para = newPara();
    s.char = newChar();
    s.dest = 'body';
    s.onClose = () => {
      this.endPara(true);
      const blocks = this.closeFlow(this.flow);
      this.flow = this.flowStack.pop();
      done(blocks);
    };
  }

  fontWord(w, n) {
    const s = this.state;
    if (w === 'f') {
      s.font = { name: '' };
      this.fonts.set(n ?? 0, s.font);
    } else if (w === 'fcharset' && s.font) s.font.charset = n;
  }

  docWord(w, n) {
    const d = this.doc;
    const sec = this.section;
    switch (w) {
      case 'ansicpg':
        this.encoding = CODEPAGE[n] ?? (n >= 1250 && n <= 1258 ? `windows-${n}` : 'windows-1252');
        return true;
      case 'deff': this.deff = n ?? 0; return true;
      case 'stshfdbch': this.deffEa = n; return true;
      case 'deftab': this.deftab = n || 720; return true;
      case 'paperw': d.w = sec.w = n; return true;
      case 'paperh': d.h = sec.h = n; return true;
      // 호환 설정: 이 표시가 없으면 워드는 옛 방식으로 배치한다
      case 'htmautsp': this.htmlSpacing = true; return true;
      case 'nouicompat': this.mode = 12; return true;
      case 'jexpand': this.looseSpacing = true; return true;
      case 'dntblnsbdb': this.plainSpaces = true; return true;
      case 'margl': d.l = sec.l = n; return true;
      case 'margr': d.r = sec.r = n; return true;
      case 'margt': d.t = sec.t = n; return true;
      case 'margb': d.b = sec.b = n; return true;
      case 'gutter': d.gutter = sec.gutter = n; return true;
      case 'landscape': d.landscape = sec.landscape = true; return true;
      case 'facingp': this.evenOdd = true; return true;
      case 'sectd': this.section = { ...this.doc, refs: this.section.refs }; return true;
      case 'pgwsxn': sec.w = n; return true;
      case 'pghsxn': sec.h = n; return true;
      case 'marglsxn': sec.l = n; return true;
      case 'margrsxn': sec.r = n; return true;
      case 'margtsxn': sec.t = n; return true;
      case 'margbsxn': sec.b = n; return true;
      case 'guttersxn': sec.gutter = n; return true;
      case 'headery': sec.header = n; return true;
      case 'footery': sec.footer = n; return true;
      case 'lndscpsxn': sec.landscape = true; return true;
      case 'cols': sec.cols = n; return true;
      case 'colsx': sec.colGap = n; return true;
      case 'linebetcol': sec.colLine = true; return true;
      case 'titlepg': sec.titlePg = true; return true;
      case 'sbknone': sec.type = 'continuous'; return true;
      case 'sbkpage': sec.type = 'nextPage'; return true;
      case 'sbkeven': sec.type = 'evenPage'; return true;
      case 'sbkodd': sec.type = 'oddPage'; return true;
      case 'pgnstarts': sec.pageStart = n; return true;
      case 'pgnrestart': sec.restart = true; return true;
      case 'sectlinegrid': sec.grid = n; return true;
      case 'sectspecifyl': sec.gridType = 'lines'; return true;
      case 'sect': {
        this.endPara(true);
        const { blocks } = this.flow.levels[0];
        this.collapse(0);
        let last = blocks[blocks.length - 1];
        if (!last || last.t !== 'p' || last.sect) blocks.push((last = { t: 'p', para: newPara(), runs: [], mark: newChar() }));
        last.sect = { ...sec };
        return true;
      }
      default:
        return false;
    }
  }

  charWord(w, n) {
    const s = this.state;
    const c = s.char;
    const runs = this.flow.runs;
    if (UNDERLINE[w]) {
      c.u = on(n) ? UNDERLINE[w] : null;
      return true;
    }
    switch (w) {
      case 'plain':
        s.char = newChar();
        s.cls = null;
        s.complex = false;
        return true;
      case 'fcs': s.complex = n === 1; return true;
      case 'loch': case 'hich': case 'dbch': s.cls = w; return true;
      case 'af':
        if (!s.complex && s.cls) c.fonts[s.cls] = n;
        return true;
      case 'f':
        if (s.cls) c.fonts[s.cls] = n;
        else c.fonts = {};
        c.f = n;
        return true;
      case 'fs': c.fs = n || 24; return true;
      case 'b': c.b = on(n); return true;
      case 'i': c.i = on(n); return true;
      case 'ulnone': c.u = null; return true;
      case 'ulc': c.uc = n; return true;
      case 'strike': c.strike = on(n); return true;
      case 'striked': c.dstrike = on(n); return true;
      case 'super': c.va = 'superscript'; return true;
      case 'sub': c.va = 'subscript'; return true;
      case 'nosupersub': c.va = null; return true;
      case 'up': c.pos = n ?? 6; return true;
      case 'dn': c.pos = -(n ?? 6); return true;
      case 'caps': c.caps = on(n); return true;
      case 'scaps': c.scaps = on(n); return true;
      case 'shad': c.shad = on(n); return true;
      case 'outl': c.outl = on(n); return true;
      case 'embo': c.embo = on(n); return true;
      case 'impr': c.impr = on(n); return true;
      case 'v': case 'deleted': c.v = on(n); return true; // 변경 내용 추적에서 지운 글은 감춘다
      case 'cf': c.cf = n; return true;
      case 'cb': case 'chcbpat': c.cb = n; return true;
      case 'highlight': c.hl = n; return true;
      case 'expndtw': c.sp = n; return true;
      case 'charscalex': c.scale = n; return true;
      case 'kerning': c.kern = n; return true;
      case 'par': this.endPara(); return true;
      case 'line': runs.push({ raw: '<w:br/>', char: this.snapshot() }); return true;
      case 'page': runs.push({ raw: '<w:br w:type="page"/>', char: this.snapshot() }); return true;
      case 'column': runs.push({ raw: '<w:br w:type="column"/>', char: this.snapshot() }); return true;
      case 'tab': this.textRun(null, '<w:tab/>'); return true;
      case 'chpgn':
        runs.push({ raw: '<w:fldChar w:fldCharType="begin"/>', char: this.snapshot() }, { raw: '<w:instrText xml:space="preserve"> PAGE </w:instrText>' }, { raw: '<w:fldChar w:fldCharType="separate"/>' }, { text: '1', char: this.snapshot() }, { raw: '<w:fldChar w:fldCharType="end"/>' });
        return true;
      case 'chftn':
        // 각주 안에서는 번호를 다시 찍고, 본문에서는 footnoteReference 가 대신한다
        if (this.flowStack.length) runs.push({ raw: '<w:footnoteRef/>', sup: true, char: this.snapshot() });
        return true;
      default:
        return false;
    }
  }

  paraWord(w, n) {
    const s = this.state;
    const edit = (patch) => {
      s.para = { ...s.para, ...patch };
      return true;
    };
    const p = s.para;
    switch (w) {
      case 'pard':
        s.border = null;
        s.para = newPara();
        return true;
      case 's': this.styles.add(n ?? 0); return edit({ style: n ?? 0 });
      case 'phmrg': return edit({ frame: { ...p.frame, hAnchor: 'margin' } });
      case 'phpg': return edit({ frame: { ...p.frame, hAnchor: 'page' } });
      case 'phcol': return edit({ frame: { ...p.frame, hAnchor: 'text' } });
      case 'pvmrg': return edit({ frame: { ...p.frame, vAnchor: 'margin' } });
      case 'pvpg': return edit({ frame: { ...p.frame, vAnchor: 'page' } });
      case 'pvpara': return edit({ frame: { ...p.frame, vAnchor: 'text' } });
      case 'posx': case 'posnegx': return edit({ frame: { ...p.frame, x: n } });
      case 'posy': case 'posnegy': return edit({ frame: { ...p.frame, y: n } });
      case 'posxl': case 'posxc': case 'posxr': return edit({ frame: { ...p.frame, xAlign: { l: 'left', c: 'center', r: 'right' }[w[4]] } });
      case 'posyt': case 'posyc': case 'posyb': return edit({ frame: { ...p.frame, yAlign: { t: 'top', c: 'center', b: 'bottom' }[w[4]] } });
      case 'absw': return edit({ frame: { ...p.frame, w: n } });
      case 'absh': return edit({ frame: { ...p.frame, h: n } });
      case 'intbl': return edit({ intbl: true });
      case 'itap': return edit({ itap: n ?? 0 });
      case 'ql': return edit({ align: 'left' });
      case 'qr': return edit({ align: 'right' });
      case 'qc': return edit({ align: 'center' });
      case 'qj': return edit({ align: 'both' });
      case 'qd': return edit({ align: 'distribute' });
      case 'li': case 'lin': return edit({ li: n });
      case 'ri': case 'rin': return edit({ ri: n });
      case 'fi': return edit({ fi: n });
      case 'sb': return edit({ sb: n });
      case 'sa': return edit({ sa: n });
      case 'sl': return edit({ sl: n });
      case 'slmult': return edit({ slmult: n });
      case 'pagebb': return edit({ pagebb: on(n) });
      case 'keep': return edit({ keep: on(n) });
      case 'keepn': return edit({ keepn: on(n) });
      case 'contextualspace': return edit({ ctx: true });
      case 'nowidctlpar': return edit({ widow: false });
      case 'nosnaplinegrid': return edit({ snap: false });
      case 'aspalpha': return edit({ asa: true });
      case 'aspnum': return edit({ asn: true });
      case 'nowwrap': return edit({ nowwrap: true });
      case 'cbpat': return edit({ shade: n });
      case 'rtlpar': return edit({ bidi: true });
      case 'outlinelevel': return edit({ outline: n });
      case 'tqc': case 'tqr': case 'tqdec': s.tabKind = { tqc: 'center', tqr: 'right', tqdec: 'decimal' }[w]; return true;
      case 'tldot': case 'tlhyph': case 'tlul': case 'tlth': s.tabLead = { tldot: 'dot', tlhyph: 'hyphen', tlul: 'underscore', tlth: 'heavy' }[w]; return true;
      case 'tx': case 'tb':
        edit({ tabs: [...p.tabs, { pos: n, kind: w === 'tb' ? 'bar' : s.tabKind ?? 'left', lead: s.tabLead }] });
        s.tabKind = s.tabLead = null;
        return true;
      case 'brdrt': case 'brdrb': case 'brdrl': case 'brdrr': case 'brdrbtw': {
        s.border = {};
        const side = { brdrt: 'top', brdrb: 'bottom', brdrl: 'left', brdrr: 'right', brdrbtw: 'between' }[w];
        return edit({ borders: { ...p.borders, [side]: s.border } });
      }
      case 'box': {
        s.border = {};
        return edit({ borders: { top: s.border, bottom: s.border, left: s.border, right: s.border } });
      }
      default:
        return false;
    }
  }

  rowWord(w, n) {
    const s = this.state;
    const flow = this.flow;
    const row = s.nestProps ? flow.nestRow : flow.row;
    if (BORDER[w]) {
      if (s.border) s.border.val = BORDER[w];
      return true;
    }
    const side = w.match(/^(clbrdr|trbrdr)([tlbrhv])$/);
    if (side) {
      s.border = {};
      const key = { t: 'top', l: 'left', b: 'bottom', r: 'right', h: 'insideH', v: 'insideV' }[side[2]];
      if (side[1] === 'clbrdr') (row.cell.borders ??= {})[key] = s.border;
      else row.borders[key] = s.border;
      return true;
    }
    switch (w) {
      case 'brdrw': if (s.border) s.border.w = n; return true;
      case 'brdrcf': if (s.border) s.border.cf = n; return true;
      case 'brsp': if (s.border) s.border.space = n; return true;
      case 'trowd':
        if (s.nestProps) flow.nestRow = newRow();
        else flow.row = newRow();
        return true;
      case 'trgaph': row.gap = n; return true;
      case 'trleft': row.left = n; return true;
      case 'trrh': row.height = n; return true;
      case 'trhdr': row.header = true; return true;
      case 'trkeep': row.keep = true; return true;
      case 'trqc': row.align = 'center'; return true;
      case 'trqr': row.align = 'right'; return true;
      case 'trpaddl': row.padL = n; return true;
      case 'trpaddr': row.padR = n; return true;
      case 'trpaddt': row.padT = n; return true;
      case 'trpaddb': row.padB = n; return true;
      case 'clmgf': row.cell.hFirst = true; return true;
      case 'clmrg': row.cell.hMerged = true; return true;
      case 'clvmgf': row.cell.vFirst = true; return true;
      case 'clvmrg': row.cell.vMerged = true; return true;
      case 'clvertalc': row.cell.v = 'center'; return true;
      case 'clvertalb': row.cell.v = 'bottom'; return true;
      case 'clcbpat': row.cell.fill = n; return true;
      case 'cltxtbrl': row.cell.dir = 'tbRl'; return true;
      case 'cltxbtlr': row.cell.dir = 'btLr'; return true;
      case 'cellx':
        row.cells.push({ ...row.cell, x: n });
        row.cell = {};
        return true;
      case 'cell': this.endCell(1); return true;
      case 'nestcell': this.endCell(Math.max(2, s.para.itap ?? 2)); return true;
      case 'row': this.endRow(1, flow.row); return true;
      case 'nestrow':
        this.endRow(Math.max(2, s.para.itap ?? 2), flow.nestRow ?? newRow());
        flow.nestRow = null;
        return true;
      default:
        return false;
    }
  }

  /* ── 내용 쌓기 ── */

  snapshot() {
    const c = this.state.char;
    return { ...c, fonts: { ...c.fonts } };
  }

  text(t) {
    const s = this.state;
    switch (s.dest) {
      case 'skip':
      case 'pict':
        return;
      case 'fonttbl':
        if (s.font) s.font.name = (s.font.name + t).replace(/;.*$/, '');
        return;
      case 'colortbl':
        for (const ch of t) {
          if (ch !== ';') continue;
          const c = this.color;
          this.colors.push(c ? [c.red ?? 0, c.green ?? 0, c.blue ?? 0].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('') : null);
          this.color = null;
        }
        return;
      case 'instr':
        s.instr.text += t;
        if (t.trim()) s.instr.char ??= this.snapshot();
        return;
      case 'bookmark': s.name.text += t; return;
      case 'sn': s.shape.name += t; return;
      case 'sv': s.shape.value += t; return;
      default:
        if (s.shape) return; // 도형 정의 안의 자투리 글자
        this.textRun(t);
    }
  }

  textRun(text, raw) {
    const s = this.state;
    if (s.char.v) return;
    const char = this.snapshot();
    char.eff = this.currentFont();
    this.flow.runs.push(raw ? { raw, char } : { text, char });
  }

  level(n) {
    const { levels } = this.flow;
    while (levels.length <= n) levels.push({ blocks: [], cells: [], rows: [] });
    return levels[n];
  }

  // n 단계보다 깊은 표를 닫아 n 단계 내용에 넣는다
  collapse(n) {
    const { levels } = this.flow;
    while (levels.length - 1 > n) {
      const lv = levels.pop();
      const parent = levels[levels.length - 1];
      if (lv.blocks.length) {
        // 마지막 칸이 \cell 없이 끝난 파일
        if (lv.rows.length || lv.cells.length) lv.cells.push(lv.blocks);
        else parent.blocks.push(...lv.blocks);
      }
      if (lv.cells.length) lv.rows.push({ def: this.flow.row, cells: lv.cells });
      if (lv.rows.length) parent.blocks.push({ t: 'tbl', rows: lv.rows });
    }
  }

  paraLevel() {
    const p = this.state.para;
    return p.itap > 1 ? p.itap : p.intbl ? 1 : 0;
  }

  endPara(onlyIfContent = false) {
    const { runs } = this.flow;
    if (onlyIfContent && !runs.length) return;
    const n = this.paraLevel();
    this.collapse(n);
    this.level(n).blocks.push({ t: 'p', para: this.state.para, runs, mark: this.snapshot() });
    this.flow.runs = [];
  }

  endCell(n) {
    this.collapse(n);
    const lv = this.level(n);
    if (this.flow.runs.length || !lv.blocks.length || lv.blocks[lv.blocks.length - 1].t === 'tbl') {
      lv.blocks.push({ t: 'p', para: this.state.para, runs: this.flow.runs, mark: this.snapshot() });
      this.flow.runs = [];
    }
    lv.cells.push(lv.blocks);
    lv.blocks = [];
  }

  endRow(n, def) {
    this.collapse(n);
    const lv = this.level(n);
    if (lv.cells.length) lv.rows.push({ def: { ...def, cells: def.cells.slice() }, cells: lv.cells });
    lv.cells = [];
    lv.blocks = [];
  }

  closeFlow(flow) {
    const keep = this.flow;
    this.flow = flow;
    this.collapse(0);
    this.flow = keep;
    return flow.levels[0].blocks;
  }

  /* ── 그림과 도형 ── */

  pictWord(w, n) {
    const p = this.state.pict;
    if (w === 'pngblip') p.ext = 'png';
    else if (w === 'jpegblip') p.ext = 'jpeg';
    else if (w === 'emfblip') p.ext = 'emf';
    else if (w === 'wmetafile') p.ext = 'wmf';
    else if (w === 'picw') p.w = n;
    else if (w === 'pich') p.h = n;
    else if (w === 'picwgoal') p.gw = n;
    else if (w === 'pichgoal') p.gh = n;
    else if (w === 'picscalex') p.sx = n || 100;
    else if (w === 'picscaley') p.sy = n || 100;
    else if (/^piccrop[lrtb]$/.test(w)) (p.crop ??= {})[w.slice(-1)] = n;
  }

  endPict(p, shape) {
    if (!p.ext) return;
    let data = p.bin;
    if (!data) {
      const digits = p.hex.map((c) => (c >= 0x30 && c <= 0x39 ? c - 0x30 : (c | 0x20) >= 0x61 && (c | 0x20) <= 0x66 ? (c | 0x20) - 0x57 : -1)).filter((v) => v >= 0);
      data = new Uint8Array(digits.length >> 1);
      for (let i = 0; i < data.length; i++) data[i] = (digits[i * 2] << 4) | digits[i * 2 + 1];
    }
    if (data.length < 8) return;
    if (p.ext === 'wmf' && !(data[0] === 0xd7 && data[1] === 0xcd)) data = placeable(data, p);
    const w = ((p.gw || (p.w ?? 100) * 15) * p.sx) / 100;
    const h = ((p.gh || (p.h ?? 100) * 15) * p.sy) / 100;
    const id = this.addMedia(data, p.ext);
    let crop = '';
    let cw = w;
    let ch = h;
    if (p.crop && p.gw && p.gh) {
      const c = { l: 0, r: 0, t: 0, b: 0, ...p.crop };
      const pc = (v, total) => Math.round((v / total) * 100000);
      crop = `<a:srcRect l="${pc(c.l, p.gw)}" r="${pc(c.r, p.gw)}" t="${pc(c.t, p.gh)}" b="${pc(c.b, p.gh)}"/>`;
      cw = w - ((c.l + c.r) * p.sx) / 100;
      ch = h - ((c.t + c.b) * p.sy) / 100;
    }
    if (shape) {
      shape.picture = { id, crop };
      return;
    }
    const cx = Math.max(1, Math.round(cw * EMU));
    const cy = Math.max(1, Math.round(ch * EMU));
    this.flow.runs.push({
      char: this.snapshot(),
      raw:
        `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${this.ids++}" name="picture"/>` +
        `<a:graphic><a:graphicData uri="${NS.pic}">${picXml(id, crop, cx, cy)}</a:graphicData></a:graphic></wp:inline></w:drawing>`,
    });
  }

  shapeWord(w, n) {
    const sh = this.state.shape;
    if (w === 'shpinst') return true;
    if (w === 'shpleft') sh.l = n;
    else if (w === 'shptop') sh.t = n;
    else if (w === 'shpright') sh.r = n;
    else if (w === 'shpbottom') sh.b = n;
    else if (w === 'shpz') sh.z = n;
    else if (w === 'shpbxpage') sh.hRel = 'page';
    else if (w === 'shpbxmargin') sh.hRel = 'margin';
    else if (w === 'shpbxcolumn') sh.hRel = 'column';
    else if (w === 'shpbypage') sh.vRel = 'page';
    else if (w === 'shpbymargin') sh.vRel = 'margin';
    else if (w === 'shpbypara') sh.vRel = 'paragraph';
    else if (w === 'shpwr') sh.wrap = n;
    else if (w === 'shpfblwtxt') sh.behind = n === 1;
    else return /^shp/.test(w);
    return true;
  }

  oldShapeWord(w, n) {
    const old = this.state.old;
    const type = { dprect: 1, dpellipse: 3, dpline: 20, dptxbx: 202, dppolyline: 0, dparc: 0, dpcallout: 0 }[w];
    if (w === 'dobxpage' || w === 'dobxmargin' || w === 'dobxcolumn') old.hRel = w.slice(4);
    else if (w === 'dobypage' || w === 'dobymargin') old.vRel = w.slice(4);
    else if (w === 'dobypara') old.vRel = 'paragraph';
    else if (w === 'dodhgt') old.z = n;
    else if (w === 'dpgroup') {
      this.endOldShape(old);
      old.groups.push(null);
    } else if (w === 'dpendgroup') {
      this.endOldShape(old);
      old.groups.pop();
    } else if (type !== undefined) {
      // 글상자는 안에 네모를 또 적기도 한다
      if (old.shape?.type === 202 && type === 1 && old.shape.w === undefined) return true;
      this.endOldShape(old);
      old.shape = { type, props: {} };
    } else if (w === 'dpx' || w === 'dpy') {
      const k = w === 'dpx' ? 'l' : 't';
      const group = old.groups.length - 1;
      if (old.shape) old.shape[k] = n;
      else if (group >= 0) (old.groups[group] ??= { l: 0, t: 0 })[k] = n;
    } else if (!old.shape) return /^(?:do|dp)/.test(w);
    else if (w === 'dpxsize') old.shape.w = n;
    else if (w === 'dpysize') old.shape.h = n;
    else if (w === 'dproundr') old.shape.type = 2;
    else if (w === 'dpfillpat') old.shape.props.fFilled = n ? '1' : '0';
    else if (w === 'dplinehollow') old.shape.props.fLine = '0';
    else if (w === 'dplinew') old.shape.props.lineWidth = n * EMU;
    else if (/^dp(?:line|fillbg)c[rgb]$/.test(w)) {
      const k = w.startsWith('dpline') ? 'lineColor' : 'fillColor';
      old.shape.props[k] = (old.shape.props[k] ?? 0) | ((n & 255) << { r: 0, g: 8, b: 16 }[w.at(-1)]);
    } else return /^(?:do|dp)/.test(w);
    return true;
  }

  endOldShape(old) {
    const sh = old.shape;
    old.shape = null;
    if (!sh || (!sh.type && !sh.text)) return;
    const l = old.groups.reduce((sum, g) => sum + (g?.l ?? 0), sh.l ?? 0);
    const t = old.groups.reduce((sum, g) => sum + (g?.t ?? 0), sh.t ?? 0);
    this.endShape({ props: { ...sh.props, shapeType: sh.type || 1 }, text: sh.text, l, t, r: l + (sh.w ?? NaN), b: t + (sh.h ?? NaN), hRel: old.hRel, vRel: old.vRel });
  }

  // 묶인 도형은 묶음 안의 좌표로 적혀 있으므로 바깥 좌표로 바꾼다
  bounds(sh) {
    const g = sh.group;
    const num = (o, k) => Number(o.props[k] ?? NaN);
    if (!g) return { l: sh.l, t: sh.t, r: sh.r, b: sh.b, root: sh };
    const outer = this.bounds(g);
    const gl = num(g, 'groupLeft');
    const gt = num(g, 'groupTop');
    const gw = num(g, 'groupRight') - gl;
    const gh = num(g, 'groupBottom') - gt;
    const fx = (v) => outer.l + ((v - gl) / gw) * (outer.r - outer.l);
    const fy = (v) => outer.t + ((v - gt) / gh) * (outer.b - outer.t);
    return { l: fx(num(sh, 'relLeft')), t: fy(num(sh, 'relTop')), r: fx(num(sh, 'relRight')), b: fy(num(sh, 'relBottom')), root: outer.root };
  }

  endShape(sh) {
    if (sh.isGroup) return;
    const { l, t, r, b, root } = this.bounds(sh);
    if (![l, t, r, b].every(Number.isFinite)) {
      if (sh.text) this.flow.levels[0].blocks.push(...sh.text); // 자리를 모르면 글이라도 보여 준다
      return;
    }
    const p = sh.props;
    const type = Number(p.shapeType ?? 1);
    const cx = Math.max(0, Math.round((r - l) * EMU));
    const cy = Math.max(0, Math.round((b - t) * EMU));
    const bgr = (v, def) => {
      const n = Number(v);
      if (v === undefined || !Number.isFinite(n) || n >= 0x8000000) return def;
      return [n & 255, (n >> 8) & 255, (n >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join('');
    };
    const isLine = type === 20 || (type >= 32 && type <= 40);
    const filled = !isLine && p.fFilled !== '0' && type !== 75;
    const line = p.fLine === '0' || (type === 75 && p.fLine !== '1') ? '<a:ln><a:noFill/></a:ln>' : `<a:ln w="${Number(p.lineWidth) || 9525}"><a:solidFill><a:srgbClr val="${bgr(p.lineColor, '000000')}"/></a:solidFill>${isLine && p.lineEndArrowhead > 0 ? '<a:tailEnd type="triangle"/>' : ''}</a:ln>`;
    const flip = `${p.fFlipH === '1' ? ' flipH="1"' : ''}${p.fFlipV === '1' ? ' flipV="1"' : ''}${Number(p.rotation) ? ` rot="${Math.round((Number(p.rotation) / 65536) * 60000)}"` : ''}`;
    const inset = (k, def) => Number(p[k] ?? def);
    let graphic;
    if (sh.picture) graphic = `<a:graphicData uri="${NS.pic}">${picXml(sh.picture.id, sh.picture.crop, cx, cy)}</a:graphicData>`;
    else {
      const anchor = { 1: 'ctr', 2: 'b', 4: 'ctr' }[p.anchorText] ?? 't';
      graphic =
        `<a:graphicData uri="${NS.wps}"><wps:wsp>${isLine ? '<wps:cNvCnPr/>' : '<wps:cNvSpPr/>'}<wps:spPr><a:xfrm${flip}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
        `<a:prstGeom prst="${SHAPES[type] ?? 'rect'}"><a:avLst/></a:prstGeom>${filled ? `<a:solidFill><a:srgbClr val="${bgr(p.fillColor, 'ffffff')}"/></a:solidFill>` : '<a:noFill/>'}${line}</wps:spPr>` +
        (sh.text ? `<wps:txbx><w:txbxContent>${this.blocksXml(sh.text)}</w:txbxContent></wps:txbx>` : '') +
        `<wps:bodyPr lIns="${inset('dxTextLeft', 91440)}" tIns="${inset('dyTextTop', 45720)}" rIns="${inset('dxTextRight', 91440)}" bIns="${inset('dyTextBottom', 45720)}" anchor="${anchor}"/></wps:wsp></a:graphicData>`;
    }
    const behind = root.behind || p.fBehindDocument === '1' ? 1 : 0;
    const wrap = { 1: '<wp:wrapTopAndBottom/>', 2: '<wp:wrapSquare wrapText="bothSides"/>', 4: '<wp:wrapSquare wrapText="bothSides"/>', 5: '<wp:wrapSquare wrapText="bothSides"/>' }[root.wrap] ?? '<wp:wrapNone/>';
    this.flow.runs.push({
      char: newChar(),
      raw:
        `<w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="${251658240 + (root.z ?? 0) * 1024 + (this.ids % 1024)}" behindDoc="${behind}" locked="0" layoutInCell="1" allowOverlap="1">` +
        `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="${root.hRel ?? 'column'}"><wp:posOffset>${Math.round(l * EMU)}</wp:posOffset></wp:positionH>` +
        `<wp:positionV relativeFrom="${root.vRel ?? 'paragraph'}"><wp:posOffset>${Math.round(t * EMU)}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/>${wrap}` +
        `<wp:docPr id="${this.ids++}" name="shape"/><a:graphic>${graphic}</a:graphic></wp:anchor></w:drawing>`,
    });
  }

  addMedia(data, ext) {
    const name = `image${this.media.length + 1}.${ext}`;
    this.media.push({ name, data });
    return `rIdImg${this.media.length}`;
  }

  addPart(kind, blocks) {
    const id = this.parts.length + 1;
    this.parts.push({ id: `rIdPart${id}`, name: `${kind}${id}.xml`, kind, xml: this.blocksXml(blocks) });
    return `rIdPart${id}`;
  }

  /* ── XML 만들기 ── */

  colorOf(n) {
    return n ? this.colors[n] : null;
  }

  fontName(n) {
    // 'Tahoma CE', 'Arial (Arabic)' 처럼 지역 표시가 붙은 이름은 같은 글꼴이다
    return this.fonts.get(n)?.name.replace(/^@/, '').trim().replace(/ (?:CE|Cyr|Greek|Tur|Baltic|\((?:Hebrew|Arabic|Vietnamese|Thai)\))$/, '');
  }

  /** 한글·한자에 쓸 글꼴. 영어 글꼴만 적혀 있으면 워드는 맑은 고딕으로 대신한다. */
  asianFont(n) {
    const font = this.fonts.get(n);
    return font && (ASIAN_CHARSET.has(font.charset) || /[^\x00-\u024f]/.test(font.name)) ? this.fontName(n) : '맑은 고딕';
  }

  rPr(c, sup) {
    if (!c) c = newChar();
    const base = c.f ?? this.deff;
    const ascii = this.fontName(c.fonts.loch ?? c.fonts.hich ?? base);
    const ea = this.asianFont(c.fonts.dbch ?? (c.f ?? this.deffEa ?? this.deff));
    let x = '<w:rPr>';
    if (ascii || ea) x += `<w:rFonts${ascii ? ` w:ascii="${esc(ascii)}" w:hAnsi="${esc(ascii)}"` : ''}${ea ? ` w:eastAsia="${esc(ea)}"` : ''}/>`;
    const flag = (k, tag) => (c[k] ? `<w:${tag}/>` : '');
    x += flag('b', 'b') + flag('i', 'i') + flag('caps', 'caps') + flag('scaps', 'smallCaps') + flag('strike', 'strike') + flag('dstrike', 'dstrike');
    x += flag('outl', 'outline') + flag('shad', 'shadow') + flag('embo', 'emboss') + flag('impr', 'imprint');
    if (this.colorOf(c.cf)) x += `<w:color w:val="${this.colorOf(c.cf)}"/>`;
    if (c.sp) x += `<w:spacing w:val="${c.sp}"/>`;
    if (c.scale && c.scale !== 100) x += `<w:w w:val="${c.scale}"/>`;
    if (c.kern) x += `<w:kern w:val="${c.kern}"/>`;
    if (c.pos) x += `<w:position w:val="${c.pos}"/>`;
    x += `<w:sz w:val="${c.fs}"/><w:szCs w:val="${c.fs}"/>`;
    if (HIGHLIGHT[c.hl]) x += `<w:highlight w:val="${HIGHLIGHT[c.hl]}"/>`;
    if (c.u) x += `<w:u w:val="${c.u}"${this.colorOf(c.uc) ? ` w:color="${this.colorOf(c.uc)}"` : ''}/>`;
    if (this.colorOf(c.cb)) x += `<w:shd w:val="clear" w:color="auto" w:fill="${this.colorOf(c.cb)}"/>`;
    const va = sup ? 'superscript' : c.va;
    if (va) x += `<w:vertAlign w:val="${va}"/>`;
    return `${x}</w:rPr>`;
  }

  runsXml(runs) {
    let out = '';
    let key = null;
    let buf = '';
    let pr = '';
    const flush = () => {
      if (buf) out += `<w:r>${pr}<w:t xml:space="preserve">${esc(buf)}</w:t></w:r>`;
      buf = '';
      key = null;
    };
    for (const run of runs) {
      if (run.bare) {
        flush();
        out += run.bare;
      } else if (run.raw) {
        flush();
        out += `<w:r>${this.rPr(run.char, run.sup)}${run.raw}</w:r>`;
      } else {
        const k = JSON.stringify(run.char);
        if (k !== key) {
          flush();
          key = k;
          pr = this.rPr(run.char);
        }
        // 기호 글꼴(Wingdings 등)의 글자는 글꼴과 번호로 적어야 올바른 그림으로 나온다
        if (/[-]/.test(run.text)) {
          flush();
          const font = esc(this.fontName(run.char.eff) || 'Wingdings');
          for (const ch of run.text) {
            const code = ch.charCodeAt(0);
            out += code >= 0xf000 && code <= 0xf0ff ? `<w:r>${pr}<w:sym w:font="${font}" w:char="${code.toString(16).toUpperCase()}"/></w:r>` : `<w:r>${pr}<w:t xml:space="preserve">${esc(ch)}</w:t></w:r>`;
          }
        } else buf += run.text;
      }
    }
    flush();
    return out;
  }

  border(tag, b) {
    if (!b) return '';
    const val = b.val ?? 'single';
    if (val === 'none' || val === 'nil') return `<w:${tag} w:val="nil"/>`;
    const color = this.colorOf(b.cf) ?? 'auto';
    return `<w:${tag} w:val="${val}" w:sz="${Math.max(2, Math.round((b.w ?? 10) * 0.4))}" w:space="${Math.round((b.space ?? 0) / 20)}" w:color="${color}"/>`;
  }

  pPr(p, mark, sect) {
    let x = `<w:pPr><w:pStyle w:val="s${p.style ?? 0}"/>`;
    x += p.keepn ? '<w:keepNext/>' : '<w:keepNext w:val="0"/>'; // 적지 않으면 엔진이 개요 수준이 있는 문단을 모두 묶는다
    if (p.keep) x += '<w:keepLines/>';
    if (p.pagebb) x += '<w:pageBreakBefore/>';
    const f = p.frame;
    if (f && (f.hAnchor || f.vAnchor || f.w)) {
      const size = `${f.w ? ` w:w="${f.w}"` : ''}${f.h ? ` w:h="${Math.abs(f.h)}" w:hRule="${f.h < 0 ? 'exact' : 'atLeast'}"` : ''}`;
      const px = f.xAlign ? ` w:xAlign="${f.xAlign}"` : f.x ? ` w:x="${f.x}"` : '';
      const py = f.yAlign ? ` w:yAlign="${f.yAlign}"` : ` w:y="${f.y || 1}"`;
      x += `<w:framePr${size} w:wrap="around" w:vAnchor="${f.vAnchor ?? 'text'}" w:hAnchor="${f.hAnchor ?? 'text'}"${px}${py}/>`;
    }
    if (p.widow === false) x += '<w:widowControl w:val="0"/>';
    if (p.borders) x += `<w:pBdr>${['top', 'left', 'bottom', 'right', 'between'].map((k) => this.border(k, p.borders[k])).join('')}</w:pBdr>`;
    if (this.colorOf(p.shade)) x += `<w:shd w:val="clear" w:color="auto" w:fill="${this.colorOf(p.shade)}"/>`;
    if (p.tabs.length) x += `<w:tabs>${p.tabs.map((t) => `<w:tab w:val="${t.kind}"${t.lead ? ` w:leader="${t.lead}"` : ''} w:pos="${t.pos}"/>`).join('')}</w:tabs>`;
    if (p.nowwrap) x += '<w:wordWrap w:val="0"/>';
    if (!p.asa) x += '<w:autoSpaceDE w:val="0"/>';
    if (!p.asn) x += '<w:autoSpaceDN w:val="0"/>';
    if (p.bidi) x += '<w:bidi/>';
    if (p.snap === false) x += '<w:snapToGrid w:val="0"/>';
    let line = '';
    if (p.sl) {
      const rule = p.slmult === 1 ? 'auto' : p.sl < 0 ? 'exact' : 'atLeast';
      line = ` w:line="${Math.abs(p.sl)}" w:lineRule="${rule}"`;
    }
    x += `<w:spacing w:before="${Math.max(0, p.sb ?? 0)}" w:after="${Math.max(0, p.sa ?? 0)}"${line}/>`;
    const fi = p.fi ?? 0;
    x += `<w:ind w:left="${p.li ?? 0}" w:right="${p.ri ?? 0}"${fi < 0 ? ` w:hanging="${-fi}"` : fi ? ` w:firstLine="${fi}"` : ''}/>`;
    if (p.ctx) x += '<w:contextualSpacing/>';
    x += `<w:jc w:val="${p.align}"/>`;
    if (p.outline >= 0 && p.outline < 9) x += `<w:outlineLvl w:val="${p.outline}"/>`;
    x += this.rPr(mark);
    if (sect) x += this.sectPr(sect);
    return `${x}</w:pPr>`;
  }

  tableXml({ rows }) {
    // 줄마다 칸 경계가 다를 수 있으므로 모든 경계를 모아 공통 격자를 만든다
    const edges = new Set();
    for (const { def, cells } of rows) {
      edges.add(def.left);
      this.fitCells(def, cells.length);
      for (const c of def.cells) edges.add(c.x);
    }
    const grid = [...edges].sort((a, b) => a - b).filter((x, i, all) => !i || x - all[i - 1] > 15);
    const at = (x) => {
      let best = 0;
      for (let i = 1; i < grid.length; i++) if (Math.abs(grid[i] - x) < Math.abs(grid[best] - x)) best = i;
      return best;
    };
    const first = rows[0].def;
    let x = `<w:tbl><w:tblPr><w:tblW w:w="${grid[grid.length - 1] - grid[0]}" w:type="dxa"/>${first.align ? `<w:jc w:val="${first.align}"/>` : ''}<w:tblInd w:w="${grid[0]}" w:type="dxa"/><w:tblLayout w:type="fixed"/>`;
    x += `<w:tblCellMar><w:top w:w="${first.padT ?? 0}" w:type="dxa"/><w:left w:w="${first.padL ?? first.gap}" w:type="dxa"/><w:bottom w:w="${first.padB ?? 0}" w:type="dxa"/><w:right w:w="${first.padR ?? first.gap}" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
    x += `<w:tblGrid>${grid.slice(1).map((e, i) => `<w:gridCol w:w="${e - grid[i]}"/>`).join('')}</w:tblGrid>`;
    for (const { def, cells } of rows) {
      x += '<w:tr><w:trPr>';
      const before = at(def.left);
      if (before) x += `<w:gridBefore w:val="${before}"/>`;
      if (def.keep) x += '<w:cantSplit/>';
      if (def.height) x += `<w:trHeight w:val="${Math.abs(def.height)}" w:hRule="${def.height < 0 ? 'exact' : 'atLeast'}"/>`;
      if (def.header) x += '<w:tblHeader/>';
      x += '</w:trPr>';
      let from = before;
      for (let i = 0; i < def.cells.length; i++) {
        const d = def.cells[i];
        let end = at(d.x);
        let content = cells[i] ?? [];
        while (def.cells[i + 1]?.hMerged) {
          i++;
          end = at(def.cells[i].x);
          content = [...content, ...(cells[i] ?? []).filter((b) => b.t === 'tbl' || b.runs.length)];
        }
        const span = Math.max(1, end - from);
        x += `<w:tc><w:tcPr><w:tcW w:w="${(grid[end] ?? d.x) - (grid[from] ?? 0)}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}`;
        if (d.vFirst) x += '<w:vMerge w:val="restart"/>';
        else if (d.vMerged) x += '<w:vMerge/>';
        const bd = d.borders ?? {};
        x += `<w:tcBorders>${['top', 'left', 'bottom', 'right'].map((k) => this.border(k, bd[k])).join('')}</w:tcBorders>`;
        if (this.colorOf(d.fill)) x += `<w:shd w:val="clear" w:color="auto" w:fill="${this.colorOf(d.fill)}"/>`;
        if (d.dir) x += `<w:textDirection w:val="${d.dir}"/>`;
        if (d.v) x += `<w:vAlign w:val="${d.v}"/>`;
        x += `</w:tcPr>${this.blocksXml(content, true)}</w:tc>`;
        from = Math.max(end, from + 1);
      }
      x += '</w:tr>';
    }
    return `${x}</w:tbl>`;
  }

  // 칸 너비 정보가 모자란 파일: 남은 칸을 같은 너비로 채운다
  fitCells(def, count) {
    const body = this.doc.w - this.doc.l - this.doc.r;
    while (def.cells.length < count) {
      const last = def.cells.length ? def.cells[def.cells.length - 1].x : def.left;
      def.cells.push({ x: last + Math.max(400, Math.round(body / Math.max(1, count))) });
    }
  }

  blocksXml(blocks, cell = false) {
    let x = '';
    for (const b of blocks) {
      if (b.t === 'tbl') x += this.tableXml(b);
      else x += `<w:p>${this.pPr(b.para, b.mark, b.sect)}${this.runsXml(b.runs)}</w:p>`;
    }
    // 표로 끝나는 칸·본문에는 빈 문단이 있어야 올바른 문서다
    if (!blocks.length || (cell && blocks[blocks.length - 1].t === 'tbl')) x += '<w:p/>';
    return x;
  }

  sectPr(s) {
    let x = '<w:sectPr>';
    for (const [k, id] of Object.entries(s.refs ?? {})) {
      const [kind, type] = k.split(':');
      if (type === 'even' && !this.evenOdd) continue;
      x += `<w:${kind}Reference w:type="${type}" r:id="${id}"/>`;
    }
    if (s.type) x += `<w:type w:val="${s.type}"/>`;
    x += `<w:pgSz w:w="${s.w}" w:h="${s.h}"${s.landscape ? ' w:orient="landscape"' : ''}/>`;
    x += `<w:pgMar w:top="${s.t}" w:right="${s.r}" w:bottom="${s.b}" w:left="${s.l}" w:header="${s.header}" w:footer="${s.footer}" w:gutter="${s.gutter ?? 0}"/>`;
    if (s.restart) x += `<w:pgNumType w:start="${s.pageStart ?? 1}"/>`;
    if (s.cols > 1) x += `<w:cols w:num="${s.cols}" w:space="${s.colGap ?? 720}"${s.colLine ? ' w:sep="1"' : ''}/>`;
    if (s.titlePg) x += '<w:titlePg/>';
    if (s.grid) x += `<w:docGrid${s.gridType ? ` w:type="${s.gridType}"` : ''} w:linePitch="${s.grid}"/>`;
    return `${x}</w:sectPr>`;
  }

  async pack(body) {
    const roots = Object.entries({ w: NS.w, r: NS.r, wp: NS.wp, a: NS.a, pic: NS.pic, wps: NS.wps }).map(([k, v]) => `xmlns:${k}="${v}"`).join(' ');
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const zip = new JSZip();
    const imgRels = this.media.map((m, i) => `<Relationship Id="rIdImg${i + 1}" Type="${NS.r}/image" Target="media/${m.name}"/>`).join('');
    const relsXml = (extra = '') => `${head}<Relationships xmlns="${NS.rel}">${imgRels}${extra}</Relationships>`;

    const documentXml = `${head}<w:document ${roots}><w:body>${this.blocksXml(body)}${this.sectPr(this.section)}</w:body></w:document>`;
    let notesXml = '';
    if (this.notes.length) {
      const sep = (id, type, tag) => `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:r><w:${tag}/></w:r></w:p></w:footnote>`;
      notesXml = `${head}<w:footnotes ${roots}>${sep(-1, 'separator', 'separator')}${sep(0, 'continuationSeparator', 'continuationSeparator')}${this.notes
        .map((n, i) => `<w:footnote w:id="${i + 1}">${this.blocksXml(n || [])}</w:footnote>`)
        .join('')}</w:footnotes>`;
    }

    zip.file('word/document.xml', documentXml);
    for (const p of this.parts) {
      const tag = p.kind === 'header' ? 'hdr' : 'ftr';
      zip.file(`word/${p.name}`, `${head}<w:${tag} ${roots}>${p.xml}</w:${tag}>`);
      zip.file(`word/_rels/${p.name}.rels`, relsXml());
    }
    if (notesXml) {
      zip.file('word/footnotes.xml', notesXml);
      zip.file('word/_rels/footnotes.xml.rels', relsXml());
    }
    for (const m of this.media) zip.file(`word/media/${m.name}`, m.data);

    const ascii = esc(this.fontName(this.deff) ?? 'Times New Roman');
    const ea = esc(this.asianFont(this.deffEa ?? this.deff));
    zip.file('word/styles.xml', `${head}<w:styles xmlns:w="${NS.w}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${ascii}" w:hAnsi="${ascii}" w:eastAsia="${ea}"/><w:sz w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>${[...this.styles].map((n) => `<w:style w:type="paragraph"${n ? '' : ' w:default="1"'} w:styleId="s${n}"><w:name w:val="${n ? `rtf ${n}` : 'Normal'}"/></w:style>`).join('')}</w:styles>`);
    zip.file('word/settings.xml', `${head}<w:settings xmlns:w="${NS.w}"><w:defaultTabStop w:val="${this.deftab}"/>${this.evenOdd ? '<w:evenAndOddHeaders/>' : ''}${this.looseSpacing ? '' : '<w:characterSpacingControl w:val="compressPunctuation"/>'}<w:compat>${this.htmlSpacing ? '' : '<w:doNotUseHTMLParagraphAutoSpacing/>'}${this.plainSpaces ? '' : '<w:balanceSingleByteDoubleByteWidth/>'}<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${this.mode ?? 11}"/></w:compat></w:settings>`);
    const rel = (id, type, target) => `<Relationship Id="${id}" Type="${NS.r}/${type}" Target="${target}"/>`;
    zip.file('word/_rels/document.xml.rels', relsXml(rel('rIdStyles', 'styles', 'styles.xml') + rel('rIdSettings', 'settings', 'settings.xml') + (notesXml ? rel('rIdNotes', 'footnotes', 'footnotes.xml') : '') + this.parts.map((p) => rel(p.id, p.kind, p.name)).join('')));
    zip.file('_rels/.rels', `${head}<Relationships xmlns="${NS.rel}">${rel('rId1', 'officeDocument', 'word/document.xml')}</Relationships>`);
    const wml = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
    const over = (part, type) => `<Override PartName="/word/${part}" ContentType="${wml}.${type}+xml"/>`;
    zip.file(
      '[Content_Types].xml',
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="emf" ContentType="image/x-emf"/><Default Extension="wmf" ContentType="image/x-wmf"/>' +
        over('document.xml', 'document.main') + over('styles.xml', 'styles') + over('settings.xml', 'settings') + (notesXml ? over('footnotes.xml', 'footnotes') : '') + this.parts.map((p) => over(p.name, p.kind)).join('') + '</Types>',
    );
    return zip.generateAsync({ type: 'uint8array' });
  }
}

const ASIAN_CHARSET = new Set([128, 129, 130, 134, 136]);

const NS = {
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  wps: 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
};

const picXml = (id, crop, cx, cy) =>
  `<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="picture"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/>${crop}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
  `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`;

// RTF 안의 WMF 에는 크기 머리말이 없으므로 붙여 준다
function placeable(data, p) {
  const w = Math.min(32767, Math.max(1, p.w || 2540));
  const h = Math.min(32767, Math.max(1, p.h || 2540));
  const out = new Uint8Array(22 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x9ac6cdd7, true);
  v.setInt16(10, w, true);
  v.setInt16(12, h, true);
  v.setUint16(14, 2540, true);
  let sum = 0;
  for (let i = 0; i < 20; i += 2) sum ^= v.getUint16(i, true);
  v.setUint16(20, sum, true);
  out.set(data, 22);
  return out;
}

export function rtfToDocx(bytes) {
  return new Converter(bytes).convert();
}
