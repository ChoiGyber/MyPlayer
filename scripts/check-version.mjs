// package.json, Cargo.toml, tauri.conf.json의 버전이 같은지 확인한다.
// 사용법: node scripts/check-version.mjs [vX.Y.Z]
import fs from 'node:fs';

const versions = {
  'package.json': JSON.parse(fs.readFileSync('package.json', 'utf8')).version,
  'src-tauri/Cargo.toml': fs
    .readFileSync('src-tauri/Cargo.toml', 'utf8')
    .match(/^version = "([^"]+)"/m)?.[1],
  'src-tauri/tauri.conf.json': JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'))
    .version,
};
const tag = process.argv[2];
if (tag) versions.tag = tag.replace(/^v/, '');

if (new Set(Object.values(versions)).size !== 1) {
  console.error('버전이 서로 다릅니다.', versions);
  process.exit(1);
}
console.log(versions['package.json']);
