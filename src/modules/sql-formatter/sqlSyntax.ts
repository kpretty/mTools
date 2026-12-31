import {
  HighlightStyle,
  StreamLanguage,
  foldService,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  type Extension,
  StateEffect,
  StateField,
  type Text,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

const SQL_KEYWORDS = new Set([
  "ADD", "ALL", "ALTER", "ANALYZE", "AND", "ANTI", "ANY", "AS", "ASC",
  "BEGIN", "BETWEEN", "BROADCAST", "BUCKETS", "BY",
  "CACHE", "CALL", "CASE", "CAST", "CHECK", "CLEAR", "CLUSTER", "CLUSTERED",
  "COLLECTION", "COLUMN", "COLUMNS", "COMMENT", "COMMIT", "COMPACT", "COMPUTE",
  "CONSTRAINT", "CREATE", "CROSS", "CUBE", "CURRENT",
  "DATABASE", "DEFAULT", "DELETE", "DELIMITED", "DELTA", "DESC", "DESCRIBE",
  "DIRECTORY", "DISTINCT", "DISTRIBUTE", "DROP",
  "ELSE", "END", "ESCAPE", "EXCEPT", "EXISTS", "EXPLAIN", "EXPLODE", "EXPORT", "EXTERNAL",
  "FALSE", "FETCH", "FIELDS", "FILTER", "FIRST", "FOLLOWING", "FOR", "FOREIGN",
  "FORMAT", "FROM", "FULL",
  "GLOBAL", "GRANT", "GROUP", "GROUPING",
  "HAVING",
  "ICEBERG", "IF", "IGNORE", "ILIKE", "IMPORT", "IN", "INCREMENTAL", "INDEX",
  "INLINE", "INNER", "INSERT", "INTERSECT", "INTERVAL", "INTO", "INVALIDATE", "IS", "ITEMS",
  "JOIN",
  "KEYS", "KUDU",
  "LAST", "LATERAL", "LAZY", "LEFT", "LIKE", "LIMIT", "LINES", "LOAD", "LOCAL", "LOCATION",
  "MAP", "MATCHED", "MERGE", "METADATA", "MINUS", "MSCK",
  "NATURAL", "NEXT", "NOCACHE", "NOT", "NULL", "NULLS",
  "OFFSET", "ON", "ONLY", "OPTIMIZE", "OPTIONS", "OR", "ORC", "ORDER", "OUTER",
  "OVER", "OVERWRITE",
  "PARQUET", "PARTITION", "PARTITIONED", "PARTITIONS", "PIVOT", "PLAN", "POSEXPLODE",
  "PRECEDING", "PRIMARY",
  "QUALIFY",
  "RANGE", "RECOVER", "RECURSIVE", "REDUCE", "REFERENCES", "REFRESH", "REGEXP",
  "RENAME", "REPAIR", "REPARTITION", "REPLACE", "RESET", "RETURNING", "REVOKE",
  "RIGHT", "RLIKE", "ROLLBACK", "ROLLUP", "ROW", "ROWS",
  "SAVEPOINT", "SCHEMA", "SELECT", "SEMI", "SERDE", "SERDEPROPERTIES", "SET", "SETS",
  "SHOW", "SKEWED", "SOME", "SORT", "SORTED", "START", "STATISTICS", "STATS", "STORED",
  "STRAIGHT_JOIN",
  "TABLE", "TABLES", "TABLESAMPLE", "TBLPROPERTIES", "TEMP", "TEMPORARY", "TERMINATED",
  "THEN", "TO", "TRANSFORM", "TRUE", "TRUNCATE",
  "UNBOUNDED", "UNCACHE", "UNCACHED", "UNION", "UNIQUE", "UNPIVOT", "UPDATE", "UPSERT",
  "USE", "USING",
  "VACUUM", "VALUES", "VIEW",
  "WHEN", "WHERE", "WINDOW", "WITH",
]);

const SQL_FUNCTIONS = new Set([
  "ABS", "ARRAY", "ARRAY_AGG", "ARRAY_CONTAINS", "AVG",
  "CAST", "CEIL", "CEILING", "COALESCE", "COLLECT_LIST", "COLLECT_SET", "CONCAT", "CONCAT_WS", "COUNT",
  "CURRENT_DATE", "CURRENT_TIMESTAMP",
  "DATE_ADD", "DATE_DIFF", "DATE_FORMAT", "DATE_SUB", "DATEDIFF", "DAY", "DENSE_RANK",
  "EXPLODE", "EXPLODE_OUTER", "EXTRACT",
  "FIRST_VALUE", "FLOOR", "FROM_JSON", "FROM_UNIXTIME",
  "GET_JSON_OBJECT", "GREATEST", "GROUP_CONCAT",
  "IF", "IFNULL", "INLINE", "INSTR",
  "JSON_TUPLE",
  "LAG", "LAST_VALUE", "LCASE", "LEAD", "LEAST", "LENGTH", "LOWER", "LPAD", "LTRIM",
  "MAX", "MIN", "MONTH",
  "NOW", "NTILE", "NULLIF", "NVL",
  "PERCENT_RANK", "POSEXPLODE", "POWER",
  "RAND", "RANK", "REGEXP_EXTRACT", "REGEXP_REPLACE", "REPLACE", "ROUND", "ROW_NUMBER", "RPAD", "RTRIM",
  "SIZE", "SPLIT", "SQRT", "STDDEV", "STRUCT", "SUBSTR", "SUBSTRING", "SUM",
  "TO_DATE", "TO_JSON", "TO_TIMESTAMP", "TRIM",
  "UCASE", "UNIX_TIMESTAMP", "UPPER",
  "YEAR",
]);

interface SqlStreamState {
  inBlockComment: boolean;
}

/**
 * Custom CodeMirror 6 StreamLanguage tailored for Standard, Spark, Hive, and Impala SQL:
 * highlights keywords, built-in functions, backtick identifiers, `${var}` placeholders,
 * single/double-quoted strings, numbers, `--` line comments, and `/* ... *\/` block comments.
 */
export const sqlStreamLanguage = StreamLanguage.define<SqlStreamState>({
  name: "sql",
  startState: () => ({ inBlockComment: false }),
  token(stream, state) {
    if (state.inBlockComment) {
      if (stream.match(/.*?\*\//)) {
        state.inBlockComment = false;
      } else {
        stream.skipToEnd();
      }
      return "comment";
    }

    if (stream.eatSpace()) {
      return null;
    }

    // Line comment `-- ...`
    if (stream.match("--")) {
      stream.skipToEnd();
      return "comment";
    }

    // Block comment `/* ... */` (including optimizer hints `/*+ ... */`)
    if (stream.match("/*")) {
      if (!stream.match(/.*?\*\//)) {
        state.inBlockComment = true;
        stream.skipToEnd();
      }
      return "comment";
    }

    // Template variable `${dt}`, `${hivevar:biz_date}`
    if (stream.match(/\$\{[^}\n]*\}/)) {
      return "special";
    }

    // Single-quoted string `'...'`
    if (stream.eat("'")) {
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === "\\") {
          stream.next();
        } else if (ch === "'") {
          if (stream.peek() === "'") {
            stream.next();
          } else {
            break;
          }
        }
      }
      return "string";
    }

    // Double-quoted string/identifier `"..."`
    if (stream.eat('"')) {
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === "\\") {
          stream.next();
        } else if (ch === '"') {
          if (stream.peek() === '"') {
            stream.next();
          } else {
            break;
          }
        }
      }
      return "string";
    }

    // Backtick identifier `` `table_name` ``
    if (stream.eat("`")) {
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === "`") {
          if (stream.peek() === "`") {
            stream.next();
          } else {
            break;
          }
        }
      }
      return "variableName";
    }

    // Numbers
    if (stream.match(/^0[xX][0-9a-fA-F]+/) || stream.match(/^\d+(\.\d+)?([eE][+-]?\d+)?([lLdDfFsSyY]|BD|bd)?\b/)) {
      return "number";
    }

    // Words (keywords, built-in functions, identifiers)
    if (stream.match(/^[A-Za-z_$][A-Za-z0-9_$]*/)) {
      const word = stream.current();
      const upper = word.toUpperCase();
      // Check if immediately preceded by `.` (qualified column/table name)
      const beforeStart = stream.start > 0 ? stream.string[stream.start - 1] : "";
      if (beforeStart !== ".") {
        if (SQL_KEYWORDS.has(upper)) {
          return "keyword";
        }
        // Check if followed by `(` for SQL built-in functions
        const rest = stream.string.slice(stream.pos);
        if (SQL_FUNCTIONS.has(upper) && /^\s*\(/.test(rest)) {
          return "atom";
        }
      }
      return null;
    }

    // Multi-char & single-char operators
    if (stream.match(/^(<=>|<>|!=|<=|>=|\|\||&&|::|->>|->|=>|:=|[=<>+\-*/%&|^~!?:])/)) {
      return "operator";
    }

    // Punctuation
    if (stream.match(/^[(),.;[\]]/)) {
      return "punctuation";
    }

    stream.next();
    return null;
  },
  languageData: {
    commentTokens: { line: "--", block: { open: "/*", close: "*/" } },
  },
});

const glassSqlHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--syn-sql-keyword)", fontWeight: "600" },
  { tag: tags.atom, color: "var(--syn-sql-function)", fontWeight: "500" },
  { tag: tags.string, color: "var(--syn-sql-string)" },
  { tag: tags.number, color: "var(--syn-sql-number)" },
  { tag: tags.comment, color: "var(--syn-sql-comment)", fontStyle: "italic" },
  { tag: tags.variableName, color: "var(--syn-sql-ident)" },
  { tag: tags.special(tags.variableName), color: "var(--syn-sql-var)", fontWeight: "500" },
  { tag: tags.operator, color: "var(--syn-sql-operator)" },
  { tag: tags.punctuation, color: "var(--syn-punct)" },
]);

export const sqlHighlightExtension: Extension = [
  sqlStreamLanguage,
  syntaxHighlighting(glassSqlHighlightStyle),
];

// =============================================================================
// Shared SQL Parenthesis & Subquery Scanner (skips strings, backticks, comments)
// =============================================================================

export interface SubqueryBlock {
  openPos: number;
  closePos: number;
  openLine: number;
  closeLine: number;
  lineCount: number;
}

export interface SqlParenScan {
  /** Maps every matched `(` offset <-> its matching `)` offset. Unmatched parens are omitted. */
  pairByPos: Map<number, number>;
  /** Multi-line parenthesized subquery blocks (`(SELECT ...)` / `(WITH ...)`) for folding. */
  subqueries: SubqueryBlock[];
}

