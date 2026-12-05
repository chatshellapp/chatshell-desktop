// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `<app> --__chatshell-mxc`: this process is the MXC sandbox helper
    // that runs one jailed command (ADR 11). It must branch off before
    // Tauri initializes anything.
    #[cfg(windows)]
    if chatshell_mxc::is_helper_invocation() {
        chatshell_mxc::run_helper();
    }
    chatshell_desktop_lib::run()
}
