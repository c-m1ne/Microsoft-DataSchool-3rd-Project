// 2026-11-23(Mon) [AI Target design must use the schema metadata the Fabric pipeline already publishes to LH_MAPS_META] added a read-only Schema Registry and Type Inference reader
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

public record SchemaMappingRow(string FileId, string SchemaId, string SchemaHash);
public record SchemaDefinitionRow(string SchemaId, string SchemaHash, int ColumnCount, int Position, string Name, string SourceDataType, bool Nullable);
public record TypeInferenceRow(string BatchId, string FileId, string SchemaId, int Position, string Name, string SourceDataType,
    string InferredDataType, string InferenceStatus);
public record SchemaRegistryRecords(IReadOnlyList<SchemaMappingRow> Mappings, IReadOnlyList<SchemaDefinitionRow> Definitions,
    IReadOnlyList<TypeInferenceRow> Inferences);

public interface ISourceSchemaReader
{
    /// <summary>Reads Schema Registry and Type Inference rows for one (batch_id, file_id). Null when META SQL is not configured.</summary>
    Task<SchemaRegistryRecords?> GetRegistryAsync(Guid batchId, string fileId, CancellationToken ct);
}

public class NotConfiguredSourceSchemaReader : ISourceSchemaReader
{
    public Task<SchemaRegistryRecords?> GetRegistryAsync(Guid batchId, string fileId, CancellationToken ct) => Task.FromResult<SchemaRegistryRecords?>(null);
}

public class FabricSourceSchemaReader(string metaConnectionString) : ISourceSchemaReader
{
    // Row caps keep a corrupted registry from producing an unbounded response; callers reject anything at the cap.
    public const int MaxRows = 1025;

    const string MappingSql = """
        SELECT TOP (@n) file_id, schema_id, schema_hash FROM schema_registry.file_schema_mapping WHERE file_id = @f
        """;
    const string DefinitionSql = """
        SELECT TOP (@n) d.schema_id, d.schema_hash, d.column_count, d.column_position, d.column_name, d.source_data_type, d.nullable
        FROM schema_registry.schema_definition d
        WHERE d.schema_id IN (SELECT m.schema_id FROM schema_registry.file_schema_mapping m WHERE m.file_id = @f)
        ORDER BY d.schema_id, d.column_position
        """;
    const string InferenceSql = """
        SELECT TOP (@n) batch_id, file_id, schema_id, column_position, column_name, source_data_type, inferred_data_type, inference_status
        FROM schema_registry.file_type_inference WHERE batch_id = @b AND file_id = @f ORDER BY column_position
        """;

    public async Task<SchemaRegistryRecords?> GetRegistryAsync(Guid batchId, string fileId, CancellationToken ct)
    {
        await using var conn = new SqlConnection(metaConnectionString);
        await conn.OpenAsync(ct);
        var mappings = await Read(conn, MappingSql, null, fileId, r => new SchemaMappingRow(r.GetString(0), r.GetString(1), r.GetString(2)), ct);
        var definitions = await Read(conn, DefinitionSql, null, fileId, r => new SchemaDefinitionRow(r.GetString(0), r.GetString(1),
            Convert.ToInt32(r.GetValue(2)), Convert.ToInt32(r.GetValue(3)), r.GetString(4), r.GetString(5), r.GetBoolean(6)), ct);
        var inferences = await Read(conn, InferenceSql, batchId.ToString("D"), fileId, r => new TypeInferenceRow(r.GetString(0), r.GetString(1),
            r.GetString(2), Convert.ToInt32(r.GetValue(3)), r.GetString(4), r.GetString(5), r.GetString(6), r.GetString(7)), ct);
        return new SchemaRegistryRecords(mappings, definitions, inferences);
    }

    static async Task<List<T>> Read<T>(SqlConnection conn, string sql, string? batchId, string fileId, Func<SqlDataReader, T> map, CancellationToken ct)
    {
        await using var cmd = new SqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@n", MaxRows);
        cmd.Parameters.AddWithValue("@f", fileId);
        if (batchId is not null) cmd.Parameters.AddWithValue("@b", batchId);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        var list = new List<T>();
        while (await r.ReadAsync(ct)) list.Add(map(r));
        return list;
    }
}
