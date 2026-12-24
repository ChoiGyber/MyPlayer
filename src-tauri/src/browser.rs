//! 브라우저로 여는 주소는 모두 여기에서 정한다. 화면에서는 주소나 내용을 지정할 수 없다.

use tauri::{AppHandle, Url};

const RELEASE_PAGE: &str = "https://github.com/ChoiGyber/MyPlayer/releases/latest";
const ISSUE_PAGE: &str = "https://github.com/ChoiGyber/MyPlayer/issues/new";
/// `.github/ISSUE_TEMPLATE`에 있는 양식. `version`과 `os`는 이 양식의 항목 이름이다.
const ISSUE_TEMPLATE: &str = "bug_report.yml";
const MAX_OS_CHARS: usize = 80;

#[tauri::command(async)]
pub fn open_release_page(app: AppHandle) -> Result<(), String> {
    open_url(&app, RELEASE_PAGE)
}

/// 앱 버전과 운영체제만 채운 신고 화면을 연다. 제출은 사용자가 내용을 확인한 뒤 직접 한다.
#[tauri::command(async)]
pub fn open_issue_page(app: AppHandle) -> Result<(), String> {
    let version = app.package_info().version.to_string();
    open_url(&app, issue_url(&version, &os_description())?.as_str())
}

fn issue_url(version: &str, os: &str) -> Result<Url, String> {
    Url::parse_with_params(
        ISSUE_PAGE,
        [
            ("template", ISSUE_TEMPLATE),
            ("version", version),
            ("os", os),
        ],
    )
    .map_err(|error| error.to_string())
}

/// 운영체제의 이름, 버전, CPU 종류. 컴퓨터나 사용자를 구분하는 정보는 넣지 않는다.
fn os_description() -> String {
    let name: String = os_name()
        .chars()
        .filter(|character| !character.is_control())
        .take(MAX_OS_CHARS)
        .collect();
    format!("{} ({})", name.trim(), std::env::consts::ARCH)
}

#[cfg(windows)]
fn os_name() -> String {
    let build = windows_version::OsVersion::current().build;
    let edition = match build {
        _ if windows_version::is_server() => "Server",
        22000.. => "11",
        _ => "10",
    };
    format!("Windows {edition} build {build}")
}

#[cfg(target_os = "macos")]
fn os_name() -> String {
    let version = std::process::Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .unwrap_or_default();
    format!("macOS {version}")
}

#[cfg(target_os = "linux")]
fn os_name() -> String {
    std::fs::read_to_string("/etc/os-release")
        .ok()
        .and_then(|text| {
            text.lines()
                .find_map(|line| line.strip_prefix("PRETTY_NAME="))
                .map(|name| name.trim_matches(['"', '\'']).to_string())
        })
        .unwrap_or_else(|| "Linux".to_string())
}

fn open_url(app: &AppHandle, url: &str) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if let Some(app_dir) = std::env::var_os("APPDIR") {
        return open_outside_app_image(&app_dir, url);
    }

    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

/// AppImage가 자신의 라이브러리 경로를 넘기면 시스템 브라우저가 잘못된 라이브러리를 읽는다.
#[cfg(target_os = "linux")]
fn open_outside_app_image(app_dir: &std::ffi::OsStr, url: &str) -> Result<(), String> {
    let app_dir = app_dir.to_string_lossy();
    let mut last_error = "no browser launcher was found".to_string();
    for mut command in open::commands(url) {
        for (name, value) in std::env::vars_os() {
            match without_app_image_paths(&value.to_string_lossy(), &app_dir) {
                Some(kept) if kept.is_empty() => command.env_remove(name),
                Some(kept) => command.env(name, kept),
                None => continue,
            };
        }
        // 작업 폴더도 AppImage 안에 있으므로, 앱이 끝난 뒤에도 남아 있는 폴더로 바꾼다.
        match launch(command.current_dir("/")) {
            Ok(()) => return Ok(()),
            Err(error) => last_error = error.to_string(),
        }
    }
    Err(last_error)
}

