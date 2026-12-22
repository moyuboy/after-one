import { fail, ok, type AppError, type Result } from '../application/ports';

type Migration = (document: Record<string, unknown>) => unknown;

/**
 * 版本迁移表：key 为旧版本号，函数负责升级到 key + 1。
 * v1 是首版，暂无迁移；以后改结构时，只在这里追加纯函数迁移并升
 * CURRENT_SCHEMA_VERSION，UI 与领域逻辑无需感知旧格式。
 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

export function migrateToVersion(raw: unknown, targetVersion: number): Result<unknown, AppError> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return fail('VALIDATION', '账本格式不对：最外层应该是一个对象。');
  }

  const document = raw as Record<string, unknown>;
  const version = document.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return fail('VALIDATION', '账本缺少有效的 schemaVersion，无法确认它是不是「一点以后」的账本。');
  }
  if (version > targetVersion) {
    return fail('VERSION', '这份账本来自更新版本的「一点以后」，当前页面还读不懂。请先更新网页。');
  }

  let migrated: unknown = document;
  for (let current = version; current < targetVersion; current += 1) {
    const migration = MIGRATIONS[current];
    if (!migration) {
      return fail('VERSION', `账本版本 v${version} 无法升级到当前版本，缺少 v${current} → v${current + 1} 的迁移。`);
    }
    if (typeof migrated !== 'object' || migrated === null || Array.isArray(migrated)) {
      return fail('VALIDATION', '账本迁移失败：迁移结果不是有效对象。');
    }
    migrated = migration(migrated as Record<string, unknown>);
  }

  return ok(migrated);
}
