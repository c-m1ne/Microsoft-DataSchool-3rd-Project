// 2026-11-18(수) [회원사 등록 때 Entra 계정이 실제로 있는지 확인하고 object id를 저장하려고] Microsoft Graph 사용자 조회 추가
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Azure.Core;

namespace Maps.Api.Integrations;

public record EntraUser(Guid ObjectId, string UserPrincipalName, string DisplayName, bool AccountEnabled);

/// <summary>Permission이 true면 서버에 Graph 읽기 권한이 없다는 뜻이다. 화면에 문구를 달리 보여주려고 구분한다.</summary>
public class EntraDirectoryException(string message, bool permission, Exception? inner = null) : Exception(message, inner)
{
    public bool Permission { get; } = permission;
}

public interface IEntraDirectory
{
    /// <summary>UPN으로 같은 테넌트의 사용자를 찾는다. 없으면 null. 조회할 수 없으면 EntraDirectoryException.</summary>
    Task<EntraUser?> FindUserAsync(string upn, CancellationToken ct);
}

/// <summary>Entra 설정이 없는 로컬 개발용. 확인하지 못한 계정을 확인한 것처럼 돌려주지 않도록 조회 시 오류를 낸다.</summary>
public class NotConfiguredEntraDirectory : IEntraDirectory
{
    public Task<EntraUser?> FindUserAsync(string upn, CancellationToken ct) =>
        throw new EntraDirectoryException("이 환경에는 Entra 설정이 없어서 계정을 확인할 수 없어요.", permission: false);
}

public class GraphEntraDirectory(HttpClient http, TokenCredential credential, ILogger<GraphEntraDirectory> log) : IEntraDirectory
{
    static readonly string[] Scope = ["https://graph.microsoft.com/.default"];

    public async Task<EntraUser?> FindUserAsync(string upn, CancellationToken ct)
    {
        try
        {
            var token = await credential.GetTokenAsync(new TokenRequestContext(Scope), ct);
            using var req = new HttpRequestMessage(HttpMethod.Get, $"v1.0/users/{Uri.EscapeDataString(upn)}?$select=id,userPrincipalName,displayName,accountEnabled");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
            using var res = await http.SendAsync(req, ct);

            // 없는 계정은 404, 형식이 틀린 이름은 400으로 온다
            if (res.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.BadRequest) return null;
            if (res.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized)
            {
                log.LogError("Graph 사용자 조회 권한이 없어요. status={Status} body={Body}", (int)res.StatusCode, Trim(await res.Content.ReadAsStringAsync(ct)));
                throw new EntraDirectoryException("서버에 Entra 계정을 읽을 권한이 없어요. 개발자에게 알려 주세요.", permission: true);
            }
            if (!res.IsSuccessStatusCode)
            {
                log.LogError("Graph 사용자 조회가 실패했어요. status={Status} body={Body}", (int)res.StatusCode, Trim(await res.Content.ReadAsStringAsync(ct)));
                throw new EntraDirectoryException("Entra에서 계정을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.", permission: false);
            }

            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            var r = doc.RootElement;
            if (!Guid.TryParse(Str(r, "id"), out var id)) throw new EntraDirectoryException("Entra 응답에서 계정 ID를 찾지 못했어요.", permission: false);
            return new EntraUser(id, Str(r, "userPrincipalName") ?? upn, Str(r, "displayName") ?? "", !r.TryGetProperty("accountEnabled", out var en) || en.ValueKind != JsonValueKind.False);
        }
        catch (EntraDirectoryException) { throw; }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // 토큰을 받지 못한 경우(관리 ID 없음 등)도 여기로 온다
            log.LogError(ex, "Graph 사용자 조회 중 오류가 났어요.");
            throw new EntraDirectoryException("Entra에서 계정을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.", permission: false, ex);
        }
    }

    static string? Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    static string Trim(string s) => s.Length <= 300 ? s : s[..300];
}
