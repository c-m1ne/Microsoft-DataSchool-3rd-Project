using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Maps.Api.Tests;

public class ConfirmedSourceResultScopeTests
{
    static MapsDbContext NewDb() => new(new DbContextOptionsBuilder<MapsDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    static MappingResultRecord Record(Guid batchId, string targetVersion, Guid? fileId, int sequence) => new()
    {
        BatchId = batchId,
        TargetVersion = targetVersion,
        SourceFileId = fileId,
        Sequence = sequence,
        ResultVersion = $"result-{sequence}",
        RequestId = $"request-{sequence}",
    };

    [Fact]
    public async Task CurrentTargetAndSourceAreSelectedBeforeLatestSequence()
    {
        using var db = NewDb();
        var batch = Guid.NewGuid();
        var source = Guid.NewGuid();
        var expected = Record(batch, "target-a", source, 2);
        db.MappingResultRecords.AddRange(
            Record(batch, "target-a", source, 1), expected,
            Record(batch, "target-b", source, 3),
            Record(batch, "target-a", Guid.NewGuid(), 4),
            Record(Guid.NewGuid(), "target-a", source, 5));
        await db.SaveChangesAsync();

        var selected = await VerifiedMappingReviewAuthority
            .ConfirmedSourceResults(db, batch, "target-a", source, allowLegacy: true)
            .OrderByDescending(r => r.Sequence).FirstAsync();
        Assert.Equal(expected.Id, selected.Id);
        Assert.Equal(5, await db.MappingResultRecords.CountAsync());
    }

    [Fact]
    public async Task FileScopedReviewCannotSelectAnUnscopedLegacyRecord()
    {
        using var db = NewDb();
        var batch = Guid.NewGuid();
        var source = Guid.NewGuid();
        var legacy = Record(batch, "target-a", null, 1);
        db.MappingResultRecords.AddRange(legacy, Record(batch, "target-a", Guid.NewGuid(), 2));
        await db.SaveChangesAsync();

        Assert.Empty(await VerifiedMappingReviewAuthority
            .ConfirmedSourceResults(db, batch, "target-a", source, allowLegacy: false).ToListAsync());
        var candidate = await VerifiedMappingReviewAuthority
            .ConfirmedSourceResults(db, batch, "target-a", source, allowLegacy: true).SingleAsync();
        Assert.Equal(legacy.Id, candidate.Id);
        // Candidate selection is not approval: envelope and evidence validation remain mandatory.
    }
}
