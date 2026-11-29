using Maps.Api.Integrations;
using Microsoft.Data.SqlClient;

namespace Maps.Api.Tests;

public class OperationTimeoutTests
{
    [Fact]
    public void FabricSqlConnectionAndCommandHaveNoClientDeadline()
    {
        var settings = new SqlConnectionStringBuilder(
            FabricBronzeReader.BuildConnectionString("example.invalid", "Synthetic"));
        Assert.Equal(0, settings.ConnectTimeout);
        Assert.Equal(0, settings.CommandTimeout);
        using var connection = new SqlConnection(settings.ConnectionString);
        using var command = new SqlCommand("SELECT 1", connection);
        Assert.Equal(0, command.CommandTimeout);
    }

    [Fact]
    public void AzureSdkOptionsHaveNoNetworkDeadline()
    {
        var expected = System.Threading.Timeout.InfiniteTimeSpan;
        Assert.Equal(expected, OperationTimeouts.CreateCredentialOptions().Retry.NetworkTimeout);
        Assert.Equal(expected, OperationTimeouts.CreateManagedCredentialOptions().Retry.NetworkTimeout);
        Assert.Equal(expected, OperationTimeouts.CreateBlobOptions().Retry.NetworkTimeout);
        Assert.Equal(expected, OperationTimeouts.CreateDataLakeOptions().Retry.NetworkTimeout);
    }
}
