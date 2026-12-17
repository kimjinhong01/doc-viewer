// office-crypto(구형 오피스 암호 해제)가 쓰는 Node 의 crypto 를 브라우저용으로 대신한다.
// 구형 doc/xls/ppt 는 MD5·SHA-1 해시만 필요하고, 신형(docx 등)의 AES 해제는 @silurus/ooxml 이 맡는다.
import { md5, sha1 } from '@noble/hashes/legacy.js';

const HASHES = { md5, sha1 };
export function createHash(name) {
  if (!HASHES[name]) unsupported();
  const h = HASHES[name].create();
  return {
    update(data) {
      h.update(data);
      return this;
    },
    digest: () => h.digest(),
  };
}
function unsupported() {
  throw new Error('unsupported encryption');
}
export {
  unsupported as createHmac, unsupported as createCipheriv, unsupported as createDecipheriv,
  unsupported as createPrivateKey, unsupported as privateDecrypt,
};
export const constants = {};
