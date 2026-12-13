use crate::core::models::SearchFilters;
use sqlx::{QueryBuilder, Sqlite};

pub struct FilterColumns {
    pub type_col: &'static str,
    pub code_language_col: &'static str,
    pub pinned_col: &'static str,
    pub favorite_col: &'static str,
    pub workbench_col: &'static str,
    pub tags_col: &'static str,
    pub metadata_col: &'static str,
    pub created_at_col: &'static str,
}

pub const DIRECT_COLUMNS: FilterColumns = FilterColumns {
    type_col: "type",
    code_language_col: "code_language",
    pinned_col: "is_pinned",
    favorite_col: "is_favorite",
    workbench_col: "workbench_id",
    tags_col: "tags",
    metadata_col: "metadata",
    created_at_col: "created_at",
};

pub const ALIASED_CI_COLUMNS: FilterColumns = FilterColumns {
    type_col: "ci.type",
    code_language_col: "ci.code_language",
    pinned_col: "ci.is_pinned",
    favorite_col: "ci.is_favorite",
    workbench_col: "ci.workbench_id",
    tags_col: "ci.tags",
    metadata_col: "ci.metadata",
    created_at_col: "ci.created_at",
};

/// Escape SQLite `LIKE` wildcards (`\`, `%`, `_`) so user text matches literally with `ESCAPE '\'`.
pub fn escape_like_literal(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            _ => escaped.push(ch),
        }
    }
    escaped
}

pub fn like_contains_pattern(value: &str) -> String {
    format!("%{}%", escape_like_literal(value))
}

fn normalized_non_empty(list: Option<&Vec<String>>) -> Vec<String> {
    let Some(values) = list else {
        return Vec::new();
    };
    values
        .iter()
        .filter_map(|raw| {
            // SQLite built-in LOWER() only folds ASCII A-Z; match its semantics so non-ASCII
            // uppercase tags/sources (e.g. "Été", "Über", "Москва") stay searchable.
            let normalized = raw.trim().to_ascii_lowercase();
            if normalized.is_empty() {
                None
            } else {
                Some(normalized)
            }
        })
        .collect()
}

