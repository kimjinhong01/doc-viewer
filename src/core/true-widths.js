// 굴림·바탕·돋움처럼 오래된 글꼴은 11~25px 에서 "작은 화면용 점 글자"로 바뀌고 영어·숫자 폭이 최대 14% 좁아진다.
// 그러면 같은 문서가 확대 비율에 따라 줄이 다르게 나뉜다. 이런 글꼴만 크게 잰 값을 줄여서 쓴다.
const SAMPLE = 'Internet Explorer 2026.';
const COPIED = ['fontKerning', 'fontStretch', 'fontVariantCaps', 'textRendering', 'direction', 'lang'];

const isBitmap = new Map(); // 글꼴(크기 뺀 것) → 점 글자가 들어 있는가
const parsed = new Map(); // ctx.font → { px, big } 또는 null

export function useTrueWidths(scope = globalThis) {
  const types = [scope.CanvasRenderingContext2D, scope.OffscreenCanvasRenderingContext2D].filter(Boolean);
  if (!types.length || types[0].prototype.trueWidths) return;
  const { measureText } = types[0].prototype;
  const ruler = scope.document.createElement('canvas').getContext('2d');
  let rulerFont = '';
  const setRuler = (font) => {
    if (rulerFont === font) return;
    rulerFont = font;
    ruler.font = font;
  };

  const plain = (font) => {
    setRuler(font);
    for (const p of ['letterSpacing', 'wordSpacing']) if (ruler[p] !== undefined) ruler[p] = '0px';
    return measureText.call(ruler, SAMPLE).width;
  };

  // 글꼴이 바뀌는 크기(11~26px)에서만 손댄다
  const scaled = (font) => {
    let hit = parsed.get(font);
    if (hit !== undefined) return hit;
    hit = null;
    const m = /^(.*?)(\d+(?:\.\d+)?)px(?:\/\S+)?(\s.*)$/.exec(font);
    const px = m && Number(m[2]);
    if (px > 10 && px < 26.5) {
      const key = m[1] + m[3];
      if (!isBitmap.has(key)) {
        const real = plain(`${m[1]}160px${m[3]}`) / 160;
        isBitmap.set(key, [16, 20, 24].some((s) => Math.abs(plain(`${m[1]}${s}px${m[3]}`) / s / real - 1) > 0.01));
      }
      if (isBitmap.get(key)) hit = { big: `${m[1]}${px * 8}px${m[3]}` };
    }
    if (parsed.size > 5000) parsed.clear();
    parsed.set(font, hit);
    return hit;
  };
  // 웹 글꼴이 나중에 도착하면 같은 이름이 다른 글꼴이 된다
  scope.document.fonts?.addEventListener?.('loadingdone', () => {
    parsed.clear();
    isBitmap.clear();
  });

  const times8 = (v) => `${(parseFloat(v) || 0) * 8}px`;

  for (const { prototype } of types) {
    const own = { measureText: prototype.measureText, fillText: prototype.fillText, strokeText: prototype.strokeText };
    Object.defineProperty(prototype, 'trueWidths', { value: true });
    prototype.measureText = function (text) {
      const base = own.measureText.call(this, text);
      const s = text !== '' && scaled(this.font);
      if (!s) return base;
      setRuler(s.big);
      for (const p of COPIED) if (this[p] !== undefined && ruler[p] !== this[p]) ruler[p] = this[p];
      ruler.textAlign = this.textAlign;
      ruler.letterSpacing = times8(this.letterSpacing);
      ruler.wordSpacing = times8(this.wordSpacing);
      const big = measureText.call(ruler, text); // ruler 는 언제나 일반 캔버스다
      const out = {};
      for (const k in base) out[k] = base[k];
      for (const k of ['width', 'actualBoundingBoxLeft', 'actualBoundingBoxRight']) out[k] = big[k] / 8;
      return out;
    };
    for (const name of ['fillText', 'strokeText']) {
      prototype[name] = function (text, x, y, max) {
        const s = scaled(this.font);
        const paint = name === 'fillText' ? this.fillStyle : this.strokeStyle;
        if (!s || typeof paint !== 'string') return max === undefined ? own[name].call(this, text, x, y) : own[name].call(this, text, x, y, max);
        const { letterSpacing, wordSpacing } = this;
        this.save();
        this.translate(x, y);
        this.scale(1 / 8, 1 / 8);
        this.font = s.big;
        this.letterSpacing = times8(letterSpacing);
        this.wordSpacing = times8(wordSpacing);
        if (name === 'strokeText') {
          this.lineWidth *= 8;
          this.setLineDash(this.getLineDash().map((v) => v * 8));
        }
        if (max === undefined) own[name].call(this, text, 0, 0);
        else own[name].call(this, text, 0, 0, max * 8);
        this.restore();
      };
    }
  }
}
