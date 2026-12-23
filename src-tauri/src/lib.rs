mod media;
mod mpv;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            media::init_data_dir(app.handle())?;
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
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
            media::close_window,
            media::get_app_settings,
            media::list_recent_files,
            media::load_subtitle,
            media::prepare_media,
            media::save_playback_position,
            media::set_app_language,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
