use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Error, Update, UpdaterExt};

const RELEASE_PAGE: &str = "https://github.com/ChoiGyber/MyPlayer/releases/latest";
const PROGRESS_EVENT: &str = "update-progress";
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
/// 연결은 유지되지만 데이터가 오지 않는 상태를 이 시간까지만 기다린다.
const STALL_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_NOTES_CHARS: usize = 4000;

/// 확인한 업데이트와 서명 검증을 마친 파일. 화면에는 버전과 설명만 전달한다.
#[derive(Default)]
pub struct UpdateState(Mutex<Pending>);

#[derive(Default)]
struct Pending {
    update: Option<Update>,
    package: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    notes: String,
    can_install: bool,
}

#[derive(Debug, Clone, Serialize)]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

/// 화면에서 언어에 맞는 안내를 고를 수 있도록 오류의 종류만 전달한다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum UpdateError {
    CheckFailed,
    DownloadFailed,
    SignatureInvalid,
    InstallFailed,
    NotReady,
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<Option<UpdateInfo>, UpdateError> {
    let exiting_app = app.clone();
    let update = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .configure_client(|client| client.read_timeout(STALL_TIMEOUT))
        // Windows에서 설치 프로그램을 실행하기 직전에 호출된다. 실행 중인 mpv 파일은
        // 교체할 수 없으므로 먼저 종료한다. 다른 운영체제에서는 앱이 끝날 때 종료한다.
        .on_before_exit(move || {
            crate::mpv::shutdown_mpv();
            exiting_app.cleanup_before_exit();
        })
        .build()
        .map_err(|error| failed(UpdateError::CheckFailed, &error))?
        .check()
        .await
        .map_err(|error| failed(UpdateError::CheckFailed, &error))?;

    let info = update.as_ref().map(|update| UpdateInfo {
        version: update.version.clone(),
        notes: update
            .body
            .as_deref()
            .unwrap_or_default()
            .chars()
            .take(MAX_NOTES_CHARS)
            .collect(),
        can_install: can_install(&app),
    });

    *lock(&state)? = Pending {
        update,
        package: None,
    };
    Ok(info)
}

/// 업데이트 파일을 내려받고 서명과 서명된 버전을 확인한다. 이 단계에서는 설치하지 않는다.
#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<(), UpdateError> {
    let mut update = lock(&state)?.update.clone().ok_or(UpdateError::NotReady)?;
    if !can_install(&app) {
        return Err(UpdateError::NotReady);
    }
    // 확인할 때 쓴 전체 제한 시간을 큰 파일을 받을 때는 적용하지 않는다.
    update.timeout = None;

    let mut downloaded = 0;
    let mut last_emit = Instant::now();
    let package = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                if last_emit.elapsed() >= Duration::from_millis(100) || Some(downloaded) == total {
                    last_emit = Instant::now();
                    let _ = app.emit(PROGRESS_EVENT, Progress { downloaded, total });
                }
            },
            || {},
        )
        .await
        .map_err(|error| failed(download_error_kind(&error), &error))?;

    lock(&state)?.package = Some(package);
    Ok(())
}

/// 검증을 마친 파일을 설치하고 앱을 다시 시작한다. Windows에서는 설치 프로그램이 다시 시작한다.
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<(), UpdateError> {
    let (update, package) = {
        let mut pending = lock(&state)?;
        let update = pending.update.clone().ok_or(UpdateError::NotReady)?;
        (update, pending.package.take().ok_or(UpdateError::NotReady)?)
    };

    update
        .install(package)
        .map_err(|error| failed(UpdateError::InstallFailed, &error))?;
    app.restart();
}

/// 화면에서 주소를 지정할 수 없도록 정해진 페이지만 연다.
#[tauri::command]
pub fn open_release_page(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url(RELEASE_PAGE, None::<&str>)
        .map_err(|error| error.to_string())
}

/// 앱이 스스로 교체할 수 있는 방식으로 설치되었는지 확인한다.
#[cfg_attr(not(windows), allow(unused_variables))]
fn can_install(app: &AppHandle) -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };

    #[cfg(windows)]
    {
        // 설치 프로그램은 등록된 폴더에만 설치하므로, 다른 곳에 복사한 앱은 교체되지 않는다.
        let uninstaller = exe.with_file_name("uninstall.exe").canonicalize();
        let registered = registered_uninstaller(app).and_then(|path| path.canonicalize().ok());
        uninstaller.is_ok_and(|path| Some(path) == registered)
    }

    #[cfg(target_os = "macos")]
    {
        let path = exe.to_string_lossy();
        path.contains(".app/Contents/MacOS/")
            && !path.starts_with("/Volumes/")
            && !path.contains("/AppTranslocation/")
    }

    #[cfg(target_os = "linux")]
    {
        // deb는 패키지 관리자가 관리하므로 AppImage만 교체한다. 다른 AppImage에서 실행하면
        // 환경 변수가 전달되므로, 이 앱이 그 AppImage 안에 있는지도 확인한다.
        std::env::var_os("APPIMAGE").is_some()
            && std::env::var_os("APPDIR")
                .and_then(|directory| std::path::Path::new(&directory).canonicalize().ok())
                .is_some_and(|directory| exe.starts_with(directory))
    }
}

/// 설치 프로그램이 등록한 제거 프로그램의 경로. 설치 프로그램도 이 값으로 설치 위치를 정한다.
#[cfg(windows)]
fn registered_uninstaller(app: &AppHandle) -> Option<std::path::PathBuf> {
    let name = app.config().product_name.as_deref()?;
    let command = windows_registry::CURRENT_USER
        .open(format!(
            r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{name}"
        ))
        .and_then(|key| key.get_string("UninstallString"))
        .ok()?;
    Some(command.trim_matches('"').into())
}

fn download_error_kind(error: &Error) -> UpdateError {
    match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => UpdateError::SignatureInvalid,
        _ => UpdateError::DownloadFailed,
    }
}

fn failed(kind: UpdateError, error: &Error) -> UpdateError {
    log::warn!("update failed ({kind:?}): {error}");
    kind
}

fn lock<'a>(
    state: &'a State<'_, UpdateState>,
) -> Result<std::sync::MutexGuard<'a, Pending>, UpdateError> {
    state.0.lock().map_err(|_| UpdateError::NotReady)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tampered_updates_are_reported_as_signature_errors() {
        let mismatch = Error::SignedVersionMismatch {
            signed: "0.1.0".to_string(),
            announced: "9.0.0".to_string(),
        };

        assert_eq!(
            download_error_kind(&mismatch),
            UpdateError::SignatureInvalid
        );
        assert_eq!(
            download_error_kind(&Error::MissingSignedVersion),
            UpdateError::SignatureInvalid
        );
        assert_eq!(
            download_error_kind(&Error::ReleaseNotFound),
            UpdateError::DownloadFailed
        );
    }

    #[test]
    fn error_kinds_match_the_names_used_by_the_ui() {
        let name = serde_json::to_string(&UpdateError::SignatureInvalid).unwrap();
        assert_eq!(name, "\"signature-invalid\"");
    }
}
