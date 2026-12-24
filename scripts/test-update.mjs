// 이전 버전이 새 버전으로 실제 업데이트되는지 확인한다.
//
// 이름과 서명 키가 다른 시험용 앱을 두 버전으로 빌드하고, 127.0.0.1에서 업데이트를 제공한다.
//   1. 연결 실패, 최신 버전 → 안내만 하고 재생에 영향을 주지 않아야 한다.
//   2. 중간에 멈춘 내려받기 → 기다리지 않고 실패로 처리해야 한다.
//   3. 내용이나 버전을 속인 파일 → 설치하지 않아야 한다.
//   4. 정상 파일 → 창을 닫은 동안에는 설치하지 않고, 설치한 뒤에는 설정과 기록을 유지해야 한다.
// 설치되지 않은 복사본은 앱 안에서 설치하지 않고 내려받기 페이지로 안내해야 한다.
// Linux에서는 '문제 신고'와 내려받기 페이지 버튼이 AppImage 밖의 브라우저를 올바르게 여는지도 확인한다.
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
const REPOSITORY = 'https://github.com/ChoiGyber/MyPlayer';
const TIMEOUT_MS = 240_000;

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
    // 설치 폴더를 통째로 복사하면 제거 프로그램도 함께 복사된다.
    copy(_file, directory) {
      fs.cpSync(this.directory, directory, { recursive: true });
      return {
        app: path.join(directory, `${NAME}.exe`),
        dataDir: path.join(directory, 'MyPlayerData'),
      };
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
    // deb처럼 AppImage 밖에 설치된 앱을, 다른 AppImage 프로그램에서 실행한 상황을 만든다.
    copy(file, directory) {
      fs.mkdirSync(path.join(directory, 'other'), { recursive: true });
      run(file, ['--appimage-extract'], { cwd: directory, stdio: 'ignore' });
      const data = path.join(directory, 'data');
      return {
        app: path.join(directory, 'squashfs-root', 'usr', 'bin', NAME),
        dataDir: path.join(data, APP_ID),
        // AppImage용으로 만든 앱은 이 폴더를 기준으로 웹뷰 파일을 찾는다.
        cwd: path.join(directory, 'squashfs-root', 'usr'),
        env: {
          XDG_DATA_HOME: data,
          APPIMAGE: file,
          APPDIR: path.join(directory, 'other'),
          MYPLAYER_TEST_BROKEN_XDG_OPEN: '1',
        },
      };
    },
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
function driver(oldVersion, clickLinks) {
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
    if (clickLinks) byId('report-problem').click();

    // 첫 실행 화면에서 자동 확인에 동의하고 언어를 고른다.
    while (byId('language-modal').classList.contains('hidden')) await wait(100);
    byId('language-modal').querySelector('[data-auto-update]').click();
    await wait(500);
    byId('choose-language-en').click();
    await wait(500);

    // 화면에서 파일을 열고, 저장된 위치가 업데이트 뒤에도 남는지 확인할 수 있게 이동한다.
    const mpv = () =>
      invoke('mpv_get_status').then(
        (status) => ({ playing: status.isPlaying, time: status.currentTime }),
        () => null,
      );
    if (recent.length > 0) {
      byId('recent-list').querySelector('button').click();
      await wait(3000);
      await invoke('mpv_seek_absolute', { seconds: 100 }).catch(() => undefined);
      await wait(1500);
    }

    const action = byId('update-action');
    const settle = async () => {
      await wait(300);
      while (action.disabled) await wait(100);
      return { message: byId('update-message').textContent, action: action.textContent };
    };
    const click = () => {
      action.click();
      return settle();
    };

    const before = await mpv();
    byId('open-update').click();
    const offline = await settle();
    await wait(1500);
    await report({ event: 'offline', ...offline, before, after: await mpv() });
    await report({ event: 'latest', ...(await click()) });

    const available = await click();
    await report({ event: 'available', ...available });
    if (available.action !== 'Update now') {
      if (clickLinks) action.click();
      return;
    }

    await report({ event: 'stalled', ...(await click()) });
    for (const event of ['tampered', 'wrong-version']) {
      await click();
      await report({ event, ...(await click()) });
    }

    // 내려받는 동안 단축키로 재생을 조작할 수 없고, 창을 닫으면 설치하지 않아야 한다.
    await click();
    action.focus();
    action.click();
    await wait(500);
    const focused = document.activeElement;
    focused.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await wait(1000);
    await report({
      event: 'keys',
      downloading: action.disabled,
      focusInside: byId('update-modal').contains(focused),
      mpv: await mpv(),
    });
    byId('close-update').click();
    const ready = await settle();
    await wait(3000);
    await report({ event: 'ready', ...ready, mpv: await mpv() });

    byId('open-update').click();
    action.click();
  })();
}

