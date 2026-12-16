import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'employee_locations'

  async up() {
    const exists = await this.schema.hasTable(this.tableName)
    if (!exists) {
      this.schema.createTable(this.tableName, (table) => {
        table.increments('id').unsigned().primary()
        table.integer('employee_id').unsigned().notNullable().references('id').inTable('employees').onDelete('CASCADE')
        table.integer('org_id').unsigned().notNullable().references('id').inTable('organizations').onDelete('CASCADE')
        table.decimal('latitude', 10, 7).notNullable()
        table.decimal('longitude', 11, 7).notNullable()
        table.decimal('accuracy', 8, 2).nullable()
        table.decimal('speed', 8, 2).nullable()
        table.string('address', 500).nullable()
        table.string('source', 50).notNullable().defaultTo('gps')
        table.string('activity_status', 50).notNullable().defaultTo('working')
        table.dateTime('captured_at').notNullable().defaultTo(this.now())

        table.index(['org_id', 'captured_at'], 'idx_emp_loc_org_captured')
        table.index(['employee_id', 'captured_at'], 'idx_emp_loc_emp_captured')
      })
      return
    }

    const hasAccuracy = await this.schema.hasColumn(this.tableName, 'accuracy')
    const hasSpeed = await this.schema.hasColumn(this.tableName, 'speed')
    const hasAddress = await this.schema.hasColumn(this.tableName, 'address')
    const hasSource = await this.schema.hasColumn(this.tableName, 'source')
    const hasActivityStatus = await this.schema.hasColumn(this.tableName, 'activity_status')

    this.schema.alterTable(this.tableName, (table) => {
      if (!hasAccuracy) table.decimal('accuracy', 8, 2).nullable()
      if (!hasSpeed) table.decimal('speed', 8, 2).nullable()
      if (!hasAddress) table.string('address', 500).nullable()
      if (!hasSource) table.string('source', 50).notNullable().defaultTo('gps')
      if (!hasActivityStatus) table.string('activity_status', 50).notNullable().defaultTo('working')
    })
  }

  async down() {
    this.schema.dropTableIfExists(this.tableName)
  }
}
