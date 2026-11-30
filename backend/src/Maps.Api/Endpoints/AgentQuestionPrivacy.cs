using System.Text;
using System.Text.RegularExpressions;

namespace Maps.Api.Endpoints;

internal static class AgentQuestionPrivacy
{
    private static readonly Regex Identifier = new(
        @"(?<![0-9])(?:01[016789][-.\s]?[0-9]{3,4}[-.\s]?[0-9]{4}|[0-9]{6}[-.\s]?[1-8][0-9]{6})(?![0-9])",
        RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));

    internal static bool ContainsIdentifier(string? text)
    {
        if (string.IsNullOrEmpty(text)) return false;
        try { return Identifier.IsMatch(text.Normalize(NormalizationForm.FormKC)); }
        catch (ArgumentException) { return true; }
        catch (RegexMatchTimeoutException) { return true; }
    }
}
