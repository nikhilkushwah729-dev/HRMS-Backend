import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'attendance_regularizations'

  async up() {
    const exists = await this.schema.hasTable(this.tableName)
    if (!exists) {
      return
    }

    const hasCheckIn = await this.schema.hasColumn(this.tableName, 'check_in')
    const hasCheckOut = await this.schema.hasColumn(this.tableName, 'check_out')
    const hasAdminNotes = await this.schema.hasColumn(this.tableName, 'admin_notes')
    const hasRejectionReason = await this.schema.hasColumn(this.tableName, 'rejection_reason')
    const hasUpdatedAt = await this.schema.hasColumn(this.tableName, 'updated_at')

    if (!hasCheckIn || !hasCheckOut || !hasAdminNotes || !hasRejectionReason || !hasUpdatedAt) {
      this.schema.alterTable(this.tableName, (table) => {
        if (!hasCheckIn) {
          table.time('check_in').nullable()
        }
        if (!hasCheckOut) {
          table.time('check_out').nullable()
        }
        if (!hasAdminNotes) {
          table.text('admin_notes').nullable()
        }
        if (!hasRejectionReason) {
          table.text('rejection_reason').nullable()
        }
        if (!hasUpdatedAt) {
          table.timestamp('updated_at').nullable()
        }
      })
    }

    if (!this.db.dialect.name.includes('sqlite') && process.env.DB_CONNECTION !== 'sqlite') {
      this.defer(async (db) => {
        const [rows] = (await db.rawQuery(
          `SHOW COLUMNS FROM \`${this.tableName}\` WHERE Field IN ('type', 'status')`
        )) as [Array<{ Field: string; Type: string }>, unknown]

        for (const row of rows || []) {
          const colType = String(row.Type || '').toLowerCase()
          if (row.Field === 'type' && colType.startsWith('enum(')) {
            await db.rawQuery(
              `ALTER TABLE \`${this.tableName}\` MODIFY \`type\` VARCHAR(50) NOT NULL DEFAULT 'missed_punch'`
            )
          } else if (row.Field === 'status' && colType.startsWith('enum(')) {
            await db.rawQuery(
              `ALTER TABLE \`${this.tableName}\` MODIFY \`status\` VARCHAR(30) NOT NULL DEFAULT 'pending'`
            )
          }
        }
      })
    }
  }

  async down() {
    // Intentionally a no-op: this is a forward-only schema alignment migration
    // for legacy databases created without columns from the initial migration.
  }
}