function buildVersion(version, publicKey) {
  const frontend = path.join(work, 'frontend');
  fs.rmSync(frontend, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'dist'), frontend, { recursive: true });
  fs.writeFileSync(
    path.join(frontend, 'update-test.js'),
    `(${driver})(${JSON.stringify(OLD_VERSION)}, ${process.platform === 'linux'});`,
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
    { file: 'offline' },
    { version: OLD_VERSION, file: 'good' },
    { version: NEW_VERSION, file: 'stalled' },
    { version: NEW_VERSION, file: 'tampered' },
    { version: '99.0.1', file: 'good' },
    { version: NEW_VERSION, file: 'slow' },
  ];
  let checks = 0;

  const server = http.createServer((request, response) => {
    if (request.url === '/latest.json') {
      const { version, file } = scenarios[Math.min(checks, scenarios.length - 1)];
      checks += 1;
      if (file === 'offline') {
        request.socket.destroy();
        return;
      }
      const entry = { url: `http://127.0.0.1:${PORT}/${file}`, signature };
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          version,
          notes: '<b>update test</b>',
          platforms: Object.fromEntries(platform.keys.map((key) => [key, entry])),
        }),
      );
    } else if (['/good', '/tampered', '/stalled', '/slow'].includes(request.url)) {
      const body = request.url === '/tampered' ? tampered : good;
      const half = Math.floor(body.length / 2);
      response.setHeader('content-length', body.length);
      if (request.url === '/stalled') {
        response.write(body.subarray(0, half));
      } else if (request.url === '/slow') {
        response.write(body.subarray(0, half));
        setTimeout(() => response.end(body.subarray(half)), 4000);
      } else {
        response.end(body);
      }
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  return new Promise((resolve) => {
    server.listen(PORT, '127.0.0.1', () =>
      resolve({
        restart: () => {
          checks = 0;
        },
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      }),
    );
  });
}

function readPositions(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'playback-positions.json'), 'utf8')).items;
  } catch {
    return [];
  }
}

/** 시험용 화면이 남긴 결과를 시간 순서로 읽는다. 실제 재생 위치는 제외한다. */
const readEvents = (dataDir) =>
  readPositions(dataDir)
    .filter((item) => item.path.startsWith('{'))
    .map((item) => JSON.parse(item.path))
    .reverse();

async function waitForEvent(dataDir, matches, timeout) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    const event = readEvents(dataDir).find(matches);
    if (event) return event;
    await wait(500);
  }
  return undefined;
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

// Linux에서 브라우저를 여는 프로그램을 대신하여, 전달받은 주소와 환경 변수를 기록한다.
// 복사본을 실행할 때는 xdg-open이 실패하게 하여 다음 프로그램인 gio로 여는지 확인한다.
const browserBin = path.join(work, 'bin');
const browserLog = (name) => path.join(work, name);
const readBrowserLog = (name) =>
  fs.existsSync(browserLog(name)) ? fs.readFileSync(browserLog(name), 'utf8').trim().split('\n') : [];
fs.mkdirSync(browserBin);
for (const [name, lines] of [
  [
    'xdg-open',
    [
      '[ -n "$MYPLAYER_TEST_BROKEN_XDG_OPEN" ] && exit 4',
      `echo "$1" >> '${browserLog('xdg-open.urls')}'`,
      `env > '${browserLog('xdg-open.env')}'`,
    ],
  ],
  ['gio', [`echo "$2" >> '${browserLog('gio.urls')}'`]],
]) {
  fs.writeFileSync(path.join(browserBin, name), ['#!/bin/sh', ...lines, ''].join('\n'), {
    mode: 0o755,
  });
}

function isReportPage(value) {
  if (!value) return false;
  const { origin, pathname, searchParams } = new URL(value);
  return (
    origin + pathname === `${REPOSITORY}/issues/new` &&
    [...searchParams.keys()].join() === 'template,version,os' &&
    searchParams.get('version') === OLD_VERSION &&
    searchParams.get('os').startsWith('Ubuntu')
  );
}

const server = await serve(newPackage);
const start = (file, { env, cwd } = {}) =>
  spawn(file, [], {
    cwd,
    stdio: 'inherit',
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      ...(process.platform === 'linux' && { PATH: `${browserBin}:${process.env.PATH}` }),
      ...env,
    },
  }).on('error', (error) => console.error(error));

