// 2026-11-23(Mon) [AI Target design needs the Fabric pipeline's Source schema metadata as a second input next to direct CSV] added read-only source listing, schema detail and analysis endpoints backed by LH_MAPS_META
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

internal record BronzeSourceAnalysisRequest(Guid BatchId, string? FileId, string? ExpectedRevision, string? BusinessContext,
    DirectCsvNative.Draft? Draft, bool DesignOnly = false);

public static class BronzeSourceEndpoints
{
    internal const int MaxSources = 32;
    internal const int MaxColumns = 64;

    public static IServiceCollection AddBronzeSourceSchema(this IServiceCollection services, IConfiguration cfg)
    {
        // Same META settings as MetaReader (profiling and DQ results).
        var metaEndpoint = cfg["Fabric:MetaSqlEndpoint"] ?? cfg["Fabric:SqlEndpoint"];
        var metaDb = cfg["Fabric:MetaDatabase"];
        if (string.IsNullOrWhiteSpace(metaEndpoint) || string.IsNullOrWhiteSpace(metaDb))
            services.AddSingleton<ISourceSchemaReader, NotConfiguredSourceSchemaReader>();
        else
            services.AddSingleton<ISourceSchemaReader>(_ => new FabricSourceSchemaReader(FabricBronzeReader.BuildConnectionString(metaEndpoint, metaDb)));
        return services;
    }

    public static void MapBronzeSource(this WebApplication app)
    {
        // Same switch as direct CSV: analysis results share its preview cache and assistant routes.
        var settings = app.Configuration.GetSection("DirectSourceCsv");
        var entra = !string.IsNullOrWhiteSpace(app.Configuration["Entra:TenantId"]) &&
            !string.IsNullOrWhiteSpace(app.Configuration["Entra:ClientId"]);
        var localValidation = app.Environment.IsDevelopment() &&
            string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID")) &&
            settings.GetValue<bool>("AllowDevelopmentAuth");
        if (!settings.GetValue<bool>("Enabled") || (!entra && !localValidation)) return;

        var routes = app.MapGroup("/api/ai-validation/bronze-sources").RequireAuthorization(Policies.AdminOnly);
        routes.MapGet("", ListAsync);
        routes.MapGet("{fileId}", DetailAsync);
        routes.MapPost("analysis", AnalyzeAsync);
    }

    static async Task<IResult> ListAsync(Guid batchId, MapsDbContext db, ISourceSchemaReader reader,
        HttpResponse response, ILogger<BronzeSourceSnapshot> log, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var (batch, error) = await ResolveAsync(batchId, db, reader, ct);
        if (error is not null) return error;
        var files = await db.BatchFiles.AsNoTracking().Where(f => f.BatchId == batchId)
            .OrderBy(f => f.Name).ThenBy(f => f.Id).Take(MaxSources + 1).ToListAsync(ct);
        var sources = new List<object>();
        foreach (var file in files.Take(MaxSources))
        {
            var fileId = file.Id.ToString("D");
            string state;
            string? reason = null;
            SourceSchemaView? view = null;
            try
            {
                var registry = await reader.GetRegistryAsync(batchId, fileId, ct);
                (view, reason) = registry is null ? (null, "metadata_not_configured") : SourceSchemaEvaluator.Evaluate(batchId, fileId, registry);
                state = view?.State ?? (reason == SourceSchemaEvaluator.NoMetadata ? SourceSchemaEvaluator.SchemaPending : "mismatch");
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Source schema metadata lookup failed. batch={BatchId} file={FileId}", batchId, fileId);
                (state, reason) = ("unavailable", "metadata_lookup_failed");
            }
            sources.Add(new
            {
                batchId, fileId, tableName = (string?)null, displayName = file.Name, rowCount = (long?)null,
                columnCount = view?.Columns.Count, state, reason, schemaId = view?.SchemaId, schemaHash = view?.SchemaHash,
                revision = view?.Revision, typeInferenceAvailable = view?.State == SourceSchemaEvaluator.Ready,
            });
        }
        return Results.Ok(new { batchId, runId = batch!.RunId, fabricRunId = batch.FabricRunId, truncated = files.Count > MaxSources, sources });
    }

    static async Task<IResult> DetailAsync(Guid batchId, string fileId, MapsDbContext db,
        ISourceSchemaReader reader, HttpResponse response, ILogger<BronzeSourceSnapshot> log, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var (_, file, view, error) = await SelectAsync(batchId, fileId, db, reader, log, ct);
        return error ?? Results.Ok(Describe(batchId, file!, view!));
    }

