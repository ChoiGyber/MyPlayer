// 업데이트 서명(minisign 형식)이 앱에 들어 있는 공개 키와 맞는지 확인한다.
import { createHash, createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs';

const ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const decodeText = (value) => Buffer.from(value.trim(), 'base64').toString('utf8').split(/\r?\n/);

function parsePublicKey(encoded) {
  const raw = Buffer.from(decodeText(encoded)[1] ?? '', 'base64');
  if (raw.length !== 42) throw new Error('업데이트 공개 키의 형식이 올바르지 않습니다.');
  return {
    id: raw.subarray(2, 10),
    key: createPublicKey({
      key: Buffer.concat([ED25519_PREFIX, raw.subarray(10)]),
      format: 'der',
      type: 'spki',
    }),
  };
}

/** 서명이 맞지 않으면 예외를 던진다. */
export function verifyUpdateSignature(file, encodedSignature, encodedPublicKey, version) {
  const publicKey = parsePublicKey(encodedPublicKey);
  const [, signatureLine, trustedLine, globalLine] = decodeText(encodedSignature);
  const raw = Buffer.from(signatureLine ?? '', 'base64');
  const signature = raw.subarray(10);
  const trusted = (trustedLine ?? '').replace(/^trusted comment: /, '');

  if (raw.length !== 74 || raw.subarray(0, 2).toString() !== 'ED') {
    throw new Error('서명의 형식이 올바르지 않습니다.');
  }
  if (!raw.subarray(2, 10).equals(publicKey.id)) {
    throw new Error('앱에 들어 있는 공개 키와 다른 키로 서명했습니다.');
  }

  const digest = createHash('blake2b512').update(fs.readFileSync(file)).digest();
  if (!verify(null, digest, publicKey.key, signature)) {
    throw new Error('파일과 서명이 맞지 않습니다.');
  }
  const global = Buffer.concat([signature, Buffer.from(trusted)]);
  if (!verify(null, global, publicKey.key, Buffer.from(globalLine ?? '', 'base64'))) {
    throw new Error('서명에 기록된 정보가 바뀌었습니다.');
  }
  if (!trusted.split('\t').includes(`version:${version}`)) {
    throw new Error(`${version} 버전용 서명이 아닙니다.`);
  }
}
