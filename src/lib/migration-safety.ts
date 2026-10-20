// Migration safety scan (docs/PLAN.md section 3.6). The live database holds real
// data, so every NEW migration must be additive. This pure function reads a
// migration.sql text and reports anything that could lose or change data.
//
// Allowed: CREATE TABLE/TYPE/INDEX, ADD COLUMN, ALTER TYPE ... ADD VALUE,
// ALTER COLUMN ... DROP NOT NULL (relaxing), INSERT ... ON CONFLICT DO NOTHING.
// Always forbidden: DROP (except DROP NOT NULL), TRUNCATE, DELETE, RENAME,
// column type changes, SET NOT NULL, SET/DROP DEFAULT.
// Needs a written approval file in the migration folder: UPDATE, and INSERT
// without ON CONFLICT DO NOTHING (they may only write NEW columns/rows).

export type SafetyRule =
  | "DROP"
  | "TRUNCATE"
  | "DELETE"
  | "RENAME"
  | "ALTER_TYPE_OF_COLUMN"
  | "SET_NOT_NULL"
  | "ADD_NOT_NULL_WITHOUT_DEFAULT"
  | "SET_OR_DROP_DEFAULT"
  | "UPDATE_NEEDS_APPROVAL"
  | "INSERT_NEEDS_APPROVAL";

export type SafetyViolation = { rule: SafetyRule; line: number; statement: string };

export const APPROVAL_FILE_NAME = "SAFETY_APPROVED.md";

// Blanks out comments and quoted text (keeping line breaks) so words inside
// strings or comments do not trigger the scan.
function blankOutCommentsAndStrings(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        if (sql[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
    } else if (ch === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else {
          if (sql[i] === "\n") out += "\n";
          i++;
        }
      }
      i++;
      out += "''";
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

type Statement = { text: string; line: number };

function splitStatements(clean: string): Statement[] {
  const statements: Statement[] = [];
  let current = "";
  let line = 1;
  let startLine = 1;
  for (const ch of clean) {
    if (current.trim() === "") startLine = line;
    if (ch === ";") {
      if (current.trim() !== "") statements.push({ text: current.trim(), line: startLine });
      current = "";
    } else {
      current += ch;
    }
    if (ch === "\n") line++;
  }
  if (current.trim() !== "") statements.push({ text: current.trim(), line: startLine });
  return statements;
}

// Splits "ALTER TABLE t ADD COLUMN a ..., ADD COLUMN b ..." at commas that are
// not inside parentheses, then drops the leading "ALTER TABLE name" from the first clause.
function splitTopLevelCommas(statement: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of statement) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts.map((part, index) =>
    index === 0 ? part.replace(/^ALTER TABLE\s+(ONLY\s+)?("[^"]+"(\."[^"]+")?|\S+)\s+/, "") : part
  );
}

export function scanMigrationSql(sql: string, options: { approved?: boolean } = {}): SafetyViolation[] {
  const violations: SafetyViolation[] = [];
  const add = (rule: SafetyRule, statement: Statement) =>
    violations.push({ rule, line: statement.line, statement: statement.text.replace(/\s+/g, " ").slice(0, 120) });

  for (const statement of splitStatements(blankOutCommentsAndStrings(sql))) {
    const s = statement.text.replace(/\s+/g, " ").toUpperCase();

    // DROP is forbidden, except relaxing a column with DROP NOT NULL.
    const withoutAllowedDrop = s.replace(/\bDROP NOT NULL\b/g, "");
    if (/\bDROP\b/.test(withoutAllowedDrop) && !/\bDROP (SET )?DEFAULT\b/.test(withoutAllowedDrop)) add("DROP", statement);
    if (/\bDROP (SET )?DEFAULT\b/.test(withoutAllowedDrop) || /\bSET DEFAULT\b/.test(s)) add("SET_OR_DROP_DEFAULT", statement);
    if (/^TRUNCATE\b/.test(s) || /\bTRUNCATE TABLE\b/.test(s)) add("TRUNCATE", statement);
    if (/^DELETE\b/.test(s) || /\bDELETE FROM\b/.test(s)) add("DELETE", statement);
    if (/\bRENAME\b/.test(s)) add("RENAME", statement);
    if (/\bALTER COLUMN\s+("[^"]+"|\w+)\s+(SET DATA TYPE|TYPE)\b/.test(s)) add("ALTER_TYPE_OF_COLUMN", statement);
    if (/\bSET NOT NULL\b/.test(s)) add("SET_NOT_NULL", statement);

    // A new NOT NULL column with no default fails on a table that already has
    // rows and would also break the previous release (rollback).
    if (/^ALTER TABLE\b/.test(s)) {
      for (const clause of splitTopLevelCommas(s)) {
        if (/^(ALTER TABLE .*? )?ADD (COLUMN )?/.test(clause) && /\bADD (COLUMN )?("[^"]+"|\w+) /.test(clause)) {
          if (/\bNOT NULL\b/.test(clause) && !/\bDEFAULT\b/.test(clause) && !/\bADD (CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK)\b/.test(clause)) {
            add("ADD_NOT_NULL_WITHOUT_DEFAULT", statement);
          }
        }
      }
    }

    if (!options.approved) {
      if (/^UPDATE\b/.test(s)) add("UPDATE_NEEDS_APPROVAL", statement);
      if (/^INSERT\b/.test(s) && !/\bON CONFLICT\b.*\bDO NOTHING\b/.test(s)) add("INSERT_NEEDS_APPROVAL", statement);
    }
  }
  return violations;
}
