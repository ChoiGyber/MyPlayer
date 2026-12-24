use std::{
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::media::{display_path, normalize_existing_file, normalize_subtitle_file};

type CommandResult<T> = Result<T, String>;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvStatus {
    is_running: bool,
    is_playing: bool,
    current_time: f64,
    duration: f64,
    volume: f64,
    speed: f64,
    width: Option<f64>,
    height: Option<f64>,
    path: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MpvResponse {
    data: Option<Value>,
    #[serde(default)]
    error: Option<String>,
    request_id: Option<u64>,
}

#[derive(Debug)]
struct MpvController {
    child: Option<Child>,
    /// 앱이 강제로 종료되어 이 핸들이 닫히면 Windows가 mpv도 함께 종료한다.
    #[cfg(windows)]
    job: Option<std::os::windows::io::OwnedHandle>,
    endpoint: Option<IpcEndpoint>,
    next_request_id: u64,
}

impl Default for MpvController {
    fn default() -> Self {
        Self {
            child: None,
            #[cfg(windows)]
            job: None,
            endpoint: None,
            next_request_id: 1,
        }
    }
}

static MPV: OnceLock<Mutex<MpvController>> = OnceLock::new();

#[tauri::command]
pub fn mpv_open_media(path: String, start_seconds: Option<f64>) -> CommandResult<MpvStatus> {
    let media_path = normalize_existing_file(&path)?;

    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["loadfile", display_path(&media_path), "replace"]))?;
    mpv.command(json!(["set_property", "pause", false]))?;

    // 이어보기: 파일 로드가 끝날 때까지 잠시 재시도하며 저장된 위치로 이동한다 (best effort).
    if let Some(start) = start_seconds.filter(|seconds| *seconds > 0.0) {
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if mpv
                .command(json!(["set_property", "time-pos", start]))
                .is_ok()
            {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }

    mpv.status()
}

#[tauri::command]
pub fn mpv_toggle_playback() -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["cycle", "pause"]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_restart() -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["set_property", "time-pos", 0]))?;
    mpv.command(json!(["set_property", "pause", false]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_seek_relative(seconds: f64) -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["seek", seconds, "relative", "exact"]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_seek_absolute(seconds: f64) -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["set_property", "time-pos", seconds.max(0.0)]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_set_volume(volume: f64) -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["set_property", "volume", volume.clamp(0.0, 100.0)]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_set_speed(speed: f64) -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["set_property", "speed", speed.clamp(0.25, 4.0)]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_load_subtitle(path: String) -> CommandResult<MpvStatus> {
    let subtitle_path = normalize_subtitle_file(&path)?;
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["sub-add", display_path(&subtitle_path), "select"]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_disable_subtitle() -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.command(json!(["set_property", "sid", "no"]))?;
    mpv.status()
}

#[tauri::command]
pub fn mpv_get_status() -> CommandResult<MpvStatus> {
    let mut mpv = controller()?;
    mpv.ensure_running()?;
    mpv.status()
}

pub fn shutdown_mpv() {
    if let Some(lock) = MPV.get() {
        if let Ok(mut mpv) = lock.lock() {
            let _ = mpv.command(json!(["quit"]));
            if let Some(mut child) = mpv.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            mpv.endpoint = None;
        }
    }
}

fn controller() -> CommandResult<std::sync::MutexGuard<'static, MpvController>> {
    MPV.get_or_init(|| Mutex::new(MpvController::default()))
        .lock()
        .map_err(|_| "mpv controller lock failed".to_string())
}

impl MpvController {
    fn ensure_running(&mut self) -> CommandResult<()> {
        if let Some(child) = &mut self.child {
            if child
                .try_wait()
                .map_err(|error| error.to_string())?
                .is_none()
            {
                return Ok(());
            }
        }

        let mpv_path = find_mpv_exe()?;
        self.spawn(&mpv_path, &[])
    }

    fn spawn(&mut self, mpv_path: &Path, extra_args: &[&str]) -> CommandResult<()> {
        self.child = None;
        let endpoint = IpcEndpoint::create().map_err(|error| error.to_string())?;

        let mut command = Command::new(mpv_path);
        command
            .arg("--idle=yes")
            .arg("--force-window=yes")
            .arg("--keep-open=yes")
            .arg("--no-config")
            .arg("--osc=no")
            .arg("--terminal=no")
            .arg("--msg-level=all=no")
            // 미디어 파일은 신뢰할 수 없는 입력이므로, 파일이 가리키는 외부 주소나
            // 다른 파일을 따라가지 않고 외부 다운로더도 실행하지 않는다.
            .arg("--access-references=no")
            .arg("--ytdl=no")
            .arg(format!("--input-ipc-server={}", endpoint.address()))
            .args(extra_args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        // 앱을 실행한 폴더의 DLL이 로드되지 않도록 작업 폴더를 mpv 폴더로 고정한다.
        if let Some(mpv_dir) = mpv_path.parent() {
            command.current_dir(mpv_dir);
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        // AppImage가 자신의 라이브러리 경로를 넘기면 시스템 mpv가 잘못된 라이브러리를 읽는다.
        #[cfg(target_os = "linux")]
        if std::env::var_os("APPDIR").is_some() {
            command.env_remove("LD_LIBRARY_PATH");
        }

        let child = command.spawn().map_err(|error| {
            format!(
                "mpv를 실행하지 못했습니다: {} ({})",
                display_path(mpv_path),
                error
            )
        })?;
        #[cfg(windows)]
        {
            self.job = end_with_app(&child)
                .inspect_err(|error| log::warn!("failed to bind mpv to the app: {error}"))
                .ok();
        }
        self.child = Some(child);
        self.endpoint = Some(endpoint);

        self.wait_for_ipc()
    }

    fn wait_for_ipc(&mut self) -> CommandResult<()> {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            if self.command(json!(["get_property", "idle-active"])).is_ok() {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(100));
        }

        Err("mpv IPC 연결 시간이 초과되었습니다.".to_string())
    }

    fn command(&mut self, command: Value) -> CommandResult<Option<Value>> {
        let request_id = self.next_request_id;
        self.next_request_id += 1;

        let payload = json!({
            "command": command,
            "request_id": request_id,
        });

        let (Some(endpoint), Some(child)) = (&self.endpoint, &self.child) else {
            return Err("mpv가 실행 중이 아닙니다.".to_string());
        };
        let mut pipe = endpoint
            .connect(child.id())
            .map_err(|error| error.to_string())?;
        writeln!(pipe, "{payload}").map_err(|error| error.to_string())?;
        pipe.flush().map_err(|error| error.to_string())?;

        let mut reader = BufReader::new(pipe);
        let mut line = String::new();
        loop {
            line.clear();
            let read = reader
                .read_line(&mut line)
                .map_err(|error| error.to_string())?;
            if read == 0 {
                return Err("mpv IPC 응답이 비어 있습니다.".to_string());
            }

            let response = match serde_json::from_str::<MpvResponse>(&line) {
                Ok(response) => response,
                Err(_) => continue,
            };
            if response.request_id != Some(request_id) {
                continue;
            }

            match response.error.as_deref() {
                Some("success") => return Ok(response.data),
                Some(other) => return Err(format!("mpv command failed: {}", other)),
                None => continue,
            }
        }
    }

    fn get_property(&mut self, name: &str) -> CommandResult<Option<Value>> {
        // 파일 로드 직후 등 속성이 아직 없을 때는 에러 대신 None을 돌려줘
        // status() 전체(및 프론트엔드 폴링)가 실패하지 않도록 한다.
        match self.command(json!(["get_property", name])) {
            Ok(value) => Ok(value),
            Err(error) if error.contains("property unavailable") => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn status(&mut self) -> CommandResult<MpvStatus> {
        let pause = self
            .get_property("pause")?
            .and_then(|value| value.as_bool())
            .unwrap_or(true);
        let idle = self
            .get_property("idle-active")?
            .and_then(|value| value.as_bool())
            .unwrap_or(true);
        let current_time = self
            .get_property("time-pos")?
            .and_then(|value| value.as_f64())
            .unwrap_or(0.0);
        let duration = self
            .get_property("duration")?
            .and_then(|value| value.as_f64())
            .unwrap_or(0.0);
        let volume = self
            .get_property("volume")?
            .and_then(|value| value.as_f64())
            .unwrap_or(100.0);
        let speed = self
            .get_property("speed")?
            .and_then(|value| value.as_f64())
            .unwrap_or(1.0);
        let width = self
            .get_property("video-params/w")?
            .and_then(|value| value.as_f64());
        let height = self
            .get_property("video-params/h")?
            .and_then(|value| value.as_f64());
        let path = self
            .get_property("path")?
            .and_then(|value| value.as_str().map(str::to_string));

        Ok(MpvStatus {
            is_running: self.child.is_some(),
            is_playing: !pause && !idle,
            current_time,
            duration,
            volume,
            speed,
            width,
            height,
            path,
        })
    }
}

/// mpv와 명령을 주고받는 통로. Windows는 named pipe, macOS와 Linux는 Unix socket을 쓴다.
#[derive(Debug)]
struct IpcEndpoint {
    path: PathBuf,
}

#[cfg(windows)]
impl IpcEndpoint {
    /// 다른 프로그램이 같은 이름의 pipe를 먼저 만들지 못하도록 예측할 수 없는 이름을 쓴다.
    fn create() -> io::Result<Self> {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
        let suffix: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();

        Ok(Self {
            path: PathBuf::from(format!(r"\\.\pipe\myplayer-mpv-{suffix}")),
        })
    }

    /// 연결한 상대가 직접 실행한 mpv인지 확인한다.
    fn connect(&self, server_pid: u32) -> io::Result<impl Read + Write> {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;

        // pipe 서버가 이 앱의 권한을 빌려 쓰지 못하게 한다 (SECURITY_IDENTIFICATION).
        const SECURITY_IDENTIFICATION: u32 = 0x0001_0000;

        let pipe = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .security_qos_flags(SECURITY_IDENTIFICATION)
            .open(&self.path)?;

        let mut actual_pid = 0;
        // SAFETY: 열려 있는 pipe 핸들과 유효한 u32 포인터를 넘긴다.
        let succeeded =
            unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle() as _, &mut actual_pid) };
        if succeeded == 0 {
            return Err(io::Error::last_os_error());
        }
        if actual_pid != server_pid {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "mpv가 아닌 프로그램이 응답했습니다.",
            ));
        }

        Ok(pipe)
    }
}

