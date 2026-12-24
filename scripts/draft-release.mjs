// 세 운영체제용 파일이 모두 준비되었을 때만 GitHub 릴리즈 초안을 만든다. 공개는 직접 한다.
// 사용법: node scripts/draft-release.mjs vX.Y.Z <macOS dmg 경로> [--check]
//   --check  릴리즈를 만들지 않고 확인만 한다.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [tag, dmg, option] = process.argv.slice(2);
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function fail(message) {
  console.error(`릴리즈 초안을 만들지 않았습니다: ${message}`);
  process.exit(1);
}

if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '') || !dmg || ![undefined, '--check'].includes(option)) {
  fail('사용법: node scripts/draft-release.mjs vX.Y.Z <macOS dmg 경로> [--check]');
}

const remoteTag = run('git', 'ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`);
const commit = remoteTag.split('\n').pop()?.split('\t')[0];
if (!commit) fail(`${tag} 태그가 GitHub에 없습니다.`);

run('git', 'fetch', '--quiet', 'origin', 'main', 'tag', tag);
try {
  run('git', 'merge-base', '--is-ancestor', commit, 'origin/main');
} catch {
  fail(`${tag} 태그의 커밋이 main에 없습니다.`);
}

if (!fs.existsSync(dmg) || !fs.existsSync(`${dmg}.json`)) {
  fail('macOS용 dmg와 dmg.json이 필요합니다.');
}
const mac = JSON.parse(fs.readFileSync(`${dmg}.json`, 'utf8'));
if (mac.commit !== commit) fail('macOS용 파일이 다른 커밋에서 만들어졌습니다.');
if (!mac.notarized) fail('macOS용 파일이 공증되지 않았습니다.');
if (mac.sha256 !== sha256(dmg)) fail('macOS용 파일의 해시가 다릅니다.');

const [build] = JSON.parse(
  run('gh', 'run', 'list', '--workflow', 'release.yml', '--commit', commit, '--branch', tag,
    '--limit', '1', '--json', 'databaseId,conclusion'),
);
if (build?.conclusion !== 'success') fail('Windows와 Linux 빌드가 성공하지 않았습니다.');

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myplayer-release-'));
try {
  run('gh', 'run', 'download', String(build.databaseId), '--dir', workDir);
  const files = fs
    .readdirSync(workDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  files.push(path.resolve(dmg));

  const suffixes = ['-setup.exe', '.AppImage', '.deb', '.dmg'];
  const unexpected = files.filter((file) => !suffixes.some((suffix) => file.endsWith(suffix)));
  if (unexpected.length > 0) {
    fail(`예상하지 않은 파일이 있습니다: ${unexpected.map((file) => path.basename(file)).join(', ')}`);
  }
  for (const suffix of suffixes) {
    const matches = files.filter((file) => file.endsWith(suffix));
    if (matches.length !== 1) fail(`${suffix} 파일이 1개여야 하지만 ${matches.length}개입니다.`);
    if (!path.basename(matches[0]).includes(`_${tag.slice(1)}_`)) {
      fail(`${path.basename(matches[0])}의 버전이 ${tag}와 다릅니다.`);
    }
  }

  const sums = path.join(workDir, 'SHA256SUMS.txt');
  const lines = files.map((file) => `${sha256(file)}  ${path.basename(file)}`);
  fs.writeFileSync(sums, `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));

  if (option === '--check') {
    console.log('확인을 마쳤습니다. 릴리즈는 만들지 않았습니다.');
  } else {
    console.log(
      run('gh', 'release', 'create', tag, '--draft', '--verify-tag', '--title', `MyPlayer ${tag}`,
        '--generate-notes', ...files, sums),
    );
  }
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
