// 2026-11-23(월) [확정한 타겟을 AI 저장소(maps-ai-pipeline)와 같은 규칙으로 ADLS에 저장해야 해서] ADLS 타겟 저장소 추가 (컨테이너와 접두사는 설정값, 쓰기는 AllowWrites일 때만)
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Azure;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;

namespace Maps.Api.Integrations;

public class TargetStoreException(string message) : Exception(message);

public interface IJsonObjectStore
{
    /// <summary>같은 키가 없으면 만들고 true, 같은 내용이 이미 있으면 false, 다른 내용이 있으면 예외.</summary>
    Task<bool> PutAsync(string key, byte[] content, CancellationToken ct);
}

/// <summary>Orders strings by Unicode code point, matching Python str comparison.</summary>
public sealed class CodePointComparer : IComparer<string>
{
    public static readonly CodePointComparer Instance = new();

    public int Compare(string? x, string? y)
    {
        using var left = x!.EnumerateRunes().GetEnumerator();
        using var right = y!.EnumerateRunes().GetEnumerator();
        while (true)
        {
            var hasLeft = left.MoveNext();
            var hasRight = right.MoveNext();
            if (!hasLeft || !hasRight) return hasLeft.CompareTo(hasRight);
            var diff = left.Current.Value.CompareTo(right.Current.Value);
            if (diff != 0) return diff;
        }
    }
}

/// <summary>AI 저장소 encode()와 같은 JSON: 키 정렬, 공백 없음, 비ASCII 그대로, UTF-8(BOM 없음).</summary>
public static class CanonicalJson
{
    static readonly UTF8Encoding Utf8 = new(false, true);

    public static byte[] Bytes(object? value)
    {
        var sb = new StringBuilder();
        Write(sb, value);
        return Utf8.GetBytes(sb.ToString());
    }

    static void Write(StringBuilder sb, object? value)
    {
        switch (value)
        {
            case null: sb.Append("null"); break;
            case bool flag: sb.Append(flag ? "true" : "false"); break;
            // 2026-11-24(Tue) [stored AI result envelopes contain integers] added integer support (non-integer numbers stay unsupported so digests never drift from Python)
            case long number: sb.Append(number.ToString(System.Globalization.CultureInfo.InvariantCulture)); break;
            case string text: TargetFingerprint.Str(sb, text); break;
            case IReadOnlyDictionary<string, object?> map:
                sb.Append('{');
                var first = true;
                // 2026-11-24(Tue) [Python sort_keys orders by code point, not UTF-16 unit] changed key ordering to code point order
                foreach (var key in map.Keys.Order(CodePointComparer.Instance))
                {
                    if (!first) sb.Append(',');
                    first = false;
                    TargetFingerprint.Str(sb, key);
                    sb.Append(':');
                    Write(sb, map[key]);
                }
                sb.Append('}');
                break;
            case IReadOnlyList<object?> list:
                sb.Append('[');
                for (var i = 0; i < list.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    Write(sb, list[i]);
                }
                sb.Append(']');
                break;
            default: throw new ArgumentException("지원하지 않는 JSON 값이에요.");
        }
    }
}

public partial class AdlsTargetStore(IJsonObjectStore objects, bool allowWrites) : ITargetStore
{
    const int MaxBytes = 4 * 1024 * 1024;
    public bool SupportsDesignSelection => allowWrites;

    [GeneratedRegex(@"\A[A-Za-z0-9][A-Za-z0-9_-]{0,63}\z")] private static partial Regex IdentifierRx();

    /// <summary>draft, review, confirmed를 차례로 저장한다. AI 규칙상 판본 ID가 단계마다 달라야 해서 draft는 "-d", review는 "-r"을 붙이고, confirmed는 Revision 그대로다.</summary>
    public async Task<bool> SaveConfirmedAsync(TargetSaveRequest request, CancellationToken ct)
    {
        if (!allowWrites) return false;
        var draftVersion = request.Revision + "-d";
        var reviewVersion = request.Revision + "-r";
        if (!new[] { request.Scope.CustomerId, request.Scope.ProjectId, draftVersion, reviewVersion, request.Revision }.All(Valid) ||
            request.DecisionId == Guid.Empty ||
            request.Structure.Version != request.Revision ||
            TargetFingerprint.Compute(request.Structure) != request.StructureFingerprint)
            throw new TargetStoreException("타겟 저장 요청이 올바르지 않아요.");

        // Persist the selected key before confirmation, so an incomplete write cannot authorize a Target.
        if (request.DesignSelections is not null)
            await TargetDesignSelectionStore.SaveAsync(objects, request, ct);
        var draft = await PutAsync(request, "draft", draftVersion, null, null, ct);
        var review = await PutAsync(request, "review", reviewVersion, draft, null, ct);
        await PutAsync(request, "confirmed", request.Revision, review, request.DecisionId.ToString("D"), ct);
        return true;
    }

