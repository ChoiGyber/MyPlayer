// 저장소의 모든 파일과 새 커밋의 변경 내용, 메시지, 작성자에 개인정보가 없는지 확인한다.
// 나중에 지운 내용도 공개 이력에는 남으므로 커밋마다 확인한다.
// 비밀 키는 CI의 gitleaks가 검사한다.
// 사용법: node scripts/check-upload.mjs [비교 기준 커밋]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { decodeBinary, personalPaths, personalPathsInBinary } from './personal-info.mjs';

const MAX_BUFFER = 1024 ** 3;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: MAX_BUFFER });
const problems = [];

const BLOCKED_FILES =
  /(^|\/)(\.env(\.(?!example$)[^/]*)?|MyPlayerData)(\/|$)|\.(pem|key|p12|pfx|jks|keystore|mobileprovision)$/i;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev|kr|me)\b/gi;
const ALLOWED_EMAIL = /@users\.noreply\.github\.com$|^noreply@/i;

const hasEmail = (text) => (text.match(EMAIL) ?? []).some((email) => !ALLOWED_EMAIL.test(email));

function checkContent(place, content) {
  const isBinary = content.includes(0);
  const texts = isBinary ? decodeBinary(content) : [content.toString('utf8')];
  const paths = isBinary ? personalPathsInBinary(content) : personalPaths(texts[0]);
  if (paths.length > 0) problems.push(`${place}: 사용자 폴더 경로가 있습니다.`);
  if (texts.some(hasEmail)) problems.push(`${place}: 이메일 주소가 있습니다.`);
}

function checkFile(place, file, read) {
  if (BLOCKED_FILES.test(file)) {
    problems.push(`${place}: 올리면 안 되는 파일입니다.`);
  } else {
    checkContent(place, read());
  }
}

for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
  if (fs.existsSync(file)) checkFile(file, file, () => fs.readFileSync(file));
}

const base = process.argv[2];
if (base) {
  for (const hash of git('rev-list', `${base}..HEAD`).split('\n').filter(Boolean)) {
    const commit = `커밋 ${hash.slice(0, 7)}`;
    const emails = git('show', '-s', '--format=%ae%n%ce', hash).split('\n').filter(Boolean);
    if (emails.some((email) => !ALLOWED_EMAIL.test(email))) {
      problems.push(`${commit}: 작성자 이메일이 noreply 주소가 아닙니다.`);
    }
    checkContent(`${commit} 메시지`, Buffer.from(git('show', '-s', '--format=%B', hash)));

    const files = git('show', '-m', '--name-only', '--no-renames', '--diff-filter=AMT', '--format=', '-z', hash);
    for (const file of new Set(files.split('\0').filter(Boolean))) {
      checkFile(`${commit} ${file}`, file, () =>
        execFileSync('git', ['cat-file', 'blob', `${hash}:${file}`], { maxBuffer: MAX_BUFFER }),
      );
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('업로드 검사 통과');