export function scanSqlParens(doc: Text): SqlParenScan {
  const text = doc.toString();
  const len = text.length;
  const pairByPos = new Map<number, number>();
  const subqueries: SubqueryBlock[] = [];
  const stack: number[] = [];

  let i = 0;
  while (i < len) {
    const ch = text[i];

    // Skip `--` line comment
    if (ch === "-" && i + 1 < len && text[i + 1] === "-") {
      i += 2;
      while (i < len && text[i] !== "\n") i++;
      continue;
    }

    // Skip `/* ... */` block comment
    if (ch === "/" && i + 1 < len && text[i + 1] === "*") {
      i += 2;
      while (i + 1 < len && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i = Math.min(i + 2, len);
      continue;
    }

    // Skip single-quoted string
    if (ch === "'") {
      i++;
      while (i < len) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === "'") {
          i++;
          if (i < len && text[i] === "'") {
            i++;
            continue;
          }
          break;
        }
        i++;
      }
      continue;
    }

    // Skip double-quoted string/identifier
    if (ch === '"') {
      i++;
      while (i < len) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i++;
          if (i < len && text[i] === '"') {
            i++;
            continue;
          }
          break;
        }
        i++;
      }
      continue;
    }

    // Skip backtick identifier
    if (ch === "`") {
      i++;
      while (i < len) {
        if (text[i] === "`") {
          i++;
          if (i < len && text[i] === "`") {
            i++;
            continue;
          }
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === "(") {
      stack.push(i);
    } else if (ch === ")") {
      const openPos = stack.pop();
      if (openPos !== undefined) {
        pairByPos.set(openPos, i);
        pairByPos.set(i, openPos);

        const openLine = doc.lineAt(openPos).number;
        const closeLine = doc.lineAt(i).number;
        if (closeLine > openLine && startsWithSubqueryKeyword(text, openPos + 1, i)) {
          subqueries.push({
            openPos,
            closePos: i,
            openLine,
            closeLine,
            lineCount: closeLine - openLine + 1,
          });
        }
      }
    }

    i++;
  }

  return { pairByPos, subqueries };
}