    static async Task<IResult> AnalyzeAsync(BronzeSourceAnalysisRequest body, HttpContext context, MapsDbContext db,
        ISourceSchemaReader reader, ILogger<BronzeSourceSnapshot> log, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        var (batch, file, view, error) = await SelectAsync(body.BatchId, body.FileId, db, reader, log, ct);
        if (error is not null) return error;
        if ((body.ExpectedRevision is not null && body.ExpectedRevision != view!.Revision) ||
            (body.Draft is not null && body.Draft.SourceRevision != view!.Revision))
            return Results.Conflict(new { code = "SOURCE_REVISION_CHANGED", revision = view!.Revision });
        if (view!.Columns.Count > MaxColumns) return Results.UnprocessableEntity(new { code = "SOURCE_TOO_WIDE" });

        // The web file record establishes membership. META is the only Fabric data source; row count is not queried.
        var columns = view.Columns.Select(c => new DirectCsvNative.SchemaColumn(c.Name, c.InferredType ?? "unknown", c.Status, c.Nullable)).ToList();
        var source = JsonSerializer.SerializeToNode(new
        {
            kind = "fabric_bronze", batchId = body.BatchId, fileId = file!.Id.ToString("D"), tableName = (string?)null, displayName = file.Name,
            fabricRunId = batch!.FabricRunId, view.State, view.SchemaId, view.SchemaHash, revisionKind = "schema_hash",
        }, JsonOptions);
        return await DirectCsvNative.PublishSchemaAsync(context, columns, null, view.Revision, body.BusinessContext, body.Draft, result =>
        {
            var node = JsonNode.Parse(result.GetRawText())!.AsObject();
            node["source"] = source;
            return JsonSerializer.SerializeToElement(node);
        }, async result =>
        {
            // 2026-11-24(Tue) [ResultVersion and ResultFingerprint for the real recommendation] register the final result (including the decorated source) after the analysis; failure never changes the analysis response
            if (body.DesignOnly) return RegistrationOutcome.Skipped("design_only").Fields();
            var response = result;
            var targetDraft = response.TryGetProperty("targetDraft", out var draft) ? draft : default;
            var outcome = await MappingResultRegistrar.RegisterAsync(context.RequestServices, new WebResultInput(MappingResultRegistrar.RuleKind, body.BatchId,
                null, file.Id.ToString("D"), view, targetDraft, PublicEdition(response), response, null, context.User.Identity?.Name ?? ""), ct);
            return outcome.Fields();
        }, ct, (body.BatchId, file.Id.ToString("D")));
    }

    internal static string? PublicEdition(JsonElement result) =>
        result.TryGetProperty("references", out var references) && references.TryGetProperty("public", out var edition) && edition.ValueKind == JsonValueKind.String
            ? edition.GetString() : null;

    /// <summary>The Source schema view as the server sees it now, or null when it is not ready or cannot be read.</summary>
    internal static async Task<SourceSchemaView?> CurrentViewAsync(Guid batchId, string fileId, ISourceSchemaReader reader, CancellationToken ct)
    {
        try
        {
            var registry = await reader.GetRegistryAsync(batchId, fileId, ct);
            return registry is null ? null : SourceSchemaEvaluator.Evaluate(batchId, fileId, registry).View;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return null;
        }
    }

    static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    static object Describe(Guid batchId, Domain.BatchFile file, SourceSchemaView view) => new
    {
        batchId, fileId = file.Id.ToString("D"), tableName = (string?)null, displayName = file.Name, rowCount = (long?)null,
        state = view.State, schemaId = view.SchemaId, schemaHash = view.SchemaHash, revision = view.Revision, revisionKind = "schema_hash",
        typeInferenceAvailable = view.State == SourceSchemaEvaluator.Ready,
        columns = view.Columns.Select(c => new { position = c.Position, name = c.Name, sourceDataType = c.SourceDataType,
            inferredType = c.InferredType, status = c.Status, nullable = c.Nullable }),
    };

