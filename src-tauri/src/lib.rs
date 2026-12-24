mod browser;
mod media;
mod mpv;
mod update;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::UpdateState::default())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // 저장 폴더를 준비하지 못해도 앱은 열리게 하고, 저장이 필요할 때 오류를 안내한다.
            if let Err(error) = media::init_data_dir(app.handle()) {
                log::error!("failed to prepare the data folder: {error}");
            }
            Ok(())
        })
        .on_window_event(|_window, event| {
            // Alt+F4, 작업표시줄 닫기 등 어떤 경로로 창이 닫혀도 mpv가 남지 않도록 한다.
            if matches!(event, tauri::WindowEvent::Destroyed) {
                mpv::shutdown_mpv();
            }
        })
        .invoke_handler(tauri::generate_handler![
            browser::open_issue_page,
            browser::open_release_page,
            media::close_window,
            media::get_app_settings,
            media::list_recent_files,
            media::load_subtitle,
            media::prepare_media,
            media::save_playback_position,
            media::set_app_language,
            media::set_auto_update_check,
            media::set_window_title,
            mpv::mpv_disable_subtitle,
            mpv::mpv_get_status,
            mpv::mpv_load_subtitle,
            mpv::mpv_open_media,
            mpv::mpv_restart,
            mpv::mpv_seek_absolute,
            mpv::mpv_seek_relative,
            mpv::mpv_set_speed,
            mpv::mpv_set_volume,
            mpv::mpv_toggle_playback,
            update::check_update,
            update::download_update,
            update::install_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app, event| {
            // macOS의 Cmd+Q처럼 창 닫기를 거치지 않는 종료에서도 mpv를 함께 끝낸다.
            if matches!(event, tauri::RunEvent::Exit) {
                mpv::shutdown_mpv();
            }
        });
}