#[cfg(unix)]
impl IpcEndpoint {
    /// 다른 사용자가 mpv를 조작하지 못하도록 본인만 접근할 수 있는 새 폴더에 socket을 만든다.
    fn create() -> io::Result<Self> {
        use std::os::unix::fs::DirBuilderExt;

        let base = std::env::temp_dir();
        for attempt in 0..100 {
            let directory = base.join(format!("myplayer-{}-{attempt}", std::process::id()));
            match std::fs::DirBuilder::new().mode(0o700).create(&directory) {
                Ok(()) => {
                    return Ok(Self {
                        path: directory.join("mpv.sock"),
                    })
                }
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }

        Err(io::Error::from(io::ErrorKind::AlreadyExists))
    }

    /// socket이 본인만 접근할 수 있는 폴더에 있으므로 상대를 따로 확인하지 않는다.
    fn connect(&self, _server_pid: u32) -> io::Result<impl Read + Write> {
        std::os::unix::net::UnixStream::connect(&self.path)
    }
}

#[cfg(unix)]
impl Drop for IpcEndpoint {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        if let Some(directory) = self.path.parent() {
            let _ = std::fs::remove_dir(directory);
        }
    }
}

impl IpcEndpoint {
    fn address(&self) -> String {
        display_path(&self.path)
    }
}