    static async Task<(Domain.Batch?, IResult?)> ResolveAsync(Guid batchId, MapsDbContext db,
        ISourceSchemaReader reader, CancellationToken ct)
    {
        if (reader is NotConfiguredSourceSchemaReader)
            return (null, Results.Json(new { code = "FABRIC_NOT_CONFIGURED" }, statusCode: StatusCodes.Status503ServiceUnavailable));
        var batch = await db.Batches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == batchId, ct);
        if (batch is null || batch.RejectedAt is not null)
            return (null, Results.NotFound(new { code = "BATCH_NOT_FOUND" }));
        return (batch, null);
    }

    static async Task<(Domain.Batch?, Domain.BatchFile?, SourceSchemaView?, IResult?)> SelectAsync(Guid batchId, string? fileId, MapsDbContext db,
        ISourceSchemaReader reader, ILogger log, CancellationToken ct)
    {
        // Only the canonical lowercase hyphenated form is accepted, so the value is never rewritten to find a match.
        if (fileId is null || !Guid.TryParseExact(fileId, "D", out var parsed) || parsed.ToString("D") != fileId)
            return (null, null, null, Results.BadRequest(new { code = "INVALID_FILE_ID" }));
        var (batch, error) = await ResolveAsync(batchId, db, reader, ct);
        if (error is not null) return (batch, null, null, error);
        var file = await db.BatchFiles.AsNoTracking().SingleOrDefaultAsync(f => f.BatchId == batchId && f.Id == parsed, ct);
        if (file is null) return (batch, null, null, Results.NotFound(new { code = "SOURCE_FILE_NOT_IN_BATCH" }));
        try
        {
            var registry = await reader.GetRegistryAsync(batchId, fileId, ct);
            var (view, issue) = registry is null ? (null, "metadata_not_configured") : SourceSchemaEvaluator.Evaluate(batchId, fileId, registry);
            if (view is not null) return (batch, file, view, null);
            // No schema metadata for this exact (batch_id, file_id) is "not ready"; another file's schema is never substituted.
            return (batch, file, null, issue == SourceSchemaEvaluator.NoMetadata
                ? Results.Conflict(new { code = "SCHEMA_NOT_READY", reason = issue, retry = true })
                : Results.Conflict(new { code = "SCHEMA_REVISION_MISMATCH", reason = issue }));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogError(ex, "Source schema metadata lookup failed. batch={BatchId} file={FileId}", batchId, fileId);
            return (batch, file, null, Results.Json(new { code = "METADATA_LOOKUP_FAILED" }, statusCode: StatusCodes.Status502BadGateway));
        }
    }
}

/// <summary>Log category for Bronze source endpoints.</summary>
public sealed class BronzeSourceSnapshot;

public record SourceColumnView(int Position, string Name, string SourceDataType, string? InferredType, string Status, bool Nullable);
public record SourceSchemaView(string State, string SchemaId, string SchemaHash, string Revision, IReadOnlyList<SourceColumnView> Columns, string? TypeProfileSha256 = null);

/// <summary>Validates Schema Registry and Type Inference rows of one (batch_id, file_id) and builds the AI input from them.</summary>
public static class SourceSchemaEvaluator
{
    public const string Ready = "ready";
    public const string TypePending = "type_pending";
    public const string SchemaPending = "schema_pending";
    public const string NoMetadata = "schema_metadata_missing";

