// 문서 안의 링크는 안전한 주소만 바깥 브라우저로 연다.
export function openLink(url) {
  if (/^(https?|mailto|tel):/i.test(url ?? '')) window.open(url, '_blank', 'noopener,noreferrer');
}
