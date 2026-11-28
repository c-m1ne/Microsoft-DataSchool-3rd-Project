using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Maps.Api.Tests;

public sealed class MapsDictionaryTests
{
    const string Catalog = "/api/ai/maps-dictionary";
    sealed class MemoryObjects : IJsonObjectStore, ITargetDocumentReader
    {
        readonly Dictionary<string, byte[]> items = new();
        public Task<bool> PutAsync(string key, byte[] bytes, CancellationToken ct)
        {
            if (items.TryGetValue(key, out var old))
                return old.AsSpan().SequenceEqual(bytes) ? Task.FromResult(false) : throw new TargetStoreException("Conflicting test object.");
            items.Add(key, bytes.ToArray());
            return Task.FromResult(true);
        }
        public Task<byte[]?> GetAsync(string key, CancellationToken ct) =>
            Task.FromResult(items.TryGetValue(key, out var bytes) ? bytes.ToArray() : null);
    }

    sealed class Credential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("synthetic-token", DateTimeOffset.UtcNow.AddMinutes(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(GetToken(requestContext, cancellationToken));
    }

    sealed class Search : HttpMessageHandler
    {
        public bool Unavailable { get; set; }
        public bool ExistingWord { get; set; }
        public List<string> Filters { get; } = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (Unavailable) return new(HttpStatusCode.ServiceUnavailable);
            using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            var filter = document.RootElement.GetProperty("filter").GetString()!;
            Filters.Add(filter);
            var kind = filter.Contains("'standard_word'", StringComparison.Ordinal) ? "standard_word" : "standard_term";
            var exact = filter.Contains("label eq", StringComparison.Ordinal);
            object[] rows = exact && !(ExistingWord && kind == "standard_word" &&
                filter.Contains("SYNTHETIC_RETRY", StringComparison.Ordinal)) ? [] : [new
            {
                reference_id = kind == "standard_word" ? "word-synthetic" : "term-synthetic",
                reference_type = kind, label = "합성공공표준", aliases = new[] { exact ? "SYNTHETIC_RETRY" : "SYNTHETIC_PUBLIC" },
                definition = "Synthetic public definition", catalog_version = "public-standard-2025-11",
                reference_version = "maps-conversion-2026-11-11",
            }];
            var content = JsonContent.Create(new Dictionary<string, object> { ["@odata.count"] = rows.Length, ["value"] = rows });
            return new(HttpStatusCode.OK) { Content = content };
        }
    }

