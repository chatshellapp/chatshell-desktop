//! Skill folders: the walker, scanner, roots and reconcile pass are core's
//! `skill_dirs`; the desktop resolves its roots from the app's directories.

pub use chatshell_agent_core::skill_dirs::*;

use tauri::Manager;

/// This device's skill roots: bundled skills from the app resources, the
/// user root in app data, external sources under home. Moves any legacy
/// `~/.chatshell/skills` content over first.
pub fn roots_from_app<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<SkillRoots, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;
    let builtin = app
        .path()
        .resource_dir()
        .map(|d| d.join("builtin-skills"))
        .unwrap_or_else(|_| app_data_dir.join("builtin-skills"));
    let home = dirs::home_dir().filter(|h| !h.as_os_str().is_empty());
    let roots = SkillRoots::new(builtin, home.as_deref(), &app_data_dir);
    // Fail instead of handing out roots that would make reconcile see
    // every not-yet-moved skill as deleted.
    match roots.relocate_legacy_user_root() {
        Ok(0) => {}
        Ok(moved) => tracing::info!(
            "[skills] Moved {moved} item(s) from ~/{LEGACY_USER_ROOT} to {}",
            roots.user.display()
        ),
        Err(err) => {
            return Err(format!(
                "Failed to move skills from ~/{LEGACY_USER_ROOT} to {}: {err}",
                roots.user.display()
            ));
        }
    }
    Ok(roots)
}

#[cfg(test)]
mod tests {
    use chatshell_agent_core::skill_document::parse_frontmatter;

    /// The installer only works through the terminal; declaring it keeps
    /// devices without one (iOS) from offering the skill.
    #[test]
    fn test_skill_installer_requires_bash() {
        let content = include_str!("../../builtin-skills/skill-installer/SKILL.md");
        let (fm, _) = parse_frontmatter(content);
        assert_eq!(fm.required_tools, Some(vec!["builtin-bash".to_string()]));
    }
}