if (platform.copy) {
  const copy = platform.copy(oldPackage, path.join(work, 'copy'));
  start(copy.app, copy);
  const available = await waitForEvent(copy.dataDir, (item) => item.event === 'available', 60_000);
  assert(
    available?.action === 'Open download page',
    '설치되지 않은 복사본은 내려받기 페이지로 안내',
    readEvents(copy.dataDir),
  );
  if (process.platform === 'linux') {
    await wait(3000);
    const opened = readBrowserLog('gio.urls');
    assert(
      opened.length === 2 && isReportPage(opened[0]) && opened[1] === `${REPOSITORY}/releases/latest`,
      '브라우저를 열지 못하면 다음 프로그램으로 신고 화면과 내려받기 페이지 열기',
      opened,
    );
  }
  platform.stop();
  await wait(1500);
  server.restart();
}

// 1초에 1장면씩 10분 길이의 작은 영상을 최근 파일로 등록한다.
const media = path.join(work, 'kept.y4m');
const frame = Buffer.concat([Buffer.from('FRAME\n'), Buffer.alloc((16 * 16 * 3) / 2, 128)]);
fs.writeFileSync(
  media,
  Buffer.concat([
    Buffer.from('YUV4MPEG2 W16 H16 F1:1 Ip A1:1 C420jpeg\n'),
    ...Array.from({ length: 600 }, () => frame),
  ]),
);
fs.writeFileSync(
  path.join(dataDir, 'recent-media.json'),
  JSON.stringify({ items: [{ path: media, displayName: 'kept.y4m', lastOpenedAt: 1 }] }),
);

start(app);
const last = await waitForEvent(
  dataDir,
  (item) => item.event === 'start' && item.version === NEW_VERSION,
  TIMEOUT_MS,
);
await wait(3000);
const events = readEvents(dataDir);
const find = (event) => events.find((item) => item.event === event);

const first = find('start');
assert(first?.version === OLD_VERSION && first.isFirstRun, '이전 버전 실행', events);

if (process.platform === 'linux') {
  const opened = readBrowserLog('xdg-open.urls');
  assert(
    opened.length === 1 && isReportPage(opened[0]),
    '버전과 운영체제만 채운 신고 화면 열기',
    opened,
  );
  // 이 AppImage가 남긴 기록인지 함께 확인한다.
  // 환경 변수의 값은 공개 로그에 남기지 않고 이름만 출력한다.
  const environment = readBrowserLog('xdg-open.env');
  const leaked = environment
    .filter((line) => line.includes('/.mount_'))
    .map((line) => line.split('=', 1)[0]);
  assert(
    environment.includes(`APPIMAGE=${fs.realpathSync(app)}`) && leaked.length === 0,
    'AppImage 경로를 브라우저에 넘기지 않음',
    leaked,
  );
}

const offline = find('offline');
const hasMpv = Boolean(offline?.before);
assert(
  offline?.message.includes('Could not check') &&
    (!hasMpv || (offline.after?.playing && offline.after.time > offline.before.time)),
  '확인에 실패하면 안내하고 재생은 계속',
  events,
);
assert(find('latest')?.message.includes('latest version'), '최신 버전 안내', events);
assert(
  find('stalled')?.message.includes('Could not download'),
  '중간에 멈춘 내려받기를 실패로 처리',
  events,
);
assert(
  ['tampered', 'wrong-version'].every((event) =>
    find(event)?.message.includes('signature could not be verified'),
  ),
  '변조된 파일과 버전을 속인 파일 거부',
  events,
);

const keys = find('keys');
assert(
  keys?.downloading && keys.focusInside && (!hasMpv || keys.mpv?.playing),
  '내려받는 동안 재생 단축키 차단',
  events,
);
const ready = find('ready');
assert(
  ready?.action === 'Install and restart' && (!hasMpv || ready.mpv?.playing),
  '창을 닫은 동안 설치하지 않고 재생은 계속',
  events,
);

assert(last, '새 버전으로 업데이트하고 다시 시작', events);
assert(last?.language === 'en' && last.autoUpdateCheck, '설정 유지', events);
assert(last?.recent.includes('kept.y4m'), '최근 파일 유지', events);
const kept = readPositions(dataDir).find((item) => item.path.endsWith('kept.y4m'));
assert(first && (!hasMpv || kept?.seconds >= 100), '재생 기록 유지', events);
console.log(`업데이트 중 mpv 실행: ${hasMpv ? '예' : '아니오 (mpv 없음)'}`);

platform.stop();
await wait(1500);
platform.remove();
server.close();
await wait(1500);
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(work, { recursive: true, force: true });
