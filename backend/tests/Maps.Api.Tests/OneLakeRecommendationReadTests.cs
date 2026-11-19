using System.Net;
using System.Net.Http.Headers;
using Azure;
using Azure.Core.Pipeline;
using Azure.Storage.Blobs;
using Maps.Api.Integrations;

namespace Maps.Api.Tests;

public sealed class OneLakeRecommendationReadTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Azure_preview_read_uses_the_same_etag_for_the_conditional_download(bool changed)
    {
        using var transport = new ReaderTransport(changed);
        using var http = new HttpClient(transport);
        var client = new BlobContainerClient(new Uri("https://onelake.blob.fabric.microsoft.com/example-workspace"),
            new BlobClientOptions { Transport = new HttpClientTransport(http), Retry = { MaxRetries = 0 } });
        var reader = new AzureAiPreviewObjectReader(client, "example-item/Files/approved");
        const string key = "source/manifests/company/batch.json";
        if (changed)
        {
            var error = await Assert.ThrowsAsync<RequestFailedException>(() => reader.ReadAsync(key, default));
            Assert.Equal(412, error.Status);
        }
        else
            Assert.Equal("{}"u8.ToArray(), await reader.ReadAsync(key, default));
        Assert.Equal(new[] { HttpMethod.Head, HttpMethod.Get }, transport.Methods);
    }

    sealed class ReaderTransport(bool changed) : HttpMessageHandler
    {
        public List<HttpMethod> Methods { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Methods.Add(request.Method);
            Assert.EndsWith("/example-item/Files/approved/source/manifests/company/batch.json", request.RequestUri!.AbsolutePath);
            if (request.Method == HttpMethod.Get)
                Assert.Equal("\"pinned\"", Assert.Single(request.Headers.IfMatch).Tag);
            var response = new HttpResponseMessage(changed && request.Method == HttpMethod.Get
                ? HttpStatusCode.PreconditionFailed : HttpStatusCode.OK) {
                Content = new ByteArrayContent(request.Method == HttpMethod.Head ? [] : "{}"u8.ToArray()),
            };
            response.Headers.ETag = new EntityTagHeaderValue("\"pinned\"");
            response.Content.Headers.ContentLength = 2;
            return Task.FromResult(response);
        }
    }
}
