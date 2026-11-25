// 2026-11-24(화) [프로파일링 파이프라인 입력이 files(배열)로 바뀌어서] Fabric으로 보내는 실제 요청 본문을 확인하는 테스트 추가
using System.Net;
using System.Text.Json;
using Azure.Core;
using Maps.Api.Integrations;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Maps.Api.Tests;

public class FabricGatewayPayloadTests
{
    const string Run = "11111111-2222-3333-4444-555555555555";

    sealed class Capture : HttpMessageHandler
    {
        public string? Body { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
            var res = new HttpResponseMessage(HttpStatusCode.Accepted);
            res.Headers.Location = new Uri($"https://api.fabric.microsoft.com/v1/workspaces/w/items/p/jobs/instances/{Run}");
            return res;
        }
    }

    sealed class FakeCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext c, CancellationToken ct) => new("t", DateTimeOffset.UtcNow.AddHours(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext c, CancellationToken ct) => new(GetToken(c, ct));
    }

    static (FabricGateway Gateway, Capture Handler) Make()
    {
        var h = new Capture();
        return (new FabricGateway(new HttpClient(h) { BaseAddress = new Uri("https://api.fabric.microsoft.com/") }, new FakeCredential(), "w", "ingest", "profiling", "silver", NullLogger<FabricGateway>.Instance), h);
    }

    [Fact]
    public async Task Profiling_sends_files_as_json_array_and_no_file_ids()
    {
        var (g, h) = Make();
        var id = await g.StartProfilingAsync(new PipelineStartRequest("2026-11-24", "b1", "c1", "바람떡"), ["f1", "f2"], default);

        Assert.Equal(Run, id);
        var p = JsonDocument.Parse(h.Body!).RootElement.GetProperty("executionData").GetProperty("parameters");
        Assert.Equal(JsonValueKind.Array, p.GetProperty("files").ValueKind);
        Assert.Equal(["f1", "f2"], p.GetProperty("files").EnumerateArray().Select(x => x.GetString()).ToArray());
        Assert.False(p.TryGetProperty("file_ids", out _));
        Assert.Equal("b1", p.GetProperty("batch_id").GetString());
        Assert.Equal("c1", p.GetProperty("customer_id").GetString());
        Assert.Equal("바람떡", p.GetProperty("customer_name").GetString());
    }

    [Fact]
    public async Task Silver_load_still_sends_file_ids_string()
    {
        var (g, h) = Make();
        await g.StartSilverLoadAsync("b1", ["f1"], default);
        var p = JsonDocument.Parse(h.Body!).RootElement.GetProperty("executionData").GetProperty("parameters");
        Assert.Equal(JsonValueKind.String, p.GetProperty("file_ids").ValueKind);
        Assert.Equal("[\"f1\"]", p.GetProperty("file_ids").GetString());
    }

    // 2026-11-25(수) [Bronze 삭제 파이프라인이 file_id · batch_id · customer_id 문자열 3개만 받아서] 실제 요청 본문과 설정이 없을 때의 동작을 확인하는 테스트 추가
    [Fact]
    public async Task Bronze_delete_sends_exactly_three_string_parameters()
    {
        var h = new Capture();
        var g = new FabricGateway(new HttpClient(h) { BaseAddress = new Uri("https://api.fabric.microsoft.com/") }, new FakeCredential(), "w", "ingest", null, null, NullLogger<FabricGateway>.Instance, "delete");

        var id = await g.StartBronzeDeleteAsync("0b6f1c1e-3d2a-4c5b-9e7f-1a2b3c4d5e6f", "11111111-2222-3333-4444-555555555555", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", default);

        Assert.Equal(Run, id);
        var p = JsonDocument.Parse(h.Body!).RootElement.GetProperty("executionData").GetProperty("parameters");
        Assert.Equal(["batch_id", "customer_id", "file_id"], p.EnumerateObject().Select(x => x.Name).OrderBy(x => x, StringComparer.Ordinal).ToArray());
        Assert.All(p.EnumerateObject(), x => Assert.Equal(JsonValueKind.String, x.Value.ValueKind));
        Assert.Equal("0b6f1c1e-3d2a-4c5b-9e7f-1a2b3c4d5e6f", p.GetProperty("file_id").GetString());
    }

    [Fact]
    public async Task Bronze_delete_is_skipped_without_pipeline_id()
    {
        var (g, h) = Make();
        Assert.Null(await g.StartBronzeDeleteAsync("f", "b", "c", default));
        Assert.Null(await g.GetBronzeDeleteRunAsync("r", default));
        Assert.Null(h.Body);
    }
}
