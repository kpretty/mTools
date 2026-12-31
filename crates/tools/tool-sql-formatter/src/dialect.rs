use serde::{Deserialize, Serialize};

/// Supported SQL dialects, with first-class support for Spark SQL, Hive SQL, and Impala SQL.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SqlDialect {
    #[default]
    Standard,
    Spark,
    Hive,
    Impala,
}

impl SqlDialect {
    pub fn display_name(self) -> &'static str {
        match self {
            SqlDialect::Standard => "通用 SQL",
            SqlDialect::Spark => "Spark SQL",
            SqlDialect::Hive => "Hive SQL",
            SqlDialect::Impala => "Impala SQL",
        }
    }
}

/// Core SQL keywords that should undergo keyword-only case conversion and syntax recognition.
/// Common identifier names like `status`, `name`, `value`, `type`, `data`, `key`, `count`, `date`
/// are intentionally excluded from bare keyword conversion so unquoted column/table names are never altered.
pub fn is_sql_keyword(word: &str, dialect: SqlDialect) -> bool {
    let upper = word.to_ascii_uppercase();
    if COMMON_KEYWORDS.binary_search(&upper.as_str()).is_ok() {
        return true;
    }
    match dialect {
        SqlDialect::Standard => WAREHOUSE_KEYWORDS.binary_search(&upper.as_str()).is_ok(),
        SqlDialect::Spark => {
            WAREHOUSE_KEYWORDS.binary_search(&upper.as_str()).is_ok()
                || SPARK_KEYWORDS.binary_search(&upper.as_str()).is_ok()
        }
        SqlDialect::Hive => {
            WAREHOUSE_KEYWORDS.binary_search(&upper.as_str()).is_ok()
                || HIVE_KEYWORDS.binary_search(&upper.as_str()).is_ok()
        }
        SqlDialect::Impala => {
            WAREHOUSE_KEYWORDS.binary_search(&upper.as_str()).is_ok()
                || IMPALA_KEYWORDS.binary_search(&upper.as_str()).is_ok()
        }
    }
}

/// SQL type names recognized inside `CAST(x AS <type>)` or DDL column specs.
pub fn is_sql_type_keyword(word: &str) -> bool {
    let upper = word.to_ascii_uppercase();
    SQL_TYPE_KEYWORDS.binary_search(&upper.as_str()).is_ok()
}

// Sorted alphabetically for O(log N) binary_search.
const COMMON_KEYWORDS: &[&str] = &[
    "ADD",
    "ALL",
    "ALTER",
    "AND",
    "ANTI",
    "ANY",
    "AS",
    "ASC",
    "BEGIN",
    "BETWEEN",
    "BY",
    "CALL",
    "CASE",
    "CAST",
    "CHECK",
    "COLUMN",
    "COLUMNS",
    "COMMIT",
    "CONSTRAINT",
    "CREATE",
    "CROSS",
    "CUBE",
    "CURRENT",
    "DATABASE",
    "DEFAULT",
    "DELETE",
    "DESC",
    "DESCRIBE",
    "DISTINCT",
    "DROP",
    "ELSE",
    "END",
    "ESCAPE",
    "EXCEPT",
    "EXISTS",
    "EXPLAIN",
    "FALSE",
    "FETCH",
    "FILTER",
    "FIRST",
    "FOLLOWING",
    "FOR",
    "FOREIGN",
    "FROM",
    "FULL",
    "GLOBAL",
    "GRANT",
    "GROUP",
    "GROUPING",
    "HAVING",
    "IF",
    "IGNORE",
    "ILIKE",
    "IN",
    "INDEX",
    "INNER",
    "INSERT",
    "INTERSECT",
    "INTERVAL",
    "INTO",
    "IS",
    "JOIN",
    "LAST",
    "LEFT",
    "LIKE",
    "LIMIT",
    "LOCAL",
    "MATCHED",
    "MERGE",
    "MINUS",
    "NATURAL",
    "NEXT",
    "NOT",
    "NULL",
    "NULLS",
    "OFFSET",
    "ON",
    "ONLY",
    "OR",
    "ORDER",
    "OUTER",
    "OVER",
    "OVERWRITE",
    "PARTITION",
    "PIVOT",
    "PRECEDING",
    "PRIMARY",
    "QUALIFY",
    "RANGE",
    "RECURSIVE",
    "REFERENCES",
    "REGEXP",
    "RENAME",
    "REPLACE",
    "RESET",
    "RETURNING",
    "REVOKE",
    "RIGHT",
    "RLIKE",
    "ROLLBACK",
    "ROLLUP",
    "ROW",
    "ROWS",
    "SAVEPOINT",
    "SCHEMA",
    "SELECT",
    "SEMI",
    "SET",
    "SETS",
    "SHOW",
    "SOME",
    "START",
    "TABLE",
    "TABLES",
    "TABLESAMPLE",
    "TEMP",
    "TEMPORARY",
    "THEN",
    "TO",
    "TRUE",
    "TRUNCATE",
    "UNBOUNDED",
    "UNION",
    "UNIQUE",
    "UNPIVOT",
    "UPDATE",
    "UPSERT",
    "USE",
    "USING",
    "VALUES",
    "VIEW",
    "WHEN",
    "WHERE",
    "WINDOW",
    "WITH",
];

