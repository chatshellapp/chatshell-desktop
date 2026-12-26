pub mod blob_sync;
pub mod commands;
mod crypto;
pub mod db;
pub mod icloud_transfer;
mod keychain;
mod llm;
mod logger;
pub mod mcp;
pub mod models;
mod prompts;
pub mod skills;
pub mod storage;
pub mod sync;
pub mod sync_crypto_state;
#[cfg(target_os = "macos")]
pub mod sync_keychain;
pub mod sync_scheduler;
mod tokenizer;
mod tool_outputs;
#[cfg(debug_assertions)]
mod ui_automation;
mod web_fetch;
mod web_search;

/// Keep this process off the OS keychain (mock store, fixed master key).
/// For tools linking the library outside `cfg(test)`, such as the UI-test
/// seeder, so they never wait on a Keychain authorization dialog.
pub use keychain::use_test_keychain;

use commands::AppState;
use db::Database;
use llm::capabilities::CapabilitiesCache;
use llm::tools::BashSessionManager;
use mcp::McpConnectionManager;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::Manager;
use tokio::sync::RwLock;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // GUI apps launched from Finder, the Dock or a Linux launcher inherit a
    // minimal environment without the user's shell start-up files. Capture
    // the login shell's environment once: commands get it (with the
    // inherited-environment filter), and the app's own PATH is set from it
    // so MCP servers and helpers find user-installed tools. On Windows the
    // app already inherits the registry variables; a PowerShell capture
    // runs only when the user opts in (at the next session start).
    #[cfg(unix)]
    {
        let status = chatshell_agent_core::login_env::refresh(&Default::default());
        let path = chatshell_agent_core::login_env::captured_var("PATH");
        #[cfg(target_os = "macos")]
        let path = path.or_else(mcp::resolve_shell_path);
        if status.state != "captured" {
            tracing::warn!("⚠️ Login shell environment unavailable: {:?}", status.error);
        }
        if let Some(path) = path {
            // SAFETY: Called at process start before any threads are spawned.
            unsafe {
                std::env::set_var("PATH", &path);
            }
        }
    }

    tauri::Builder::default()
        .register_uri_scheme_protocol(web_fetch::WEBVIEW_SCHEME, |_ctx, request| {
            let uri = request.uri().to_string();
            let status = web_fetch::webview_deliver(&uri, request.body());
            tauri::http::Response::builder()
                .header("Content-Type", "text/plain")
                .header("Access-Control-Allow-Origin", "*")
                .body(status.as_bytes().to_vec())
                .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .on_window_event(|window, event| {
            // Focus pulls (throttled); a sustained blur ships pending writes
            // (step-away pass). Only the main window counts: auxiliary
            // windows must not read as the user leaving the app.
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::Focused(focused) = event
                && let Some(triggers) = window.try_state::<sync_scheduler::SyncTriggers>()
            {
                triggers.send(if *focused {
                    sync_scheduler::SyncTrigger::WindowFocused
                } else {
                    sync_scheduler::SyncTrigger::WindowBlurred
                });
            }
        })
        .setup(|app| {
            // The system-WebView fetch tier needs the app handle to create
            // hidden fetch webviews at runtime.
            web_fetch::webview_set_app_handle(app.handle().clone());

            // Debug-only UI automation endpoint (CHATSHELL_UI_AUTOMATION_PORT)
            #[cfg(debug_assertions)]
            ui_automation::start(app.handle());

            // Initialize app data directory
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("FATAL: Failed to get app data directory");
            std::fs::create_dir_all(&app_data_dir)
                .expect("FATAL: Failed to create app data directory");

            // Remembered tool approvals and the bash environment settings
            // live in their own per-device files, outside the synced database.
            crate::llm::permission::init_device_stores(&app_data_dir);
            // The agent must never read the app's own data (other
            // conversations, settings): file tools refuse it and the bash
            // sandbox denies it.
            chatshell_agent_core::path_policy::register_private_dir(&app_data_dir);
            // Except ChatShell's own skills folder: the agent reads skills
            // (and runs their scripts) from there, and may create them.
            chatshell_agent_core::path_policy::register_private_exception(
                &crate::skills::user_root(&app_data_dir),
            );

            // ChatGPT / GitHub Copilot sign-ins live in the OS keychain.
            commands::register_credential_vault();

            // Initialize logger first
            let log_dir = app_data_dir.join("logs");
            if let Err(e) = logger::init_logger(log_dir) {
                tracing::error!("FATAL: Failed to initialize logger: {}", e);
                std::process::exit(1);
            }

            tracing::info!("Application starting");

            // Initialize storage directories
            if let Err(e) = storage::init_storage_dirs(app.handle()) {
                tracing::warn!("Failed to initialize storage directories: {}", e);
            }

            // Spilled tool output: private like the app data (reachable only
            // through a conversation's tool-output:// references), expired
            // after the TTL.
            if let Some(tool_output_root) = tool_outputs::root(app.handle()) {
                chatshell_agent_core::path_policy::register_private_dir(&tool_output_root);
                std::thread::spawn(move || {
                    let deleted = tool_outputs::sweep(
                        &tool_output_root,
                        tool_outputs::TOOL_OUTPUT_TTL,
                        std::time::SystemTime::now(),
                    );
                    if deleted > 0 {
                        tracing::info!("🧹 [tool_outputs] Swept {deleted} expired file(s)");
                    }
                });
            }

            // Load the search tokenizer's dictionary in the background: the
            // first message saved would otherwise wait for it
            tokenizer::warm_up();

            let db_path = app_data_dir.join("data.db");
            tracing::info!("Database path: {:?}", db_path);

            let db_path_str = db_path
                .to_str()
                .expect("FATAL: Invalid database path")
                .to_string();

            // Create tokio runtime for async database initialization
            let rt = tokio::runtime::Runtime::new().expect("FATAL: Failed to create tokio runtime");

            let db = rt.block_on(async {
                Database::new(&db_path_str)
                    .await
                    .expect("FATAL: Failed to initialize database")
            });

            tracing::info!("Database initialized successfully");

            // Export the master encryption key for the sync engine's
            // publish path to write into the cloud container.
            // Safety: single-threaded setup phase, no concurrent env access.
            #[cfg(target_os = "macos")]
            let master_key_b64 = crate::crypto::get_master_key_b64().ok();

            // Seed database with default data (async operation)
            rt.block_on(async {
                db.seed_default_data()
                    .await
                    .expect("FATAL: Failed to seed database");
            });

            tracing::info!("Database seeded with default data");

            rt.block_on(async {
                db.backfill_fts()
                    .await
                    .expect("FATAL: Failed to backfill FTS search index");
            });

            rt.block_on(async {
                match db.sweep_translation_scratch_conversations().await {
                    Ok(n) if n > 0 => {
                        tracing::info!("Removed {n} leftover translation scratch conversation(s)")
                    }
                    Ok(_) => {}
                    Err(e) => tracing::warn!("Translation scratch sweep failed: {e:#}"),
                }
                // Replies are saved as they stream; calls a quit or crash
                // left unfinished show as cancelled, not running.
                match db.settle_interrupted_tool_calls().await {
                    Ok(n) if n > 0 => {
                        tracing::info!("Settled {n} tool call(s) a previous run left unfinished")
                    }
                    Ok(_) => {}
                    Err(e) => tracing::warn!("Settling unfinished tool calls failed: {e:#}"),
                }
            });

            // Master-key adoption repair: when the iCloud-synchronizable
            // item replaced a different local key, re-encrypt rows that
            // still carry the old key's ciphertext so peers can open them
            // (runs before the first sync pass ships anything).
            rt.block_on(async {
                match db.repair_master_key_ciphertext().await {
                    Ok(n) if n > 0 => {
                        tracing::info!("Re-encrypted {n} row(s) under the adopted master key")
                    }
                    Ok(_) => {}
                    Err(e) => {
                        tracing::warn!(
                            "Master-key ciphertext repair failed (will retry next launch): {e:#}"
                        )
                    }
                }
            });

            // Load log level from database
            rt.block_on(async {
                match logger::load_log_level_from_db(&db).await {
                    Ok(level) => {
                        if let Err(e) = logger::set_log_level(&level) {
                            tracing::warn!("Failed to set log level from database: {}", e);
                        } else {
                            tracing::info!("Log level set to: {}", level);
                        }
                    }
                    Err(e) => {
                        tracing::warn!("Failed to load log level from database: {}", e);
                    }
                }
            });

            // Enforce the log size cap: delete oldest files over the total
            // cap and trim any single runaway file.
            rt.block_on(async {
                let max_total_mb = db
                    .get_setting(commands::LOG_MAX_TOTAL_MB_SETTING)
                    .await
                    .ok()
                    .flatten()
                    .and_then(|v| v.parse::<u64>().ok())
                    .unwrap_or(commands::DEFAULT_LOG_MAX_TOTAL_MB);
                let log_dir = app_data_dir.join("logs");
                match commands::sweep_logs(&log_dir, max_total_mb * 1024 * 1024) {
                    Ok(freed) if freed > 0 => {
                        tracing::info!("Log retention freed {} bytes", freed)
                    }
                    Ok(_) => {}
                    Err(e) => tracing::warn!("Log retention sweep failed: {}", e),
                }
            });

            // Expire file-history backups.
            {
                let history_root = commands::file_history::root(&app_data_dir);
                std::thread::spawn(move || {
                    let removed = commands::file_history::sweep(
                        &history_root,
                        commands::file_history::FILE_HISTORY_TTL,
                        std::time::SystemTime::now(),
                    );
                    if removed > 0 {
                        tracing::info!("🧹 [file_history] Expired {removed} turn backup(s)");
                    }
                });
            }

            // Reclaim attachments of deleted messages (rows, then blobs).
            if let Ok(attachments_dir) = storage::get_attachments_dir(app.handle()) {
                let gc_db = db.clone();
                tauri::async_runtime::spawn(async move {
                    chatshell_agent_core::store::attachment_gc::run(
                        &gc_db,
                        &attachments_dir.join("files"),
                    )
                    .await;
                });
            }

            // Re-run the sweep periodically so a runaway log (verbose level
            // left on) is bounded within a minute, not at next launch.
            {
                let sweep_handle = app.handle().clone();
                let sweep_db = db.clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                        let max_total_mb = sweep_db
                            .get_setting(commands::LOG_MAX_TOTAL_MB_SETTING)
                            .await
                            .ok()
                            .flatten()
                            .and_then(|v| v.parse::<u64>().ok())
                            .unwrap_or(commands::DEFAULT_LOG_MAX_TOTAL_MB);
                        let log_dir = sweep_handle
                            .path()
                            .app_data_dir()
                            .map(|dir| dir.join("logs"));
                        if let Ok(log_dir) = log_dir
                            && let Err(e) =
                                commands::sweep_logs(&log_dir, max_total_mb * 1024 * 1024)
                        {
                            tracing::warn!("Log retention sweep failed: {}", e);
                        }
                    }
                });
            }

            // Load model capabilities: a snapshot persisted by an earlier
            // refresh takes precedence over the copy bundled with the app.
            let capabilities_cache = {
                let persisted_path = app_data_dir.join("models_dev.json");
                let bundled = app
                    .path()
                    .resolve(
                        "resources/model-capabilities.json",
                        tauri::path::BaseDirectory::Resource,
                    )
                    .ok()
                    .and_then(|path| match std::fs::read(&path) {
                        Ok(data) => Some(data),
                        Err(e) => {
                            tracing::warn!(
                                "Bundled model capabilities unreadable at {}: {}",
                                path.display(),
                                e
                            );
                            None
                        }
                    });
                Arc::new(CapabilitiesCache::load_preferred(
                    &persisted_path,
                    bundled.as_deref(),
                ))
            };

            // Republish the master key into the iCloud-synchronizable
            // keychain ONLY when this launch minted one or found the
            // transport item missing. Adoption and steady state never
            // write: an unconditional write-back would overwrite the
            // ecosystem key with the local one whenever the item read
            // transiently fails (loser-overwrites-winner).
            #[cfg(target_os = "macos")]
            if crate::crypto::should_publish_master_key()
                && let Some(key_b64) = &master_key_b64
                && let Err(err) = crate::sync_keychain::set_synchronizable_master_key(key_b64)
            {
                tracing::warn!("Failed to store sync master key: {err:?}");
            }
            // Snapshot sync (ADR 04 §7): explicit opt-in — silent-on is
            // rejected. The engine exists only while sync is enabled AND
            // the graded content-key ladder resolves (Keychain item →
            // cached chain → retry-on-tick → passphrase banner); the tick
            // re-runs the ladder so iCloud Keychain propagation delay
            // never strands the device. Debug builds keep a local staging
            // fallback; release builds are structurally off without the
            // iCloud container.
            let app_cache_dir = app
                .path()
                .app_cache_dir()
                .expect("FATAL: Failed to get app cache directory")
                .join("sync-stage");
            std::fs::create_dir_all(&app_cache_dir).ok();
            let sync_wiring = sync::SyncWiring {
                app_data_dir: app_data_dir.clone(),
                db_path: db_path.clone(),
                cache_dir: app_cache_dir,
            };
            let sync_engine: sync::SyncEngineHandle = Arc::new(std::sync::Mutex::new(None));

            let app_state = AppState {
                db,
                generation_tasks: Arc::new(RwLock::new(HashMap::new())),
                streaming_replies: Default::default(),
                mcp_manager: Arc::new(McpConnectionManager::new()),
                pending_oauth: Arc::new(RwLock::new(HashMap::new())),
                bash_session_manager: Arc::new(BashSessionManager::new()),
                capabilities_cache,
                sync_engine: sync_engine.clone(),
                session: crate::commands::new_session(),
            };

            // Snapshot sync scheduling: a startup pass, the 5-minute
            // backstop tick, and event triggers (remote artifact change,
            // window focus/blur, system sleep/wake) — see `sync_scheduler`.
            {
                let triggers = sync_scheduler::spawn(
                    sync_wiring,
                    app.handle().clone(),
                    app_state.sync_engine.clone(),
                    app_state.db.clone(),
                );
                #[cfg(target_os = "macos")]
                sync_scheduler::install_power_observers(triggers.clone());
                app.manage(triggers);
            }
            // Refreshed MCP OAuth grants are persisted through the DB.
            app_state.mcp_manager.set_token_store(Arc::new(
                chatshell_agent_core::mcp::StoreTokenStore::new((*app_state.db).clone()),
            ));
            // Server elicitation requests (FR-12) go to the frontend dialog.
            let elicitation = {
                let handle = app.handle().clone();
                mcp::elicitation::ElicitationBroker::new(std::sync::Arc::new(
                    move |event: &str, payload: serde_json::Value| {
                        use tauri::Emitter;
                        let _ = handle.emit(event, payload);
                    },
                ))
            };
            app_state
                .mcp_manager
                .set_elicitation_prompter(elicitation.clone());
            app.manage(elicitation);
            // Model questions (`ask_user`) go to the frontend dialog.
            app.manage(llm::ask_user::AskUserBroker::new({
                let handle = app.handle().clone();
                std::sync::Arc::new(move |event: &str, payload: serde_json::Value| {
                    use tauri::Emitter;
                    let _ = handle.emit(event, payload);
                })
            }));
            // Server-reported tool list changes refresh definitions + UI.
            app_state
                .mcp_manager
                .set_tools_changed_hook(mcp::tools_changed_hook(app.handle().clone()));
            // Server icons: cached on disk, announced to the UI when resolved.
            app_state
                .mcp_manager
                .set_icon_cache_dir(mcp::icon_cache_dir(app.handle()));
            app_state
                .mcp_manager
                .set_icon_hook(mcp::icon_hook(app.handle().clone()));
            // Site icons of web tool calls: cached on disk per origin.
            chatshell_agent_core::web_fetch::site_icon::set_cache_dir(
                app.path()
                    .app_cache_dir()
                    .map(|d| d.join("site-icons"))
                    .unwrap_or_else(|_| std::env::temp_dir().join("chatshell-site-icons")),
            );
            // Grab handle before app_state is moved into managed state
            let manager_for_sweep = app_state.bash_session_manager.clone();
            app.manage(app_state);

            // Spawn background task to sweep idle bash sessions every 5 minutes
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(std::time::Duration::from_secs(300));
                loop {
                    interval.tick().await;
                    manager_for_sweep
                        .sweep_idle(std::time::Duration::from_secs(900))
                        .await;
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Provider commands
            commands::create_provider,
            commands::list_providers,
            commands::update_provider,
            commands::delete_provider,
            commands::detect_local_model_servers,
            // Model commands
            commands::create_model,
            commands::list_all_models,
            commands::update_model,
            commands::delete_model,
            // Model Parameter Preset commands
            commands::list_model_parameter_presets,
            commands::create_model_parameter_preset,
            commands::update_model_parameter_preset,
            commands::set_default_model_parameter_preset,
            commands::delete_model_parameter_preset,
            // Assistant commands
            commands::create_assistant,
            commands::get_assistant,
            commands::list_assistants,
            commands::update_assistant,
            commands::delete_assistant,
            // Prompt commands
            commands::create_prompt,
            commands::list_prompts,
            commands::list_prompts_by_category,
            commands::update_prompt,
            commands::delete_prompt,
            commands::toggle_prompt_star,
            // Prompt history commands
            commands::add_prompt_history_entry,
            commands::get_prompt_history,
            // Translation history commands
            commands::add_translation_history_entry,
            commands::list_translation_history,
            commands::delete_translation_history_entry,
            commands::clear_translation_history,
            // User commands
            commands::get_self_user,
            commands::list_users,
            // Conversation commands
            commands::create_conversation,
            commands::get_conversation,
            commands::list_conversations,
            commands::update_conversation,
            commands::delete_conversation,
            commands::fork_conversation,
            commands::chat::title::generate_conversation_title_manually,
            commands::add_conversation_participant,
            commands::list_conversation_participants,
            commands::get_conversation_participant_summary,
            commands::get_conversation_participant_summaries,
            commands::list_conversation_ids_by_participant,
            commands::list_conversation_ids_by_prompt,
            commands::list_conversation_ids_by_preset,
            commands::remove_conversation_participant,
            // Conversation Settings commands
            commands::get_conversation_settings,
            commands::update_conversation_settings,
            commands::reset_conversation_tools_to_global,
            commands::delete_conversation_settings,
            // Permission gate
            commands::resolve_permission,
            commands::resolve_ask_user,
            commands::mcp::resolve_mcp_elicitation,
            commands::mcp::list_mcp_prompts,
            commands::mcp::prewarm_mcp_connections,
            commands::mcp::get_mcp_prompt,
            commands::count_permission_grants,
            commands::clear_permission_grants,
            commands::get_bash_environment,
            commands::set_bash_environment,
            commands::set_bash_environment_options,
            commands::refresh_bash_environment,
            commands::list_cli_rules,
            commands::add_cli_rules,
            commands::update_cli_rule,
            commands::remove_cli_rule,
            commands::get_sandbox_status,
            commands::get_shell_profile,
            commands::set_shell_choice,
            commands::get_auto_review_status,
            commands::auto_review_run_anyway,
            commands::list_auto_review_markers,
            // Message commands
            commands::create_message,
            commands::list_messages_by_conversation,
            commands::clear_messages_by_conversation,
            commands::delete_messages_from,
            commands::set_active_message,
            commands::get_sibling_groups,
            commands::list_recent_reply_senders,
            commands::search_chat_history,
            // User Attachments (files)
            commands::fetch_conversation_blobs,
            // Context Enrichments (search results, fetch results)
            commands::get_search_result_items,
            commands::get_fetch_results_by_message,
            // Process Steps (thinking, decisions, tool calls)
            // Combined resources
            commands::get_message_resources,
            commands::get_message_resources_batch,
            // Content reading
            commands::read_fetch_content,
            commands::read_file_content,
            commands::read_image_base64,
            commands::get_attachment_url,
            commands::copy_image_to_clipboard,
            commands::read_clipboard_image,
            // File reading commands (for files selected via dialog)
            commands::read_text_file_from_path,
            commands::read_file_as_base64,
            commands::get_path_file_size,
            commands::list_folder_for_attachment,
            commands::list_mention_candidates,
            commands::file_history::get_turn_file_history,
            commands::file_history::restore_turn_files,
            commands::extract_pdf_text_from_path,
            commands::extract_pdf_text_from_base64,
            commands::extract_office_text_from_storage,
            commands::extract_office_text_from_base64,
            // Settings commands
            commands::get_setting,
            commands::prepare_svg_figure,
            commands::set_setting,
            commands::get_all_settings,
            commands::is_obscura_available,
            commands::is_chrome_available,
            commands::get_system_locales,
            commands::detect_language,
            commands::translation_reasoning_controls,
            commands::translation_rejects_reasoning_control,
            commands::translation_system_prompt,
            commands::translation_continuation,
            commands::set_log_level,
            commands::get_log_storage_info,
            commands::open_logs_directory,
            commands::get_today_log_paths,
            commands::set_log_max_total_mb,
            // Crypto commands
            commands::is_keychain_available,
            // Model fetching commands
            commands::fetch_provider_models,
            // Provider catalog and sign-in (shared core)
            commands::sign_in_provider,
            commands::cancel_provider_sign_in,
            commands::sign_out_provider,
            commands::provider_sign_in_status,
            commands::check_provider_api,
            // Chat commands
            commands::send_message,
            commands::regenerate_message,
            commands::continue_message,
            commands::auto_continue_delay,
            commands::stop_generation,
            // Web search commands
            commands::chat::web_search::get_search_providers,
            // MCP commands
            commands::create_mcp_server,
            commands::list_mcp_servers,
            commands::update_mcp_server,
            commands::delete_mcp_server,
            commands::toggle_mcp_server,
            commands::set_all_tools_enabled,
            commands::sync_now,
            commands::get_sync_setup_state,
            commands::start_sync_onboarding,
            commands::complete_sync_onboarding,
            commands::decline_sync_onboarding,
            commands::unlock_sync,
            commands::try_join_sync,
            commands::enable_sync,
            commands::disable_sync,
            commands::force_sync_publish,
            commands::set_sync_folder,
            commands::test_mcp_connection,
            commands::test_mcp_stdio_connection,
            commands::disconnect_mcp_server,
            commands::list_mcp_server_tools,
            commands::list_mcp_server_icons,
            commands::resolve_site_icon,
            commands::list_mcp_server_features,
            commands::start_mcp_oauth,
            commands::complete_mcp_oauth,
            commands::check_mcp_oauth_status,
            commands::revoke_mcp_oauth,
            commands::set_mcp_bearer_token,
            commands::probe_mcp_endpoint,
            // Skill commands
            commands::list_skills,
            commands::delete_skill,
            commands::toggle_skill,
            commands::set_all_skills_enabled,
            commands::set_skills_enabled,
            commands::scan_skills,
            commands::read_skill_content,
            commands::open_skill_folder,
            commands::create_user_skill,
            commands::save_skill_content,
            commands::open_skills_directory,
            commands::get_skill_sources,
            commands::set_skill_source_enabled,
            // Model capabilities commands
            commands::get_model_capabilities,
            commands::get_reasoning_levels,
            commands::get_capabilities_cache_info,
            commands::relaunch_after_update,
            commands::prepare_update_install,
            commands::refresh_capabilities_cache,
            commands::chat::aux_models::get_vision_fallback_status,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| {
            tracing::error!("FATAL: Error while building tauri application: {}", e);
            std::process::exit(1);
        })
        .run(move |app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                tracing::info!("Application exiting, cleaning up bash sessions");
                run_shutdown_tasks(app_handle);
            }
        });
}

/// Work to finish before the process goes away. Runs from `RunEvent::Exit`,
/// and before an update install that ends the process without that event
/// (see `commands::prepare_update_install`). Blocks; call it off the async
/// runtime.
pub(crate) fn run_shutdown_tasks(app_handle: &tauri::AppHandle) {
    let state: tauri::State<'_, AppState> = app_handle.state();
    // Running turns save their replies before the sessions they may be
    // waiting on go away and before the final pass.
    commands::chat::stop_turns_for_exit(&state);
    state.bash_session_manager.kill_all_sync();
    // Final sync pass so other devices see the latest local state: pull
    // first (a blind publish could overwrite a newer peer snapshot), blobs
    // before the snapshot, unthrottled flush, bounded so quitting never hangs.
    sync_scheduler::run_exit_pass(
        state.sync_engine.clone(),
        state.db.clone(),
        app_handle.clone(),
    );
}
