// 2026-11-23(월) [ADLS에 저장하는 타겟 문서가 AI 코드(maps-ai-pipeline)가 만든 것과 바이트까지 같은지 확인하려고] 테스트 추가
using Maps.Api.Integrations;
using Xunit;

namespace Maps.Api.Tests;

public class AdlsTargetStoreTests
{
    const string Customer = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const string Project = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const string Revision = "t-0123456789abcdef01234567";

    sealed class MemoryObjects : IJsonObjectStore
    {
        public readonly Dictionary<string, byte[]> Items = new();
        public readonly List<string> Order = [];

        public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            if (Items.TryGetValue(key, out var existing))
                return existing.AsSpan().SequenceEqual(content) ? Task.FromResult(false) : throw new TargetStoreException("다른 내용");
            Items[key] = content;
            Order.Add(key);
            return Task.FromResult(true);
        }
    }

    static readonly TargetStructure Structure = new(Revision, [new("tbl-1", "고객 \"정보\"", [
        new("col-1", "고객명", "string", "term-00001"),
        new("col-2", "잔액", "decimal", "term-00002")])]);

    static TargetSaveRequest Request(string? fingerprint = null) => new(new(Customer, Project), Revision, false, Structure,
        fingerprint ?? TargetFingerprint.Compute(Structure), Guid.Parse("3f2504e0-4f89-11d3-9a0c-0305e82c3301"));

    // 기준값은 maps-ai-pipeline(9bb9375)의 TargetRevisions.create와 LocalJsonObjects로 만든 파일이다(같은 입력, 체인 검증 통과)
    const string StructureFingerprint = "f13d6c861b32514f8f68aba914dbb8bef5ba8301d42f6db1c19f36dde23883a7";
    const string DraftKey = "customers/0f8fad5b-d9cb-469f-a165-70867728950e/projects/7c9e6679-7425-40de-944b-e07fc1f90ae7/target_draft/t-0123456789abcdef01234567-d.json";
    const string ReviewKey = "customers/0f8fad5b-d9cb-469f-a165-70867728950e/projects/7c9e6679-7425-40de-944b-e07fc1f90ae7/target_review/t-0123456789abcdef01234567-r.json";
    const string ConfirmedKey = "customers/0f8fad5b-d9cb-469f-a165-70867728950e/projects/7c9e6679-7425-40de-944b-e07fc1f90ae7/target_confirmed/t-0123456789abcdef01234567.json";
    const string Draft = """"{"customer_provided":false,"decision_id":null,"parent":null,"scope":{"customer_id":"0f8fad5b-d9cb-469f-a165-70867728950e","project_id":"7c9e6679-7425-40de-944b-e07fc1f90ae7"},"status":"draft","structure":{"tables":[{"columns":[{"column_id":"col-1","data_type":"string","name":"고객명","term_id":"term-00001"},{"column_id":"col-2","data_type":"decimal","name":"잔액","term_id":"term-00002"}],"name":"고객 \"정보\"","table_id":"tbl-1"}],"version":"t-0123456789abcdef01234567"},"structure_fingerprint":"f13d6c861b32514f8f68aba914dbb8bef5ba8301d42f6db1c19f36dde23883a7","version":"t-0123456789abcdef01234567-d"}"""";
    const string Review = """"{"customer_provided":false,"decision_id":null,"parent":{"fingerprint":"7480361f4ee272798615a8e469ba2ea411eee41bcdfbbffce6b89ea4cab1dc27","key":"customers/0f8fad5b-d9cb-469f-a165-70867728950e/projects/7c9e6679-7425-40de-944b-e07fc1f90ae7/target_draft/t-0123456789abcdef01234567-d.json","version":"t-0123456789abcdef01234567-d"},"scope":{"customer_id":"0f8fad5b-d9cb-469f-a165-70867728950e","project_id":"7c9e6679-7425-40de-944b-e07fc1f90ae7"},"status":"review","structure":{"tables":[{"columns":[{"column_id":"col-1","data_type":"string","name":"고객명","term_id":"term-00001"},{"column_id":"col-2","data_type":"decimal","name":"잔액","term_id":"term-00002"}],"name":"고객 \"정보\"","table_id":"tbl-1"}],"version":"t-0123456789abcdef01234567"},"structure_fingerprint":"f13d6c861b32514f8f68aba914dbb8bef5ba8301d42f6db1c19f36dde23883a7","version":"t-0123456789abcdef01234567-r"}"""";
    const string Confirmed = """"{"customer_provided":false,"decision_id":"3f2504e0-4f89-11d3-9a0c-0305e82c3301","parent":{"fingerprint":"811eb370742235929747e22fc1bc70eb5191845fd3478141a8bbd8de764a108d","key":"customers/0f8fad5b-d9cb-469f-a165-70867728950e/projects/7c9e6679-7425-40de-944b-e07fc1f90ae7/target_review/t-0123456789abcdef01234567-r.json","version":"t-0123456789abcdef01234567-r"},"scope":{"customer_id":"0f8fad5b-d9cb-469f-a165-70867728950e","project_id":"7c9e6679-7425-40de-944b-e07fc1f90ae7"},"status":"confirmed","structure":{"tables":[{"columns":[{"column_id":"col-1","data_type":"string","name":"고객명","term_id":"term-00001"},{"column_id":"col-2","data_type":"decimal","name":"잔액","term_id":"term-00002"}],"name":"고객 \"정보\"","table_id":"tbl-1"}],"version":"t-0123456789abcdef01234567"},"structure_fingerprint":"f13d6c861b32514f8f68aba914dbb8bef5ba8301d42f6db1c19f36dde23883a7","version":"t-0123456789abcdef01234567"}"""";

    [Fact] public void 구조_지문이_AI_코드와_같다() => Assert.Equal(StructureFingerprint, TargetFingerprint.Compute(Structure));

    [Fact] public async Task 세_판본을_차례로_AI_코드와_같은_바이트로_저장한다()
    {
        var objects = new MemoryObjects();
        Assert.True(await new AdlsTargetStore(objects, allowWrites: true).SaveConfirmedAsync(Request(), default));
        Assert.Equal(new[] { DraftKey, ReviewKey, ConfirmedKey }, objects.Order);
        Assert.Equal(Draft, System.Text.Encoding.UTF8.GetString(objects.Items[DraftKey]));
        Assert.Equal(Review, System.Text.Encoding.UTF8.GetString(objects.Items[ReviewKey]));
        Assert.Equal(Confirmed, System.Text.Encoding.UTF8.GetString(objects.Items[ConfirmedKey]));
    }

    [Fact] public async Task 쓰기를_켜지_않았으면_아무것도_저장하지_않고_false를_돌려준다()
    {
        var objects = new MemoryObjects();
        Assert.False(await new AdlsTargetStore(objects, allowWrites: false).SaveConfirmedAsync(Request(), default));
        Assert.Empty(objects.Items);
    }

    [Fact] public async Task 같은_요청을_다시_보내면_같은_문서를_다시_쓰지_않고_성공한다()
    {
        var objects = new MemoryObjects();
        var store = new AdlsTargetStore(objects, allowWrites: true);
        await store.SaveConfirmedAsync(Request(), default);
        Assert.True(await store.SaveConfirmedAsync(Request(), default));
        Assert.Equal(3, objects.Items.Count);
        Assert.Equal(3, objects.Order.Count);
    }

    [Fact] public async Task 확정본만_빠졌으면_다시_보내서_이어서_저장한다()
    {
        var objects = new MemoryObjects();
        var store = new AdlsTargetStore(objects, allowWrites: true);
        await store.SaveConfirmedAsync(Request(), default);
        objects.Items.Remove(ConfirmedKey);
        Assert.True(await store.SaveConfirmedAsync(Request(), default));
        Assert.Equal(Confirmed, System.Text.Encoding.UTF8.GetString(objects.Items[ConfirmedKey]));
    }

    [Fact] public async Task 같은_위치에_다른_내용이_있으면_예외이고_뒤_판본은_저장하지_않는다()
    {
        var objects = new MemoryObjects();
        objects.Items[DraftKey] = [1, 2, 3];
        await Assert.ThrowsAsync<TargetStoreException>(() => new AdlsTargetStore(objects, allowWrites: true).SaveConfirmedAsync(Request(), default));
        Assert.Empty(objects.Order);
    }

    [Fact] public async Task 구조_지문이_맞지_않으면_예외이고_아무것도_저장하지_않는다()
    {
        var objects = new MemoryObjects();
        await Assert.ThrowsAsync<TargetStoreException>(() =>
            new AdlsTargetStore(objects, allowWrites: true).SaveConfirmedAsync(Request(new string('0', 64)), default));
        Assert.Empty(objects.Items);
    }

    [Fact] public async Task 범위나_판본_ID가_식별자_규칙에_맞지_않으면_예외이다()
    {
        var objects = new MemoryObjects();
        var bad = Request() with { Scope = new("../x", Project) };
        await Assert.ThrowsAsync<TargetStoreException>(() => new AdlsTargetStore(objects, allowWrites: true).SaveConfirmedAsync(bad, default));
        Assert.Empty(objects.Items);
    }

    [Fact] public void 접두사_형식을_확인한다()
    {
        var container = new Azure.Storage.Blobs.BlobContainerClient(new Uri("https://example.blob.core.windows.net/data"));
        Assert.NotNull(new BlobJsonObjectStore(container, "/ai-references/"));
        // 2026-11-23(월) [접두사 `_targets`가 거부돼 확정이 실패해서] 첫 글자 밑줄 허용 확인 추가
        Assert.NotNull(new BlobJsonObjectStore(container, "_targets"));
        Assert.Throws<ArgumentException>(() => new BlobJsonObjectStore(container, "-x"));
        Assert.Throws<ArgumentException>(() => new BlobJsonObjectStore(container, "../x"));
        Assert.Throws<ArgumentException>(() => new BlobJsonObjectStore(container, ""));
    }
}
