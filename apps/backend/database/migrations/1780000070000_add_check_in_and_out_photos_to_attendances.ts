import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'attendances'

  async up() {
    const exists = await this.schema.hasTable(this.tableName)
    if (!exists) {
      return
    }

    const hasCheckInPhoto = await this.schema.hasColumn(this.tableName, 'check_in_photo')
    const hasCheckOutPhoto = await this.schema.hasColumn(this.tableName, 'check_out_photo')

    if (!hasCheckInPhoto || !hasCheckOutPhoto) {
      this.schema.alterTable(this.tableName, (table) => {
        if (!hasCheckInPhoto) {
          table.string('check_in_photo', 500).nullable()
        }
        if (!hasCheckOutPhoto) {
          table.string('check_out_photo', 500).nullable()
        }
      })
    }

    // Run backfill after queued alterTable DDL completes
    this.defer(async (db) => {
      await db.rawQuery(
        `UPDATE ${this.tableName} SET check_in_photo = selfie_url WHERE selfie_url IS NOT NULL AND check_in_photo IS NULL AND check_out IS NULL`
      )
      await db.rawQuery(
        `UPDATE ${this.tableName} SET check_out_photo = selfie_url WHERE selfie_url IS NOT NULL AND check_out_photo IS NULL AND check_out IS NOT NULL`
      )
    })
  }

  async down() {
    const exists = await this.schema.hasTable(this.tableName)
    if (!exists) {
      return
    }

    const hasCheckInPhoto = await this.schema.hasColumn(this.tableName, 'check_in_photo')
    const hasCheckOutPhoto = await this.schema.hasColumn(this.tableName, 'check_out_photo')

    if (hasCheckInPhoto || hasCheckOutPhoto) {
      this.schema.alterTable(this.tableName, (table) => {
        if (hasCheckInPhoto) {
          table.dropColumn('check_in_photo')
        }
        if (hasCheckOutPhoto) {
          table.dropColumn('check_out_photo')
        }
      })
    }
  }
}
