// 저장소의 모든 파일과 새 커밋의 변경 내용, 메시지, 작성자에 개인정보가 없는지 확인한다.
// 나중에 지운 내용도 공개 이력에는 남으므로 커밋마다 확인한다.
// 비밀 키는 CI의 gitleaks가 검사한다.
// 사용법: node scripts/check-upload.mjs [비교 기준 커밋]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { personalPaths, personalPathsInBinary } from './personal-info.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1024 ** 3 });
const problems = [];

const BLOCKED_FILES =
  /(^|\/)(\.env(\.(?!example$)[^/]*)?|MyPlayerData)(\/|$)|\.(pem|key|p12|pfx|jks|keystore|mobileprovision)$/i;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev|kr|me)\b/gi;
const ALLOWED_EMAIL = /@users\.noreply\.github\.com$|^noreply@/i;

function checkLine(place, line) {
  if (personalPaths(line).length > 0) {
    problems.push(`${place}: 사용자 폴더 경로가 있습니다.`);
  }
  if ((line.match(EMAIL) ?? []).some((email) => !ALLOWED_EMAIL.test(email))) {
    problems.push(`${place}: 이메일 주소가 있습니다.`);
  }
}

for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
  if (BLOCKED_FILES.test(file)) {
    problems.push(`${file}: 올리면 안 되는 파일입니다.`);
    continue;
  }
  if (!fs.existsSync(file)) continue;
  const content = fs.readFileSync(file);
  if (content.includes(0)) {
    if (personalPathsInBinary(content).length > 0) {
      problems.push(`${file}: 사용자 폴더 경로가 있습니다.`);
    }
    continue;
  }

  content
    .toString('utf8')
    .split('\n')
    .forEach((line, index) => checkLine(`${file}:${index + 1}`, line));
}

const base = process.argv[2];
if (base) {
  const range = `${base}..HEAD`;
  for (const hash of git('rev-list', range).split('\n').filter(Boolean)) {
    const short = hash.slice(0, 7);
    const emails = git('show', '-s', '--format=%ae%n%ce', hash).split('\n').filter(Boolean);
    if (emails.some((email) => !ALLOWED_EMAIL.test(email))) {
      problems.push(`커밋 ${short}: 작성자 이메일이 noreply 주소가 아닙니다.`);
    }

    git('show', '-s', '--format=%B', hash)
      .split('\n')
      .forEach((line) => checkLine(`커밋 ${short} 메시지`, line));

    const files = git('show', '-m', '--name-only', '--diff-filter=AMR', '--format=', '-z', hash);
    for (const file of new Set(files.split('\0').filter(Boolean))) {
      if (BLOCKED_FILES.test(file)) {
        problems.push(`커밋 ${short} ${file}: 올리면 안 되는 파일입니다.`);
      }
    }

    // --text 등: 바이너리로 표시된 파일이나 변환 설정 때문에 내용이 빠지지 않게 한다.
    const diff = git(
      'show', '-m', '-U0', '--text', '--no-ext-diff', '--no-textconv', '--no-color', '--format=', hash,
    );
    // '+++'로 시작하는 줄은 파일 머리글일 수도, '++'로 시작하는 내용일 수도 있어 위치로 구분한다.
    let inHunk = false;
    for (const line of diff.split('\n')) {
      if (line.startsWith('diff --git ')) inHunk = false;
      else if (line.startsWith('@@ ')) inHunk = true;
      else if (inHunk && line.startsWith('+')) checkLine(`커밋 ${short} 변경 내용`, line.slice(1));
    }
  }
}

if (problems.length > 0) {
  console.error([...new Set(problems)].join('\n'));
  process.exit(1);
}
console.log('업로드 검사 통과');