// Data warehouse keywords shared across Spark SQL / Hive SQL / Impala SQL.
const WAREHOUSE_KEYWORDS: &[&str] = &[
    "ANALYZE",
    "BUCKETS",
    "CACHE",
    "CLEAR",
    "CLUSTER",
    "CLUSTERED",
    "COLLECTION",
    "COMMENT",
    "COMPUTE",
    "DELIMITED",
    "DIRECTORY",
    "DISTRIBUTE",
    "EXPLODE",
    "EXPORT",
    "EXTERNAL",
    "FIELDS",
    "FORMAT",
    "IMPORT",
    "INCREMENTAL",
    "INLINE",
    "INVALIDATE",
    "ITEMS",
    "KEYS",
    "LATERAL",
    "LAZY",
    "LINES",
    "LOAD",
    "LOCATION",
    "MAP",
    "METADATA",
    "MSCK",
    "OPTIMIZE",
    "OPTIONS",
    "PARTITIONED",
    "PARTITIONS",
    "POSEXPLODE",
    "REDUCE",
    "REFRESH",
    "REPAIR",
    "SERDE",
    "SERDEPROPERTIES",
    "SKEWED",
    "SORT",
    "SORTED",
    "STATISTICS",
    "STATS",
    "STORED",
    "STRAIGHT_JOIN",
    "TBLPROPERTIES",
    "TERMINATED",
    "TRANSFORM",
    "UNCACHE",
    "VACUUM",
];

const SPARK_KEYWORDS: &[&str] = &[
    "ANTI",
    "BROADCAST",
    "COALESCE",
    "DELTA",
    "ICEBERG",
    "PARQUET",
    "REPARTITION",
    "SEMI",
];

const HIVE_KEYWORDS: &[&str] = &[
    "ARCHIVE",
    "COMPACT",
    "INPUTFORMAT",
    "JAR",
    "MACRO",
    "ORC",
    "OUTPUTFORMAT",
    "RCFILE",
    "SEQUENCEFILE",
    "TEXTFILE",
];

const IMPALA_KEYWORDS: &[&str] = &[
    "KUDU",
    "NOCACHE",
    "PLAN",
    "RECOVER",
    "STRAIGHT_JOIN",
    "UNCACHED",
];

const SQL_TYPE_KEYWORDS: &[&str] = &[
    "ARRAY",
    "BIGINT",
    "BINARY",
    "BOOL",
    "BOOLEAN",
    "BYTE",
    "CHAR",
    "DATE",
    "DECIMAL",
    "DOUBLE",
    "FLOAT",
    "INT",
    "INTEGER",
    "MAP",
    "NUMERIC",
    "REAL",
    "SHORT",
    "SMALLINT",
    "STRING",
    "STRUCT",
    "TEXT",
    "TIMESTAMP",
    "TINYINT",
    "VARCHAR",
];

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_sorted(slice: &[&str], name: &str) {
        for pair in slice.windows(2) {
            assert!(
                pair[0] < pair[1],
                "{name} is not strictly sorted: {:?} >= {:?}",
                pair[0],
                pair[1]
            );
        }
    }

    #[test]
    fn keyword_tables_are_sorted() {
        assert_sorted(COMMON_KEYWORDS, "COMMON_KEYWORDS");
        assert_sorted(WAREHOUSE_KEYWORDS, "WAREHOUSE_KEYWORDS");
        assert_sorted(SPARK_KEYWORDS, "SPARK_KEYWORDS");
        assert_sorted(HIVE_KEYWORDS, "HIVE_KEYWORDS");
        assert_sorted(IMPALA_KEYWORDS, "IMPALA_KEYWORDS");
        assert_sorted(SQL_TYPE_KEYWORDS, "SQL_TYPE_KEYWORDS");
    }
}
