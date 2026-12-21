#![recursion_limit = "256"]

mod ai;
mod app_menu;
mod biometrics;
pub mod cli;
mod clipboard;
mod contacts;
mod db;
mod error_reports;
mod homeserver;
mod ledger;
mod matrix;
mod media;
#[cfg(target_os = "linux")]
mod opfs;
mod paths;
#[cfg(debug_assertions)]
mod probe;
mod sign_in;
mod tdlib;
mod tray;
mod usage;
mod vault;
mod web_login;

use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_window_state::StateFlags;

/// The unread count on the Dock icon and the tray; zero clears it.
#[tauri::command]
async fn set_badge(app: AppHandle, count: i64) -> Result<(), String> {
    tray::show_unread(&app, count);
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_badge_count(if count > 0 { Some(count) } else { None })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn paint_canvas(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let color = match window.theme() {
            Ok(tauri::Theme::Dark) => tauri::window::Color(9, 9, 13, 255),
            _ => tauri::window::Color(255, 255, 255, 255),
        };
        let _ = window.set_background_color(Some(color));
    }
}

/// An app opened from Finder gets 256 open files, too few for TDLib, Matrix and SQLCipher; 10240 is the max.
#[cfg(unix)]
fn raise_open_file_limit() {
    let mut limit = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    unsafe {
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) != 0 {
            return;
        }
        limit.rlim_cur = limit.rlim_cur.max(limit.rlim_max.min(10240));
        libc::setrlimit(libc::RLIMIT_NOFILE, &limit);
    }
}