/// Append all structured `SearchFilters` predicates to a `sqlx::QueryBuilder` using
/// bound parameters only (zero raw SQL string interpolation of user inputs).
pub fn push_common_search_filters(
    qb: &mut QueryBuilder<'_, Sqlite>,
    filters: &SearchFilters,
    cols: &FilterColumns,
) {
    if let Some(type_filter) = &filters.type_filter {
        let trimmed = type_filter.trim();
        if !trimmed.is_empty() {
            qb.push(" AND ");
            qb.push(cols.type_col);
            qb.push(" = ");
            qb.push_bind(trimmed.to_string());
        }
    }

    if filters.require_code_language == Some(true) {
        qb.push(" AND ");
        qb.push(cols.code_language_col);
        qb.push(" IS NOT NULL AND TRIM(");
        qb.push(cols.code_language_col);
        qb.push(") != ''");
    }

    if let Some(is_pinned) = filters.is_pinned {
        qb.push(" AND ");
        qb.push(cols.pinned_col);
        qb.push(" = ");
        qb.push_bind(if is_pinned { 1i64 } else { 0i64 });
    }

    if let Some(is_favorite) = filters.is_favorite {
        qb.push(" AND ");
        qb.push(cols.favorite_col);
        qb.push(" = ");
        qb.push_bind(if is_favorite { 1i64 } else { 0i64 });
    }

    if let Some(workbench_id) = &filters.workbench_id {
        let trimmed = workbench_id.trim();
        if !trimmed.is_empty() {
            if trimmed == "default" {
                qb.push(" AND (");
                qb.push(cols.workbench_col);
                qb.push(" = 'default' OR ");
                qb.push(cols.workbench_col);
                qb.push(" IS NULL OR TRIM(");
                qb.push(cols.workbench_col);
                qb.push(") = '' OR ");
                qb.push(cols.workbench_col);
                qb.push(" IN (SELECT id FROM workbenches WHERE is_default = 1))");
            } else {
                qb.push(" AND (");
                qb.push(cols.workbench_col);
                qb.push(" = ");
                qb.push_bind(trimmed.to_string());
                qb.push(" OR (EXISTS (SELECT 1 FROM workbenches WHERE id = ");
                qb.push_bind(trimmed.to_string());
                qb.push(" AND is_default = 1) AND (");
                qb.push(cols.workbench_col);
                qb.push(" = 'default' OR ");
                qb.push(cols.workbench_col);
                qb.push(" IS NULL OR TRIM(");
                qb.push(cols.workbench_col);
                qb.push(") = '')))");
            }
        }
    }

    let tag_filters = normalized_non_empty(filters.tag_filter.as_ref());
    let source_filters = normalized_non_empty(filters.source_filter.as_ref());
    let type_tag_filters = normalized_non_empty(filters.type_tag_filter.as_ref());

    if !tag_filters.is_empty() || !source_filters.is_empty() || !type_tag_filters.is_empty() {
        qb.push(" AND (");
        let mut pushed_group = false;

        if !tag_filters.is_empty() {
            qb.push("(");
            for (idx, tag) in tag_filters.into_iter().enumerate() {
                if idx > 0 {
                    qb.push(" OR ");
                }
                qb.push("(json_valid(");
                qb.push(cols.tags_col);
                qb.push(") AND EXISTS (SELECT 1 FROM json_each(");
                qb.push(cols.tags_col);
                qb.push(") WHERE LOWER(CAST(value AS TEXT)) = ");
                qb.push_bind(tag);
                qb.push("))");
            }
            qb.push(")");
            pushed_group = true;
        }

        if !source_filters.is_empty() {
            if pushed_group {
                qb.push(" OR ");
            }
            qb.push("(");
            for (idx, source) in source_filters.into_iter().enumerate() {
                if idx > 0 {
                    qb.push(" OR ");
                }
                qb.push("(json_valid(");
                qb.push(cols.metadata_col);
                qb.push(") = 1 AND CASE WHEN LOWER(COALESCE(json_extract(");
                qb.push(cols.metadata_col);
                qb.push(", '$.source_app'), '')) LIKE '%.exe' THEN SUBSTR(LOWER(COALESCE(json_extract(");
                qb.push(cols.metadata_col);
                qb.push(", '$.source_app'), '')), 1, LENGTH(COALESCE(json_extract(");
                qb.push(cols.metadata_col);
                qb.push(", '$.source_app'), '')) - 4) ELSE LOWER(COALESCE(json_extract(");
                qb.push(cols.metadata_col);
                qb.push(", '$.source_app'), '')) END = ");
                qb.push_bind(source);
                qb.push(")");
            }
            qb.push(")");
            pushed_group = true;
        }

        if !type_tag_filters.is_empty() {
            if pushed_group {
                qb.push(" OR ");
            }
            qb.push("(");
            for (idx, item_type) in type_tag_filters.into_iter().enumerate() {
                if idx > 0 {
                    qb.push(" OR ");
                }
                if item_type == "code" {
                    qb.push("(");
                    qb.push(cols.code_language_col);
                    qb.push(" IS NOT NULL AND TRIM(");
                    qb.push(cols.code_language_col);
                    qb.push(") != '')");
                } else {
                    qb.push("LOWER(");
                    qb.push(cols.type_col);
                    qb.push(") = ");
                    qb.push_bind(item_type);
                }
            }
            qb.push(")");
        }

        qb.push(")");
    }

    if let Some(date_range) = &filters.date_range {
        qb.push(" AND ");
        qb.push(cols.created_at_col);
        qb.push(" >= ");
        qb.push_bind(date_range.start);
        qb.push(" AND ");
        qb.push(cols.created_at_col);
        qb.push(" <= ");
        qb.push_bind(date_range.end);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::DateRange;

    #[test]
    fn escapes_like_wildcards_and_backslashes() {
        assert_eq!(escape_like_literal("100%_test\\path"), "100\\%\\_test\\\\path");
        assert_eq!(like_contains_pattern("user_id%1"), "%user\\_id\\%1%");
    }

    #[test]
    fn builds_parameterized_sql_without_inlining_user_values() {
        let filters = SearchFilters {
            type_filter: Some("text".to_string()),
            tag_filter: Some(vec!["O'Brien 100%".to_string(), "工作_标签".to_string()]),
            source_filter: Some(vec!["Chrome".to_string()]),
            type_tag_filter: Some(vec!["link".to_string()]),
            date_range: Some(DateRange {
                start: 1000,
                end: 2000,
            }),
            is_pinned: Some(false),
            is_favorite: Some(true),
            workbench_id: Some("wb'custom".to_string()),
            require_code_language: Some(true),
        };

        let mut qb = QueryBuilder::<Sqlite>::new("SELECT * FROM clipboard_items WHERE is_deleted = 0");
        push_common_search_filters(&mut qb, &filters, &DIRECT_COLUMNS);
        let sql = qb.sql();

        // None of the raw user strings may appear verbatim in the SQL string
        assert!(!sql.contains("O'Brien"));
        assert!(!sql.contains("wb'custom"));
        assert!(!sql.contains("Chrome"));
        assert!(sql.contains("json_each(tags)"));
        assert!(sql.contains("is_favorite = ?"));
        assert!(sql.contains("is_pinned = ?"));
        assert!(sql.contains("created_at >= ? AND created_at <= ?"));
    }
}
