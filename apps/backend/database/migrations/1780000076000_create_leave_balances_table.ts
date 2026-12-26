import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'leave_balances'

  async up() {
    const exists = await this.schema.hasTable(this.tableName)
    if (exists) return

    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      table.integer('employee_id').unsigned().notNullable()
      table.integer('leave_type_id').unsigned().notNullable()
      table.integer('year').notNullable()
      table.decimal('total_days', 6, 2).notNullable().defaultTo(0)
      table.decimal('used_days', 6, 2).notNullable().defaultTo(0)
      table.decimal('remaining_days', 6, 2).notNullable().defaultTo(0)
      table.timestamp('created_at', { useTz: false }).nullable()
      table.timestamp('updated_at', { useTz: false }).nullable()
      table.unique(['employee_id', 'leave_type_id', 'year'], {
        indexName: 'leave_balances_emp_type_year_uq',
      })
    })
  }

  async down() {
    this.schema.dropTableIfExists(this.tableName)
  }
}