/// 앱이 정리 과정 없이 종료되어도 mpv가 남지 않게 한다.
/// 남은 mpv는 자신의 실행 파일을 잠가서 새 버전의 설치를 막는다.
#[cfg(windows)]
fn end_with_app(child: &Child) -> io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    // SAFETY: 이름과 보안 속성이 없는 새 job을 만들고, 성공한 핸들의 소유권을 가져온다.
    let job = unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        OwnedHandle::from_raw_handle(handle as _)
    };

    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: 열려 있는 핸들과, 종류에 맞는 구조체의 포인터와 크기를 넘긴다.
    let succeeded = unsafe {
        SetInformationJobObject(
            job.as_raw_handle() as _,
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of_val(&limits) as u32,
        ) != 0
            && AssignProcessToJobObject(job.as_raw_handle() as _, child.as_raw_handle() as _) != 0
    };
    if succeeded {
        Ok(job)
    } else {
        Err(io::Error::last_os_error())
    }
}

fn find_mpv_exe() -> CommandResult<PathBuf> {
    mpv_search_paths()
        .into_iter()
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| MPV_NOT_FOUND.to_string())
}

#[cfg(windows)]
const MPV_NOT_FOUND: &str = "mpv.exe를 찾지 못했습니다. 포터블 폴더의 MyPlayerRuntime\\mpv\\mpv.exe 위치에 mpv를 넣어 주세요.";
#[cfg(target_os = "macos")]
const MPV_NOT_FOUND: &str =
    "mpv를 찾지 못했습니다. 터미널에서 'brew install mpv'로 설치한 뒤 다시 시도해 주세요.";