/// 곧바로 실패하면 오류를 돌려주어 다음 프로그램으로 열 수 있게 한다.
/// 잠시 뒤에도 실행 중이면 브라우저를 연 것으로 본다.
#[cfg(target_os = "linux")]
fn launch(command: &mut std::process::Command) -> std::io::Result<()> {
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        // 앱을 실행한 터미널에서 Ctrl+C를 눌러도 브라우저가 함께 끝나지 않게 한다.
        .process_group(0)
        .spawn()?;

    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(1) {
        match child.try_wait()? {
            Some(status) if status.success() => return Ok(()),
            Some(status) => return Err(std::io::Error::other(status.to_string())),
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    }
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// 값에서 AppImage 안의 경로를 뺀 나머지. 뺄 경로가 없으면 `None`이다.
#[cfg(any(target_os = "linux", test))]
fn without_app_image_paths(value: &str, app_dir: &str) -> Option<String> {
    let app_dir = app_dir.trim_end_matches('/');
    if app_dir.is_empty() || !value.contains(app_dir) {
        return None;
    }
    let kept: Vec<&str> = value
        .split(':')
        .filter(|entry| !entry.is_empty() && !entry.contains(app_dir))
        .collect();
    Some(kept.join(":"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn issue_url_contains_only_the_version_and_os() {
        let url = issue_url("1.2.3", &os_description()).unwrap();
        assert!(url
            .as_str()
            .starts_with("https://github.com/ChoiGyber/MyPlayer/issues/new?"));

        let pairs: Vec<_> = url.query_pairs().into_owned().collect();
        let names: Vec<_> = pairs.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(names, ["template", "version", "os"]);
        assert_eq!(pairs[1].1, "1.2.3");
        assert_eq!(pairs[2].1, os_description());
    }

    #[test]
    fn values_cannot_add_fields_to_the_issue_url() {
        let url = issue_url("1.0.0", "Linux & more=1#x").unwrap();
        assert_eq!(url.query_pairs().count(), 3);
        assert!(url.fragment().is_none());
    }

    #[test]
    fn os_description_has_only_the_name_version_and_cpu() {
        let expected = if cfg!(windows) {
            r"^Windows (10|11|Server) build \d+ \(\w+\)$"
        } else if cfg!(target_os = "macos") {
            r"^macOS \d+(\.\d+)* \(\w+\)$"
        } else {
            // 배포판마다 이름의 형식이 다르다. (예: Ubuntu 24.04.1 LTS, Debian GNU/Linux 12)
            r"^\S.* \(\w+\)$"
        };
        let description = os_description();
        assert!(
            regex::Regex::new(expected).unwrap().is_match(&description),
            "{description}"
        );
        assert!(description.chars().count() < 2 * MAX_OS_CHARS);
    }

    #[test]
    fn os_description_has_no_personal_information() {
        let description = os_description();
        for name in ["HOME", "USERPROFILE", "COMPUTERNAME", "HOSTNAME"] {
            if let Ok(value) = std::env::var(name) {
                assert!(value.is_empty() || !description.contains(&value), "{name}");
            }
        }
        for name in ["USER", "USERNAME"] {
            if let Ok(value) = std::env::var(name) {
                let mut words = description.split([' ', '(', ')']);
                assert!(
                    value.is_empty() || words.all(|word| word != value),
                    "{name}"
                );
            }
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_launchers_that_fail_right_away_are_reported() {
        use std::process::Command;
        use std::time::{Duration, Instant};

        assert!(launch(&mut Command::new("false")).is_err());
        assert!(launch(&mut Command::new("/nonexistent/xdg-open")).is_err());
        assert!(launch(&mut Command::new("true")).is_ok());

        // 브라우저가 열려 있는 동안 끝나지 않는 프로그램은 기다리지 않는다.
        let started = Instant::now();
        assert!(launch(Command::new("sleep").arg("5")).is_ok());
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn app_image_paths_are_not_passed_to_the_browser() {
        let app_dir = "/tmp/.mount_MyPlay";
        let clean = |value| without_app_image_paths(value, app_dir);

        assert_eq!(clean("/tmp/.mount_MyPlay/usr/lib"), Some(String::new()));
        assert_eq!(
            clean("/tmp/.mount_MyPlay/usr/bin:/usr/bin:/bin"),
            Some("/usr/bin:/bin".to_string())
        );
        assert_eq!(clean("/usr/bin:/bin"), None);
    }
}
