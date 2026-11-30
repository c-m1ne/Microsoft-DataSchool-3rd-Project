// 2026-11-30(월) [내보낸 시각을 대상 테이블에 남기려고] EXPORTED_AT 컬럼 추가와 한국 시간 전달 추가
// 2026-11-30(월) [대상 DB에 만들 테이블 구조(CREATE TABLE)를 받으려고] 스키마 검사와 파이프라인 전달 추가
// 2026-11-29(일) [Gold 테이블을 Azure SQL · MySQL · PostgreSQL로 내보내려고] 대상 연결 관리와 내보내기 시작 · 상태 엔드포인트 추가
using System.Globalization;
using System.Security.Claims;
using System.Text.RegularExpressions;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record ExportTargetSave(string Name, string Service, string Engine, string DatabaseName, Guid FabricPipelineId);
public record ExportStart(Guid TargetId, string TableName, string? SchemaDdl = null);

public static partial class ExportEndpoints
{
    internal const string Stage = "내보내기";
    const string DoneMessage = "이미 내보낸 배치예요. 다시 내보낼 수 없어요.";

    // 테이블 이름은 파이프라인의 TRUNCATE 스크립트에 그대로 들어가므로 식별자 문자만 허용한다
    [GeneratedRegex(@"^[A-Za-z_][A-Za-z0-9_]{0,63}$")] private static partial Regex TableRx();
    public static bool IsValidTable(string name) => TableRx().IsMatch(name);

    // 스키마는 파이프라인이 대상 DB에서 그대로 실행하므로 CREATE TABLE 문 하나(이름 = 내보낼 테이블)만 허용한다. 문장을 이어 붙일 수 있는 세미콜론과 주석은 막는다
    [GeneratedRegex(@"^CREATE\s+TABLE\s+([A-Za-z_][A-Za-z0-9_]{0,63})\s*\([\s\S]+\)$", RegexOptions.IgnoreCase)] private static partial Regex DdlRx();
    public const int SchemaMax = 8000;

    public const string ExportedAtColumn = "EXPORTED_AT";
    [GeneratedRegex(@"\bEXPORTED_AT\b", RegexOptions.IgnoreCase)] private static partial Regex ExportedAtRx();
    // 내보낸 시각은 서버가 붙이는 컬럼이라 엔진마다 시각 타입이 다르다
    public static string ExportedAtType(string engine) => engine switch
    {
        ExportEngines.PostgreSql => "timestamp(0)",
        ExportEngines.MySql => "datetime",
        _ => "datetime2(0)",
    };
    public static string WithExportedAt(string ddl, string engine) => ddl[..^1].TrimEnd() + $", {ExportedAtColumn} {ExportedAtType(engine)} NULL)";
    // 한국은 일광 절약 시간이 없어 UTC에 9시간을 더한다
    public static string KstText(DateTime utc) => utc.AddHours(9).ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
    public static string? CheckSchema(string? ddl, string table, out string? clean)
    {
        clean = null;
        var text = (ddl ?? "").Trim().TrimEnd(';').Trim();
        if (text.Length == 0) return null;
        if (text.Length > SchemaMax) return "스키마가 너무 길어요.";
        if (text.Contains(';') || text.Contains("--") || text.Contains("/*")) return "CREATE TABLE 문 하나만 넣어 주세요.";
        var m = DdlRx().Match(text);
        if (!m.Success) return "CREATE TABLE 테이블이름 ( ... ) 형태로 넣어 주세요.";
        if (!string.Equals(m.Groups[1].Value, table, StringComparison.OrdinalIgnoreCase)) return "스키마의 테이블 이름이 Gold 테이블 이름과 달라요.";
        if (ExportedAtRx().IsMatch(text)) return $"{ExportedAtColumn}는 내보낸 시각을 넣으려고 서버가 붙이는 컬럼이라 직접 넣을 수 없어요.";
        clean = text;
        return null;
    }