    static WebApplicationFactory<Program> App(Search search)
    {
        var objects = new MemoryObjects();
        var name = "dictionary-" + Guid.NewGuid().ToString("N");
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
                ["Ai:SearchEndpoint"] = "https://synthetic-search.search.windows.net/",
                ["Ai:SearchIndex"] = "synthetic-index", ["Ai:SearchEnabled"] = "true",
            }))
            .ConfigureTestServices(services =>
            {
                foreach (var item in services.Where(item => item.ServiceType.FullName!.Contains("DbContextOptions")).ToArray())
                    services.Remove(item);
                services.AddDbContext<MapsDbContext>(options => options.UseInMemoryDatabase(name));
                services.AddSingleton<ITargetStore>(new AdlsTargetStore(objects, true));
                services.AddSingleton<ITargetDocumentReader>(objects);
                services.AddSingleton<TokenCredential>(new Credential());
                services.AddHttpClient("maps-search").ConfigurePrimaryHttpMessageHandler(() => search);
            }));
    }

    static HttpClient Client(WebApplicationFactory<Program> app, string role)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return client;
    }

    static async Task<JsonElement> Json(HttpResponseMessage response)
    {
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    static async Task<string> Confirm(HttpClient client, Guid batch, bool second = false, bool legacy = false)
    {
        var response = await client.PostAsJsonAsync($"/api/batches/{batch}/target/confirm", new
        {
            requestId = "synthetic-request", customerProvided = false,
            tables = new[] { new { tableId = "ENTITY", name = "Synthetic", columns = new[] {
                new { columnId = "c1", name = "SYNTHETIC_RETRY", dataType = "string", reviewed = true,
                    isNew = true, physicalDataType = "VARCHAR(20)", logicalLabel = "합성재시도", dictionaryAdditionOrigin = legacy ? null : "manual", reviewedNewTerm = (string?)null },
                new { columnId = "c2", name = second ? "SYNTHETIC_OTHER" : "SYNTHETIC_WORD", dataType = "string", reviewed = true,
                    isNew = false, physicalDataType = "VARCHAR(20)", logicalLabel = second ? "합성별도단어" : "합성단어", dictionaryAdditionOrigin = legacy ? null : "ai_new", reviewedNewTerm = second ? "합성별도단어" : "합성단어" },
                new { columnId = "c3", name = "SYNTHETIC_IMPORTED", dataType = "string", reviewed = true,
                    isNew = true, physicalDataType = "VARCHAR(20)", logicalLabel = "합성미확인", dictionaryAdditionOrigin = (string?)null, reviewedNewTerm = (string?)null },
                new { columnId = "c4", name = "CUST_NM", dataType = "string", reviewed = true,
                    isNew = true, physicalDataType = "VARCHAR(20)", logicalLabel = "고 객 명", dictionaryAdditionOrigin = legacy ? null : "manual", reviewedNewTerm = (string?)null },
            } } },
        });
        return (await Json(response)).GetProperty("revision").GetString()!;
    }

    [Fact]
    public async Task Confirmed_targets_can_register_once_and_it_can_browse_all_companies_and_reuse()
    {
        using var search = new Search();
        using var app = App(search);
        using var admin = Client(app, "admin");
        using var viewer = Client(app, "viewer");
        using var requester = Client(app, "requester");
        var companyA = Guid.NewGuid();
        var companyB = Guid.NewGuid();
        var batchA = Guid.NewGuid();
        var batchB = Guid.NewGuid();
        var legacyBatch = Guid.NewGuid();
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.Companies.AddRange(new Company { Id = companyA, Name = "Synthetic A" },
                new Company { Id = companyB, Name = "Synthetic B" });
            db.Batches.AddRange(new Batch { Id = batchA, CompanyId = companyA, RunId = "SYNTHETIC_A" },
                new Batch { Id = batchB, CompanyId = companyB, RunId = "SYNTHETIC_B" },
                new Batch { Id = legacyBatch, CompanyId = companyA, RunId = "SYNTHETIC_LEGACY" });
            await db.SaveChangesAsync();
        }
        var legacyRevision = await Confirm(admin, legacyBatch, legacy: true);
        Assert.Empty((await Json(await admin.GetAsync($"/api/batches/{legacyBatch}/maps-dictionary/candidates?revision={legacyRevision}&tableId=ENTITY"))).EnumerateArray());
        var revisionA = await Confirm(admin, batchA);
        var revisionB = await Confirm(admin, batchB, second: true);
        Assert.Equal(revisionA, await Confirm(admin, batchA));
        var registerA = $"/api/batches/{batchA}/maps-dictionary/register";
        var registerB = $"/api/batches/{batchB}/maps-dictionary/register";
        var candidates = await Json(await admin.GetAsync($"/api/batches/{batchA}/maps-dictionary/candidates?revision={revisionA}&tableId=ENTITY"));
        Assert.Equal(2, candidates.GetArrayLength());
        Assert.Equal("manual", candidates[0].GetProperty("origin").GetString());
        Assert.Equal("ai_new", candidates[1].GetProperty("origin").GetString());
        Assert.DoesNotContain(candidates.EnumerateArray(), row => row.GetProperty("columnId").GetString() is "c3" or "c4");
        foreach (var invalidColumn in new[] { "c3", "c4" })
        {
            var response = await admin.PostAsJsonAsync(registerA, new { revision = revisionA, tableId = "ENTITY",
                selections = new[] { new { columnId = invalidColumn, kind = "standard_term" } } });
            if (invalidColumn == "c3") Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            else Assert.Equal("existing_public", (await Json(response))[0].GetProperty("status").GetString());
        }
        var candidateA = $"/api/batches/{batchA}/maps-dictionary/candidates?revision={revisionA}&tableId=ENTITY";
        var candidateB = $"/api/batches/{batchB}/maps-dictionary/candidates?revision={revisionB}&tableId=ENTITY";
        search.ExistingWord = true;
        var missing = await Json(await admin.GetAsync(candidateA));
        Assert.Single(missing.EnumerateArray());
        Assert.Equal("c2", missing[0].GetProperty("columnId").GetString());
        search.ExistingWord = false;
        object Body(string revision) => new { revision, tableId = "ENTITY", selections = new[] {
            new { columnId = "c1", kind = "standard_term" }, new { columnId = "c2", kind = "standard_word" },
        } };
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsJsonAsync(registerA, Body(revisionA))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await requester.GetAsync(Catalog + "?category=project")).StatusCode);
        search.Unavailable = true;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await admin.GetAsync(candidateA)).StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await admin.PostAsJsonAsync(registerA, Body(revisionA))).StatusCode);
        Assert.Equal(0, (await Json(await viewer.GetAsync(Catalog + "?category=project"))).GetProperty("total").GetInt32());
        search.Unavailable = false;
        foreach (var result in (await Json(await admin.PostAsJsonAsync(registerA, Body(revisionA)))).EnumerateArray())
            Assert.Equal("registered", result.GetProperty("status").GetString());
        foreach (var result in (await Json(await admin.PostAsJsonAsync(registerA, Body(revisionA)))).EnumerateArray())
            Assert.Equal("existing_project", result.GetProperty("status").GetString());
        Assert.Empty((await Json(await admin.GetAsync(candidateA))).EnumerateArray());
        var remainingB = await Json(await admin.GetAsync(candidateB));
        Assert.Single(remainingB.EnumerateArray());
        Assert.Equal("c2", remainingB[0].GetProperty("columnId").GetString());
        var secondResults = await Json(await admin.PostAsJsonAsync(registerB, Body(revisionB)));
        Assert.Equal("existing_project", secondResults[0].GetProperty("status").GetString());
        Assert.Equal("registered", secondResults[1].GetProperty("status").GetString());
        Assert.Empty((await Json(await admin.GetAsync(candidateB))).EnumerateArray());
        var projects = await Json(await viewer.GetAsync(Catalog + "?category=project"));
        Assert.Equal(3, projects.GetProperty("total").GetInt32());
        Assert.Equal(2, projects.GetProperty("terms").EnumerateArray().Select(row => row.GetProperty("companyId").GetGuid()).Distinct().Count());
        Assert.Equal(2, (await Json(await viewer.GetAsync(Catalog + "?category=project&companyId=" + companyA))).GetProperty("total").GetInt32());
        var words = await Json(await viewer.GetAsync(Catalog + "?category=standard_word"));
        Assert.Equal(3, words.GetProperty("total").GetInt32());
        Assert.Equal("ok", words.GetProperty("publicStatus").GetString());
        Assert.Contains(words.GetProperty("terms").EnumerateArray(), row => row.GetProperty("source").GetString() == "public_standard");
        var terms = await Json(await viewer.GetAsync(Catalog + "?category=standard_term"));
        Assert.Equal(2, terms.GetProperty("total").GetInt32());
        Assert.Contains(search.Filters, filter => filter.Contains("reference_type eq 'standard_word'", StringComparison.Ordinal));
        Assert.Contains(search.Filters, filter => filter.Contains("reference_type eq 'standard_term'", StringComparison.Ordinal));
        var matches = await Json(await admin.PostAsJsonAsync(Catalog + "/matches", new { queries = new[] { "synthetic_retry" } }));
        Assert.Single(matches[0].GetProperty("terms").EnumerateArray());
        search.Unavailable = true;
        var partial = await Json(await viewer.GetAsync(Catalog + "?category=standard_term"));
        Assert.Equal("unavailable", partial.GetProperty("publicStatus").GetString());
        Assert.Equal(1, partial.GetProperty("projectTotal").GetInt32());
    }
}