function startsWithSubqueryKeyword(text: string, from: number, to: number): boolean {
  let i = from;
  while (i < to) {
    // Skip whitespace
    while (i < to && /\s/.test(text[i])) i++;
    if (i >= to) return false;

    // Skip `--` line comment
    if (text[i] === "-" && i + 1 < to && text[i + 1] === "-") {
      i += 2;
      while (i < to && text[i] !== "\n") i++;
      continue;
    }

    // Skip `/* ... */` block comment
    if (text[i] === "/" && i + 1 < to && text[i + 1] === "*") {
      i += 2;
      while (i + 1 < to && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i += 2;
      continue;
    }

    // Skip nested leading `(` such as `((SELECT ...))`
    if (text[i] === "(") {
      i++;
      continue;
    }

    const match = /^[A-Za-z_]+/.exec(text.slice(i, to));
    if (!match) return false;
    const kw = match[0].toUpperCase();
    return kw === "SELECT" || kw === "WITH";
  }
  return false;
}

/**
 * Cached SQL paren scan stored in editor state (recomputed only when document text changes).
 */
export const sqlParenScanField = StateField.define<SqlParenScan>({
  create(state) {
    return scanSqlParens(state.doc);
  },
  update(value, tr) {
    if (!tr.docChanged) return value;
    return scanSqlParens(tr.state.doc);
  },
});

/**
 * Subquery-level CodeMirror foldService (PRD §3.6).
 * Fold gutters appear on every line opening a multi-line `(SELECT ...)` / `(WITH ...)` block.
 */
export const sqlSubqueryFoldService = foldService.of((state, lineStart, lineEnd) => {
  const scan = state.field(sqlParenScanField, false);
  if (!scan) return null;

  // Find subquery whose opening `(` is on this line
  let best: SubqueryBlock | null = null;
  for (const sq of scan.subqueries) {
    if (sq.openPos >= lineStart && sq.openPos <= lineEnd) {
      // If multiple nested parens open on the same line, prefer the outermost one first
      if (!best || sq.openPos < best.openPos) {
        best = sq;
      }
    }
  }
  if (!best) return null;
  return { from: best.openPos + 1, to: best.closePos };
});

/**
 * Restrained, soft SQL-aware parenthesis pair highlighter (PRD §3.8 & §4).
 * - Highlights both `(` and `)` when the caret sits adjacent to a matched parenthesis.
 * - Ignores parentheses inside strings, backticks, and comments.
 * - Highlights NOTHING for unclosed/isolated parentheses (PRD §4).
 */
export const sqlBracketMatchField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    if (!tr.docChanged && !tr.selection) {
      return decorations;
    }
    const scan = tr.state.field(sqlParenScanField, false);
    if (!scan) return Decoration.none;

    const main = tr.state.selection.main;
    let targetPos: number | null = null;

    if (main.empty) {
      const head = main.head;
      if (scan.pairByPos.has(head)) {
        targetPos = head;
      } else if (head > 0 && scan.pairByPos.has(head - 1)) {
        targetPos = head - 1;
      }
    } else if (main.to - main.from === 1 && scan.pairByPos.has(main.from)) {
      targetPos = main.from;
    } else {
      return Decoration.none;
    }

    if (targetPos === null) {
      return Decoration.none;
    }

    const partnerPos = scan.pairByPos.get(targetPos);
    if (partnerPos === undefined) {
      return Decoration.none;
    }

    const first = Math.min(targetPos, partnerPos);
    const second = Math.max(targetPos, partnerPos);
    const mark = Decoration.mark({ class: "cm-sql-bracket-match" });

    return Decoration.set([
      mark.range(first, first + 1),
      mark.range(second, second + 1),
    ]);
  },
  provide: (field) => EditorView.decorations.from(field),
});

// =============================================================================
// Find & Replace Match Highlighting Extension (PRD §3.7)
// =============================================================================

export interface FindMatchRange {
  from: number;
  to: number;
}

export const setFindHighlightsEffect = StateEffect.define<{
  matches: FindMatchRange[];
  activeIndex: number;
}>();

export const sqlFindHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
    for (const effect of tr.effects) {
      if (effect.is(setFindHighlightsEffect)) {
        const { matches, activeIndex } = effect.value;
        if (matches.length === 0) {
          next = Decoration.none;
        } else {
          const docLen = tr.state.doc.length;
          const ranges = matches
            .filter((m) => m.from >= 0 && m.to <= docLen && m.from < m.to)
            .map((m, idx) =>
              Decoration.mark({
                class:
                  idx === activeIndex
                    ? "cm-sql-find-match-active"
                    : "cm-sql-find-match",
              }).range(m.from, m.to),
            );
          next = Decoration.set(ranges, true);
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Pure helper to compute all match ranges for a search query in SQL text.
 */
export function computeFindMatches(
  text: string,
  query: string,
  caseSensitive: boolean,
): FindMatchRange[] {
  if (!query || !text) return [];
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const needleLen = needle.length;
  if (needleLen === 0) return [];

  const matches: FindMatchRange[] = [];
  let startIndex = 0;
  // Cap at 5000 match decorations to keep huge files snappy
  const MAX_MATCHES = 5000;
  while (startIndex <= haystack.length - needleLen && matches.length < MAX_MATCHES) {
    const idx = haystack.indexOf(needle, startIndex);
    if (idx === -1) break;
    matches.push({ from: idx, to: idx + needleLen });
    startIndex = idx + needleLen;
  }
  return matches;
}
