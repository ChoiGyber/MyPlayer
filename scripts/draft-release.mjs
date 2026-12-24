// 세 운영체제용 파일이 모두 준비되었을 때만 GitHub 릴리즈 초안을 만든다. 공개는 직접 한다.
// 업데이트용 서명과 latest.json도 이때 만든다. 서명용 개인 키는 이 PC에만 둔다.
//
// 사용법: node scripts/draft-release.mjs vX.Y.Z <macOS 파일 폴더> [--check]
//   <macOS 파일 폴더>  scripts/build-macos.sh가 만든 dist-release 폴더
//   --check           서명하거나 릴리즈를 만들지 않고 파일만 확인한다.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { verifyUpdateSignature } from './update-signature.mjs';

const REPO_URL = 'https://github.com/ChoiGyber/MyPlayer';
const KEY =
  process.env.MYPLAYER_UPDATE_KEY || path.join(os.homedir(), '.tauri', 'myplayer-update.key');
// 파일 이름의 끝부분과, 업데이트에 쓰는 파일이면 latest.json의 플랫폼 이름
const ASSETS = {
  '-setup.exe': ['windows-x86_64'],
  '.AppImage': ['linux-x86_64'],
  '.app.tar.gz': ['darwin-aarch64', 'darwin-x86_64'],
  '.deb': null,
  '.dmg': null,
};

const root = path.resolve(import.meta.dirname, '..');
const run = (command, ...args) =>
  execFileSync(command, args, { cwd: root, encoding: 'utf8' }).trim();
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};

function resolveCommit(tag) {
  const remote = run('git', 'ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`);
  const commit = remote.split('\n').pop()?.split('\t')[0];
  check(commit, `${tag} 태그가 GitHub에 없습니다.`);

  run('git', 'fetch', '--quiet', 'origin', 'main', 'tag', tag);
  try {
    run('git', 'merge-base', '--is-ancestor', commit, 'origin/main');
  } catch {
    throw new Error(`${tag} 태그의 커밋이 main에 없습니다.`);
  }
  return commit;
}

/** 태그가 가리키는 커밋의 파일을 읽는다. 작업 폴더의 상태에 영향을 받지 않는다. */
const readAt = (commit, file) => run('git', 'show', `${commit}:${file}`);

function readNotes(commit, version) {
  const sections = readAt(commit, 'CHANGELOG.md').split(/^## /m);
  const section = sections.find((text) => text.split(/\s/, 1)[0] === version);
  const notes = section?.slice(section.indexOf('\n')).trim();
  check(notes, `CHANGELOG.md에 ${version} 항목이 없습니다.`);
  return notes;
}

function collectMacFiles(directory, commit) {
  const manifest = path.join(directory, 'macos.json');
  check(fs.existsSync(manifest), 'macOS 파일 폴더에 macos.json이 없습니다.');
  const mac = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  check(mac.commit === commit, 'macOS용 파일이 다른 커밋에서 만들어졌습니다.');
  check(mac.notarized === true, 'macOS용 파일이 공증되지 않았습니다.');

  return Object.entries(mac.files).map(([name, hash]) => {
    const file = path.join(directory, path.basename(name));
    check(fs.existsSync(file) && sha256(file) === hash, `${name}의 해시가 다릅니다.`);
    return file;
  });
}

function downloadBuild(tag, commit, directory) {
  const [build] = JSON.parse(
    run('gh', 'run', 'list', '--workflow', 'release.yml', '--commit', commit, '--branch', tag,
      '--limit', '1', '--json', 'databaseId,conclusion'),
  );
  check(build?.conclusion === 'success', 'Windows와 Linux 빌드가 성공하지 않았습니다.');
  run('gh', 'run', 'download', String(build.databaseId), '--dir', directory);
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function matchAssets(files, version) {
  const suffixes = Object.keys(ASSETS);
  const unexpected = files.filter((file) => !suffixes.some((suffix) => file.endsWith(suffix)));
  check(
    unexpected.length === 0,
    `예상하지 않은 파일이 있습니다: ${unexpected.map((file) => path.basename(file)).join(', ')}`,
  );
  for (const suffix of suffixes) {
    const matches = files.filter((file) => file.endsWith(suffix));
    check(matches.length === 1, `${suffix} 파일이 1개여야 하지만 ${matches.length}개입니다.`);
    const name = path.basename(matches[0]);
    check(name.includes(`_${version}_`), `${name}의 버전이 ${version}과 다릅니다.`);
  }
}

function askPassword() {
  if (process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD !== undefined) {
    return Promise.resolve(process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD);
  }
  check(process.stdin.isTTY, '서명 키의 비밀번호를 입력할 수 있도록 터미널에서 직접 실행하세요.');

  process.stdout.write('업데이트 서명 키의 비밀번호: ');
  return new Promise((resolve, reject) => {
    let password = '';
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') return finish(() => reject(new Error('취소했습니다.')));
        if (char === '\r' || char === '\n') return finish(() => resolve(password));
        password = char === '\u007f' || char === '\b' ? password.slice(0, -1) : password + char;
      }
    };
    const finish = (done) => {
      process.stdin.off('data', onData).setRawMode(false).pause();
      process.stdout.write('\n');
      done();
    };
    process.stdin.setEncoding('utf8').setRawMode(true).resume().on('data', onData);
  });
}

function sign(file, version, password, publicKey) {
  const cli = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  // 비밀번호는 명령줄에 남지 않도록 환경 변수로 전달한다.
  const env = { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password };
  delete env.TAURI_SIGNING_PRIVATE_KEY;
  execFileSync(
    process.execPath,
    [cli, 'signer', 'sign', '--private-key-path', KEY, '--app-version', version, file],
    { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] },
  );

  const signatureFile = `${file}.sig`;
  const signature = fs.readFileSync(signatureFile, 'utf8').trim();
  fs.rmSync(signatureFile);
  verifyUpdateSignature(file, signature, publicKey, version);
  return signature;
}

