use chatshell_agent_core::web_fetch::site_icon;

/// The icon of the site a web page belongs to, as a `data:` URL (fetched
/// once per origin by core, then cached on disk). `None` when the site has
/// none.
#[tauri::command]
pub async fn resolve_site_icon(url: String) -> Result<Option<String>, String> {
    Ok(site_icon::resolve(&url).await)
}
