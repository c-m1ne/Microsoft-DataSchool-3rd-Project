using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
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

public sealed class TargetPublicSearchTests
{
    const string Route = "/api/ai-validation/source-csv";
    const string Edition = "maps-conversion-2026-11-11";
    const string CandidateId = "search-public-term-01119";

    [Theory]
    [InlineData("Name", "고객명 추천해줘", null, "suggested", null)]
    [InlineData("CUST_NM", "CUST_NM 추천해줘", null, "suggested", "column-1")]
    [InlineData("Name", "Name 추천해줘", "고객 실명 필드입니다.", "suggested", "column-1")]
    [InlineData("Name", "Name 추천해줘", null, "held", null)]
    [InlineData("Name", "없는합성용어 추천해줘", null, "no_match", null)]
    public async Task Public_recommendation_uses_verified_records_and_keeps_source_binding_separate(
        string column, string question, string? definition, string status, string? sourceId)
    {
        using var search = new SearchHandler();
        using var model = new ModelHandler(new { candidateId = CandidateId });
        using var app = Factory(search, model);
        using var client = Client(app);
        var (_, preview) = await Open(client, column);
        var reply = await Ask(client, preview, "__single__", question, definition);
        Assert.True(reply.GetProperty("azureSearchUsed").GetBoolean());
        var outcome = reply.GetProperty("outcomes")[0];
        Assert.Equal(status, Read(outcome, "status"));
        if (status == "suggested")
        {
            var candidate = outcome.GetProperty("candidates")[0];
            Assert.Equal(sourceId, Read(candidate, "sourceId"));
            Assert.Equal(CandidateId, Read(candidate, "candidateId"));
            Assert.Equal("고객명", Read(candidate, "logicalName"));
            var standard = candidate.GetProperty("standard");
            Assert.Equal("CUST_NM", Read(standard, "physicalName"));
            Assert.Equal("VARCHAR(100)", Read(standard, "sqlType"));
            Assert.Equal("명V100", Read(standard, "domainName"));
            Assert.Equal("domain-00028", Read(standard, "domainReferenceId"));
        }
        Assert.All(search.Requests, request =>
        {
            Assert.Contains("reference_type eq 'standard_term'", request.Filter);
            Assert.Contains("customer_id eq null and project_id eq null", request.Filter);
            Assert.Contains("active eq true and license_verified eq true", request.Filter);
            Assert.DoesNotContain("SYNTHETIC_ROW_ONLY", request.Query);
        });
        Assert.Equal(definition is null ? 0 : 1, model.Requests.Count);
    }

    [Theory]
    [InlineData(false, HttpStatusCode.OK, false, "disabled", false)]
    [InlineData(true, HttpStatusCode.Forbidden, false, "permission_denied", false)]
    [InlineData(true, HttpStatusCode.ServiceUnavailable, false, "unavailable", false)]
    [InlineData(true, HttpStatusCode.OK, true, "version_mismatch", true)]
    public async Task Public_status_distinguishes_disabled_denied_unavailable_and_wrong_revision(bool enabled,
        HttpStatusCode upstream, bool wrongVersion, string status, bool used)
    {
        using var search = new SearchHandler { Status = upstream, WrongVersion = wrongVersion };
        using var model = new ModelHandler(new { candidateId = CandidateId });
        using var app = Factory(search, model, enabled);
        using var client = Client(app);
        var (_, preview) = await Open(client, "Name");
        var reply = await Ask(client, preview, "__target__", "고객명 추천해줘");
        Assert.Equal(used, reply.GetProperty("azureSearchUsed").GetBoolean());
        Assert.Equal(status, Read(reply.GetProperty("outcomes")[0], "status"));
        Assert.Empty(model.Requests);
    }

