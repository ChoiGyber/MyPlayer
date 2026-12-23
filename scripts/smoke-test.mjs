// 빌드한 앱을 실행하여 화면 스크립트, Tauri 호출, 데이터 저장이 동작하는지 확인한다.
// 화면이 시작되면 최근 파일 목록을 저장하므로, 그 파일이 새로 기록되면 성공이다.
// 사용법: node scripts/smoke-test.mjs <앱 실행 파일 경로>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP_ID = 'com.myplayer.app';
const TIMEOUT_MS = 90_000;

function dataDir(appPath) {
  switch (process.platform) {
    case 'win32':
      return path.join(path.dirname(appPath), 'MyPlayerData');
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', APP_ID);
    default:
      return path.join(
        process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
        APP_ID,
      );
  }
}

const appPath = path.resolve(process.argv[2] ?? '');
if (!process.argv[2] || !fs.existsSync(appPath)) {
  console.error('앱 실행 파일 경로가 필요합니다.');
  process.exit(2);
}

const marker = path.join(dataDir(appPath), 'recent-media.json');
const startedAt = Date.now();
const app = spawn(appPath, [], { stdio: 'inherit' });

let exitInfo = null;
app.on('error', (error) => {
  exitInfo = String(error);
});
app.on('exit', (code, signal) => {
  exitInfo = `code=${code} signal=${signal}`;
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isFresh = () => fs.existsSync(marker) && fs.statSync(marker).mtimeMs >= startedAt - 1000;

while (!isFresh() && exitInfo === null && Date.now() - startedAt < TIMEOUT_MS) {
  await wait(500);
}

const passed = isFresh();
if (passed) {
  await wait(2000);
}
const crashed = exitInfo !== null;
if (!crashed) {
  app.kill();
}

if (!passed || crashed) {
  console.error(`실패: 저장 확인=${passed}, 앱 종료=${exitInfo ?? '실행 중'}`);
  process.exit(1);
}

console.log(`성공: ${((Date.now() - startedAt) / 1000).toFixed(1)}초`);
process.exit(0);