    static bool Valid(string value) => IdentifierRx().IsMatch(value);

    // parent는 AI 규칙의 고정 참조(key, version, fingerprint)이고, fingerprint는 앞 문서 전체의 SHA-256이다.
    async Task<Dictionary<string, object?>> PutAsync(TargetSaveRequest r, string status, string version,
        Dictionary<string, object?>? parent, string? decisionId, CancellationToken ct)
    {
        var document = new Dictionary<string, object?>
        {
            ["version"] = version,
            ["scope"] = new Dictionary<string, object?> { ["customer_id"] = r.Scope.CustomerId, ["project_id"] = r.Scope.ProjectId },
            ["customer_provided"] = r.CustomerProvided,
            ["status"] = status,
            ["structure"] = Structure(r.Structure),
            ["structure_fingerprint"] = r.StructureFingerprint,
            ["parent"] = parent,
            ["decision_id"] = decisionId,
        };
        var bytes = CanonicalJson.Bytes(document);
        if (bytes.Length > MaxBytes) throw new TargetStoreException("타겟 문서가 너무 커요.");
        var key = $"customers/{r.Scope.CustomerId}/projects/{r.Scope.ProjectId}/target_{status}/{version}.json";
        await objects.PutAsync(key, bytes, ct);
        return new Dictionary<string, object?>
        {
            ["key"] = key, ["version"] = version,
            ["fingerprint"] = Convert.ToHexStringLower(SHA256.HashData(bytes)),
        };
    }

    static Dictionary<string, object?> Structure(TargetStructure s) => new()
    {
        ["version"] = s.Version,
        ["tables"] = s.Tables.Select(t => (object?)new Dictionary<string, object?>
        {
            ["table_id"] = t.TableId, ["name"] = t.Name,
            ["columns"] = t.Columns.Select(c => (object?)new Dictionary<string, object?>
            {
                ["column_id"] = c.ColumnId, ["name"] = c.Name, ["data_type"] = c.DataType, ["term_id"] = c.TermId,
            }).ToList(),
        }).ToList(),
    };
}

/// <summary>Blob 조건부 생성(If-None-Match: *)으로 한 번 쓴 문서는 바꾸지 않는다. ADLS(HNS 여부 무관)와 같은 Blob 주소를 쓴다.</summary>
public partial class BlobJsonObjectStore : IJsonObjectStore
{
    readonly BlobContainerClient container;
    readonly string prefix;

    // 2026-11-23(월) [접두사 `_targets`(업로드 폴더 `_landing`과 같은 방식)가 첫 글자 밑줄이라 거부돼 확정 요청이 500으로 실패해서] 접두사 첫 글자에 밑줄을 허용하도록 수정
    [GeneratedRegex(@"\A[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}(/[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})*\z")] private static partial Regex PrefixRx();

    public BlobJsonObjectStore(BlobContainerClient container, string prefix)
    {
        prefix = prefix.Trim('/');
        if (!PrefixRx().IsMatch(prefix)) throw new ArgumentException("TargetStore:Prefix를 확인해 주세요.");
        this.container = container;
        this.prefix = prefix;
    }

    public async Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
    {
        var blob = container.GetBlobClient($"{prefix}/{key}");
        try
        {
            try
            {
                await blob.UploadAsync(BinaryData.FromBytes(content),
                    new BlobUploadOptions { Conditions = new BlobRequestConditions { IfNoneMatch = ETag.All } }, ct);
                return true;
            }
            catch (RequestFailedException e) when (e.Status is 409 or 412)
            {
                // 응답을 못 받았지만 실제로는 저장된 경우를 위해 올라가 있는 내용과 비교한다.
                var existing = (await blob.DownloadContentAsync(ct)).Value.Content.ToArray();
                if (!existing.AsSpan().SequenceEqual(content)) throw new TargetStoreException("같은 위치에 다른 타겟 문서가 이미 있어요.");
                return false;
            }
        }
        catch (Exception e) when (e is RequestFailedException or Azure.Identity.AuthenticationFailedException)
        {
            throw new TargetStoreException($"타겟 저장소에 쓰지 못했어요. ({e.GetType().Name})");
        }
    }
}
