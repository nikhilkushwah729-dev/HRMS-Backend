import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'attendance_regularizations'

  async up() {
    const exists = await this.schema.hasTable(this.tableName)
    if (!exists) {
      return
    }

    if (!this.db.dialect.name.includes('sqlite') && process.env.DB_CONNECTION !== 'sqlite') {
      await this.db.rawQuery(
        `ALTER TABLE ${this.tableName} MODIFY \`status\` VARCHAR(30) NOT NULL DEFAULT 'pending'`
      )
    }
  }

  async down() {
    const exists = await this.schema.hasTable(this.tableName)
    if (!exists) {
      return
    }

    if (!this.db.dialect.name.includes('sqlite') && process.env.DB_CONNECTION !== 'sqlite') {
      await this.db.rawQuery(
        `UPDATE ${this.tableName} SET status = 'rejected' WHERE status = 'withdrawn'`
      )
      await this.db.rawQuery(
        `ALTER TABLE ${this.tableName} MODIFY \`status\` ENUM('pending', 'approved', 'rejected') DEFAULT 'pending'`
      )
    }
  }
}