    public static void MapExports(this IEndpointRouteBuilder app)
    {
        var targets = app.MapGroup("/api/export-targets");

        targets.MapGet("", async (MapsDbContext db) =>
            (await db.ExportTargets.AsNoTracking().Where(t => !t.Archived).OrderBy(t => t.Name).ToListAsync()).Select(ToView))
            .RequireAuthorization(Policies.AdminOrViewer);

        targets.MapPost("", async (ExportTargetSave body, MapsDbContext db, ClaimsPrincipal u) =>
        {
            if (Validate(body) is { } error) return Results.BadRequest(new { message = error });
            var name = body.Name.Trim();
            if (await db.ExportTargets.AnyAsync(t => !t.Archived && t.Name == name))
                return Results.Conflict(new { code = "export_target_name_taken", message = "같은 이름의 대상 연결이 이미 있어요." });
            var t = new ExportTarget
            {
                Name = name, Service = body.Service.Trim(), Engine = body.Engine, DatabaseName = body.DatabaseName.Trim(),
                FabricPipelineId = body.FabricPipelineId, CreatedBy = u.Identity?.Name ?? "",
            };
            db.ExportTargets.Add(t);
            await db.SaveChangesAsync();
            return Results.Ok(ToView(t));
        }).RequireAuthorization(Policies.AdminOnly);

        // 내보내기 기록이 대상 이름을 참조하므로 지우지 않고 보관 처리한다
        targets.MapDelete("{id:guid}", async (Guid id, MapsDbContext db) =>
        {
            if (await db.ExportTargets.FirstOrDefaultAsync(t => t.Id == id && !t.Archived) is not { } t) return Results.NotFound();
            t.Archived = true;
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        var g = app.MapGroup("/api/batches/{batchId:guid}/export");
        g.AddEndpointFilter(async (ctx, next) =>
        {
            ctx.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(ctx);
        });

        g.MapGet("", async (Guid batchId, MapsDbContext db, IExportRunner runner, ClaimsPrincipal u, CancellationToken ct) =>
        {
            var rows = await db.BatchExports.Where(x => x.BatchId == batchId).OrderByDescending(x => x.StartedAt).ToListAsync(ct);
            var pipelines = await db.ExportTargets.AsNoTracking().ToDictionaryAsync(t => t.Id, ct);
            foreach (var row in rows.Where(r => r.Status == ExportStatuses.Running && r.FabricJobId is not null))
            {
                if (!pipelines.TryGetValue(row.TargetId, out var t)) continue;
                var next = Settle(row, await runner.ReadStatusAsync(t.FabricPipelineId, row.FabricJobId!, ct));
                if (next is null) continue;
                db.Decisions.Add(Record(batchId, next == ExportStatuses.Succeeded ? "완료" : "실패", Label(row, t), u));
            }
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateConcurrencyException) { /* 다른 요청이 먼저 결과를 저장했다 */ }
            return Results.Ok(rows.Select(r => new
            {
                id = r.Id, targetId = r.TargetId, targetName = pipelines.TryGetValue(r.TargetId, out var t) ? t.Name : "", tableName = r.TableName,
                status = r.Status, failureCode = r.FailureCode, startedAt = r.StartedAt, completedAt = r.CompletedAt,
            }));
        }).RequireAuthorization(Policies.AdminOrViewer);

        g.MapPost("", async (Guid batchId, ExportStart body, MapsDbContext db, IExportRunner runner, ClaimsPrincipal u, CancellationToken ct) =>
        {
            if (!IsValidTable(body.TableName ?? ""))
                return Results.BadRequest(new { code = "export_table_invalid", message = "테이블 이름을 확인해 주세요." });
            if (CheckSchema(body.SchemaDdl, body.TableName!, out var schema) is { } schemaError)
                return Results.BadRequest(new { code = "export_schema_invalid", message = schemaError });
            if (await db.Batches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == batchId, ct) is not { } batch) return Results.NotFound();
            if (batch.RejectedAt is not null) return Results.Conflict(new { code = "batch_rejected", message = "반려된 배치는 내보낼 수 없어요." });
            if (await db.ExportTargets.AsNoTracking().FirstOrDefaultAsync(t => t.Id == body.TargetId && !t.Archived, ct) is not { } target)
                return Results.BadRequest(new { code = "export_target_missing", message = "대상 연결을 확인해 주세요." });
            if (!runner.Configured)
                return Results.Json(new { code = "export_configuration_required", message = "내보내기 설정이 아직 없어요." }, statusCode: 503);
            if (!await db.MappingExecutionReleases.AsNoTracking().AnyAsync(r => r.BatchId == batchId && r.GoldStatus == "GOLD_LOADED", ct))
                return Results.Conflict(new { code = "gold_not_loaded", message = "Gold 적재가 끝난 뒤에 내보낼 수 있어요." });

            var table = body.TableName!;
            var row = await db.BatchExports.FirstOrDefaultAsync(x => x.BatchId == batchId && x.TargetId == target.Id && x.TableName == table, ct);
            if (row is not null && row.Status != ExportStatuses.Failed)
                return Results.Conflict(row.Status == ExportStatuses.Succeeded
                    ? new { code = "export_already_done", message = DoneMessage }
                    : new { code = "export_running", message = "내보내는 중이에요." });
            // 실패한 기록만 다시 시작할 수 있고, 이때는 대상 테이블 전체를 덮어쓴다
            if (row is null) db.BatchExports.Add(row = new BatchExport { BatchId = batchId, TargetId = target.Id, TableName = table });
            row.Status = ExportStatuses.Running; row.FailureCode = null; row.FabricJobId = null; row.CompletedAt = null;
            row.StartedAt = DateTime.UtcNow; row.StartedBy = u.Identity?.Name ?? ""; row.Version = Guid.NewGuid();
            try { await db.SaveChangesAsync(ct); }
            catch (Exception e) when (e is DbUpdateException or DbUpdateConcurrencyException)
            {
                return Results.Conflict(new { code = "export_running", message = "내보내는 중이에요." });
            }

            try { row.FabricJobId = await runner.StartAsync(target.FabricPipelineId, table, schema is null ? null : WithExportedAt(schema, target.Engine), KstText(row.StartedAt), ct); }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                row.Status = ExportStatuses.Failed; row.FailureCode = "export_start_failed"; row.CompletedAt = DateTime.UtcNow; row.Version = Guid.NewGuid();
                await db.SaveChangesAsync(CancellationToken.None);
                return Results.Json(new { code = row.FailureCode, message = "내보내기를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: 502);
            }
            row.Version = Guid.NewGuid();
            db.Decisions.Add(Record(batchId, "시작", Label(row, target), u));
            await db.SaveChangesAsync(CancellationToken.None);
            return Results.Accepted(value: new { id = row.Id, status = row.Status });
        }).RequireAuthorization(Policies.AdminOnly);

        MapCsv(g);
    }

    // Fabric 상태를 기록에 반영하고, 값이 바뀌었으면 새 상태를 돌려준다
    internal static string? Settle(BatchExport row, string? fabricStatus)
    {
        var next = fabricStatus switch
        {
            "Completed" or "Succeeded" => ExportStatuses.Succeeded,
            "Failed" or "Cancelled" or "Deduped" => ExportStatuses.Failed,
            _ => null,
        };
        if (next is null) return null;
        row.Status = next;
        row.FailureCode = next == ExportStatuses.Failed ? "export_pipeline_" + fabricStatus!.ToLowerInvariant() : null;
        row.CompletedAt = DateTime.UtcNow;
        row.Version = Guid.NewGuid();
        return next;
    }

    static string? Validate(ExportTargetSave b)
    {
        if (string.IsNullOrWhiteSpace(b.Name) || b.Name.Trim().Length > 100) return "이름을 확인해 주세요.";
        if (string.IsNullOrWhiteSpace(b.Service) || b.Service.Trim().Length > 100) return "서비스를 확인해 주세요.";
        if (!ExportEngines.All.Contains(b.Engine)) return "DB 엔진을 확인해 주세요.";
        if (string.IsNullOrWhiteSpace(b.DatabaseName) || b.DatabaseName.Trim().Length > 128) return "데이터베이스 이름을 확인해 주세요.";
        if (b.FabricPipelineId == Guid.Empty) return "파이프라인 ID를 확인해 주세요.";
        return null;
    }

    static object ToView(ExportTarget t) => new { id = t.Id, name = t.Name, service = t.Service, engine = t.Engine, databaseName = t.DatabaseName };

    static string Label(BatchExport row, ExportTarget t) => $"{t.Name}/{row.TableName}";

    static Decision Record(Guid batchId, string action, string target, ClaimsPrincipal u) =>
        new() { BatchId = batchId, Stage = Stage, Action = action, Target = target, Actor = u.Identity?.Name ?? "" };
}
