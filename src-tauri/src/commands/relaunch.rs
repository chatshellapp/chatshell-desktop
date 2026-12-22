//! Shutdown and relaunch around an update install.

use tauri::AppHandle;

/// Quits the app and starts it again, for an update that was just installed.
///
/// On macOS the new instance goes through LaunchServices (`open`) once this
/// process has exited. Tauri's own restart execs the binary directly, and
/// macOS treats such a process as not launched by the user: it gets no Dock
/// icon until its startup (login-shell PATH, database) is done and its
/// window is not brought forward. A click on the Dock icon during that gap
/// starts a second copy, and the relaunched window opens behind others, so
/// after an update the main window seems never to open.
#[tauri::command]
pub fn relaunch_after_update(app: AppHandle) {
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;

        let bundle = tauri::process::current_binary(&app.env())
            .ok()
            .and_then(|exe| app_bundle_of(&exe));
        if let Some(bundle) = bundle {
            match spawn_open_after_exit(&bundle) {
                Ok(()) => {
                    tracing::info!("Relaunching {} through LaunchServices", bundle.display());
                    app.exit(0);
                    return;
                }
                Err(e) => tracing::warn!("Relaunch helper failed, restarting directly: {e}"),
            }
        }
    }
    app.request_restart();
}

/// Runs the app's shutdown work right before an update is installed.
///
/// On Windows the updater starts the MSI installer and then calls
/// `std::process::exit`, so `RunEvent::Exit` never fires: running turns would
/// not save their replies, bash sessions would outlive the app and the final
/// sync pass would not run. Elsewhere the install returns and the relaunch
/// goes through `RunEvent::Exit`, so this does nothing there.
#[tauri::command]
pub async fn prepare_update_install(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        tracing::info!("Update install will end the process, running shutdown tasks");
        tauri::async_runtime::spawn_blocking(move || crate::run_shutdown_tasks(&app))
            .await
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = app;
    Ok(())
}

/// The `.app` bundle an executable at `<bundle>/Contents/MacOS/<name>` lives in.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn app_bundle_of(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    let macos_dir = exe.parent()?;
    let contents_dir = macos_dir.parent()?;
    let bundle = contents_dir.parent()?;
    let is_bundle = macos_dir.file_name()? == "MacOS"
        && contents_dir.file_name()? == "Contents"
        && bundle.extension()? == "app";
    is_bundle.then(|| bundle.to_path_buf())
}

/// How long the helper waits for this process to exit before opening the
/// app anyway (the final sync pass is bounded well below this).
#[cfg(target_os = "macos")]
const EXIT_WAIT_TENTHS: u32 = 600;

/// Starts a detached shell that waits for this process to exit, then opens
/// `bundle`. Opening it earlier would only re-activate this instance.
#[cfg(target_os = "macos")]
fn spawn_open_after_exit(bundle: &std::path::Path) -> std::io::Result<()> {
    use std::process::{Command, Stdio};

    let script = format!(
        "i=0; while kill -0 \"$1\" 2>/dev/null && [ $i -lt {EXIT_WAIT_TENTHS} ]; do \
         sleep 0.1; i=$((i+1)); done; exec /usr/bin/open \"$2\""
    );
    Command::new("/bin/sh")
        .arg("-c")
        .arg(script)
        .arg("chatshell-relaunch")
        .arg(std::process::id().to_string())
        .arg(bundle)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::app_bundle_of;
    use std::path::{Path, PathBuf};

    #[test]
    fn finds_the_bundle_of_a_bundled_executable() {
        let exe = Path::new("/Applications/ChatShell.app/Contents/MacOS/chatshell-desktop");
        assert_eq!(
            app_bundle_of(exe),
            Some(PathBuf::from("/Applications/ChatShell.app"))
        );
    }

    #[test]
    fn rejects_executables_outside_a_bundle() {
        assert_eq!(
            app_bundle_of(Path::new("/repo/target/debug/chatshell-desktop")),
            None
        );
        assert_eq!(
            app_bundle_of(Path::new("/tmp/Foo/Contents/MacOS/chatshell-desktop")),
            None
        );
        assert_eq!(app_bundle_of(Path::new("chatshell-desktop")), None);
    }
}