async function main() {
  const [tag, macDirectory, option] = process.argv.slice(2);
  check(
    /^v\d+\.\d+\.\d+$/.test(tag ?? '') && macDirectory && [undefined, '--check'].includes(option),
    '사용법: node scripts/draft-release.mjs vX.Y.Z <macOS 파일 폴더> [--check]',
  );
  const version = tag.slice(1);
  const commit = resolveCommit(tag);
  const notes = readNotes(commit, version);
  const macFiles = collectMacFiles(path.resolve(macDirectory), commit);
  const publicKey = JSON.parse(readAt(commit, 'src-tauri/tauri.conf.json')).plugins.updater.pubkey;
  check(publicKey, 'tauri.conf.json에 업데이트 공개 키가 없습니다.');

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myplayer-release-'));
  try {
    const files = [...downloadBuild(tag, commit, path.join(workDir, 'build')), ...macFiles];
    matchAssets(files, version);

    const sums = files.map((file) => `${sha256(file)}  ${path.basename(file)}`).join('\n');
    console.log(sums);
    if (option === '--check') {
      console.log('확인을 마쳤습니다. 서명하거나 릴리즈를 만들지 않았습니다.');
      return;
    }

    check(fs.existsSync(KEY), `업데이트 서명 키가 없습니다: ${KEY}`);
    const password = await askPassword();
    const platforms = {};
    for (const [suffix, names] of Object.entries(ASSETS)) {
      if (!names) continue;
      const file = files.find((item) => item.endsWith(suffix));
      const entry = {
        url: `${REPO_URL}/releases/download/${tag}/${path.basename(file)}`,
        signature: sign(file, version, password, publicKey),
      };
      for (const name of names) platforms[name] = entry;
    }

    const write = (name, content) => {
      const file = path.join(workDir, name);
      fs.writeFileSync(file, content);
      return file;
    };
    const latest = { version, notes, pub_date: new Date().toISOString(), platforms };
    console.log(
      run('gh', 'release', 'create', tag, '--draft', '--verify-tag',
        '--title', `MyPlayer ${tag}`,
        '--notes-file', write('notes.md', `${notes}\n`),
        ...files,
        write('SHA256SUMS.txt', `${sums}\n`),
        write('latest.json', `${JSON.stringify(latest, null, 2)}\n`)),
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`릴리즈 초안을 만들지 않았습니다: ${error.message}`);
  process.exitCode = 1;
});
