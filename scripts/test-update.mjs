// 이전 버전이 새 버전으로 실제 업데이트되는지 확인한다.
//
// 이름과 서명 키가 다른 시험용 앱을 두 버전으로 빌드하고, 127.0.0.1에서 업데이트를 제공한다.
//   1. 내용이 바뀐 파일   → 설치하지 않아야 한다.
//   2. 버전을 속인 파일   → 설치하지 않아야 한다.
//   3. 정상 파일          → 설치하고 다시 시작하며, 설정과 기록을 유지해야 한다.
//
// 사용법: npm run build && node scripts/test-update.mjs
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const NAME = 'MyPlayerUpdateTest';
const APP_ID = 'com.myplayer.updatetest';
const OLD_VERSION = '0.0.1';
const NEW_VERSION = '99.0.0';
const PORT = 47611;
const TIMEOUT_MS = 180_000;

const root = path.resolve(import.meta.dirname, '..');
const work = path.join(root, 'dist-release', 'update-test');
const target = process.env.CARGO_TARGET_DIR || path.join(root, 'src-tauri', 'target');
const bundle = path.join(target, 'release', 'bundle');
const tauriCli = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options });
const tauri = (...args) => run(process.execPath, [tauriCli, ...args]);

const platforms = {
  win32: {
    bundle: 'nsis',
    keys: ['windows-x86_64'],
    collect: (dir, version) =>
      copyMatch(path.join(bundle, 'nsis'), `${NAME}_${version}_`, '-setup.exe', dir),
    install(file) {
      run(file, ['/S']);
      this.directory = path.join(process.env.LOCALAPPDATA, NAME);
      return path.join(this.directory, `${NAME}.exe`);
    },
    dataDir() {
      return path.join(this.directory, 'MyPlayerData');
    },
    stop: () => quiet('taskkill', ['/F', '/T', '/IM', `${NAME}.exe`]),
    remove() {
      quiet(path.join(this.directory, 'uninstall.exe'), ['/S']);
    },
  },
  linux: {
    bundle: 'appimage',
    keys: ['linux-x86_64'],
    collect: (dir, version) =>
      copyMatch(path.join(bundle, 'appimage'), `${NAME}_${version}_`, '.AppImage', dir),
    install(file) {
      const installed = path.join(work, 'app', `${NAME}.AppImage`);
      fs.mkdirSync(path.dirname(installed), { recursive: true });
      fs.copyFileSync(file, installed);
      fs.chmodSync(installed, 0o755);
      return installed;
    },
    dataDir: () =>
      path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), APP_ID),
    stop: () => quiet('pkill', ['-f', NAME]),
    remove() {},
  },
  darwin: {
    bundle: 'app',
    keys: ['darwin-aarch64', 'darwin-x86_64'],
    collect(dir) {
      const archive = path.join(dir, `${NAME}.app.tar.gz`);
      run('tar', ['-czf', archive, '-C', path.join(bundle, 'macos'), `${NAME}.app`], {
        env: { ...process.env, COPYFILE_DISABLE: '1' },
      });
      return archive;
    },
    install(file) {
      const directory = path.join(work, 'app');
      fs.mkdirSync(directory, { recursive: true });
      run('tar', ['-xzf', file, '-C', directory]);
      return path.join(directory, `${NAME}.app`, 'Contents', 'MacOS', NAME);
    },
    dataDir: () => path.join(os.homedir(), 'Library', 'Application Support', APP_ID),
    stop: () => quiet('pkill', ['-f', NAME]),
    remove() {},
  },
};
const platform = platforms[process.platform];

function quiet(command, args) {
  try {
    execFileSync(command, args, { stdio: 'ignore' });
  } catch {
    // 이미 종료되었거나 삭제된 경우에는 할 일이 없다.
  }
}

function copyMatch(from, prefix, suffix, to) {
  const name = fs.readdirSync(from).find((file) => file.startsWith(prefix) && file.endsWith(suffix));
  if (!name) throw new Error(`${from}에 ${suffix} 파일이 없습니다.`);
  const copied = path.join(to, name);
  fs.copyFileSync(path.join(from, name), copied);
  return copied;
}

