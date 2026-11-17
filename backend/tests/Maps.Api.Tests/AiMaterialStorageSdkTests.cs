using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Azure;
using Azure.Core.Pipeline;
using Azure.Storage.Blobs;
using Maps.Api.Integrations;

namespace Maps.Api.Tests;

public sealed class AiMaterialStorageSdkTests
{
    sealed class Handler : HttpMessageHandler
    {
        public readonly Dictionary<string, byte[]> Objects = new();
        public readonly List<(string Method, string? IfMatch, string? IfNoneMatch, string? Range)> Requests = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            string? Header(string name) => request.Headers.TryGetValues(name, out var values) ? values.Single() : null;
            Requests.Add((request.Method.Method, Header("If-Match"), Header("If-None-Match"), Header("x-ms-range")));
            var key = request.RequestUri!.AbsolutePath;
            if (request.Method == HttpMethod.Put)
            {
                if (Objects.ContainsKey(key)) return new(HttpStatusCode.PreconditionFailed)
                { Content = new StringContent("<Error><Code>ConditionNotMet</Code></Error>"), RequestMessage = request };
                Objects[key] = await request.Content!.ReadAsByteArrayAsync(ct);
                var created = new HttpResponseMessage(HttpStatusCode.Created) { RequestMessage = request };
                created.Headers.ETag = new EntityTagHeaderValue("\"pinned\"");
                return created;
            }
            if (!Objects.TryGetValue(key, out var data)) return new(HttpStatusCode.NotFound) { RequestMessage = request };
            var response = new HttpResponseMessage(Header("x-ms-range") is null ? HttpStatusCode.OK : HttpStatusCode.PartialContent)
            { Content = new ByteArrayContent(request.Method == HttpMethod.Head ? [] : data), RequestMessage = request };
            response.Headers.ETag = new EntityTagHeaderValue("\"pinned\"");
            response.Headers.TryAddWithoutValidation("x-ms-blob-type", "BlockBlob");
            response.Content.Headers.ContentLength = data.Length;
            if (Header("x-ms-range") is not null) response.Content.Headers.ContentRange = new(0, data.Length - 1, data.Length);
            return response;
        }
    }

    static AzureAiMaterialStorage Storage(Handler handler) => new(new BlobContainerClient(
        new Uri("https://syntheticaccount.blob.core.windows.net/synthetic-data"), new AzureSasCredential("sig=synthetic"),
        new BlobClientOptions { Transport = new HttpClientTransport(new HttpClient(handler)), Retry = { MaxRetries = 0 } }), "ai-reference");

    [Fact] public async Task Real_SDK_sends_conditional_metadata_create_and_reuses_exact_content()
    {
        var handler = new Handler(); var store = Storage(handler);
        var value = JsonSerializer.SerializeToElement(new { status = "completed", label = "Synthetic" });
        await store.PutImmutableAsync("scope/receipt.json", value, default);
        await store.PutImmutableAsync("scope/receipt.json", value, default);
        Assert.All(handler.Requests.Where(r => r.Method == "PUT"), r => Assert.Equal("*", r.IfNoneMatch));
        Assert.Contains(handler.Requests, r => r.Method == "GET" && r.IfMatch == "\"pinned\"");
        await Assert.ThrowsAsync<AiMaterialConflictException>(() => store.PutImmutableAsync("scope/receipt.json",
            JsonSerializer.SerializeToElement(new { status = "changed" }), default));
        Assert.Single(handler.Objects);
    }

    [Fact] public async Task Real_SDK_bounds_and_pins_file_download_before_server_hashing()
    {
        var handler = new Handler(); var data = Encoding.UTF8.GetBytes("free-layout,001\n");
        handler.Objects["/synthetic-data/ai-reference/scope/material.csv"] = data;
        var result = await Storage(handler).VerifyAsync("scope/material.csv", data.Length, default);
        Assert.Equal("\"pinned\"", result.ETag);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(data)), result.ContentSha256);
        Assert.Contains(handler.Requests, r => r.Method == "GET" && r.IfMatch == "\"pinned\"" && r.Range == $"bytes=0-{data.Length - 1}");
        Assert.DoesNotContain(handler.Requests, r => r.Method == "PUT");
    }
}
