// 공용 빌드 서버의 계정은 개인정보가 아니므로 제외한다.
const PUBLIC_ACCOUNTS = new Set(['runner', 'runneradmin', 'shared', 'public', 'default', 'name', 'user']);
const HOME_PATH = /(?:[A-Za-z]:[\\/]+Users|\/Users|\/home)[\\/]+([A-Za-z0-9][\w.-]*)[\\/]/g;

/** 문자열에서 개인 사용자 폴더 경로를 찾는다. */
export function personalPaths(text) {
  return [...text.matchAll(HOME_PATH)]
    .filter((match) => !PUBLIC_ACCOUNTS.has(match[1].toLowerCase()))
    .map((match) => match[0]);
}
