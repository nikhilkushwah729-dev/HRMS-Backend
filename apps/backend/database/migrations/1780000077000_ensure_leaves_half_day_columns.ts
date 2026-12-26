import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'leaves'

  async up() {
    const exists = await this.db.schema.hasTable(this.tableName)
    if (!exists) return

    const hasDurationType = await this.db.schema.hasColumn(this.tableName, 'duration_type')
    const hasHalfDaySession = await this.db.schema.hasColumn(this.tableName, 'half_day_session')
    const hasRejectionNote = await this.db.schema.hasColumn(this.tableName, 'rejection_note')
    const hasCancelledBy = await this.db.schema.hasColumn(this.tableName, 'cancelled_by')
    const hasCancelledAt = await this.db.schema.hasColumn(this.tableName, 'cancelled_at')

    if (!hasDurationType || !hasHalfDaySession || !hasRejectionNote || !hasCancelledBy || !hasCancelledAt) {
      await this.db.schema.alterTable(this.tableName, (table) => {
        if (!hasDurationType) {
          table.string('duration_type', 20).notNullable().defaultTo('full_day')
        }
        if (!hasHalfDaySession) {
          table.string('half_day_session', 20).nullable()
        }
        if (!hasRejectionNote) {
          table.text('rejection_note').nullable()
        }
        if (!hasCancelledBy) {
          table.integer('cancelled_by').unsigned().nullable()
        }
        if (!hasCancelledAt) {
          table.timestamp('cancelled_at', { useTz: false }).nullable()
        }
      })
    }
  }

  async down() {
    // Idempotent schema alignment migration — keep columns intact on rollback
  }
}