#[cfg(all(unix, not(target_os = "macos")))]
const MPV_NOT_FOUND: &str =
    "mpv를 찾지 못했습니다. 배포판의 패키지 관리자로 mpv를 설치한 뒤 다시 시도해 주세요. (예: sudo apt install mpv)";

#[cfg(windows)]
fn mpv_search_paths() -> Vec<PathBuf> {
    let exe_path = std::env::current_exe().ok();
    let exe_dir = exe_path.as_deref().and_then(Path::parent);

    // 작업 폴더는 사용자가 연 임의의 폴더일 수 있으므로 개발 빌드에서만 탐색한다.
    let current_dir = if cfg!(debug_assertions) {
        std::env::current_dir().ok()
    } else {
        None
    };

    mpv_candidates(exe_dir, current_dir.as_deref())
}

/// PATH는 외부에서 바꿀 수 있으므로 사용하지 않고, 패키지 관리자가 설치하는 경로만 확인한다.
#[cfg(unix)]
fn mpv_search_paths() -> Vec<PathBuf> {
    let paths: &[&str] = if cfg!(target_os = "macos") {
        &[
            "/opt/homebrew/bin/mpv",
            "/usr/local/bin/mpv",
            "/opt/local/bin/mpv",
            "/Applications/mpv.app/Contents/MacOS/mpv",
        ]
    } else {
        &["/usr/bin/mpv", "/usr/local/bin/mpv"]
    };

    paths.iter().map(PathBuf::from).collect()
}

