import { DateTime } from 'luxon'
import { BaseModel, column, belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Employee from '#models/employee'
import Organization from '#models/organization'

export default class EmployeeLocation extends BaseModel {
    static table = 'employee_locations'

    @column({ isPrimary: true })
    declare id: number

    @column({ columnName: 'employee_id' })
    declare employeeId: number

    @column({ columnName: 'org_id' })
    declare orgId: number

    @column()
    declare latitude: number

    @column()
    declare longitude: number

    @column()
    declare accuracy: number | null

    @column()
    declare speed: number | null

    @column()
    declare address: string | null

    @column()
    declare source: string

    @column({ columnName: 'activity_status' })
    declare activityStatus: string

    @column.dateTime({ columnName: 'captured_at', autoCreate: true })
    declare capturedAt: DateTime

    // Relationships
    @belongsTo(() => Employee, { foreignKey: 'employeeId' })
    declare employee: BelongsTo<typeof Employee>

    @belongsTo(() => Organization, { foreignKey: 'orgId' })
    declare organization: BelongsTo<typeof Organization>
}

