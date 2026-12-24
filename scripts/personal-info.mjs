// 공용 빌드 서버의 계정은 개인정보가 아니므로 제외한다.
const PUBLIC_ACCOUNTS = new Set(['runner', 'runneradmin', 'shared', 'public', 'default']);

// Windows 경로만 대소문자를 구분하지 않는다. (/users/는 웹 주소에도 쓰인다)
const HOME = String.raw`(?:[A-Za-z]:[\\/]+[Uu][Ss][Ee][Rr][Ss]|\/Users|\/home)[\\/]+`;
// 한글과 공백이 들어간 계정 이름도 찾는다.
const NAME = String.raw`[\w\u0080-\uffff][\w\u0080-\uffff .-]{0,62}`;
const WITH_SEPARATOR = new RegExp(`${HOME}(${NAME})[\\\\/]`, 'g');
const AT_WORD_END = new RegExp(String.raw`${HOME}([\w\u0080-\uffff][\w\u0080-\uffff.-]{0,62})(?![\w\u0080-\uffff.\\/-])`, 'g');

function find(text, pattern) {
  return [...text.matchAll(pattern)]
    .filter((match) => !PUBLIC_ACCOUNTS.has(match[1].trim().toLowerCase()))
    .map((match) => match[0]);
}

/** 문서나 코드에서 개인 사용자 폴더 경로를 찾는다. */
export function personalPaths(text) {
  return [...find(text, WITH_SEPARATOR), ...find(text, AT_WORD_END)];
}

/** 바이너리나 UTF-16 파일의 내용을 검사할 수 있는 문자열로 바꾼다. */
export function decodeBinary(buffer) {
  // Buffer.toString('utf16le')는 어긋난 위치에서 길이가 홀수이면 Node가 비정상 종료될 수 있다.
  const utf16 = new TextDecoder('utf-16le');
  return [buffer.toString('latin1'), utf16.decode(buffer), utf16.decode(buffer.subarray(1))];
}

/** 실행 파일에서 개인 사용자 폴더 경로를 찾는다. UTF-8과 UTF-16 문자열을 모두 확인한다. */
export function personalPathsInBinary(buffer) {
  return decodeBinary(buffer).flatMap((text) => find(text, WITH_SEPARATOR));
}
