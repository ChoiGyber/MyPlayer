// 저장소에 올라가는 파일과 새 커밋에 개인정보가 없는지 확인한다.
// 비밀 키는 CI의 gitleaks가 검사한다.
// 사용법: node scripts/check-upload.mjs [비교 기준 커밋]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { personalPaths } from './personal-info.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const problems = [];

const BLOCKED_FILES =
  /(^|\/)(\.env(\.(?!example$)[^/]*)?|MyPlayerData)(\/|$)|\.(pem|key|p12|pfx|jks|keystore|mobileprovision)$/i;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev|kr|me)\b/gi;
const ALLOWED_EMAIL = /@users\.noreply\.github\.com$|^noreply@/i;

for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
  if (BLOCKED_FILES.test(file)) {
    problems.push(`${file}: 올리면 안 되는 파일입니다.`);
    continue;
  }
  if (!fs.existsSync(file)) continue;
  const content = fs.readFileSync(file);
  if (content.includes(0)) continue;

  content
    .toString('utf8')
    .split('\n')
    .forEach((line, index) => {
      if (personalPaths(line).length > 0) {
        problems.push(`${file}:${index + 1}: 사용자 폴더 경로가 있습니다.`);
      }
      if ((line.match(EMAIL) ?? []).some((email) => !ALLOWED_EMAIL.test(email))) {
        problems.push(`${file}:${index + 1}: 이메일 주소가 있습니다.`);
      }
    });
}

const base = process.argv[2];
if (base) {
  const log = git('log', '--format=%h %ae %ce', `${base}..HEAD`);
  for (const line of log.split('\n').filter(Boolean)) {
    const [hash, ...emails] = line.split(' ');
    if (emails.some((email) => !ALLOWED_EMAIL.test(email))) {
      problems.push(`커밋 ${hash}: 작성자 이메일이 noreply 주소가 아닙니다.`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('업로드 검사 통과');
