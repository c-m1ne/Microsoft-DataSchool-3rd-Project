using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Maps.Api.Endpoints;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Maps.Api.Tests;

public sealed class ProjectDictionarySearchTests
{
    sealed class Credential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("synthetic-token", DateTimeOffset.UtcNow.AddMinutes(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(GetToken(requestContext, cancellationToken));
    }

    sealed class Handler : HttpMessageHandler
    {
        internal List<JsonElement> Documents { get; } = [];
        internal bool Fail { get; set; }
        internal bool Partial { get; set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (Fail) return new(HttpStatusCode.Forbidden);
            using var json = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            if (request.RequestUri!.AbsolutePath.EndsWith("/index", StringComparison.Ordinal))
            {
                var values = json.RootElement.GetProperty("value").EnumerateArray().Select(row => row.Clone()).ToArray();
                Documents.AddRange(values);
                return new(Partial ? HttpStatusCode.MultiStatus : HttpStatusCode.OK)
                {
                    Content = JsonContent.Create(new { value = values.Select((row, index) => new
                    {
                        key = row.GetProperty("reference_id").GetString(), status = !Partial || index == 0,
                        statusCode = !Partial || index == 0 ? 200 : 503,
                    }).ToArray() })
                };
            }
            Assert.Contains("origin eq 'project_standard'", json.RootElement.GetProperty("filter").GetString()!);
            Assert.Contains("active eq true", json.RootElement.GetProperty("filter").GetString()!);
            var refs = Documents.Select(row => row.GetProperty("reference_id").GetString()).Distinct().ToArray();
            return new(HttpStatusCode.OK)
            {
                Content = JsonContent.Create(new Dictionary<string, object?>
                { ["@odata.count"] = refs.Length, ["value"] = refs.Select(id => new { reference_id = id }).ToArray() })
            };
        }
    }

    static ServiceProvider Services(Handler handler, bool enabled = true)
    {
        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Ai:SearchEndpoint"] = "https://synthetic-search.search.windows.net/",
            ["Ai:SearchIndex"] = "synthetic-index",
            ["Ai:ProjectDictionarySearchEnabled"] = enabled.ToString(),
            ["Ai:ProjectDictionaryKeyField"] = "reference_id",
        }).Build());
        services.AddSingleton<TokenCredential>(new Credential());
        services.AddHttpClient("maps-search").ConfigurePrimaryHttpMessageHandler(() => handler);
        return services.BuildServiceProvider();
    }

    static MapsDictionaryEndpoints.Row Row(string label) => new(Guid.NewGuid().ToString("D"), label,
        ["SYNTHETIC_CODE"], "standard_term", "project_standard", null, "SYNTHETIC_CODE", "VARCHAR(20)",
        Guid.NewGuid(), "Synthetic company", "synthetic-revision", DateTime.UtcNow);

    [Fact]
    public async Task Upsert_is_idempotent_and_new_lookup_reads_project_projection()
    {
        var handler = new Handler();
        using var services = Services(handler);
        var context = new DefaultHttpContext { RequestServices = services };
        var row = Row("Synthetic concept");
        Assert.Equal("indexed", (await ProjectDictionarySearch.SyncAsync(context, [row])).For(row.Id));
        Assert.Equal("indexed", (await ProjectDictionarySearch.SyncAsync(context, [row])).For(row.Id));
        Assert.Equal(handler.Documents[0].GetProperty("reference_id").GetString(), handler.Documents[1].GetProperty("reference_id").GetString());
        var document = handler.Documents[0];
        Assert.Equal("mergeOrUpload", document.GetProperty("@search.action").GetString());
        Assert.Equal("project_standard", document.GetProperty("origin").GetString());
        Assert.False(document.GetProperty("standardization_candidate_enabled").GetBoolean());
        Assert.False(document.TryGetProperty("company_name", out _));
        var nextContext = new DefaultHttpContext { RequestServices = services };
        var found = await ProjectDictionarySearch.LookupAsync(nextContext, ["Synthetic concept"]);
        Assert.Equal("ok", found.Status);
        Assert.Contains(row.Id, found.ReferenceIds);
    }

    [Fact]
    public async Task Partial_failure_and_disabled_configuration_are_not_reported_as_success()
    {
        var handler = new Handler { Partial = true };
        using var services = Services(handler);
        var context = new DefaultHttpContext { RequestServices = services };
        var first = Row("Synthetic first");
        var second = Row("Synthetic second");
        var result = await ProjectDictionarySearch.SyncAsync(context, [first, second]);
        Assert.Equal("partial", result.Status);
        Assert.Equal("indexed", result.For(first.Id));
        Assert.Equal("pending", result.For(second.Id));
        handler.Fail = true;
        Assert.Equal("unavailable", (await ProjectDictionarySearch.LookupAsync(context, ["Synthetic first"])).Status);
        using var disabled = Services(handler, false);
        var off = new DefaultHttpContext { RequestServices = disabled };
        Assert.Equal("disabled", (await ProjectDictionarySearch.SyncAsync(off, [first])).For(first.Id));
    }
}
