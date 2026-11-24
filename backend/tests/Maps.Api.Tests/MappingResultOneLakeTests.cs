// 2026-11-24(Tue) [the Python StoredResultStore writes to OneLake META Files] added tests for MappingResultStore:Backend resolution (no network, no real resource ids)
using System.Net;
using System.Text.Json;
using Azure.Storage.Blobs;
using Maps.Api.Integrations;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Maps.Api.Tests;

public class MappingResultOneLakeTests
{
    const string Workspace = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const string Lakehouse = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value))).Build();

    static IConfiguration OneLake(params (string Key, string? Value)[] extra) => Config([
        ("MappingResultStore:Backend", "onelake"),
        ("MappingResultStore:OneLake:WorkspaceId", Workspace),
        ("MappingResultStore:OneLake:LakehouseId", Lakehouse), .. extra]);

    [Fact]
    public void Adls_is_the_default_and_keeps_the_existing_settings()
    {
        var location = MappingResultLocations.Resolve(Config(
            ("Storage:AccountName", "stexample"), ("MappingResultStore:Container", "meta"), ("MappingResultStore:Prefix", "ai-store")));
        Assert.NotNull(location);
        Assert.Equal("https://stexample.blob.core.windows.net/", location.ServiceUri.ToString());
        Assert.Equal("meta", location.Container);
        Assert.Equal("ai-store", location.Prefix);
        // An explicit "adls" behaves the same.
        Assert.Equal(location, MappingResultLocations.Resolve(Config(
            ("MappingResultStore:Backend", "ADLS"), ("Storage:AccountName", "stexample"), ("MappingResultStore:Container", "meta"), ("MappingResultStore:Prefix", "ai-store"))));
    }

    [Theory]
    [InlineData("evil.example/x")]
    [InlineData("ST")]
    [InlineData("ab")]
    [InlineData("st-example")]
    public void Adls_rejects_account_names_that_are_not_storage_account_names(string account) =>
        Assert.Null(MappingResultLocations.Resolve(Config(("Storage:AccountName", account), ("MappingResultStore:Container", "meta"))));

    [Fact]
    public void Adls_without_account_or_container_is_not_configured()
    {
        Assert.Null(MappingResultLocations.Resolve(Config(("MappingResultStore:Container", "meta"))));
        Assert.Null(MappingResultLocations.Resolve(Config(("Storage:AccountName", "stexample"))));
        Assert.IsType<NotConfiguredJsonObjectReader>(MappingResultLocations.CreateReader(Config()));
    }

    [Fact]
    public void Onelake_uses_the_fabric_blob_endpoint_with_workspace_container_and_lakehouse_files_path()
    {
        var location = MappingResultLocations.Resolve(OneLake());
        Assert.NotNull(location);
        Assert.Equal("https://onelake.blob.fabric.microsoft.com/", location.ServiceUri.ToString());
        Assert.Equal(Workspace, location.Container);
        Assert.Equal($"{Lakehouse}/Files", location.Prefix);
    }

    [Fact]
    public void Onelake_prefix_goes_under_files_and_the_blob_name_matches_the_python_key()
    {
        var location = MappingResultLocations.Resolve(OneLake(("MappingResultStore:Prefix", "/meta-root/")))!;
        Assert.Equal($"{Lakehouse}/Files/meta-root", location.Prefix);
        var reader = new BlobMappingResultReader(new BlobContainerClient(new Uri(location.ServiceUri, location.Container)), location.Prefix);
        Assert.Equal($"{Lakehouse}/Files/meta-root/ai/runs/customers/c/projects/p/batches/b/requests/r.json",
            reader.BlobNameFor("ai/runs/customers/c/projects/p/batches/b/requests/r.json"));
    }

    [Fact]
    public void Onelake_accepts_a_custom_fabric_endpoint_only()
    {
        var regional = MappingResultLocations.Resolve(OneLake(("MappingResultStore:OneLake:BlobEndpoint", "https://westus-onelake.blob.fabric.microsoft.com")));
        Assert.Equal("westus-onelake.blob.fabric.microsoft.com", regional!.ServiceUri.Host);
        foreach (var bad in new[] { "http://onelake.blob.fabric.microsoft.com", "https://example.com", "https://evil-fabric.microsoft.com.example.com",
                     "https://onelake.blob.fabric.microsoft.com/extra", "not a url",
                     "https://onelake.dfs.fabric.microsoft.com", "https://api.fabric.microsoft.com", "https://user@onelake.blob.fabric.microsoft.com",
                     "https://onelake.blob.fabric.microsoft.com:8443", "https://onelake.blob.fabric.microsoft.com.evil.example" })
            Assert.Null(MappingResultLocations.Resolve(OneLake(("MappingResultStore:OneLake:BlobEndpoint", bad))));
    }

    [Theory]
    [InlineData(null, Lakehouse)]
    [InlineData(Workspace, null)]
    [InlineData("not-a-guid", Lakehouse)]
    [InlineData(Workspace, "not-a-guid")]
    [InlineData("00000000-0000-0000-0000-000000000000", Lakehouse)]
    public void Onelake_requires_workspace_and_lakehouse_guids(string? workspace, string? lakehouse)
    {
        var settings = Config(("MappingResultStore:Backend", "onelake"),
            ("MappingResultStore:OneLake:WorkspaceId", workspace), ("MappingResultStore:OneLake:LakehouseId", lakehouse));
        Assert.Null(MappingResultLocations.Resolve(settings));
        Assert.IsType<NotConfiguredJsonObjectReader>(MappingResultLocations.CreateReader(settings));
    }

    [Theory]
    [InlineData("../other")]
    [InlineData("a//b")]
    [InlineData("a/./b")]
    [InlineData("a\\b")]
    [InlineData("a b")]
    public void Onelake_rejects_unsafe_prefixes(string prefix) =>
        Assert.Null(MappingResultLocations.Resolve(OneLake(("MappingResultStore:Prefix", prefix))));

    [Fact]
    public void Unknown_backend_is_not_configured_and_never_falls_back_to_adls()
    {
        Assert.Null(MappingResultLocations.Resolve(Config(("MappingResultStore:Backend", "s3"),
            ("Storage:AccountName", "stexample"), ("MappingResultStore:Container", "meta"))));
    }

    [Fact]
    public void Onelake_settings_build_a_blob_reader_without_touching_the_network()
    {
        Assert.IsType<BlobMappingResultReader>(MappingResultLocations.CreateReader(OneLake()));
    }

    [Fact]
    public async Task Incomplete_onelake_settings_answer_503_for_registration()
    {
        using var env = new MappingResultTests.Env
        {
            ResultStoreSettings = new() { ["MappingResultStore:Backend"] = "onelake", ["MappingResultStore:OneLake:WorkspaceId"] = Workspace },
        };
        env.Reader.Objects = env.G.Objects("request-001");
        await env.SeedAsync();
        var created = await env.RegisterAsync("request-001");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, created.StatusCode);
        Assert.Equal("MAPPING_RESULT_STORE_NOT_CONFIGURED", JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString());
    }
}
