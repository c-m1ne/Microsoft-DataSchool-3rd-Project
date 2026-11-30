using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static partial class MappingExecutionEndpoints
{
    public const string ServicePolicy = "MappingExecutionFabric";
    const string ServiceRole = "mapping.execution.fabric";
    internal const string IdentityPolicy = "target-decision-fingerprint-v1";
    const string Rejected = "mapping_execution_evidence_changed";
    const string PreparationPending = "preparation.pending.v1";
    const string PreparationFailed = "preparation.failed.v1";
    const string PreparationCancelled = "preparation.cancelled.v1";
    const string VerifiedPreparation = "package.content.verified.v1";
    const string DeferredPreparationCode = "preparation.deferred.v1";
    const string ClaimedPreparationFailedCode = "preparation.claim_failed.v1";
    static readonly Regex CodePattern = new(@"\A[A-Za-z0-9_]{1,96}\z", RegexOptions.CultureInvariant);

    internal static bool IsService(ClaimsPrincipal user, IConfiguration settings)
    {
        var client = user.FindFirst("azp")?.Value ?? user.FindFirst("appid")?.Value;
        return user.Identity?.IsAuthenticated == true && user.FindFirst("idtyp")?.Value == "app" &&
            !user.HasClaim(c => c.Type == "scp") && user.IsInRole(ServiceRole) &&
            Guid.TryParse(settings["Entra:TenantId"], out var tenant) && tenant != Guid.Empty &&
            Guid.TryParse(user.FindFirst("tid")?.Value, out var tokenTenant) && tenant == tokenTenant &&
            Guid.TryParse(settings["MappingExecution:FabricClientId"], out var clientId) && clientId != Guid.Empty &&
            Guid.TryParse(client, out var tokenClient) && clientId == tokenClient &&
            Guid.TryParse(settings["MappingExecution:FabricObjectId"], out var objectId) && objectId != Guid.Empty &&
            CompanyAccess.ObjectId(user) == objectId;
    }

    public static Task<bool> AllowsCustomerAsync(MapsDbContext db, Guid batchId, Guid customerId, CancellationToken ct) =>
        db.Companies.AsNoTracking().AnyAsync(company =>
            customerId != Guid.Empty && batchId != Guid.Empty && company.Id == customerId &&
            company.Status == "활성" && !company.Archived &&
            db.Batches.Any(batch => batch.Id == batchId && batch.CompanyId == company.Id), ct);

    internal static bool CaptureEnabled(IConfiguration settings, ExecutionReleaseStore store) =>
        settings.GetValue<bool>("MappingExecution:Enabled") && store.IsSqlBacked;

    static bool Ready(IConfiguration settings, ExecutionReleaseStore store) =>
        CaptureEnabled(settings, store) && settings["MappingExecution:TargetIdentityPolicy"] == IdentityPolicy;

    static string? TerminalPreparationCode(string? status) => status switch
    {
        "Failed" => PreparationFailed,
        "Cancelled" => PreparationCancelled,
        _ => null,
    };

    // Only a known terminal preparation job on an unapproved, undispatched release may be retried.
    public static bool CanRetryPreparation(MappingExecutionRelease row, string? fabricStatus) =>
        TerminalPreparationCode(fabricStatus) is not null &&
        (row.PreparationCode == PreparationPending || row.PreparationCode == TerminalPreparationCode(fabricStatus)) &&
        Guid.TryParseExact(row.FabricJobId, "D", out var jobId) && jobId != Guid.Empty &&
        row.RevokedAt is null && row.PreparedAt is null && row.PackageUri is null && row.PackageSha256 is null &&
        row.ApprovedAt is null && row.ActivatedAt is null && row.DispatchId is null &&
        row.DispatchedAt is null && row.ClaimId is null && row.CompletedAt is null;

    static bool NoClaimOrOutput(MappingExecutionRelease row) =>
        row.ClaimId is null && row.ClaimedAt is null && row.CompletedAt is null &&
        row.JoinBaseRows is null && row.JoinOutputRows is null &&
        row.GoldMappingRunId is null && row.GoldDispatchId is null && row.GoldClaimId is null &&
        row.GoldFabricJobId is null && row.GoldStatus is null && row.GoldCode is null && row.GoldCompletedAt is null;

    static bool Undispatched(MappingExecutionRelease row) =>
        row.DispatchId is null && row.DispatchedAt is null && row.DispatchedBy is null &&
        row.ExecutionStatus is null && row.ExecutionCode is null && NoClaimOrOutput(row);

    static bool RegisteredUnclaimedDispatch(MappingExecutionRelease row) =>
        row.DispatchId is { } dispatch && dispatch != Guid.Empty &&
        row.DispatchedAt is not null && row.DispatchedBy is { } actor && actor != Guid.Empty &&
        Guid.TryParseExact(row.FabricJobId, "D", out var job) && job != Guid.Empty &&
        row.ExecutionStatus == "DISPATCH_RESERVED" && row.ExecutionCode is null && NoClaimOrOutput(row);

    public static bool CanRetryExecution(MappingExecutionRelease row, string? fabricStatus) =>
        fabricStatus == "Failed" && row.BatchId != Guid.Empty &&
        ((ActiveReservation(row) && RegisteredUnclaimedDispatch(row)) ||
         (row.RevokedAt is null && row.ActiveBatchId == row.BatchId && FailedBeforePackage(row) &&
          row.ApprovedAt is not null && row.ActivatedAt is not null &&
          row.DispatchId is { } dispatch && dispatch != Guid.Empty &&
          row.DispatchedBy is { } actor && actor != Guid.Empty && row.DispatchedAt is not null &&
          Guid.TryParseExact(row.FabricJobId, "D", out var job) && job != Guid.Empty));

    public static bool FailedBeforePackage(MappingExecutionRelease row) =>
        (row.PreparationCode is DeferredPreparationCode or ClaimedPreparationFailedCode) &&
        row.ExecutionStatus == "FAILED" && row.CompletedAt is not null &&
        row.ClaimId is { } claim && claim != Guid.Empty && row.ClaimedAt is not null &&
        row.PreparedAt is null && row.PackageUri is null && row.PackageSha256 is null &&
        row.JoinBaseRows is null && row.JoinOutputRows is null &&
        row.GoldMappingRunId is null && row.GoldDispatchId is null && row.GoldClaimId is null &&
        row.GoldFabricJobId is null && row.GoldStatus is null && row.GoldCode is null && row.GoldCompletedAt is null;

    const string RetiredUnclaimed = "RETIRED_UNCLAIMED";

    static bool ReplacementReady(MappingExecutionRelease row) =>
        row.Id != Guid.Empty && row.BatchId != Guid.Empty && row.CustomerId != Guid.Empty &&
        row.FileId != Guid.Empty && row.RevokedAt is null && row.ActivatedAt is null &&
        row.ActiveBatchId is null && ExecutionInputVerified(row) && Undispatched(row);

    // Never discard another source's work for the same target decision. A new decision can
    // supersede an older target only after its own current evidence has been checked by the caller.
    public static bool CanReplaceBlocker(MappingExecutionRelease blocker, MappingExecutionRelease replacement,
        Guid? blockerTarget, Guid? replacementTarget) =>
        ReplacementReady(replacement) && PackageVerified(replacement) && blocker.Id != Guid.Empty && blocker.Id != replacement.Id &&
        blocker.BatchId == replacement.BatchId && blocker.CustomerId == replacement.CustomerId &&
        blocker.ActiveBatchId == replacement.BatchId && blocker.FileId != Guid.Empty &&
        (blocker.FileId == replacement.FileId ||
            (blockerTarget is { } oldTarget && oldTarget != Guid.Empty &&
             replacementTarget is { } newTarget && newTarget != Guid.Empty && oldTarget != newTarget));

    public static bool CanRetireUnclaimedBlocker(MappingExecutionRelease row, string? fabricStatus) =>
        row.BatchId != Guid.Empty && row.ActiveBatchId == row.BatchId &&
        row.ApprovedAt is not null && row.ActivatedAt is not null && ExecutionInputVerified(row) &&
        ((fabricStatus is "Failed" or "Cancelled") && RegisteredUnclaimedDispatch(row) ||
         fabricStatus is null && Undispatched(row));

    public static bool ApplyBlockerRetirement(MappingExecutionRelease row, string? fabricStatus, Guid actor, DateTime now)
    {
        if (actor == Guid.Empty || !CanRetireUnclaimedBlocker(row, fabricStatus)) return false;
        // Retain the original dispatch, job, approval and package. A retirement is not a
        // notebook completion or a successful migration, even if an earlier revoke is present.
        row.RevokedAt ??= now;
        row.RevokedBy ??= actor;
        row.ExecutionStatus = RetiredUnclaimed;
        row.ExecutionCode = fabricStatus switch
        {
            "Failed" => "mapping_execution_unclaimed_failed_retired",
            "Cancelled" => "mapping_execution_unclaimed_cancelled_retired",
            _ => "mapping_execution_undispatched_retired",
        };
        row.CompletedAt = now;
        row.ActiveBatchId = null;
        return true;
    }

    static IResult Busy() => Results.Conflict(new { code = "mapping_execution_concurrent_change" });
    static IResult Conflict(string code) => Results.Conflict(new { code });
    static IResult Unavailable(string code) => Results.Json(new { code }, statusCode: 503);
    static bool Actor(ClaimsPrincipal user, out Guid id)
    {
        id = CompanyAccess.ObjectId(user) ?? Guid.Empty;
        return id != Guid.Empty && user.FindFirst("idtyp")?.Value != "app" &&
            !string.IsNullOrWhiteSpace(user.FindFirst("scp")?.Value);
    }

    public static void MapMappingExecution(this WebApplication app)
    {
        var admin = app.MapGroup("/api/batches/{batchId:guid}/mapping-execution")
            .RequireAuthorization(Policies.AdminOnly)
            .AddEndpointFilter(async (ctx, next) =>
            {
                ctx.HttpContext.Response.Headers.CacheControl = "no-store";
                return Actor(ctx.HttpContext.User, out _) ? await next(ctx) : Results.Forbid();
            });
        admin.MapGet("/releases/current", CurrentReleaseAsync);
        admin.MapPost("/releases/prepare", PrepareAsync);
        admin.MapGet("/releases/{releaseId:guid}", StatusAsync);
        admin.MapPost("/releases/{releaseId:guid}/approve", ApproveAsync);
        admin.MapPost("/releases/{releaseId:guid}/activate", ActivateAsync);
        admin.MapPost("/releases/{releaseId:guid}/revoke", RevokeAsync);
        admin.MapPost("/releases/{releaseId:guid}/start", StartAsync);
        admin.MapPost("/releases/{releaseId:guid}/retry-execution", RetryExecutionAsync);
        admin.MapGet("/releases/{releaseId:guid}/blocker", ReadBlockerAsync);
        admin.MapPost("/releases/{releaseId:guid}/retire-blocker", RetireBlockerAsync);
        // 2026-11-26(목) [AI 매핑 다음 단계인 골드 테이블 적재 화면에서 적재를 시작하려고] 골드 적재 시작 · 상태 조회 추가
        admin.MapPost("/releases/{releaseId:guid}/gold-load", StartGoldLoadAsync);
        admin.MapGet("/releases/{releaseId:guid}/gold-load", CurrentGoldLoadAsync);
        admin.MapGet("/releases/{releaseId:guid}/gold-load/{jobId:guid}", GoldLoadStatusAsync);

        var service = app.MapGroup("/api/internal/mapping-execution/{batchId:guid}/{releaseId:guid}")
            .RequireAuthorization(ServicePolicy).ExcludeFromDescription()
            // 2026-11-27(금) [Fabric 노트북이 호출 실패 사유를 알려 주지 않아서] 내부 호출을 거절하면 상태 코드와 사유 코드를 경고 로그로 남기도록 수정
            .AddEndpointFilter(async (ctx, next) =>
            {
                ctx.HttpContext.Response.Headers.CacheControl = "no-store";
                var result = await next(ctx);
                if (result is Microsoft.AspNetCore.Http.IStatusCodeHttpResult { StatusCode: >= 400 } rejected)
                {
                    var body = (result as Microsoft.AspNetCore.Http.IValueHttpResult)?.Value;
                    var code = body?.GetType().GetProperty("code")?.GetValue(body) as string;
                    ctx.HttpContext.RequestServices.GetRequiredService<ILogger<ExecutionReleaseStore>>().LogWarning(
                        "Mapping execution service call rejected: {Method} {Action} {Status} {Code}",
                        ctx.HttpContext.Request.Method, ctx.HttpContext.Request.Path.Value?.Split('/')[^1], rejected.StatusCode, code);
                }
                return result;
            });
        service.MapGet("/preparation", PreparationAsync);
        service.MapPost("/preparation", SavePreparationAsync);
        service.MapPost("/claim", ClaimAsync);
        service.MapPost("/authorization", AuthorizationAsync);
        service.MapPost("/completion", CompleteAsync);
        service.MapPost("/gold-load/claim", GoldClaimAsync);
        service.MapPost("/gold-load/authorization", GoldAuthorizationAsync);
        service.MapPost("/gold-load/completion", GoldCompletionAsync);
    }

    public static async Task CaptureDeliveryAsync(MappingDeliveryReference delivery, IServiceProvider services, CancellationToken ct)
    {
        var settings = services.GetRequiredService<IConfiguration>();
        if (!settings.GetValue<bool>("MappingExecution:Enabled")) return;
        var store = services.GetRequiredService<ExecutionReleaseStore>();
        if (!CaptureEnabled(settings, store)) return;
        try
        {
            var db = services.GetRequiredService<MapsDbContext>();
            if (!await AllowsCustomerAsync(db, delivery.BatchId, delivery.CustomerId, ct)) return;
            await store.CaptureAsync(delivery, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException && !ct.IsCancellationRequested)
        {
            services.GetRequiredService<ILogger<ExecutionReleaseStore>>()
                .LogWarning("Mapping execution input capture failed: {FailureType}", ex.GetType().Name);
        }
    }

    static async Task<IResult> CurrentReleaseAsync(Guid batchId, string targetVersion, MapsDbContext db,
        IConfiguration settings, ExecutionReleaseStore store, IHttpClientFactory http, CancellationToken ct,
        ITargetDocumentReader targets, Guid? fileId = null)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        if (!TargetEndpoints.Id(targetVersion)) return Results.BadRequest();
        var customer = await db.Batches.AsNoTracking().Where(x => x.Id == batchId)
            .Select(x => (Guid?)x.CompanyId).SingleOrDefaultAsync(ct);
        if (customer is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, customer.Value, ct)) return Results.Forbid();

        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Results.NotFound();
        var decision = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        if (decision is null || decision.Target != targetVersion) return Results.NoContent();
        var target = await ConfirmedTargetReader.ReadAsync(batch, decision, targets, ct);
        if (target is null) return Results.NoContent();
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, decision, target, targets, ct);
        if (design is null) return Results.NoContent();
        var independent = TargetSourceBinding.IsIndependentMapping(design);
        var joined = design.Policy?.DesignColumnSources is not null;
        if (independent && fileId is null) return Results.NoContent();
        if (fileId is not null && (!independent || TargetSourceBinding.SelectForMapping(design, fileId) is null ||
            !await db.BatchFiles.AsNoTracking().AnyAsync(f => f.BatchId == batchId && f.Id == fileId.Value, ct)))
            return Results.NotFound();

        var releases = await store.ListAsync(batchId, customer.Value, ct);
        foreach (var release in releases)
        {
            if (fileId is not null && release.FileId != fileId.Value) continue;
            var input = MappingExecutionEvidence.Deserialize(release.InputJson);
            if ((input.Delivery.MultiSource is not null) != joined) continue;
            if (input.Delivery.TargetVersion == targetVersion && await store.CurrentAsync(release, ct) is not null)
                return await StatusViewAsync(release, store, http, settings, ct);
        }
        return Results.NoContent();
    }

    static async Task<IResult> PrepareAsync(Guid batchId, string? targetVersion, Guid? expectedReleaseId, MapsDbContext db, ITargetDocumentReader targets,
        IServiceProvider services, IConfiguration settings, ExecutionReleaseStore store, IHttpClientFactory http,
        CancellationToken ct, Guid? fileId = null)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        if (targetVersion is not null && !TargetEndpoints.Id(targetVersion)) return Results.BadRequest();
        var jobs = FabricMappingJobs.Create(http, settings);
        var packages = ExecutionPackageStore.Create(settings);
        if (jobs is null || packages is null)
            return Unavailable("mapping_execution_configuration_required");
        var customer = await db.Batches.AsNoTracking().Where(x => x.Id == batchId)
            .Select(x => (Guid?)x.CompanyId).SingleOrDefaultAsync(ct);
        if (customer is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, customer.Value, ct)) return Results.Forbid();
        // Preparation consumes a previously published, read-back verified delivery. It must never publish one.
        if (fileId is not null && (targetVersion is null || expectedReleaseId is null)) return Results.BadRequest();
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Results.NotFound();
        var decision = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        targetVersion ??= decision?.Target;
        if (decision is null || targetVersion is null || decision.Target != targetVersion)
            return Conflict("mapping_execution_delivery_required");
        var target = await ConfirmedTargetReader.ReadAsync(batch, decision, targets, ct);
        if (target is null) return Conflict("mapping_execution_delivery_required");
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, decision, target, targets, ct);
        if (design is null) return Conflict("mapping_execution_delivery_required");
        var independent = TargetSourceBinding.IsIndependentMapping(design);
        var joined = design.Policy?.DesignColumnSources is not null;
        if (independent && fileId is null) return Results.BadRequest();
        if (fileId is not null && (!independent || TargetSourceBinding.SelectForMapping(design, fileId) is null ||
            !await db.BatchFiles.AsNoTracking().AnyAsync(f => f.BatchId == batchId && f.Id == fileId.Value, ct)))
            return Results.NotFound();
        var releases = await store.ListAsync(batchId, customer.Value, ct);
        MappingExecutionRelease? release = null;
        foreach (var candidate in releases)
        {
            if (expectedReleaseId is not null && candidate.Id != expectedReleaseId.Value) continue;
            if (fileId is not null && candidate.FileId != fileId.Value) continue;
            var delivery = MappingExecutionEvidence.Deserialize(candidate.InputJson).Delivery;
            if (delivery.TargetVersion != targetVersion || (delivery.MultiSource is not null) != joined ||
                await store.CurrentAsync(candidate, ct) is null) continue;
            release = await store.FindAsync(batchId, candidate.Id, ct);
            break;
        }
        if (release is null) return Conflict("mapping_execution_delivery_required");
        if (release.RevokedAt is not null) return Conflict("mapping_execution_revoked");
        if (ExecutionInputVerified(release)) return View(release);
        if (release.ApprovedAt is not null) return Conflict("mapping_execution_legacy_package_requires_review");
        string? previousJobId = null;
        string? previousStatus = null;
        if (release.PreparationCode is not null)
        {
            if (release.PreparationCode is not (PreparationPending or PreparationFailed or PreparationCancelled) ||
                !Guid.TryParseExact(release.FabricJobId, "D", out var previousJob))
                return View(release);
            // Recheck Fabric on the server. A stale client status cannot unlock a new job.
            try
            {
                previousStatus = await jobs.ReadStatusAsync(previousJob, ct, preparation: true);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                return View(release, "Unavailable");
            }
            if (!CanRetryPreparation(release, previousStatus)) return View(release, previousStatus ?? "Unavailable");
            previousJobId = release.FabricJobId;
        }
        if (release.PreparationCode is null && release.FabricJobId is not null)
            return Conflict("mapping_execution_concurrent_change");
        var input = await store.CurrentAsync(release, ct);
        if (input is null || input.Delivery.TargetVersion != targetVersion) return Conflict(Rejected);
        try
        {
            if (!await packages.VerifyDeliveryAsync(input.Delivery, ct))
                return Conflict("mapping_execution_delivery_required");
        }
        catch (Exception e) when (e is Azure.RequestFailedException or Azure.Identity.AuthenticationFailedException or ResultStoreException)
        {
            return Unavailable("mapping_execution_delivery_unavailable");
        }

        // Never dispatch a standalone preparation notebook for a new attempt.
        // Legacy in-flight preparation remains readable and may finish normally.
        // Do not retire a different active release before its replacement package is verified.
        if (await store.HasOtherActiveReleaseAsync(batchId, release.Id, ct))
            return Conflict("mapping_execution_batch_active");
        if (previousJobId is not null)
            services.GetRequiredService<ILogger<ExecutionReleaseStore>>().LogInformation(
                "Replacing terminal legacy preparation with pipeline preparation: release {ReleaseId}, previous job {JobId}, status {Status}",
                release.Id, previousJobId, previousStatus);
        release.PreparationCode = DeferredPreparationCode;
        release.FabricJobId = null;
        return await store.SaveAsync(release, ct) ? View(release) : Busy();
    }

    static string StatusPath(Guid batch, Guid release) => $"/api/batches/{batch:D}/mapping-execution/releases/{release:D}";

    static IResult View(MappingExecutionRelease row, string? fabricStatus = null, string? terminalCode = null) => Results.Ok(new
    {
        releaseId = row.Id, row.BatchId, row.FileId, row.CreatedAt, row.PreparedAt, preparationCode = terminalCode ?? row.PreparationCode,
        row.ApprovedAt, row.ActivatedAt, row.RevokedAt, row.DispatchedAt, row.FabricJobId, row.ClaimedAt,
        preparationPending = terminalCode is null && row.PreparationCode == PreparationPending,
        preparationRetryAllowed = CanRetryPreparation(row, fabricStatus),
        executionRetryAllowed = CanRetryExecution(row, fabricStatus),
        preparationFailureAwaitingFabric = FailedBeforePackage(row) &&
            fabricStatus is null or "NotStarted" or "InProgress" or "Unavailable",
        preparationJobRegistered = row.DispatchId is null && row.FabricJobId is not null,
        row.ExecutionStatus, row.ExecutionCode, row.CompletedAt, fabricStatus, row.JoinBaseRows, row.JoinOutputRows,
        mappingRunId = row.GoldMappingRunId,
    });

    static async Task<IResult> StatusAsync(Guid batchId, Guid releaseId, MapsDbContext db, ExecutionReleaseStore store,
        IHttpClientFactory http, IConfiguration settings, CancellationToken ct)
    {
        if (!store.IsSqlBacked) return Unavailable("mapping_execution_sql_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        return await StatusViewAsync(row, store, http, settings, ct);
    }

    static async Task<IResult> StatusViewAsync(MappingExecutionRelease row, ExecutionReleaseStore store, IHttpClientFactory http,
        IConfiguration settings, CancellationToken ct)
    {
        if (row.DispatchId is null && (row.PreparationCode is PreparationFailed or PreparationCancelled))
            return View(row, row.PreparationCode == PreparationFailed ? "Failed" : "Cancelled");
        if ((row.CompletedAt is not null && !FailedBeforePackage(row)) || row.DispatchId is null && row.PreparationCode != PreparationPending ||
            !Guid.TryParse(row.FabricJobId, out var jobId) ||
            FabricMappingJobs.Create(http, settings) is not { } jobs) return View(row);
        try
        {
            var status = await jobs.ReadStatusAsync(jobId, ct, preparation: row.DispatchId is null) ?? "Unavailable";
            if (CanRetryPreparation(row, status) && TerminalPreparationCode(status) is { } terminal)
            {
                // Retain the failed job reference until an explicit retry reserves the next attempt.
                if (await store.RecordPreparationFailureAsync(row, PreparationPending, terminal, ct) != 1)
                    return Busy();
                return View(row, status, terminal);
            }
            return View(row, status);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return View(row, "Unavailable");
        }
    }

    static async Task<IResult> ApproveAsync(Guid batchId, Guid releaseId, MapsDbContext db, ClaimsPrincipal user, IConfiguration settings,
        ExecutionReleaseStore store, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (row.RevokedAt is not null || !ExecutionInputVerified(row))
            return Conflict("mapping_execution_package_or_approval_unavailable");
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        if (await store.CurrentAsync(row, ct) is null) return Conflict(Rejected);
        if (row.ApprovedAt is not null) return View(row);
        Actor(user, out var id);
        row.ApprovedBy = id;
        row.ApprovedAt = DateTime.UtcNow;
        return await store.SaveAsync(row, ct) ? View(row) : Busy();
    }

    static async Task<IResult> ActivateAsync(Guid batchId, Guid releaseId, MapsDbContext db, ClaimsPrincipal user, IConfiguration settings,
        ExecutionReleaseStore store, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (row.RevokedAt is not null || row.ApprovedAt is null || !ExecutionInputVerified(row)) return Conflict("mapping_execution_approval_required");
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        if (await store.CurrentAsync(row, ct) is null) return Conflict(Rejected);
        if (row.ActivatedAt is not null) return View(row);
        if (await store.HasOtherActiveReleaseAsync(batchId, releaseId, ct))
            return Conflict("mapping_execution_batch_active");
        Actor(user, out var id);
        row.ActivatedBy = id;
        row.ActivatedAt = DateTime.UtcNow;
        row.ActiveBatchId = batchId;
        return await store.SaveAsync(row, ct) ? View(row) : Busy();
    }

    static Guid? PinnedTargetDecision(MappingExecutionRelease row)
    {
        try
        {
            var input = MappingExecutionEvidence.Deserialize(row.InputJson);
            var delivery = input?.Delivery;
            return delivery is not null && delivery.BatchId == row.BatchId && delivery.CustomerId == row.CustomerId &&
                delivery.FileId == row.FileId.ToString("D") && delivery.TargetDecisionId != Guid.Empty
                ? delivery.TargetDecisionId : null;
        }
        catch (JsonException) { return null; }
    }

    static async Task<string?> BlockerFabricStatusAsync(MappingExecutionRelease blocker, IConfiguration settings,
        IHttpClientFactory http, CancellationToken ct)
    {
        if (Undispatched(blocker)) return null;
        if (!RegisteredUnclaimedDispatch(blocker) ||
            !Guid.TryParseExact(blocker.FabricJobId, "D", out var job) ||
            FabricMappingJobs.Create(http, settings) is not { } jobs) return "Unavailable";
        try
        {
            return await jobs.ReadStatusAsync(job, ct) ?? "Unavailable";
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return "Unavailable";
        }
    }

    static async Task<IResult> ReadBlockerAsync(Guid batchId, Guid releaseId, MapsDbContext db,
        IConfiguration settings, ExecutionReleaseStore store, IHttpClientFactory http, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        var replacement = await store.FindAsync(batchId, releaseId, ct);
        if (replacement is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, replacement.CustomerId, ct)) return Results.Forbid();
        if (!ReplacementReady(replacement)) return Conflict("mapping_execution_blocker_changed");
        var blocker = await store.FindOtherActiveReleaseAsync(batchId, releaseId, ct);
        if (blocker is null) return Results.NoContent();
        if (blocker.CustomerId != replacement.CustomerId) return Results.Forbid();
        var input = await store.CurrentAsync(replacement, ct);
        if (input is null) return Conflict(Rejected);
        var status = await BlockerFabricStatusAsync(blocker, settings, http, ct);
        return Results.Ok(new
        {
            releaseId = blocker.Id, blocker.FileId, blocker.Version,
            fabricJobId = blocker.DispatchId is null ? null : blocker.FabricJobId,
            fabricStatus = status, blocker.ExecutionStatus, blocker.GoldStatus,
            sameSource = blocker.FileId == replacement.FileId,
            retirementAllowed = CanReplaceBlocker(blocker, replacement, PinnedTargetDecision(blocker),
                input.Delivery.TargetDecisionId) && CanRetireUnclaimedBlocker(blocker, status),
        });
    }

    static async Task<IResult> RetireBlockerAsync(Guid batchId, Guid releaseId, Guid expectedBlockerId,
        Guid expectedBlockerVersion, string? expectedJobId, MapsDbContext db, ClaimsPrincipal user,
        IConfiguration settings, ExecutionReleaseStore store, IHttpClientFactory http, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        var replacement = await store.FindAsync(batchId, releaseId, ct);
        if (replacement is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, replacement.CustomerId, ct)) return Results.Forbid();
        if (!ReplacementReady(replacement) || replacement.ApprovedAt is null)
            return Conflict("mapping_execution_blocker_changed");
        var blocker = await store.FindOtherActiveReleaseAsync(batchId, releaseId, ct);
        if (blocker is null || blocker.Id != expectedBlockerId || blocker.Version != expectedBlockerVersion ||
            (blocker.DispatchId is null ? null : blocker.FabricJobId) != expectedJobId)
            return Conflict("mapping_execution_blocker_changed");
        if (blocker.CustomerId != replacement.CustomerId) return Results.Forbid();

        var input = await store.CurrentAsync(replacement, ct);
        if (input is null) return Conflict(Rejected);
        if (!CanReplaceBlocker(blocker, replacement, PinnedTargetDecision(blocker), input.Delivery.TargetDecisionId))
            return Conflict("mapping_execution_blocker_not_allowed");
        var status = await BlockerFabricStatusAsync(blocker, settings, http, ct);
        if (status == "Unavailable") return Unavailable("mapping_execution_retry_status_unavailable");
        if (!CanRetireUnclaimedBlocker(blocker, status))
            return Conflict("mapping_execution_blocker_not_allowed");

        var packages = ExecutionPackageStore.Create(settings);
        if (packages is null) return Unavailable("mapping_execution_configuration_required");
        try
        {
            if (!await packages.VerifyDeliveryAsync(input.Delivery, ct) ||
                !await packages.VerifyPreparedPackageAsync(replacement, ct))
                return Conflict("mapping_execution_delivery_required");
        }
        catch (Exception ex) when (ex is Azure.RequestFailedException or Azure.Identity.AuthenticationFailedException
            or TargetStoreException or ResultStoreException)
        {
            return Unavailable("mapping_execution_delivery_unavailable");
        }

        if (!Actor(user, out var actor) || !ApplyBlockerRetirement(blocker, status, actor, DateTime.UtcNow))
            return Conflict("mapping_execution_blocker_not_allowed");
        // Both version tokens participate in one SQL SaveChanges transaction. A concurrent
        // claim, retry, revoke or replacement change cannot release the lock using stale data.
        if (!await store.SaveBlockerRetirementAsync(blocker, replacement, ct)) return Busy();
        return Results.NoContent();
    }

    static async Task<IResult> RevokeAsync(Guid batchId, Guid releaseId, ClaimsPrincipal user,
        ExecutionReleaseStore store, CancellationToken ct)
    {
        if (!store.IsSqlBacked) return Unavailable("mapping_execution_sql_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (row.RevokedAt is not null) return View(row);
        Actor(user, out var id);
        row.RevokedBy = id;
        row.RevokedAt = DateTime.UtcNow;
        // Revocation stops authorization; it does not prove that writes or recovery have finished.
        if (CanReleaseBatchOnRevocation(row)) row.ActiveBatchId = null;
        return await store.SaveAsync(row, ct) ? View(row) : Busy();
    }

    // Approval of the pinned input permits dispatch, not data writes. Authorization and Gold
    // continue to require the independently verified package.
    static bool ActiveReservation(MappingExecutionRelease row) =>
        row.ApprovedAt is not null && row.ActivatedAt is not null && row.RevokedAt is null &&
        row.ActiveBatchId == row.BatchId && ExecutionInputVerified(row);

    static bool Active(MappingExecutionRelease row) => ActiveReservation(row) && PackageVerified(row);

    static bool DeferredPreparation(MappingExecutionRelease row) =>
        row.PreparationCode == DeferredPreparationCode && row.PreparedAt is null &&
        row.PackageUri is null && row.PackageSha256 is null;

    static bool ExecutionInputVerified(MappingExecutionRelease row) =>
        PackageVerified(row) || DeferredPreparation(row);

    public static bool CanPrepareClaim(MappingExecutionRelease row, Guid? dispatchId, Guid? claimId) =>
        ActiveReservation(row) && row.ExecutionStatus == "RUNNING" && row.CompletedAt is null &&
        row.ClaimedAt is not null && dispatchId is { } dispatch && dispatch != Guid.Empty &&
        claimId is { } claim && claim != Guid.Empty && row.DispatchId == dispatch && row.ClaimId == claim;

    static bool PackageVerified(MappingExecutionRelease row) =>
        row.PreparedAt is not null && row.PackageUri is not null && row.PackageSha256 is not null &&
        row.PreparationCode == VerifiedPreparation;

    // Earlier engines wrote Gold directly. Keep their existing terminal revocation behavior;
    // candidate-producing engines must wait for the separately authorized Gold completion.
    public static bool LegacyGoldCompletedSuccessfully(MappingExecutionRelease row) =>
        row.CompletedAt is not null && row.GoldDispatchId is null && row.GoldStatus is null &&
        row.GoldCompletedAt is null && row.ExecutionStatus is ("SUCCEEDED" or "COMPLETED_WITH_QUARANTINE");

    public static bool CanReleaseBatchOnRevocation(MappingExecutionRelease row) =>
        row.BatchId != Guid.Empty && row.ActiveBatchId == row.BatchId &&
        ((row.DispatchId is null && row.GoldDispatchId is null && row.GoldStatus is null &&
            row.GoldCompletedAt is null && row.ClaimId is null && row.CompletedAt is null &&
            row.ExecutionStatus is null) || FailedBeforePackage(row) || LegacyGoldCompletedSuccessfully(row) || GoldCompletedSuccessfully(row));

    static async Task<IResult> StartAsync(Guid batchId, Guid releaseId, MapsDbContext db, ClaimsPrincipal user, IConfiguration settings,
        ExecutionReleaseStore store, IHttpClientFactory http, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        var jobs = FabricMappingJobs.Create(http, settings);
        if (jobs is null) return Unavailable("mapping_execution_configuration_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        // A completed release remains readable and cannot acquire the lock or dispatch again.
        if (row.RevokedAt is null && row.DispatchId is not null && GoldCompletedSuccessfully(row)) return View(row);
        if (!ActiveReservation(row)) return Conflict("mapping_execution_activation_required");
        if (row.DispatchId is not null) return View(row);
        var input = await store.CurrentAsync(row, ct);
        if (input is null) return Conflict(Rejected);

        return await DispatchExecutionAsync(batchId, releaseId, row, input, user, store, jobs, ct);
    }

    static async Task<IResult> RetryExecutionAsync(Guid batchId, Guid releaseId, Guid expectedJobId,
        MapsDbContext db, ClaimsPrincipal user, IConfiguration settings, ExecutionReleaseStore store,
        IHttpClientFactory http, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        var jobs = FabricMappingJobs.Create(http, settings);
        var packages = ExecutionPackageStore.Create(settings);
        if (jobs is null || packages is null) return Unavailable("mapping_execution_configuration_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        if (!CanRetryExecution(row, "Failed") || row.FabricJobId != expectedJobId.ToString("D"))
            return Conflict("mapping_execution_retry_not_allowed");

        string? status;
        try
        {
            status = await jobs.ReadStatusAsync(expectedJobId, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return Unavailable("mapping_execution_retry_status_unavailable");
        }
        if (status is null) return Unavailable("mapping_execution_retry_status_unavailable");
        if (!CanRetryExecution(row, status)) return Conflict("mapping_execution_retry_not_allowed");

        var input = await store.CurrentAsync(row, ct);
        if (input is null) return Conflict(Rejected);
        try
        {
            if (!await packages.VerifyDeliveryAsync(input.Delivery, ct) ||
                (PackageVerified(row) && !await packages.VerifyPreparedPackageAsync(row, ct)))
                return Conflict("mapping_execution_delivery_required");
            // Archive the old reservation before replacing it. A stable write-once key preserves
            // the observed failed job; the SQL version token protects against competing claims.
            if (!(FailedBeforePackage(row)
                ? await packages.ArchiveFailedPreparationDispatchAsync(row, ct)
                : await packages.ArchiveUnclaimedDispatchAsync(row, ct)))
                return Unavailable("mapping_execution_retry_archive_unavailable");
        }
        catch (Exception ex) when (ex is Azure.RequestFailedException or Azure.Identity.AuthenticationFailedException
            or TargetStoreException or ResultStoreException)
        {
            return Unavailable("mapping_execution_retry_archive_unavailable");
        }
        // SaveAsync checks the original SQL concurrency token. ClaimAsync revalidates the pinned input.
        return await DispatchExecutionAsync(batchId, releaseId, row, input, user, store, jobs, ct);
    }

    static async Task<IResult> DispatchExecutionAsync(Guid batchId, Guid releaseId, MappingExecutionRelease row,
        MappingExecutionInput input, ClaimsPrincipal user, ExecutionReleaseStore store, FabricMappingJobs jobs,
        CancellationToken ct)
    {
        // A completed pre-package failure cannot have obtained mapping write authorization.
        // Only RetryExecutionAsync reaches this reset, after terminal Fabric status and archival.
        if (FailedBeforePackage(row))
        {
            row.PreparationCode = DeferredPreparationCode;
            row.ClaimId = null;
            row.ClaimedAt = null;
            row.CompletedAt = null;
            row.ExecutionCode = null;
        }
        var dispatch = Guid.NewGuid();
        Actor(user, out var id);
        row.DispatchId = dispatch;
        row.DispatchedBy = id;
        row.DispatchedAt = DateTime.UtcNow;
        row.ExecutionStatus = "DISPATCH_RESERVED";
        row.FabricJobId = null;
        if (!await store.SaveAsync(row, ct)) return Busy();

        // The reservation precedes the outbound POST. An ambiguous outcome must never launch a second job.
        string jobId;
        try
        {
            jobId = await jobs.StartExecutionAsync(input.Request(releaseId), ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return Unavailable("mapping_execution_dispatch_outcome_unknown");
        }
        // Fabric may claim the run before the HTTP response arrives. Update only this metadata;
        // authorization uses the release revision of the claim and subsequent approval state.
        await store.SetFabricJobAsync(releaseId, dispatch, jobId, ct);
        return Results.Accepted(StatusPath(batchId, releaseId), new { releaseId, fabricJobId = jobId });
    }

    static bool CandidateReady(MappingExecutionRelease row) =>
        row.CompletedAt is not null && row.RevokedAt is null &&
        row.ExecutionStatus is "CANDIDATE_READY" or "CANDIDATE_READY_WITH_QUARANTINE";

    // 2026-11-26(목) [골드 적재 시작 기록을 DB에 남기는 방식이 정해지지 않아서] 기록 없이 Fabric 작업 ID만 돌려주는 골드 적재 시작 추가
    static async Task<IResult> StartGoldLoadAsync(Guid batchId, Guid releaseId, MapsDbContext db, IConfiguration settings,
        ExecutionReleaseStore store, IGoldMappingRunResolver resolver, IHttpClientFactory http, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        if (FabricMappingJobs.Create(http, settings) is not { GoldConfigured: true } jobs)
            return Unavailable("gold_load_configuration_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        // Return the authoritative terminal result even after its batch lock has been released.
        if (row.RevokedAt is null && GoldCompletedSuccessfully(row)) return GoldView(row);
        if (!CandidateReady(row) || !Active(row)) return Conflict("gold_load_mapping_not_ready");
        var input = await store.CurrentAsync(row, ct);
        if (input is null) return Conflict(Rejected);
        if (row.GoldDispatchId is not null && (row.GoldStatus != "FAILED" || row.GoldCompletedAt is null))
            return row.GoldFabricJobId is not null ? GoldView(row) : Conflict("gold_load_dispatch_outcome_unknown");
        // 2026-11-27(금) [연결됐는데 왜 안 되는지 화면에서 알 수 없다는 제보]로 매핑 실행 ID를 못 찾은 이유별로 응답 코드를 나눔
        // A callback from the claimed notebook pins the exact candidate. The catalog lookup is for earlier releases.
        var lookup = row.GoldMappingRunId is { } pinnedRun
            ? new GoldMappingRunLookup(GoldMappingRunOutcome.Found, pinnedRun.ToString("D"))
            : await resolver.ResolveAsync(row, ct);
        if (lookup is not { Outcome: GoldMappingRunOutcome.Found, Id: { Length: > 0 } mappingRunId })
            return lookup.Outcome switch
            {
                GoldMappingRunOutcome.NotFound => Unavailable("gold_load_mapping_run_not_found"),
                GoldMappingRunOutcome.ReadFailed => Results.Json(new { code = "gold_load_mapping_run_read_failed", detail = lookup.Detail }, statusCode: 503),
                _ => Unavailable("gold_load_mapping_run_unconfirmed"),
            };
        if (!Guid.TryParseExact(mappingRunId, "D", out var runId) || runId == Guid.Empty ||
            (row.GoldMappingRunId is not null && row.GoldMappingRunId != runId))
            return Conflict("gold_load_mapping_run_unconfirmed");
        var dispatchId = Guid.NewGuid();
        row.GoldMappingRunId = runId;
        row.GoldDispatchId = dispatchId;
        row.GoldClaimId = null;
        row.GoldFabricJobId = null;
        row.GoldStatus = "DISPATCH_RESERVED";
        row.GoldCode = null;
        row.GoldCompletedAt = null;
        if (!await store.SaveAsync(row, ct)) return Busy();

        try
        {
            var jobId = await jobs.StartGoldLoadAsync(input.Request(releaseId), mappingRunId, ct);
            await store.SetGoldJobAsync(releaseId, dispatchId, jobId, ct);
            return Results.Accepted($"{StatusPath(batchId, releaseId)}/gold-load/{jobId}",
                new { releaseId, fabricJobId = jobId, status = row.GoldStatus });
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return Unavailable("gold_load_dispatch_outcome_unknown");
        }
    }

    static async Task<IResult> GoldLoadStatusAsync(Guid batchId, Guid releaseId, MapsDbContext db, Guid jobId, IConfiguration settings,
        ExecutionReleaseStore store, IHttpClientFactory http, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        if (FabricMappingJobs.Create(http, settings) is not { GoldConfigured: true } jobs)
            return Unavailable("gold_load_configuration_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        if (jobId.ToString("D") != row.GoldFabricJobId) return Results.NotFound();
        try
        {
            return GoldView(row, await jobs.ReadGoldStatusAsync(jobId, ct) ?? "Unavailable");
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return GoldView(row, "Unavailable");
        }
    }

    static async Task<MappingExecutionRelease?> ServiceRow(Guid batchId, Guid releaseId, MapsDbContext db, IConfiguration settings,
        ExecutionReleaseStore store, CancellationToken ct)
    {
        if (!Ready(settings, store)) return null;
        var row = await store.FindAsync(batchId, releaseId, ct);
        return row is not null && await AllowsCustomerAsync(db, batchId, row.CustomerId, ct) ? row : null;
    }

    static async Task<IResult> PreparationAsync(Guid batchId, Guid releaseId, MapsDbContext db, IConfiguration settings,
        ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        if (row.RevokedAt is not null || row.ApprovedAt is not null || ExecutionInputVerified(row) ||
            row.PreparationCode is PreparationFailed or PreparationCancelled)
            return Conflict("mapping_preparation_closed");
        var input = await store.CurrentAsync(row, ct);
        return input is null ? Conflict(Rejected) : Results.Ok(new { releaseId, input.Delivery, input.Silver, request = input.Request(releaseId) });
    }

    public sealed record PreparationResult(string? PackageText, string? PackageSha256, string[]? Blockers,
        Guid? DispatchId = null, Guid? ClaimId = null);

    static async Task<IResult> SavePreparationAsync(Guid batchId, Guid releaseId, MapsDbContext db, PreparationResult result,
        IConfiguration settings, ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        if (row.RevokedAt is not null) return Conflict("mapping_execution_revoked");
        var claimBound = result.DispatchId is not null || result.ClaimId is not null;
        if (claimBound && !CanPrepareClaim(row, result.DispatchId, result.ClaimId))
            return Conflict("mapping_preparation_claim_denied");
        if (PackageVerified(row))
            return result.PackageSha256 == row.PackageSha256 ? Results.NoContent() : Conflict("mapping_preparation_closed");
        if (claimBound ? !DeferredPreparation(row) :
            (row.ApprovedAt is not null || DeferredPreparation(row) ||
             row.PreparationCode is PreparationFailed or PreparationCancelled))
            return Conflict("mapping_preparation_closed");
        var input = await store.CurrentAsync(row, ct);
        if (input is null) return Conflict(Rejected);
        if (result.Blockers is { Length: > 0 and <= 16 } blockers && result.PackageText is null &&
            result.PackageSha256 is null && blockers.All(x => x is not null && CodePattern.IsMatch(x)) &&
            blockers.Sum(x => x.Length + 1) <= 512)
        {
            row.PreparationCode = claimBound ? ClaimedPreparationFailedCode : string.Join(",", blockers);
            if (claimBound) row.ExecutionCode = blockers[0];
        }
        else if (result.Blockers is null && ExecutionPackageStore.Create(settings) is { } packages)
        {
            string? uri;
            try
            {
                uri = await packages.WriteAsync(releaseId, input, result.PackageText, result.PackageSha256, ct);
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or ArgumentException or KeyNotFoundException)
            {
                return Conflict("mapping_execution_package_invalid");
            }
            catch (Exception ex) when (ex is Azure.RequestFailedException or Azure.Identity.AuthenticationFailedException or TargetStoreException or ResultStoreException)
            {
                return Unavailable("mapping_execution_package_store_failed");
            }
            if (uri is null) return Conflict("mapping_execution_package_unverified");
            if (await store.CurrentAsync(row, ct) is null) return Conflict(Rejected);
            row.PackageUri = uri;
            row.PackageSha256 = result.PackageSha256;
            row.PreparedAt = DateTime.UtcNow;
            row.PreparationCode = VerifiedPreparation;
        }
        else return Conflict("mapping_execution_package_invalid");
        return await store.SaveAsync(row, ct) ? Results.NoContent() : Busy();
    }

    public sealed record RunClaim(Guid ClaimId, Dictionary<string, string>? Request);
    public sealed record AuthorizationQuery(Guid DispatchId, Guid ClaimId, Dictionary<string, string>? Request);
    public sealed record RunCompletion(Guid DispatchId, Guid ClaimId, string? Status, string? Code,
        long? JoinBaseRows = null, long? JoinOutputRows = null, Guid? MappingRunId = null);

    static async Task<IResult> ClaimAsync(Guid batchId, Guid releaseId, MapsDbContext db, RunClaim claim, IConfiguration settings,
        ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        // The pipeline carries the existing ExecutionRequest only. Resolve the dispatch from the
        // authenticated, active SQL reservation; a caller cannot select a different dispatch.
        if (!ActiveReservation(row) || row.DispatchId is not { } dispatchId || dispatchId == Guid.Empty ||
            row.ExecutionStatus != "DISPATCH_RESERVED" || row.CompletedAt is not null ||
            claim.ClaimId == Guid.Empty || row.ClaimId is not null) return Conflict("mapping_execution_claim_denied");
        var input = await store.CurrentAsync(row, ct);
        if (input is null || !MatchesRequest(input.Request(releaseId), claim.Request)) return Conflict(Rejected);
        row.ClaimId = claim.ClaimId;
        row.ClaimedAt = DateTime.UtcNow;
        row.ExecutionStatus = "RUNNING";
        return await store.SaveAsync(row, ct)
            ? Results.Ok(new
            {
                dispatchId, request = input.Request(releaseId), input.Silver, row.CustomerId, input.Delivery.TypeProfileSha256,
                preparation = DeferredPreparation(row) ? new { releaseId, input.Delivery, input.Silver, request = input.Request(releaseId) } : null,
            }) : Busy();
    }

    public static bool MatchesRequest(Dictionary<string, string> expected, Dictionary<string, string>? actual) =>
        actual is not null && expected.Count == actual.Count &&
        expected.All(item => actual.TryGetValue(item.Key, out var value) && value == item.Value);

    static async Task<IResult> AuthorizationAsync(Guid batchId, Guid releaseId, MapsDbContext db, AuthorizationQuery query,
        IConfiguration settings, ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        if (!Active(row) || query.DispatchId == Guid.Empty || row.DispatchId != query.DispatchId ||
            query.ClaimId == Guid.Empty || row.ClaimId != query.ClaimId || row.CompletedAt is not null)
            return Conflict("mapping_execution_not_authorized");
        var input = await store.CurrentAsync(row, ct);
        if (input is null || !MatchesRequest(input.Request(releaseId), query.Request)) return Conflict(Rejected);
        return AuthorizationView(row, input.Delivery, query.ClaimId);
    }

    static IResult AuthorizationView(MappingExecutionRelease row, MappingDeliveryReference delivery, Guid claimId) =>
        Results.Ok(new
        {
            authorization_ref = claimId.ToString("D"),
            mapping_release_id = row.Id.ToString("D"),
            mapping_revision = delivery.MappingRevision,
            target_model_id = delivery.TargetDecisionId.ToString("D"),
            target_model_revision = delivery.TargetFingerprint,
            mapping_status = "APPROVED",
            target_model_status = "APPROVED",
            release_status = "ACTIVE",
            execution_permitted = true,
            scope_file_id = delivery.FileId,
            scope_batch_id = row.BatchId.ToString("D"),
            source_schema_id = delivery.SourceSchemaId,
            source_schema_sha256 = delivery.SourceSchemaSha256,
            required_target_set_applicable = true,
            required_target_set_confirmed = true,
            package_uri = row.PackageUri,
            package_sha256 = row.PackageSha256,
        });

    static async Task<IResult> CompleteAsync(Guid batchId, Guid releaseId, MapsDbContext db, RunCompletion result,
        IConfiguration settings, ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        if (result.DispatchId == Guid.Empty || row.DispatchId != result.DispatchId ||
            result.ClaimId == Guid.Empty || row.ClaimId != result.ClaimId ||
            result.Status is not ("SUCCEEDED" or "COMPLETED_WITH_QUARANTINE"
                or "CANDIDATE_READY" or "CANDIDATE_READY_WITH_QUARANTINE" or "FAILED") ||
            (result.Code is not null && !CodePattern.IsMatch(result.Code)))
            return Conflict("mapping_execution_completion_invalid");
        var candidate = result.Status is "CANDIDATE_READY" or "CANDIDATE_READY_WITH_QUARANTINE";
        if (result.MappingRunId == Guid.Empty || (result.Status == "FAILED" && result.MappingRunId is not null))
            return Conflict("mapping_execution_completion_invalid");
        if (row.CompletedAt is not null)
            return row.ExecutionStatus == result.Status &&
                (row.ExecutionCode == result.Code || (row.PreparationCode == ClaimedPreparationFailedCode && result.Status == "FAILED")) &&
                row.JoinBaseRows == result.JoinBaseRows && row.JoinOutputRows == result.JoinOutputRows &&
                (!candidate || row.GoldMappingRunId == result.MappingRunId) ? Results.NoContent() : Busy();
        if (result.Status != "FAILED" && !PackageVerified(row))
            return Conflict("mapping_execution_completion_invalid");
        var input = MappingExecutionEvidence.Deserialize(row.InputJson);
        var joinResult = candidate && input.Delivery.MultiSource is not null;
        if (joinResult
            ? result.MappingRunId is null || result.JoinBaseRows != input.Silver.LoadedRowCount || result.JoinOutputRows is null or < 0 ||
              result.JoinOutputRows > result.JoinBaseRows
            : result.JoinBaseRows is not null || result.JoinOutputRows is not null)
            return Conflict("mapping_execution_completion_invalid");
        row.ExecutionStatus = result.Status;
        // Retain the specific preparation blocker when the notebook reports the general gate failure.
        if (row.PreparationCode != ClaimedPreparationFailedCode || result.Status != "FAILED")
            row.ExecutionCode = result.Code;
        row.JoinBaseRows = result.JoinBaseRows;
        row.JoinOutputRows = result.JoinOutputRows;
        if (candidate) row.GoldMappingRunId = result.MappingRunId;
        row.CompletedAt = DateTime.UtcNow;
        if (row.RevokedAt is not null && row.ActiveBatchId == row.BatchId &&
            (FailedBeforePackage(row) || LegacyGoldCompletedSuccessfully(row)))
            row.ActiveBatchId = null;
        return await store.SaveAsync(row, ct) ? Results.NoContent() : Busy();
    }
}
