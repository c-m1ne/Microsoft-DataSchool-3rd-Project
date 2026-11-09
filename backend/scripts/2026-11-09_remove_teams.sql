-- 2026-11-09(월) [팀 개념 제거]로 개발 DB의 팀 테이블을 없애고 배치 컬럼을 회원사 기준으로 바꾸는 스크립트 추가 (배치 데이터는 비워짐)
BEGIN TRANSACTION;
GO

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261109081008_RemoveTeams'
)
BEGIN
    DELETE FROM Decisions; DELETE FROM BatchFiles; DELETE FROM Batches;
END;
GO

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261109081008_RemoveTeams'
)
BEGIN
    DROP TABLE [CompanyTeams];
END;
GO

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261109081008_RemoveTeams'
)
BEGIN
    EXEC sp_rename N'[Batches].[CompanyTeamId]', N'CompanyId', N'COLUMN';
END;
GO

IF NOT EXISTS (
    SELECT * FROM [__EFMigrationsHistory]
    WHERE [MigrationId] = N'20261109081008_RemoveTeams'
)
BEGIN
    INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261109081008_RemoveTeams', N'8.0.11');
END;
GO

COMMIT;
GO

