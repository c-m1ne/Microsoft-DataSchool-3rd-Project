using Azure.Identity;
using Azure.Storage.Blobs;
using Azure.Storage.Files.DataLake;

namespace Maps.Api.Integrations;

/// <summary>Removes application-configured SDK network deadlines while preserving caller cancellation.</summary>
internal static class OperationTimeouts
{
    public static DefaultAzureCredentialOptions CreateCredentialOptions() => new()
    {
        Retry = { NetworkTimeout = System.Threading.Timeout.InfiniteTimeSpan }
    };

    public static DefaultAzureCredential CreateCredential() => new(CreateCredentialOptions());

    public static ManagedIdentityCredentialOptions CreateManagedCredentialOptions() => new(ManagedIdentityId.SystemAssigned)
    {
        Retry = { NetworkTimeout = System.Threading.Timeout.InfiniteTimeSpan }
    };

    public static ManagedIdentityCredential CreateManagedCredential() => new(CreateManagedCredentialOptions());

    public static BlobClientOptions CreateBlobOptions() => new()
    {
        Retry = { NetworkTimeout = System.Threading.Timeout.InfiniteTimeSpan }
    };

    public static DataLakeClientOptions CreateDataLakeOptions() => new()
    {
        Retry = { NetworkTimeout = System.Threading.Timeout.InfiniteTimeSpan }
    };
}
