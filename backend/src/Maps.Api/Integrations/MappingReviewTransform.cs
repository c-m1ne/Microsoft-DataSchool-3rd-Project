using System.Text.Json;
using System.Text.RegularExpressions;

namespace Maps.Api.Integrations;

internal static class MappingReviewTransform
{
    static readonly Regex FormatPattern = new(@"\A[yMdHhmsSaZXxz'\-/:.\s]{1,40}\z", RegexOptions.CultureInvariant);
    static readonly Regex BoundedString = new(@"\A(?:VARCHAR|VARCHAR2|NVARCHAR)\([1-9][0-9]{0,3}\)\z",
        RegexOptions.CultureInvariant);

    static string Normalize(string? type) => type?.Trim().ToUpperInvariant() ?? "";

    internal static bool AllowsIdentity(string? targetType)
    {
        var type = Normalize(targetType);
        return type is "STRING" or "TEXT" ||
            (BoundedString.IsMatch(type) && Stage12PhysicalReviewStore.Compatible("string", type));
    }

    internal static bool TryReadFormatRule(JsonElement root, string? targetType, out string? operation, out string? format)
    {
        operation = format = null;
        if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 2 ||
            !root.TryGetProperty("op", out var op) || op.ValueKind != JsonValueKind.String ||
            !root.TryGetProperty("args", out var args) || args.ValueKind != JsonValueKind.Object)
            return false;
        var name = op.GetString();
        var dateParser = Normalize(targetType) switch
        {
            "DATE" => "parse_date",
            "TIMESTAMP" or "DATETIME" => "parse_timestamp",
            _ => null,
        };

        var count = args.EnumerateObject().Count();
        if (dateParser is null)
            return name == "unresolved" && count == 0 && !AllowsIdentity(targetType);
        if (name != dateParser) return false;

        // An explicitly empty argument object records a pending date format decision.
        if (count != 0)
        {
            if (count != 1 || !args.TryGetProperty("format", out var value) || value.ValueKind != JsonValueKind.String ||
                value.GetString() is not { } pattern || string.IsNullOrWhiteSpace(pattern) ||
                !FormatPattern.IsMatch(pattern)) return false;
            format = pattern;
        }
        operation = name;
        return true;
    }
}