/** 시험용 앱의 화면에 넣는 코드. 사용자처럼 버튼을 누르고 결과를 재생 기록 파일에 남긴다. */
function driver(oldVersion) {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const byId = (id) => document.getElementById(id);
  const report = (event) =>
    invoke('save_playback_position', {
      path: JSON.stringify(event),
      seconds: 100,
      duration: 100000,
    });

  (async () => {
    while (!byId('app-version')?.textContent) await wait(100);
    const settings = await invoke('get_app_settings');
    const recent = await invoke('list_recent_files');
    await report({ event: 'start', ...settings, recent: recent.map((item) => item.displayName) });
    if (settings.version !== oldVersion) return;

    // 첫 실행 화면에서 자동 확인에 동의하고 언어를 고른다.
    while (byId('language-modal').classList.contains('hidden')) await wait(100);
    byId('language-modal').querySelector('[data-auto-update]').click();
    await wait(500);
    byId('choose-language-en').click();
    await wait(500);

    // mpv가 실행 중이어도 교체되는지 확인한다.
    if (recent.length > 0) {
      await invoke('mpv_open_media', { path: recent[0].path, startSeconds: null }).then(
        () => report({ event: 'mpv-started' }),
        () => undefined,
      );
    }

    byId('open-update').click();
    let last = '';
    let rejected = 0;
    for (;;) {
      await wait(300);
      const action = byId('update-action');
      if (action.disabled) continue;
      const message = byId('update-message').textContent;
      if (message !== last && action.textContent === 'Check again') {
        rejected += 1;
        await report({ event: 'rejected', count: rejected, message });
      }
      last = message;
      action.click();
    }
  })();
}

function buildVersion(version, publicKey) {
  const frontend = path.join(work, 'frontend');
  fs.rmSync(frontend, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'dist'), frontend, { recursive: true });
  fs.writeFileSync(
    path.join(frontend, 'update-test.js'),
    `(${driver})(${JSON.stringify(OLD_VERSION)});`,
  );
  const index = path.join(frontend, 'index.html');
  const html = fs.readFileSync(index, 'utf8');
  fs.writeFileSync(
    index,
    html.replace('</body>', '<script type="module" src="/update-test.js"></script></body>'),
  );

  const config = path.join(work, 'tauri.test.json');
  fs.writeFileSync(
    config,
    JSON.stringify({
      productName: NAME,
      mainBinaryName: NAME,
      identifier: APP_ID,
      version,
      build: {
        // 'D:/...' 같은 절대 경로는 웹 주소로 해석되므로 상대 경로를 쓴다.
        frontendDist: path.relative(path.join(root, 'src-tauri'), frontend).replaceAll('\\', '/'),
        beforeBuildCommand: null,
      },
      plugins: {
        updater: {
          pubkey: publicKey,
          endpoints: [`http://127.0.0.1:${PORT}/latest.json`],
          dangerousInsecureTransportProtocol: true,
        },
      },
    }),
  );
  tauri('build', '--config', config, '--bundles', platform.bundle, '--', '--locked');

  const output = path.join(work, version);
  fs.mkdirSync(output, { recursive: true });
  return platform.collect(output, version);
}

