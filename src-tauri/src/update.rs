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
    let update = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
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
        can_install: can_install(),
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
    if !can_install() {
        return Err(UpdateError::NotReady);
    }
    // 확인할 때 쓴 짧은 제한 시간을 큰 파일을 받을 때는 적용하지 않는다.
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

    // 실행 중인 mpv 파일은 교체할 수 없으므로 먼저 종료한다.
    crate::mpv::shutdown_mpv();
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
fn can_install() -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };

    #[cfg(windows)]
    {
        // 설치 프로그램으로 설치하지 않은 복사본은 교체되지 않는다.
        exe.parent()
            .is_some_and(|directory| directory.join("uninstall.exe").is_file())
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
        // deb는 패키지 관리자가 관리하므로 AppImage만 교체한다.
        let _ = exe;
        std::env::var_os("APPIMAGE").is_some()
    }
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
