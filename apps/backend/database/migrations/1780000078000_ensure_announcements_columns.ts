import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'announcements'

  async up() {
    const exists = await this.db.schema.hasTable(this.tableName)
    if (!exists) return

    const hasTarget = await this.db.schema.hasColumn(this.tableName, 'target')
    const hasTargetId = await this.db.schema.hasColumn(this.tableName, 'target_id')
    const hasPublishedAt = await this.db.schema.hasColumn(this.tableName, 'published_at')
    const hasExpiresAt = await this.db.schema.hasColumn(this.tableName, 'expires_at')
    const hasCreatedBy = await this.db.schema.hasColumn(this.tableName, 'created_by')
    const hasDeletedAt = await this.db.schema.hasColumn(this.tableName, 'deleted_at')
    const hasCreatedAt = await this.db.schema.hasColumn(this.tableName, 'created_at')
    const hasUpdatedAt = await this.db.schema.hasColumn(this.tableName, 'updated_at')

    if (
      !hasTarget ||
      !hasTargetId ||
      !hasPublishedAt ||
      !hasExpiresAt ||
      !hasCreatedBy ||
      !hasDeletedAt ||
      !hasCreatedAt ||
      !hasUpdatedAt
    ) {
      await this.db.schema.alterTable(this.tableName, (table) => {
        if (!hasTarget) {
          table.string('target', 32).notNullable().defaultTo('all')
        }
        if (!hasTargetId) {
          table.integer('target_id').unsigned().nullable()
        }
        if (!hasPublishedAt) {
          table.dateTime('published_at').nullable()
        }
        if (!hasExpiresAt) {
          table.dateTime('expires_at').nullable()
        }
        if (!hasCreatedBy) {
          table.integer('created_by').unsigned().nullable()
        }
        if (!hasDeletedAt) {
          table.timestamp('deleted_at', { useTz: false }).nullable()
        }
        if (!hasCreatedAt) {
          table.timestamp('created_at', { useTz: false }).nullable()
        }
        if (!hasUpdatedAt) {
          table.timestamp('updated_at', { useTz: false }).nullable()
        }
      })
    }
  }

  async down() {
    // Idempotent schema alignment migration — keep columns intact on rollback
  }
}