function serve(packageFile) {
  const good = fs.readFileSync(packageFile);
  const tampered = Buffer.from(good);
  tampered[Math.floor(tampered.length / 2)] ^= 0xff;
  const signature = fs.readFileSync(`${packageFile}.sig`, 'utf8');
  const scenarios = [
    { version: NEW_VERSION, file: 'tampered' },
    { version: '99.0.1', file: 'good' },
    { version: NEW_VERSION, file: 'good' },
  ];
  let checks = 0;

  const server = http.createServer((request, response) => {
    if (request.url === '/latest.json') {
      const { version, file } = scenarios[Math.min(checks, scenarios.length - 1)];
      checks += 1;
      const entry = { url: `http://127.0.0.1:${PORT}/${file}`, signature };
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          version,
          notes: '<b>update test</b>',
          platforms: Object.fromEntries(platform.keys.map((key) => [key, entry])),
        }),
      );
    } else if (request.url === '/good' || request.url === '/tampered') {
      const body = request.url === '/good' ? good : tampered;
      response.setHeader('content-length', body.length);
      response.end(body);
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  return new Promise((resolve) => {
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

function readEvents(dataDir) {
  try {
    const raw = fs.readFileSync(path.join(dataDir, 'playback-positions.json'), 'utf8');
    return JSON.parse(raw)
      .items.map((item) => JSON.parse(item.path))
      .reverse();
  } catch {
    return [];
  }
}

function assert(condition, message, events) {
  if (condition) {
    console.log(`통과: ${message}`);
    return;
  }
  console.error(`실패: ${message}`);
  console.error(JSON.stringify(events, null, 2));
  process.exitCode = 1;
}

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

const key = path.join(work, 'test.key');
tauri('signer', 'generate', '--ci', '--password', '', '--write-keys', key);
const publicKey = fs.readFileSync(`${key}.pub`, 'utf8').trim();

const oldPackage = buildVersion(OLD_VERSION, publicKey);
const newPackage = buildVersion(NEW_VERSION, publicKey);
tauri('signer', 'sign', '--private-key-path', key, '--password', '', '--app-version', NEW_VERSION, newPackage);

const app = platform.install(oldPackage);
const dataDir = platform.dataDir();
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

// 소리가 없는 짧은 WAV 파일을 최근 파일로 등록한다.
const media = path.join(work, 'kept.wav');
const samples = Buffer.alloc(8000 * 60, 128);
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + samples.length, 4);
header.write('WAVEfmt ', 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(8000, 24);
header.writeUInt32LE(8000, 28);
header.writeUInt16LE(1, 32);
header.writeUInt16LE(8, 34);
header.write('data', 36);
header.writeUInt32LE(samples.length, 40);
fs.writeFileSync(media, Buffer.concat([header, samples]));
fs.writeFileSync(
  path.join(dataDir, 'recent-media.json'),
  JSON.stringify({ items: [{ path: media, displayName: 'kept.wav', lastOpenedAt: 1 }] }),
);

const server = await serve(newPackage);
const child = spawn(app, [], { stdio: 'inherit', detached: process.platform !== 'win32' });
child.on('error', (error) => console.error(error));

const startedAt = Date.now();
let events = [];
const updated = () => events.find((item) => item.event === 'start' && item.version === NEW_VERSION);
while (!updated() && Date.now() - startedAt < TIMEOUT_MS) {
  await wait(1000);
  events = readEvents(dataDir);
}
await wait(3000);
events = readEvents(dataDir);

const first = events.find((item) => item.event === 'start');
const rejected = events.filter((item) => item.event === 'rejected');
const last = updated();
const mpvStarted = events.some((item) => item.event === 'mpv-started');

assert(first?.version === OLD_VERSION && first.isFirstRun, '이전 버전 실행', events);
assert(
  rejected.length === 2 &&
    rejected.every((item) => item.message.includes('signature could not be verified')),
  '변조된 파일과 버전을 속인 파일 거부',
  events,
);
assert(last, '새 버전으로 업데이트하고 다시 시작', events);
assert(last?.language === 'en' && last.autoUpdateCheck, '설정 유지', events);
assert(last?.recent.includes('kept.wav'), '최근 파일 유지', events);
assert(
  events.some((item) => item.event === 'start' && item.version === OLD_VERSION),
  '재생 기록 유지',
  events,
);
console.log(`업데이트 중 mpv 실행: ${mpvStarted ? '예' : '아니오 (mpv 없음)'}`);

platform.stop();
await wait(1500);
platform.remove();
server.close();
await wait(1500);
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(work, { recursive: true, force: true });
