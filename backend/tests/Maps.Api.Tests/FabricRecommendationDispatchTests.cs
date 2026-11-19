using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Maps.Api.Integrations;

namespace Maps.Api.Tests;

public sealed class FabricRecommendationDispatchTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Accepts_only_the_configured_notebook_job_location_and_sends_an_opaque_parameter(bool wrong)
    {
        var workspace = Guid.NewGuid();
        var notebook = Guid.NewGuid();
        var job = Guid.NewGuid();
        var path = $"/v1/workspaces/{workspace:D}/items/{notebook:D}/jobs/instances";
        var key = new string('a', 64);
        using var http = new HttpClient(new Transport(async request =>
        {
            Assert.Equal("api.fabric.microsoft.com", request.RequestUri!.Host);
            Assert.Equal($"/v1/workspaces/{workspace:D}/notebooks/{notebook:D}/jobs/execute/instances", request.RequestUri.AbsolutePath);
            Assert.Equal("?beta=false", request.RequestUri.Query);
            Assert.Equal(HttpMethod.Post, request.Method);
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            var parameters = body.RootElement.GetProperty("parameters").EnumerateArray()
                .ToDictionary(item => item.GetProperty("name").GetString()!);
            Assert.Equal(2, parameters.Count);
            var jobParameter = parameters["recommendation_job_id"];
            Assert.Equal(key, jobParameter.GetProperty("value").GetString());
            Assert.Equal("Text", jobParameter.GetProperty("type").GetString());
            var installation = parameters["_inlineInstallationEnabled"];
            Assert.Equal(JsonValueKind.True, installation.GetProperty("value").ValueKind);
            Assert.Equal("Boolean", installation.GetProperty("type").GetString());
            return new HttpResponseMessage(HttpStatusCode.Accepted) {
                Headers = { Location = new Uri($"https://{(wrong ? "other.example" : "api.fabric.microsoft.com")}{path}/{job:D}") },
            };
        }));
        var dispatcher = new FabricRecommendationDispatch(http, new Credential(), workspace, notebook);
        if (wrong) await Assert.ThrowsAsync<InvalidDataException>(() => dispatcher.StartAsync(key, default));
        else Assert.Equal(job, (await dispatcher.StartAsync(key, default)).JobId);
    }

    [Theory]
    [InlineData("NotStarted", "queued")]
    [InlineData("InProgress", "running")]
    [InlineData("Completed", "finished")]
    [InlineData("Cancelled", "failed")]
    public async Task Reports_fabric_completion_as_finished_without_asserting_result_publication(string remote, string expected)
    {
        var job = Guid.NewGuid();
        using var http = new HttpClient(new Transport(request =>
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.EndsWith($"/jobs/instances/{job:D}", request.RequestUri!.AbsolutePath);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(new { id = job, status = remote }) });
        }));
        var dispatcher = new FabricRecommendationDispatch(http, new Credential(), Guid.NewGuid(), Guid.NewGuid());
        Assert.Equal(expected, await dispatcher.StatusAsync(job, default));
    }

    sealed class Transport(Func<HttpRequestMessage, Task<HttpResponseMessage>> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => respond(request);
    }

    sealed class Credential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext context, CancellationToken ct)
        {
            Assert.Equal("https://api.fabric.microsoft.com/.default", Assert.Single(context.Scopes));
            return new("test-only", DateTimeOffset.UtcNow.AddMinutes(5));
        }
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext context, CancellationToken ct) => new(GetToken(context, ct));
    }
}