#[cfg(windows)]
fn mpv_candidates(exe_dir: Option<&Path>, current_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    if let Some(dir) = exe_dir {
        candidates.push(dir.join("MyPlayerRuntime").join("mpv").join("mpv.exe"));
        candidates.push(dir.join("mpv").join("mpv.exe"));
        candidates.push(dir.join("mpv.exe"));
    }

    if let Some(dir) = current_dir {
        candidates.push(dir.join("MyPlayerRuntime").join("mpv").join("mpv.exe"));
        candidates.push(dir.join("tools").join("mpv").join("mpv.exe"));
    }

    candidates
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn candidates_stay_inside_app_dir_without_current_dir() {
        let app_dir = Path::new("app");
        let candidates = mpv_candidates(Some(app_dir), None);

        assert_eq!(candidates.len(), 3);
        assert!(candidates.iter().all(|path| path.starts_with(app_dir)));
    }

    #[cfg(windows)]
    #[test]
    fn app_dir_is_searched_before_current_dir() {
        let candidates = mpv_candidates(Some(Path::new("app")), Some(Path::new("work")));

        assert!(candidates[0].starts_with("app"));
        assert!(candidates[3].starts_with("work"));
    }
    #[cfg(windows)]
    #[test]
    fn pipe_names_are_unpredictable() {
        let first = IpcEndpoint::create().unwrap().address();
        let second = IpcEndpoint::create().unwrap().address();

        assert_ne!(first, second);
        assert!(first.len() > 32);
    }

    #[cfg(unix)]
    #[test]
    fn search_paths_are_absolute() {
        assert!(mpv_search_paths().iter().all(|path| path.is_absolute()));
    }

    #[cfg(unix)]
    #[test]
    fn socket_directory_is_private_and_removed() {
        use std::os::unix::fs::PermissionsExt;

        let endpoint = IpcEndpoint::create().unwrap();
        let directory = endpoint.path.parent().unwrap().to_path_buf();
        let mode = std::fs::metadata(&directory).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700);

        drop(endpoint);
        assert!(!directory.exists());
    }

    /// 무음 WAV 파일. 실제 mpv로 재생 조작을 확인할 때 쓴다.
    fn silent_wav(seconds: u32) -> Vec<u8> {
        let rate: u32 = 8000;
        let size = rate * seconds;
        let mut wav = Vec::new();
        wav.extend(b"RIFF");
        wav.extend((36 + size).to_le_bytes());
        wav.extend(b"WAVEfmt ");
        wav.extend(16u32.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(rate.to_le_bytes());
        wav.extend(rate.to_le_bytes());
        wav.extend(1u16.to_le_bytes());
        wav.extend(8u16.to_le_bytes());
        wav.extend(b"data");
        wav.extend(size.to_le_bytes());
        wav.resize(wav.len() + size as usize, 128);
        wav
    }

    /// 실제 mpv가 필요하다: MYPLAYER_TEST_MPV=<mpv 경로> cargo test -- --ignored
    #[test]
    #[ignore = "requires mpv"]
    fn controls_real_mpv() {
        let mpv_path = std::env::var_os("MYPLAYER_TEST_MPV")
            .map(PathBuf::from)
            .unwrap_or_else(|| find_mpv_exe().unwrap());
        let media = std::env::temp_dir().join(format!("myplayer-ipc-{}.wav", std::process::id()));
        std::fs::write(&media, silent_wav(20)).unwrap();

        let mut mpv = MpvController::default();
        mpv.spawn(&mpv_path, &["--vo=null", "--ao=null", "--force-window=no"])
            .unwrap();

        mpv.command(json!(["loadfile", display_path(&media), "replace"]))
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while mpv.status().unwrap().duration <= 0.0 {
            assert!(Instant::now() < deadline, "media was not loaded");
            thread::sleep(Duration::from_millis(100));
        }

        #[cfg(windows)]
        {
            let endpoint = mpv.endpoint.as_ref().unwrap();
            let error = endpoint.connect(std::process::id()).err().unwrap();
            assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
        }

        mpv.command(json!(["set_property", "pause", true])).unwrap();
        mpv.command(json!(["seek", 12, "absolute", "exact"]))
            .unwrap();
        mpv.command(json!(["set_property", "volume", 35])).unwrap();
        mpv.command(json!(["set_property", "speed", 1.5])).unwrap();
        thread::sleep(Duration::from_millis(500));

        let status = mpv.status().unwrap();
        assert!(status.is_running && !status.is_playing);
        assert!((status.duration - 20.0).abs() < 0.5, "{status:?}");
        assert!((status.current_time - 12.0).abs() < 0.5, "{status:?}");
        assert_eq!((status.volume, status.speed), (35.0, 1.5));

        let mut child = mpv.child.take().unwrap();
        // 앱이 강제로 종료되면 핸들이 닫히므로, 종료 명령 없이도 mpv가 끝나야 한다.
        #[cfg(windows)]
        {
            drop(mpv.job.take().expect("mpv is not bound to the app"));
            let deadline = Instant::now() + Duration::from_secs(5);
            while child.try_wait().unwrap().is_none() {
                assert!(Instant::now() < deadline, "mpv outlived the app");
                thread::sleep(Duration::from_millis(50));
            }
        }
        let _ = child.kill();
        let _ = child.wait();
        let _ = std::fs::remove_file(&media);
    }
}
