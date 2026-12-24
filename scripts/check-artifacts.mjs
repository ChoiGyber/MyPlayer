// 배포할 폴더(설치된 앱, .app, 패키지를 푼 폴더)에 개인정보나 키가 없는지 확인한다.
// 사용법: node scripts/check-artifacts.mjs <폴더 또는 파일>...
import fs from 'node:fs';
import path from 'node:path';
import { personalPathsInBinary } from './personal-info.mjs';

const BLOCKED_NAMES = /^(MyPlayerData|\.env.*|.*\.(pem|key|p12|pfx|jks|keystore))$/i;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\r\n]+[A-Za-z0-9+/=]{20}/;
// 해시를 고정한 mpv와 배포판의 라이브러리는 직접 빌드하지 않으므로 이름만 검사한다.
const THIRD_PARTY = /[\\/](MyPlayerRuntime[\\/]mpv|usr[\\/]lib)[\\/]/;
const problems = [];
let files = 0;

function visit(target) {
  if (BLOCKED_NAMES.test(path.basename(target))) {
    problems.push(`${target}: 배포하면 안 되는 파일입니다.`);
    return;
  }

  const stat = fs.lstatSync(target);
  if (stat.isDirectory()) {
    fs.readdirSync(target).forEach((name) => visit(path.join(target, name)));
    return;
  }
  if (!stat.isFile()) return;

  files += 1;
  if (THIRD_PARTY.test(path.resolve(target))) return;

  const content = fs.readFileSync(target);
  const paths = new Set(personalPathsInBinary(content));
  if (paths.size > 0) {
    problems.push(`${target}: 사용자 폴더 경로가 ${paths.size}종 있습니다.`);
  }
  if (PRIVATE_KEY.test(content.toString('latin1'))) {
    problems.push(`${target}: 개인 키가 있습니다.`);
  }
}

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error('검사할 폴더가 필요합니다.');
  process.exit(2);
}
targets.forEach(visit);

if (problems.length > 0 || files === 0) {
  console.error(problems.join('\n') || '검사할 파일이 없습니다.');
  process.exit(1);
}
console.log(`배포 파일 검사 통과: ${files}개`);
