//! Utility functions for web search

/// Extract search keywords from user input
///
/// This is a simple implementation that extracts the first few lines
/// and truncates to a reasonable length for search queries.
///
/// # Arguments
/// * `user_input` - The raw user input text
///
/// # Returns
/// A cleaned up string suitable for search queries
pub fn extract_search_keywords(user_input: &str) -> String {
    // Simple implementation: clean up the input
    // Take first 3 lines and join them
    let cleaned = user_input.lines().take(3).collect::<Vec<_>>().join(" ");

    // Remove extra whitespace
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");

    // Truncate to reasonable length for search
    if cleaned.len() > 150 {
        cleaned.chars().take(150).collect()
    } else {
        cleaned
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---- extract_search_keywords ----

    #[test]
    fn test_extract_search_keywords_short() {
        let input = "What is Rust?";
        let result = extract_search_keywords(input);
        assert_eq!(result, "What is Rust?");
    }

    #[test]
    fn test_extract_search_keywords_multiline() {
        let input = "Line one\nLine two\nLine three\nLine four";
        let result = extract_search_keywords(input);
        assert_eq!(result, "Line one Line two Line three");
    }

    #[test]
    fn test_extract_search_keywords_truncation() {
        let input = "a ".repeat(100);
        let result = extract_search_keywords(&input);
        assert!(result.len() <= 150);
    }

    #[test]
    fn test_extract_search_keywords_empty_input() {
        assert_eq!(extract_search_keywords(""), "");
    }

    #[test]
    fn test_extract_search_keywords_whitespace_only_input() {
        assert_eq!(extract_search_keywords(" \n\t  \n "), "");
    }

    #[test]
    fn test_extract_search_keywords_collapses_inner_whitespace() {
        assert_eq!(
            extract_search_keywords("rust   web\t\tframework"),
            "rust web framework"
        );
    }

    #[test]
    fn test_extract_search_keywords_truncation_counts_chars_not_bytes() {
        // 200 CJK chars are 600 UTF-8 bytes; the 150 cap is applied per char.
        let input = "密".repeat(200);
        let result = extract_search_keywords(&input);
        assert_eq!(result.chars().count(), 150);
        assert!(result.chars().all(|c| c == '密'));
    }

    #[test]
    fn test_extract_search_keywords_truncation_boundary() {
        let exactly = "x".repeat(150);
        assert_eq!(extract_search_keywords(&exactly).len(), 150);
        let over = "y".repeat(151);
        assert_eq!(extract_search_keywords(&over).len(), 150);
    }

    #[test]
    fn test_extract_search_keywords_strips_crlf_endings() {
        // `str::lines` drops the carriage return of CRLF line endings, and
        // only the first three lines participate.
        assert_eq!(
            extract_search_keywords("one\r\ntwo\nthree\nfour"),
            "one two three"
        );
    }
}