    public static (SourceSchemaView? View, string? Issue) Evaluate(Guid batchId, string fileId, SchemaRegistryRecords registry)
    {
        if (registry.Mappings.Count >= FabricSourceSchemaReader.MaxRows || registry.Definitions.Count >= FabricSourceSchemaReader.MaxRows ||
            registry.Inferences.Count >= FabricSourceSchemaReader.MaxRows)
            return (null, "metadata_row_limit");
        var mappings = registry.Mappings.Where(m => m.FileId == fileId).ToList();
        if (mappings.Count != registry.Mappings.Count) return (null, "schema_mapping_file_mismatch");
        if (mappings.Count > 1) return (null, "multiple_schema_mappings");
        if (mappings.Count == 0)
            // An inference row without its schema mapping cannot be tied to a definition, so it is not trusted.
            return registry.Inferences.Count > 0 ? (null, "inference_without_schema_mapping") : (null, NoMetadata);

        var mapping = mappings[0];
        var definition = registry.Definitions.Where(d => d.SchemaId == mapping.SchemaId).OrderBy(d => d.Position).ToList();
        if (registry.Definitions.Count != definition.Count) return (null, "schema_definition_foreign_rows");
        if (definition.Count == 0) return (null, "schema_definition_missing");
        if (definition.Any(d => d.SchemaHash != mapping.SchemaHash || d.ColumnCount != definition.Count) ||
            !definition.Select(d => d.Position).SequenceEqual(Enumerable.Range(1, definition.Count)))
            return (null, "schema_definition_incomplete");
        if (SchemaHash(definition.Select(d => (d.Position, d.Name, d.SourceDataType))) != mapping.SchemaHash)
            return (null, "schema_hash_mismatch");

        if (registry.Inferences.Count == 0)
        {
            var pending = definition.Select(d => new SourceColumnView(d.Position, d.Name, d.SourceDataType.Trim().ToLowerInvariant(), null, TypePending, d.Nullable)).ToList();
            return (new SourceSchemaView(TypePending, mapping.SchemaId, mapping.SchemaHash, mapping.SchemaHash, pending), null);
        }

        var batch = batchId.ToString("D");
        var inferences = registry.Inferences.OrderBy(i => i.Position).ToList();
        if (inferences.Any(i => !string.Equals(i.BatchId, batch, StringComparison.OrdinalIgnoreCase) || i.FileId != fileId || i.SchemaId != mapping.SchemaId) ||
            !inferences.Select(i => i.Position).SequenceEqual(Enumerable.Range(1, definition.Count)))
            return (null, "type_inference_revision_mismatch");
        var result = new List<SourceColumnView>();
        for (var index = 0; index < definition.Count; index++)
        {
            var d = definition[index];
            var i = inferences[index];
            if (i.Name != d.Name || !string.Equals(i.SourceDataType.Trim(), d.SourceDataType.Trim(), StringComparison.OrdinalIgnoreCase))
                return (null, "type_inference_revision_mismatch");
            var type = MapType(i.InferredDataType);
            var status = i.InferenceStatus switch
            {
                "SUCCESS" when type is not null => "inferred",
                "NO_DATA" => "empty",
                _ => "unresolved",
            };
            result.Add(new SourceColumnView(d.Position, d.Name, d.SourceDataType.Trim().ToLowerInvariant(), status == "inferred" ? type : null, status, d.Nullable));
        }
        return (new SourceSchemaView(Ready, mapping.SchemaId, mapping.SchemaHash, mapping.SchemaHash, result, TypeProfileHash(inferences)), null);
    }

    static string? MapType(string fabricType) => fabricType switch
    {
        "BOOLEAN" => "boolean",
        "INTEGER" => "integer",
        "DECIMAL" => "decimal",
        "DATE" => "date",
        "TIMESTAMP" => "datetime",
        "STRING" => "string",
        _ => null,
    };

    /// <summary>
    /// Same digest as the Fabric schema hasher: SHA-256 of json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    /// over [{column_position, column_name, source_data_type (trimmed, lowercase)}] ordered by position.
    /// </summary>
    public static string SchemaHash(IEnumerable<(int Position, string Name, string SourceDataType)> columns)
    {
        var json = new StringBuilder("[");
        var first = true;
        foreach (var (position, name, type) in columns.OrderBy(c => c.Position))
        {
            if (!first) json.Append(',');
            first = false;
            json.Append("{\"column_name\":");
            PythonString(json, name);
            json.Append(",\"column_position\":").Append(position.ToString(System.Globalization.CultureInfo.InvariantCulture));
            json.Append(",\"source_data_type\":");
            PythonString(json, type.Trim().ToLowerInvariant());
            json.Append('}');
        }
        json.Append(']');
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(json.ToString())));
    }

    // Hash the original inference rows, before UI type/status normalization.
    public static string TypeProfileHash(IEnumerable<TypeInferenceRow> rows)
    {
        var json = new StringBuilder("[");
        var first = true;
        foreach (var row in rows.OrderBy(r => r.Position))
        {
            if (!first) json.Append(',');
            first = false;
            json.Append("{\"column_name\":");
            PythonString(json, row.Name);
            json.Append(",\"column_position\":").Append(row.Position.ToString(System.Globalization.CultureInfo.InvariantCulture));
            json.Append(",\"inference_status\":");
            PythonString(json, row.InferenceStatus);
            json.Append(",\"inferred_data_type\":");
            PythonString(json, row.InferredDataType);
            json.Append('}');
        }
        json.Append(']');
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(json.ToString())));
    }

    // Python json escaping with ensure_ascii=False: only quote, backslash and C0 control characters are escaped.
    static void PythonString(StringBuilder json, string value)
    {
        json.Append('"');
        foreach (var ch in value)
        {
            switch (ch)
            {
                case '"': json.Append("\\\""); break;
                case '\\': json.Append("\\\\"); break;
                case '\n': json.Append("\\n"); break;
                case '\r': json.Append("\\r"); break;
                case '\t': json.Append("\\t"); break;
                case '\b': json.Append("\\b"); break;
                case '\f': json.Append("\\f"); break;
                default:
                    if (ch < 0x20) json.Append("\\u").Append(((int)ch).ToString("x4"));
                    else json.Append(ch);
                    break;
            }
        }
        json.Append('"');
    }
}
