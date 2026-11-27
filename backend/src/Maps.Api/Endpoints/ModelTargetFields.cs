using System.Text.Json;
using System.Text.RegularExpressions;
using Maps.Api.Integrations;

namespace Maps.Api.Endpoints;

internal sealed partial record ModelTargetFields(string PhysicalName, string DataType)
{
    static readonly HashSet<string> Reserved =
    [
        "ADD", "ALL", "ALTER", "AND", "ANY", "AS", "ASC", "AUTHORIZATION", "BACKUP", "BEGIN", "BETWEEN", "BREAK",
        "BROWSE", "BULK", "BY", "CASCADE", "CASE", "CHECK", "CLOSE", "CLUSTERED", "COALESCE", "COLLATE", "COLUMN", "COMMIT",
        "CONSTRAINT", "CONTAINS", "CONTINUE", "CONVERT", "CREATE", "CROSS", "CURRENT", "CURRENT_DATE", "CURRENT_TIME", "CURRENT_TIMESTAMP", "CURRENT_USER", "CURSOR",
        "DATABASE", "DBCC", "DEALLOCATE", "DECLARE", "DEFAULT", "DELETE", "DENY", "DESC", "DISTINCT", "DISTRIBUTED", "DOUBLE", "DROP",
        "DUMP", "ELSE", "END", "ERRLVL", "ESCAPE", "EXCEPT", "EXEC", "EXECUTE", "EXISTS", "EXTERNAL", "FETCH", "FILE",
        "FILLFACTOR", "FOR", "FOREIGN", "FREETEXT", "FROM", "FULL", "FUNCTION", "GOTO", "GRANT", "GROUP", "HAVING", "HOLDLOCK",
        "IDENTITY", "IF", "IN", "INDEX", "INNER", "INSERT", "INTERSECT", "INTO", "IS", "JOIN", "KEY", "KILL",
        "LEFT", "LIKE", "LINENO", "LOAD", "MERGE", "NATIONAL", "NOCHECK", "NONCLUSTERED", "NOT", "NULL", "OF", "OFF",
        "ON", "OPEN", "OPTION", "OR", "ORDER", "OUTER", "OVER", "PERCENT", "PIVOT", "PLAN", "PRECISION", "PRIMARY",
        "PRINT", "PROC", "PROCEDURE", "PUBLIC", "RAISERROR", "READ", "RECONFIGURE", "REFERENCES", "REPLICATION", "RESTORE", "RESTRICT", "RETURN",
        "REVERT", "REVOKE", "RIGHT", "ROLLBACK", "ROWCOUNT", "RULE", "SAVE", "SCHEMA", "SELECT", "SESSION_USER", "SET", "SHUTDOWN",
        "SOME", "STATISTICS", "SYSTEM_USER", "TABLE", "TABLESAMPLE", "TEXTSIZE", "THEN", "TO", "TOP", "TRAN", "TRANSACTION", "TRIGGER",
        "TRUNCATE", "TRY_CONVERT", "UNION", "UNIQUE", "UNPIVOT", "UPDATE", "UPDATETEXT", "USE", "USER", "VALUES", "VARYING", "VIEW",
        "WAITFOR", "WHEN", "WHERE", "WHILE", "WITH", "WRITETEXT",
    ];

    internal const string Instructions = " For each suggestion also include physicalName (uppercase SQL identifier, " +
        "maximum 60 characters, ending _CD if the logical name ends in 코드), and dataType (VARCHAR(n), CHAR(n), " +
        "INTEGER, BIGINT, DECIMAL(p,s), DATE, DATETIME, or BOOLEAN). Choose lengths and precision from the supplied evidence where available; otherwise propose a reasonable provisional type and describe the assumption and review needs in the Korean reason. " +
        "Prefer status suggested whenever a meaningful review-only design is possible; use held only when no meaningful design can be inferred. A provisional suggestion is not evidence of data compatibility. Do not return SQL expressions or DDL.";

    internal static bool TryRead(JsonElement row, string label, out ModelTargetFields? target)
    {
        target = null;
        // Existing logical-only callers may still display the label with their explicitly labeled defaults.
        if (!row.TryGetProperty("physicalName", out _) && !row.TryGetProperty("dataType", out _)) return true;
        var name = TargetPublicSearch.Text(row, "physicalName");
        var dataType = TargetPublicSearch.Text(row, "dataType");
        if (name is null || dataType is null || !Identifier().IsMatch(name) || Reserved.Contains(name) ||
            (label.EndsWith("코드", StringComparison.Ordinal) && !name.EndsWith("_CD", StringComparison.Ordinal)))
            return false;
        var logical = dataType.Split('(')[0] switch
        {
            "VARCHAR" or "CHAR" => "string",
            "INTEGER" or "BIGINT" => "integer",
            "DECIMAL" => "decimal",
            "DATE" => "date",
            "DATETIME" => "datetime",
            "BOOLEAN" => "boolean",
            _ => null,
        };
        if (logical is null || !PhysicalType().IsMatch(dataType) ||
            dataType != TargetDesignSelectionStore.NormalizePhysicalType(logical, dataType))
            return false;
        target = new(name, dataType);
        return true;
    }

    [GeneratedRegex(@"\A(?:(?:VARCHAR|CHAR)\([1-9][0-9]{0,3}\)|DECIMAL\([1-9][0-9]?(?:,[0-9]{1,2})?\)|INTEGER|BIGINT|DATE|DATETIME|BOOLEAN)\z")]
    private static partial Regex PhysicalType();

    [GeneratedRegex(@"\A[A-Z][A-Z0-9_]{0,59}\z")]
    private static partial Regex Identifier();
}