#[cfg(target_os = "linux")]
fn keep_stderr() {
    use std::os::fd::AsRawFd;

    if std::fs::read_link("/proc/self/fd/2").ok().as_deref() != Some(std::path::Path::new("/dev/null")) {
        return;
    }
    let Some(dir) = dirs::data_dir().map(|d| d.join("im.statim.app").join("logs")) else {
        return;
    };
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("stderr.log");
    let full = std::fs::metadata(&path).is_ok_and(|m| m.len() > 8 * 1024 * 1024);
    let Ok(file) = std::fs::OpenOptions::new()
        .create(true)
        .append(!full)
        .write(true)
        .truncate(full)
        .open(&path)
    else {
        return;
    };
    unsafe {
        libc::dup2(file.as_raw_fd(), libc::STDERR_FILENO);
    }
    eprintln!(
        "--- statim {} started as pid {}",
        env!("CARGO_PKG_VERSION"),
        std::process::id()
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if cli::show_running_copy() {
        return;
    }
    #[cfg(target_os = "linux")]
    keep_stderr();
    #[cfg(unix)]
    raise_open_file_limit();

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();
    #[cfg(feature = "updater")]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    #[cfg(target_os = "linux")]
    {
        builder = builder.register_asynchronous_uri_scheme_protocol(opfs::SCHEME, opfs::handle);
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![cli::BACKGROUND]),
        ))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .build(),
        )
        .manage(db::Databases::default())
        .manage(vault::Vault::default())
        .manage(ledger::Ledger::default())
        .manage(tdlib::Telegram::default())
        .manage(matrix::Matrix::default())
        .manage(cli::Cli::default())
        .manage(sign_in::SignIn::default())
        .manage(homeserver::Homeserver::default())
        .manage(app_menu::AppMenu::default())
        .invoke_handler(tauri::generate_handler![
            db::db_open,
            db::db_exec,
            db::db_run,
            db::db_all,
            db::db_close,
            db::db_delete,
            vault::vault_get,
            vault::vault_set,
            vault::vault_delete,
            usage::usage_post,
            error_reports::error_report,
            error_reports::error_reports_allow,
            ledger::ledger_list,
            ledger::ledger_open,
            ledger::ledger_exchange,
            ledger::ledger_close,
            media::media_write,
            media::media_stat,
            media::media_erase,
            media::media_export,
            ai::ai_model_state,
            ai::ai_complete,
            ai::ai_translate,
            biometrics::biometric_capability,
            biometrics::biometric_authenticate,
            contacts::contacts_access,
            contacts::contacts_request,
            contacts::contacts_read,
            tdlib::td_create,
            tdlib::td_send,
            tdlib::td_receive,
            tdlib::td_destroy,
            paths::account_dir,
            paths::erase_account_dir,
            sign_in::browser_sign_in,
            homeserver::homeserver_url,
            homeserver::homeserver_start,
            homeserver::homeserver_session,
            homeserver::homeserver_phone_link,
            homeserver::homeserver_bridges,
            homeserver::homeserver_set_bridge,
            homeserver::homeserver_erase,
            web_login::web_login_open,
            web_login::web_login_poll,
            web_login::web_login_close,
            matrix::mx_start,
            matrix::mx_login,
            matrix::mx_logout,
            matrix::mx_room,
            matrix::mx_messages,
            matrix::mx_members,
            matrix::mx_profile,
            matrix::mx_preview_public_room,
            matrix::mx_join_public_room,
            matrix::mx_knock_public_room,
            matrix::mx_create_dm,
            matrix::mx_create_room,
            matrix::mx_invite,
            matrix::mx_kick,
            matrix::mx_ban,
            matrix::mx_ignored_users,
            matrix::mx_set_ignored,
            matrix::mx_set_power_level,
            matrix::mx_set_name,
            matrix::mx_join,
            matrix::mx_leave,
            matrix::mx_send,
            matrix::mx_toggle_reaction,
            matrix::mx_redact,
            matrix::mx_pinned_messages,
            matrix::mx_set_pinned,
            matrix::mx_edit,
            matrix::mx_mark_read,
            matrix::mx_set_marked_unread,
            matrix::mx_set_typing,
            matrix::mx_create_poll,
            matrix::mx_vote_poll,
            matrix::mx_media,
            matrix::mx_resume,
            matrix::mx_close,
            matrix::mx_erase,
            cli::cli_install,
            cli::cli_link,
            cli::cli_ready,
            cli::cli_send,
            cli::cli_show,
            app_menu::menu_bar_hidden,
            app_menu::menu_bar_set_hidden,
            app_menu::menu_bar_peek,
            app_menu::menu_history,
            clipboard::clipboard_files,
            set_badge,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let reports = std::sync::Arc::new(error_reports::ErrorReports::new(
                !cfg!(debug_assertions),
                app.package_info().version.to_string(),
            ));
            error_reports::watch_panics(reports.clone());
            app.manage(reports);
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        // matrix-sdk traces through `tracing`; only its warnings belong in the log.
                        .level_for("matrix_sdk", log::LevelFilter::Warn)
                        .level_for("matrix_sdk_base", log::LevelFilter::Warn)
                        .level_for("matrix_sdk_crypto", log::LevelFilter::Warn)
                        .level_for("matrix_sdk_sqlite", log::LevelFilter::Warn)
                        .level_for("matrix_sdk_ui", log::LevelFilter::Warn)
                        .level_for("tracing::span", log::LevelFilter::Off)
                        .build(),
                )?;
            }
            #[cfg(debug_assertions)]
            probe::watch(app.handle().clone());
            vault::preload(app.handle());
            #[cfg(target_os = "linux")]
            opfs::restrict(app.handle());
            paint_canvas(app.handle());
            cli::serve(app.handle());
            let opened = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    sign_in::opened(&opened, url.as_str());
                }
            });
            #[cfg(any(windows, target_os = "linux"))]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    if let Err(error) = handle.deep_link().register_all() {
                        log::warn!("[deep-link] scheme not registered: {error}");
                    }
                });
            }
            if let Err(error) = app_menu::install(app.handle()) {
                log::warn!("[menu] not shown: {error}");
            }
            if let Err(error) = tray::install(app.handle()) {
                log::warn!("[tray] not shown: {error}");
            }
            if cli::launched_in_background() {
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            } else {
                cli::show_main(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                homeserver::stop_on_exit(app);
            }
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = event {
                cli::show_main(app);
            }
        });
}