    [Fact]
    public async Task Ambiguity_cannot_invent_a_candidate_id()
    {
        using var search = new SearchHandler { OtherCandidate = true };
        using var model = new ModelHandler(new { candidateId = "search-public-term-99999" });
        using var app = Factory(search, model);
        using var client = Client(app);
        var (_, preview) = await Open(client, "Name");
        var result = await Ask(client, preview, "__single__", "Name 추천해줘", "인명 관련 합성 정의");
        var outcome = result.GetProperty("outcomes")[0];
        Assert.Equal("held", Read(outcome, "status"));
        Assert.Empty(outcome.GetProperty("candidates").EnumerateArray());
        using var sent = JsonDocument.Parse(Read(model.Requests.Single().GetProperty("messages")[1], "content")!);
        Assert.Equal(2, sent.RootElement.GetProperty("candidates").GetArrayLength());
    }

    [Fact]
    public async Task Verified_unbound_candidate_can_be_saved_and_reopened_without_approval_or_mapping()
    {
        using var search = new SearchHandler();
        using var model = new ModelHandler(new { candidateId = CandidateId });
        using var app = Factory(search, model);
        using var client = Client(app);
        var (csv, preview) = await Open(client, "Name");
        await Ask(client, preview, "__target__", "고객명 추천해줘");
        var revision = Read(preview, "revision");
        var selection = new
        {
            sourceId = (string?)null, candidateId = CandidateId, version = Edition,
            searchPreviewId = Read(preview, "previewId"), name = "CUST_NM", type = "string",
            physicalDataType = "VARCHAR(100)", logicalLabel = "고객명", reviewAcknowledged = true,
        };
        async Task<HttpResponseMessage> Save<T>(HttpClient actor, T item, string? sourceRevision) =>
            await actor.PostAsJsonAsync(Route, new { csv, draft = new { sourceRevision, selections = new[] { item } } });

        using var another = Client(app);
        using var wrongOwner = await Save(another, selection, revision);
        Assert.Equal(HttpStatusCode.BadRequest, wrongOwner.StatusCode);
        using var wrongSource = await Save(client, selection with { sourceId = "column-1" }, revision);
        Assert.Equal(HttpStatusCode.BadRequest, wrongSource.StatusCode);
        using var wrongId = await Save(client, selection with { candidateId = "search-public-term-99999" }, revision);
        Assert.Equal(HttpStatusCode.BadRequest, wrongId.StatusCode);
        using var wrongVersion = await Save(client, selection with { version = "stale" }, revision);
        Assert.Equal(HttpStatusCode.BadRequest, wrongVersion.StatusCode);
        using var wrongMetadata = await Save(client, selection with { physicalDataType = "VARCHAR(50)" }, revision);
        Assert.Equal(HttpStatusCode.BadRequest, wrongMetadata.StatusCode);
        using var wrongRevision = await Save(client, selection, new string('a', 64));
        Assert.Equal(HttpStatusCode.BadRequest, wrongRevision.StatusCode);

        using var response = await Save(client, selection, revision);
        response.EnsureSuccessStatusCode();
        var draftPreview = await response.Content.ReadFromJsonAsync<JsonElement>();
        var saved = draftPreview.GetProperty("targetDraft");
        Assert.False(saved.GetProperty("confirmed").GetBoolean());
        Assert.False(draftPreview.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal("public-term-01119", Read(saved.GetProperty("columns")[0], "standardCandidateId"));
        Assert.Equal("unmapped", Read(draftPreview.GetProperty("mapping").GetProperty("targets")[0], "status"));
        Assert.Equal(CandidateId, Read(saved.GetProperty("columns")[0].GetProperty("searchCandidate"), "candidateId"));

        using var reopened = await Save(client, selection with { searchPreviewId = Read(draftPreview, "previewId") }, revision);
        reopened.EnsureSuccessStatusCode();
        search.Retired = true;
        using var stale = await Save(client, selection, revision);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("SEARCH_CANDIDATE_STALE", Read(await stale.Content.ReadFromJsonAsync<JsonElement>(), "code"));
    }

    [Fact]
    public async Task Confirming_a_reviewed_search_draft_preserves_standard_identity_and_fingerprint()
    {
        using var search = new SearchHandler();
        using var model = new ModelHandler(new { candidateId = CandidateId });
        var store = new ConfirmedStore();
        using var app = Factory(search, model, store: store);
        using var client = Client(app);
        var (csv, preview) = await Open(client, "Name");
        await Ask(client, preview, "__target__", "고객명 추천해줘");
        using var saved = await client.PostAsJsonAsync(Route, new { csv, draft = new
        {
            sourceRevision = Read(preview, "revision"),
            selections = new[] { new
            {
                candidateId = CandidateId, version = Edition, searchPreviewId = Read(preview, "previewId"),
                name = "CUST_NM", type = "string", physicalDataType = "VARCHAR(100)", logicalLabel = "고객명",
                reviewAcknowledged = true,
            } },
        } });
        saved.EnsureSuccessStatusCode();
        var draft = await saved.Content.ReadFromJsonAsync<JsonElement>();
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var batch = new Batch { RunId = "SYNTHETIC", CompanyId = Guid.NewGuid(), CreatedBy = "test", StartedAt = DateTime.UtcNow };
        db.Batches.Add(batch);
        await db.SaveChangesAsync();

        var column = new
        {
            columnId = "target-1", candidateId = CandidateId, dictionaryVersion = Edition,
            searchPreviewId = Read(draft, "previewId"), name = "CUST_NM", dataType = "string",
            physicalDataType = "VARCHAR(100)", logicalLabel = "고객명", reviewed = true,
        };
        Task<HttpResponseMessage> Confirm<T>(HttpClient actor, T item) => actor.PostAsJsonAsync(
            $"/api/batches/{batch.Id}/target/confirm", new
            {
                requestId = "synthetic-request",
                tables = new[] { new { tableId = "TABLE_A", name = "합성테이블", columns = new[] { item } } },
            });
        using var another = Client(app);
        using var foreign = await Confirm(another, column);
        Assert.Equal(HttpStatusCode.Conflict, foreign.StatusCode);
        using var forged = await Confirm(client, column with { logicalLabel = "합성변조" });
        Assert.Equal(HttpStatusCode.Conflict, forged.StatusCode);
        Assert.Empty(store.Saved);

        using var confirmed = await Confirm(client, column);
        confirmed.EnsureSuccessStatusCode();
        var result = await confirmed.Content.ReadFromJsonAsync<JsonElement>();
        var design = Assert.Single(store.Saved);
        Assert.Equal("term-01119", design.Structure.Tables.Single().Columns.Single().TermId);
        Assert.Equal("VARCHAR(100)", design.DesignSelections!.Single().Columns!.Single().DataType);
        Assert.Equal(TargetFingerprint.Compute(design.Structure), Read(result, "structureFingerprint"));
        using var retry = await Confirm(client, column);
        retry.EnsureSuccessStatusCode();
        Assert.Single(store.Saved);
    }

    [Fact]
    public async Task Bulk_search_and_independent_model_can_fail_or_succeed_separately()
    {
        using var search = new SearchHandler();
        using var model = new ModelHandler(new { recommendations = new[]
        {
            new { sourceId = "column-1", status = "suggested", term = "합성 명칭", physicalName = "EXAMPLE_NAME", dataType = "VARCHAR(120)", reason = "합성 근거" },
            new { sourceId = "column-2", status = "suggested", term = "합성 코드", physicalName = "INVALID", dataType = "VARCHAR(0)", reason = "검증 필요" },
        } });
        using var app = Factory(search, model);
        using var client = Client(app);
        var (_, preview) = await Open(client, "CUST_NM,Name");
        const string question = "전체 Source 컬럼의 Target 명칭 후보 추천해줘";
        var publicResult = await Ask(client, preview, "__all__", question);
        Assert.Equal("suggested", Read(publicResult.GetProperty("outcomes")[0], "status"));
        Assert.Equal("held", Read(publicResult.GetProperty("outcomes")[1], "status"));
        Assert.Empty(model.Requests);
        using var independent = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId = Read(preview, "previewId"), sourceId = "__all__", text = question,
        });
        independent.EnsureSuccessStatusCode();
        var body = await independent.Content.ReadFromJsonAsync<JsonElement>();
        var rows = body.GetProperty("bulkRecommendations");
        Assert.Equal("VARCHAR(120)", Read(rows[0].GetProperty("independentTarget"), "dataType"));
        Assert.Equal("held", Read(rows[1], "status"));
        var systemPrompt = Read(model.Requests.Single().GetProperty("messages")[0], "content");
        Assert.Contains("Prefer status suggested for each Source field", systemPrompt);
        Assert.Contains("no meaningful design can be inferred", systemPrompt);
        var supplied = Read(model.Requests.Single().GetProperty("messages")[1], "content");
        Assert.DoesNotContain(CandidateId, supplied);
        Assert.DoesNotContain("SYNTHETIC_ROW_ONLY", supplied);
        Assert.DoesNotContain("standard", supplied);
        model.Status = HttpStatusCode.ServiceUnavailable;
        using var unavailable = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId = Read(preview, "previewId"), sourceId = "__all__", text = question,
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, unavailable.StatusCode);
        Assert.True((await Ask(client, preview, "__all__", question)).GetProperty("azureSearchUsed").GetBoolean());
    }

    [Theory]
    [InlineData("EXAMPLE_NAME", "DECIMAL(18,4)", "합성명", true)]
    [InlineData("EXAMPLE_CD", "VARCHAR(100)", "합성코드", true)]
    [InlineData("EXAMPLE", "DECIMAL(4,18)", "합성명", false)]
    [InlineData("EXAMPLE", "VARCHAR(MAX)", "합성명", false)]
    [InlineData("EXAMPLE", "VARCHAR(100); SELECT 1", "합성명", false)]
    [InlineData("SELECT", "VARCHAR(100)", "합성명", false)]
    [InlineData("EXAMPLE", "VARCHAR(100)", "합성코드", false)]
    public async Task Independent_physical_fields_obey_design_rules(string physicalName, string dataType, string name, bool valid)
    {
        using var search = new SearchHandler();
        using var model = new ModelHandler(new { status = "suggested", term = name, physicalName, dataType, reason = "합성 검토 근거" });
        using var app = Factory(search, model);
        using var client = Client(app);
        var (_, preview) = await Open(client, "Name");
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId = Read(preview, "previewId"), sourceId = "__target__", text = "신규항목 추천해줘",
        });
        if (valid)
        {
            response.EnsureSuccessStatusCode();
            var result = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("ai_new", Read(result, "recommendationSource"));
            var fields = result.GetProperty("independentTarget");
            Assert.Equal(physicalName, Read(fields, "physicalName"));
            Assert.Equal(dataType, Read(fields, "dataType"));
            Assert.Single(model.Requests);
        }
        else
        {
            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
            Assert.Equal(2, model.Requests.Count);
        }
        var systemPrompt = Read(model.Requests.First().GetProperty("messages")[0], "content");
        Assert.Contains("are NOT prerequisites", systemPrompt);
        Assert.Contains("Do not ask for clarification or respond with held", systemPrompt);
        Assert.Empty(search.Requests);
    }

    static WebApplicationFactory<Program> Factory(SearchHandler search, ModelHandler model, bool enabled = true, ConfirmedStore? store = null) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
                ["Ai:SearchEndpoint"] = "https://synthetic-search.search.windows.net",
                ["Ai:SearchIndex"] = "synthetic-index",
                ["Ai:SearchEnabled"] = enabled.ToString(),
                ["Ai:OpenAiEnabled"] = "true",
                ["Ai:OpenAiEndpoint"] = "https://synthetic-openai.openai.azure.com",
                ["Ai:OpenAiDeployment"] = "synthetic-deployment",
            }))
            .ConfigureTestServices(services =>
            {
                if (store is not null)
                {
                    foreach (var options in services.Where(item => item.ServiceType.FullName!.Contains("DbContextOptions")).ToArray())
                        services.Remove(options);
                    services.AddDbContext<MapsDbContext>(options => options.UseInMemoryDatabase("search-confirm-fixture"));
                    services.AddSingleton<ITargetStore>(store);
                }
                services.AddSingleton<TokenCredential>(new TestCredential());
                services.AddHttpClient("maps-search").ConfigurePrimaryHttpMessageHandler(() => search);
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => model);
            }));

    static HttpClient Client(WebApplicationFactory<Program> app)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        return client;
    }

    static async Task<(string Csv, JsonElement Preview)> Open(HttpClient client, string names)
    {
        var row = string.Join(",", names.Split(',').Select(_ => "SYNTHETIC_ROW_ONLY"));
        var csv = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{names}\n{row}\n"));
        using var opened = await client.PostAsJsonAsync(Route, new { csv });
        opened.EnsureSuccessStatusCode();
        return (csv, await opened.Content.ReadFromJsonAsync<JsonElement>());
    }

    static async Task<JsonElement> Ask(HttpClient client, JsonElement preview, string scope, string text, string? definition = null)
    {
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId = Read(preview, "previewId"), sourceId = scope, text, searchPublic = true,
            preferredSourceId = scope == "__single__" ? "column-1" : null,
            columnContexts = definition is null ? null : new[] { new { sourceId = "column-1", businessDefinition = definition } },
        });
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    static string? Read(JsonElement value, string key) => value.GetProperty(key).GetString();

    sealed class ConfirmedStore : ITargetStore
    {
        public bool SupportsDesignSelection => true;
        public List<TargetSaveRequest> Saved { get; } = [];

        public Task<bool> SaveConfirmedAsync(TargetSaveRequest request, CancellationToken ct)
        {
            Saved.Add(request);
            return Task.FromResult(true);
        }
    }

    sealed class TestCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("synthetic-test-token", DateTimeOffset.UtcNow.AddMinutes(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(GetToken(requestContext, cancellationToken));
    }

    sealed class SearchHandler : HttpMessageHandler
    {
        internal ConcurrentQueue<(string Query, string Filter)> Requests { get; } = new();
        internal HttpStatusCode Status { get; init; } = HttpStatusCode.OK;
        internal bool WrongVersion { get; init; }
        internal bool OtherCandidate { get; init; }
        internal bool Retired { get; set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            var query = Read(document.RootElement, "search")!;
            var filter = Read(document.RootElement, "filter")!;
            Requests.Enqueue((query, filter));
            Assert.Equal("Bearer", request.Headers.Authorization?.Scheme);
            Assert.StartsWith("/indexes/synthetic-index/docs/search?", request.RequestUri!.PathAndQuery);
            if (Status != HttpStatusCode.OK) return new(Status);
            var row = Term("term-01119", WrongVersion ? "outdated" : Edition);
            var rows = new List<object>();
            if (!Retired && (filter.Contains("'고객명'", StringComparison.Ordinal) || filter.Contains("'CUST_NM'", StringComparison.Ordinal) ||
                filter.Contains("search.in", StringComparison.Ordinal) || query == "*" && !filter.Contains("label eq", StringComparison.Ordinal) ||
                query.Contains("고객", StringComparison.Ordinal) || query.StartsWith("Name", StringComparison.Ordinal)))
                rows.Add(row);
            if (OtherCandidate && query != "*") rows.Add(Term("term-03924", Edition));
            return new(HttpStatusCode.OK) { Content = JsonContent.Create(new { value = rows }) };
        }

        static object Term(string id, string edition)
        {
            var (label, domain, domainName) = id switch
            {
                "term-01119" => ("고객명", "domain-00028", "명V100"),
                "term-03924" => ("방송일자", "domain-00016", "연월일C8"),
                _ => throw new ArgumentOutOfRangeException(nameof(id)),
            };
            return new
            {
                reference_id = id, label, catalog_version = "public-standard-2025-11",
                reference_version = edition, domain_reference_id = domain, domain_name = domainName,
            };
        }
    }

    sealed class ModelHandler(object output) : HttpMessageHandler
    {
        internal ConcurrentQueue<JsonElement> Requests { get; } = new();
        internal HttpStatusCode Status { get; set; } = HttpStatusCode.OK;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            Requests.Enqueue(document.RootElement.Clone());
            return new(Status)
            {
                Content = JsonContent.Create(new { choices = new[]
                {
                    new { message = new { content = JsonSerializer.Serialize(output) } },
                } })
            };
        }
    }
}
