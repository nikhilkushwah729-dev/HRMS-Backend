import Attendance from '#models/attendance'
import Shift from '#models/shift'
import EmployeeShift from '#models/employee_shift'
import Holiday from '#models/holiday'
import Payroll from '#models/payroll'
import RegularizationService from '#services/RegularizationService'
import { DateTime } from 'luxon'
import { Exception } from '@adonisjs/core/exceptions'
import db from '@adonisjs/lucid/services/db'

export default class AttendanceService {
    private static isPayrollTableEnsured = false
    private static isEmployeeShiftsTableEnsured = false
    private static isShiftsTableEnsured = false
    private static isPhotoColumnsEnsured = false
    private static photoColumnsPromise: Promise<boolean> | null = null
    private static photoBackfillStarted = false
    private static hasEmployeeShiftEffectiveFromCache: boolean | null = null
    private static hasShiftIsActiveCache: boolean | null = null

    private static async hasAttendanceColumn(columnName: 'check_in_photo' | 'check_out_photo'): Promise<boolean> {
        try {
            await db.rawQuery(`SELECT ${columnName} FROM attendances LIMIT 0`)
            return true
        } catch {
            return false
        }
    }

    private static isUnknownPhotoColumnError(error: any): boolean {
        const msg = String(error?.message || '').toLowerCase()
        return (
            (msg.includes('unknown column') || msg.includes('no such column') || msg.includes('has no column named')) &&
            (msg.includes('check_in_photo') || msg.includes('check_out_photo'))
        )
    }

    private static triggerPhotoBackfill() {
        if (AttendanceService.photoBackfillStarted) return
        AttendanceService.photoBackfillStarted = true
        setTimeout(() => {
            void (async () => {
                try {
                    await db.rawQuery(
                        'UPDATE attendances SET check_in_photo = selfie_url WHERE selfie_url IS NOT NULL AND check_in_photo IS NULL AND check_out IS NULL'
                    )
                    await db.rawQuery(
                        'UPDATE attendances SET check_out_photo = selfie_url WHERE selfie_url IS NOT NULL AND check_out_photo IS NULL AND check_out IS NOT NULL'
                    )
                } catch {}
            })()
        }, 0)
    }

    public static async ensureAttendancePhotoColumns(): Promise<boolean> {
        if (AttendanceService.isPhotoColumnsEnsured) return true
        if (AttendanceService.photoColumnsPromise) {
            return AttendanceService.photoColumnsPromise
        }

        AttendanceService.photoColumnsPromise = (async () => {
            try {
                let hasIn = await AttendanceService.hasAttendanceColumn('check_in_photo')
                let hasOut = await AttendanceService.hasAttendanceColumn('check_out_photo')

                if (hasIn && hasOut) {
                    AttendanceService.isPhotoColumnsEnsured = true
                    AttendanceService.triggerPhotoBackfill()
                    return true
                }

                const schema = db.connection().schema
                const hasTable = await schema.hasTable('attendances').catch(() => false)
                if (!hasTable) return false

                if (!hasIn && !hasOut) {
                    try {
                        await db.rawQuery(
                            'ALTER TABLE attendances ADD COLUMN check_in_photo VARCHAR(500) NULL, ADD COLUMN check_out_photo VARCHAR(500) NULL;'
                        )
                    } catch {
                        // SQLite only supports one ADD COLUMN per ALTER TABLE statement
                    }
                    hasIn = await AttendanceService.hasAttendanceColumn('check_in_photo')
                    hasOut = await AttendanceService.hasAttendanceColumn('check_out_photo')
                }

                if (!hasIn) {
                    try {
                        await db.rawQuery('ALTER TABLE attendances ADD COLUMN check_in_photo VARCHAR(500) NULL;')
                    } catch {
                        try {
                            await schema.alterTable('attendances', (table) => {
                                table.string('check_in_photo', 500).nullable()
                            })
                        } catch {}
                    }
                    hasIn = await AttendanceService.hasAttendanceColumn('check_in_photo')
                }

                if (!hasOut) {
                    try {
                        await db.rawQuery('ALTER TABLE attendances ADD COLUMN check_out_photo VARCHAR(500) NULL;')
                    } catch {
                        try {
                            await schema.alterTable('attendances', (table) => {
                                table.string('check_out_photo', 500).nullable()
                            })
                        } catch {}
                    }
                    hasOut = await AttendanceService.hasAttendanceColumn('check_out_photo')
                }

                if (hasIn && hasOut) {
                    AttendanceService.isPhotoColumnsEnsured = true
                    AttendanceService.triggerPhotoBackfill()
                    return true
                }

                return false
            } catch (error) {
                console.warn('[AttendanceService] ensureAttendancePhotoColumns warning:', error)
                return false
            } finally {
                AttendanceService.photoColumnsPromise = null
            }
        })()

        return AttendanceService.photoColumnsPromise
    }

    public static async ensureShiftsTable() {
        if (AttendanceService.isShiftsTableEnsured) return
        try {
            const schema = db.connection().schema
            const hasTable = await schema.hasTable('shifts')
            if (hasTable) {
                const hasIsActive = await schema.hasColumn('shifts', 'is_active')
                if (!hasIsActive) {
                    try {
                        await schema.alterTable('shifts', (table) => {
                            table.boolean('is_active').notNullable().defaultTo(true)
                        })
                    } catch {
                        await db.rawQuery('ALTER TABLE shifts ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1;')
                    }
                }

                const hasShiftName = await schema.hasColumn('shifts', 'shift_name')
                const hasName = await schema.hasColumn('shifts', 'name')
                const isSqlite =
                    db.connection().dialect.name.includes('sqlite') ||
                    process.env.DB_CONNECTION === 'sqlite'
                if (!hasShiftName) {
                    try {
                        await schema.alterTable('shifts', (table) => {
                            table.string('shift_name', 100).nullable()
                        })
                    } catch {
                        await db.rawQuery('ALTER TABLE shifts ADD COLUMN shift_name VARCHAR(100) NULL;')
                    }
                    if (hasName) {
                        try {
                            await db.rawQuery('UPDATE shifts SET shift_name = name WHERE shift_name IS NULL;')
                        } catch {}
                    }
                }
                if (hasName && !isSqlite) {
                    try {
                        await db.rawQuery('ALTER TABLE shifts MODIFY `name` VARCHAR(100) NULL DEFAULT NULL;')
                    } catch {}
                }

                const hasGraceMinutes = await schema.hasColumn('shifts', 'grace_minutes')
                const hasGraceTime = await schema.hasColumn('shifts', 'grace_time')
                if (!hasGraceMinutes) {
                    try {
                        await schema.alterTable('shifts', (table) => {
                            table.integer('grace_minutes').notNullable().defaultTo(15)
                        })
                    } catch {
                        await db.rawQuery('ALTER TABLE shifts ADD COLUMN grace_minutes INT NOT NULL DEFAULT 15;')
                    }
                    if (hasGraceTime) {
                        try {
                            await db.rawQuery('UPDATE shifts SET grace_minutes = grace_time WHERE grace_minutes IS NULL;')
                        } catch {}
                    }
                }
            }
            AttendanceService.isShiftsTableEnsured = true
        } catch (error) {
            console.error('[AttendanceService] ensureShiftsTable warning:', error)
        }
    }

    public static async ensureEmployeeShiftsTable() {
        if (AttendanceService.isEmployeeShiftsTableEnsured) return
        try {
            const schema = db.connection().schema
            const hasTable = await schema.hasTable('employee_shifts')
            if (!hasTable) {
                try {
                    await schema.createTable('employee_shifts', (table) => {
                        table.increments('id').unsigned().primary()
                        table.integer('employee_id').unsigned().notNullable()
                        table.integer('shift_id').unsigned().notNullable()
                        table.date('effective_from').nullable()
                        table.date('effective_to').nullable()
                        table.timestamp('assigned_at').defaultTo(db.rawQuery('CURRENT_TIMESTAMP'))
                        table.index(['employee_id'], 'idx_emp_shifts_emp_id')
                        table.index(['shift_id'], 'idx_emp_shifts_shift_id')
                    })
                } catch {
                    await db.rawQuery(`
                        CREATE TABLE IF NOT EXISTS employee_shifts (
                            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                            employee_id INT UNSIGNED NOT NULL,
                            shift_id INT UNSIGNED NOT NULL,
                            effective_from DATE NULL,
                            effective_to DATE NULL,
                            assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            INDEX idx_emp_shifts_emp_id (employee_id),
                            INDEX idx_emp_shifts_shift_id (shift_id)
                        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
                    `)
                }
            } else {
                const hasEffectiveFrom = await schema.hasColumn('employee_shifts', 'effective_from')
                if (!hasEffectiveFrom) {
                    try {
                        await schema.alterTable('employee_shifts', (table) => {
                            table.date('effective_from').nullable()
                        })
                    } catch {
                        await db.rawQuery('ALTER TABLE employee_shifts ADD COLUMN effective_from DATE NULL;')
                    }
                }
                const hasEffectiveTo = await schema.hasColumn('employee_shifts', 'effective_to')
                if (!hasEffectiveTo) {
                    try {
                        await schema.alterTable('employee_shifts', (table) => {
                            table.date('effective_to').nullable()
                        })
                    } catch {
                        await db.rawQuery('ALTER TABLE employee_shifts ADD COLUMN effective_to DATE NULL;')
                    }
                }
            }
            AttendanceService.isEmployeeShiftsTableEnsured = true
        } catch (error) {
            console.error('[AttendanceService] ensureEmployeeShiftsTable warning:', error)
        }
    }

    private static async ensurePayrollsTable() {
        if (AttendanceService.isPayrollTableEnsured) return
        try {
            const hasTable = await db.connection().schema.hasTable('payrolls')
            if (!hasTable) {
                await db.connection().schema.createTable('payrolls', (table) => {
                    table.increments('id').unsigned().primary()
                    table.integer('employee_id').unsigned().notNullable()
                    table.integer('org_id').unsigned().notNullable()
                    table.tinyint('month').notNullable()
                    table.smallint('year').notNullable()
                    table.decimal('basic_salary', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('hra', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('allowances', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('bonus', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('gross_salary', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('pf_deduction', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('esi_deduction', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('tds_deduction', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('other_deductions', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('total_deductions', 12, 2).notNullable().defaultTo(0.00)
                    table.decimal('net_salary', 12, 2).notNullable().defaultTo(0.00)
                    table.date('payment_date').nullable()
                    table.enum('payment_mode', ['bank_transfer', 'cash', 'cheque']).defaultTo('bank_transfer')
                    table.string('payment_ref', 100).nullable()
                    table.enum('status', ['draft', 'processed', 'paid', 'failed', 'reversed']).notNullable().defaultTo('draft')
                    table.integer('processed_by').unsigned().nullable()
                    table.boolean('is_locked').notNullable().defaultTo(false)
                    table.timestamps(true, true)

                    table.index(['org_id'], 'idx_payrolls_org_id')
                    table.index(['employee_id'], 'idx_payrolls_employee_id')
                    table.index(['month', 'year'], 'idx_payrolls_month_year')
                })
            }
            AttendanceService.isPayrollTableEnsured = true
        } catch (error) {
            console.error('[AttendanceService] ensurePayrollsTable warning:', error)
        }
    }

    private async isPayrollLockedForDate(employeeId: number, orgId: number, date: DateTime): Promise<boolean> {
        try {
            await AttendanceService.ensurePayrollsTable()
            const locked = await Payroll.query()
                .where('org_id', orgId)
                .where('month', date.month)
                .where('year', date.year)
                .where((q) => {
                    q.where('employee_id', employeeId).orWhere('is_locked', true)
                })
                .where((q) => {
                    q.where('is_locked', true).orWhereIn('status', ['processed', 'paid'])
                })
                .first()
            return !!locked
        } catch (error) {
            console.error('[AttendanceService] Payroll lock check skipped or table missing:', error)
            return false
        }
    }
    private mapShiftRecord(shift: any) {
        return {
            id: Number(shift.id),
            name: shift.shift_name ?? shift.name,
            start_time: shift.start_time,
            end_time: shift.end_time,
            grace_time: Number(shift.grace_minutes ?? shift.grace_time ?? 0),
            working_hours: this.calculateWorkingHours(shift.start_time, shift.end_time),
            shift_type: shift.shift_type ?? 'Fixed',
            is_active: Boolean(shift.is_active ?? true),
        }
    }

    private mapZoneRecord(zone: any) {
        return {
            id: Number(zone.id),
            name: zone.name,
            center_lat: Number(zone.latitude ?? zone.center_lat ?? 0),
            center_lng: Number(zone.longitude ?? zone.center_lng ?? 0),
            radius_meters: Number(zone.radius_meters ?? 100),
            is_active: Boolean(zone.is_active ?? true),
            address: zone.address ?? null,
        }
    }

    private calculateWorkingHours(start: string, end: string): number {
        const [startHour, startMinute] = String(start).split(':').map(Number)
        const [endHour, endMinute] = String(end).split(':').map(Number)
        const startTotal = (startHour * 60) + startMinute
        const endTotal = (endHour * 60) + endMinute
        const minutes = endTotal >= startTotal ? endTotal - startTotal : (24 * 60 - startTotal) + endTotal
        return Math.max(0, Math.round((minutes / 60) * 10) / 10)
    }

    static calculateRosterMetrics(
        checkIn: DateTime,
        checkOut: DateTime | null,
        shiftStart: string = '09:00',
        shiftEnd: string = '18:00',
        graceMinutes: number = 15
    ): {
        lateMinutes: number
        earlyExitMinutes: number
        workHours: number
        isHalfDay: boolean
        status: 'present' | 'half_day' | 'late' | 'absent'
    } {
        const [startH, startM] = shiftStart.split(':').map(Number)
        const [endH, endM] = shiftEnd.split(':').map(Number)

        const expectedStartMins = startH * 60 + startM
        const expectedEndMins = endH * 60 + endM
        const totalExpectedMins = Math.max(60, expectedEndMins - expectedStartMins)

        const checkInMins = checkIn.hour * 60 + checkIn.minute
        const lateMinutes = Math.max(0, checkInMins - (expectedStartMins + graceMinutes))

        let earlyExitMinutes = 0
        let workHours = 0

        if (checkOut) {
            const checkOutMins = checkOut.hour * 60 + checkOut.minute
            earlyExitMinutes = Math.max(0, expectedEndMins - checkOutMins)
            const diffMins = checkOut.diff(checkIn, 'minutes').minutes
            workHours = Math.max(0, Math.round((diffMins / 60) * 100) / 100)
        }

        const isHalfDay = workHours > 0 && workHours < (totalExpectedMins / 60) * 0.5
        const status = isHalfDay ? 'half_day' : lateMinutes > 0 ? 'late' : 'present'

        return {
            lateMinutes,
            earlyExitMinutes,
            workHours,
            isHalfDay,
            status,
        }
    }

    private async hasOrgLocationsTable(): Promise<boolean> {
        try {
            await db.rawQuery('SELECT 1 FROM org_locations LIMIT 1')
            return true
        } catch {
            return false
        }
    }
    /**
     * Check-in employee
     */
    async checkIn(employeeId: number, orgId: number, data: any) {
        const now = DateTime.now()
        const todayStr = now.toISODate()!

        // Payroll-period locking: prevent check-in if payroll is locked/paid for this period
        if (await this.isPayrollLockedForDate(employeeId, orgId, now)) {
            throw new Exception('Attendance for this period is locked because payroll has already been processed or paid', { status: 400 })
        }

        // 1. Same-day attendance prevention
        const query = Attendance.query()
            .where('employee_id', employeeId)
            .whereRaw('DATE(attendance_date) = ?', [todayStr])

        if (data.shiftId) {
            query.where('shift_id', data.shiftId)
        }

        const existing = await query.first()
        if (existing) {
            if (existing.checkOut) {
                throw new Exception('Attendance for today is already completed', { status: 400 })
            }

            throw new Exception('Already checked in for this session', { status: 400 })
        }

        // 2. Fetch Shift & Calculate Late Status
        let isLate = false
        let shiftIdToSave: number | null = null
        let resolvedShift: Shift | null = null

        if (data.shiftId) {
            resolvedShift = await Shift.query()
                .where('id', data.shiftId)
                .where('org_id', orgId)
                .first()
        }

        if (!resolvedShift) {
            // Check if employee has an assigned shift
            try {
                await AttendanceService.ensureEmployeeShiftsTable()

                if (AttendanceService.hasEmployeeShiftEffectiveFromCache === null) {
                    try {
                        await db.rawQuery('SELECT effective_from FROM employee_shifts LIMIT 0')
                        AttendanceService.hasEmployeeShiftEffectiveFromCache = true
                    } catch {
                        AttendanceService.hasEmployeeShiftEffectiveFromCache = false
                    }
                }
                const hasEffectiveFrom = AttendanceService.hasEmployeeShiftEffectiveFromCache

                let empShiftQuery = EmployeeShift.query()
                    .where('employee_id', employeeId)
                    .preload('shift')

                if (hasEffectiveFrom) {
                    empShiftQuery = empShiftQuery
                        .where((q) => {
                            q.whereNull('effective_from').orWhere('effective_from', '<=', todayStr)
                        })
                        .where((q) => {
                            q.whereNull('effective_to').orWhere('effective_to', '>=', todayStr)
                        })
                        .orderBy('effective_from', 'desc')
                }

                const empShift = await empShiftQuery.first()

                if (empShift?.shift) {
                    resolvedShift = empShift.shift
                }
            } catch (shiftErr) {
                console.warn('[AttendanceService] Could not resolve assigned shift, falling back to org default:', shiftErr)
            }

            if (!resolvedShift) {
                // Fallback to active organization default shift
                try {
                    await AttendanceService.ensureShiftsTable()

                    if (AttendanceService.hasShiftIsActiveCache === null) {
                        try {
                            await db.rawQuery('SELECT is_active FROM shifts LIMIT 0')
                            AttendanceService.hasShiftIsActiveCache = true
                        } catch {
                            AttendanceService.hasShiftIsActiveCache = false
                        }
                    }
                    const hasIsActive = AttendanceService.hasShiftIsActiveCache

                    let shiftQuery = Shift.query().where('org_id', orgId)
                    if (hasIsActive) {
                        shiftQuery = shiftQuery.where('is_active', true)
                    }

                    resolvedShift = await shiftQuery.orderBy('id', 'asc').first()
                } catch (shiftErr) {
                    console.warn('[AttendanceService] Fallback shift query with model failed, attempting raw fallback:', shiftErr)
                    try {
                        const rawShift = await db.from('shifts')
                            .where('org_id', orgId)
                            .orderBy('id', 'asc')
                            .first()
                        if (rawShift) {
                            resolvedShift = new Shift()
                            resolvedShift.id = rawShift.id
                            resolvedShift.orgId = rawShift.org_id
                            resolvedShift.name = rawShift.shift_name || rawShift.name || 'General Shift'
                            resolvedShift.startTime = rawShift.start_time || '09:00:00'
                            resolvedShift.endTime = rawShift.end_time || '18:00:00'
                            resolvedShift.graceTime = Number(rawShift.grace_minutes || rawShift.grace_time || 15)
                            resolvedShift.isActive = Boolean(rawShift.is_active ?? true)
                        }
                    } catch (rawErr) {
                        console.error('[AttendanceService] Raw fallback shift query also failed:', rawErr)
                    }
                }
            }
        }

        if (resolvedShift && resolvedShift.id) {
            shiftIdToSave = resolvedShift.id
            const startTimeStr = resolvedShift.startTime || '09:00:00'
            const [startH, startM] = startTimeStr.split(':').map(Number)
            const shiftStartTime = now.set({ hour: startH, minute: startM, second: 0, millisecond: 0 })
            const graceEndTime = shiftStartTime.plus({ minutes: resolvedShift.graceTime || 0 })

            if (now > graceEndTime) {
                isLate = true
            }
        }

        // 3. Holiday Check
        const holiday = await Holiday.query()
            .where('org_id', orgId)
            .where('holiday_date', todayStr)
            .first()

        const {
            latitude,
            longitude,
            deviceInfo,
            shiftId,
            workHours: _ignoredWorkHours,
            work_hours: _ignoredWorkHoursSnake,
            checkInPhoto,
            check_in_photo,
            ...rest
        } = data

        const resolvedInPhoto = checkInPhoto || check_in_photo || rest.selfieUrl || null
        const hasPhotoCols = await AttendanceService.ensureAttendancePhotoColumns()
        const resolvedDeviceInfo = !hasPhotoCols && resolvedInPhoto
            ? this.mergePhotosIntoDeviceInfo(deviceInfo, { checkInPhoto: resolvedInPhoto })
            : deviceInfo

        const basePayload = {
            ...rest,
            ...(resolvedInPhoto ? { selfieUrl: resolvedInPhoto } : {}),
            checkInLat: latitude,
            checkInLng: longitude,
            deviceInfo: resolvedDeviceInfo,
            employeeId,
            orgId,
            shiftId: shiftIdToSave,
            attendanceDate: now,
            checkIn: now,
            status: isLate ? 'late' as const : (holiday ? 'holiday' as const : 'present' as const),
            isLate,
        }

        try {
            return await Attendance.create({
                ...basePayload,
                ...(hasPhotoCols && resolvedInPhoto ? { checkInPhoto: resolvedInPhoto } : {}),
            })
        } catch (error: any) {
            if (AttendanceService.isUnknownPhotoColumnError(error)) {
                AttendanceService.isPhotoColumnsEnsured = false
                const fallbackDeviceInfo = resolvedInPhoto
                    ? this.mergePhotosIntoDeviceInfo(deviceInfo, { checkInPhoto: resolvedInPhoto })
                    : deviceInfo
                try {
                    return await Attendance.create({
                        ...basePayload,
                        deviceInfo: fallbackDeviceInfo,
                    })
                } catch (retryError: any) {
                    if (String(retryError?.message || '').includes('uk_emp_date')) {
                        throw new Exception('Attendance for today already exists', { status: 400 })
                    }
                    throw retryError
                }
            }
            if (String(error?.message || '').includes('uk_emp_date')) {
                throw new Exception('Attendance for today already exists', { status: 400 })
            }

            throw error
        }
    }

    /**
     * Check-out employee (supports same-day and overnight shifts)
     */
    async checkOut(employeeId: number, data: any) {
        const now = DateTime.now()
        const todayStr = now.toISODate()!
        const yesterdayStr = now.minus({ days: 1 }).toISODate()!

        // Find active check-in: check today first, then yesterday for overnight shifts
        let attendance = await Attendance.query()
            .where('employee_id', employeeId)
            .whereRaw('DATE(attendance_date) = ?', [todayStr])
            .whereNull('check_out')
            .preload('shift')
            .orderBy('id', 'desc')
            .first()

        if (!attendance) {
            attendance = await Attendance.query()
                .where('employee_id', employeeId)
                .whereRaw('DATE(attendance_date) = ?', [yesterdayStr])
                .whereNull('check_out')
                .preload('shift')
                .orderBy('id', 'desc')
                .first()
        }

        if (!attendance) {
            throw new Exception('No active check-in found for today or an ongoing overnight shift', { status: 404 })
        }

        const sessionDate = attendance.attendanceDate instanceof DateTime
            ? attendance.attendanceDate
            : DateTime.fromISO(String(attendance.attendanceDate))

        // Payroll-period locking: prevent check-out if payroll is locked/paid
        if (await this.isPayrollLockedForDate(employeeId, attendance.orgId, sessionDate)) {
            throw new Exception('Cannot update attendance: payroll for this period is locked or already paid', { status: 400 })
        }

        let computedWorkHours = 0
        if (attendance.checkIn) {
            const checkInDateTime = attendance.checkIn instanceof DateTime
                ? attendance.checkIn
                : DateTime.fromISO(String(attendance.checkIn))
            attendance.checkOut = now <= checkInDateTime ? checkInDateTime.plus({ seconds: 1 }) : now
            const diff = attendance.checkOut.diff(checkInDateTime, ['hours', 'minutes']).toObject()
            const rawHours = Math.max(0, (diff.hours || 0) + (diff.minutes || 0) / 60)
            if (rawHours > 24) {
                computedWorkHours = 24.0
                const noteMsg = `Stale checkout (${rawHours.toFixed(1)}h elapsed). Capped at 24h for manager review.`
                attendance.notes = attendance.notes ? `${attendance.notes}; ${noteMsg}` : noteMsg
            } else {
                computedWorkHours = parseFloat(rawHours.toFixed(2))
            }
            const breakHours = Number(attendance.totalBreakMin || 0) / 60
            attendance.netWorkHours = Math.max(0, parseFloat((computedWorkHours - breakHours).toFixed(2)))
            if (Attendance.persistsWorkHours()) {
                attendance.workHours = computedWorkHours
            }

            // Logic: Half Day if < 4 hours
            if (computedWorkHours < 4) {
                attendance.isHalfDay = true
                attendance.status = 'half_day'
            } else {
                attendance.isHalfDay = false
                if (attendance.status === 'half_day') {
                    attendance.status = attendance.isLate ? 'late' : 'present'
                }
            }

            // Logic: Overtime if > 9 hours (assuming 8h shift + 1h buffer)
            attendance.isOvertime = computedWorkHours > 9
        } else {
            attendance.checkOut = now
        }

        attendance.checkOutLat = data.latitude
        attendance.checkOutLng = data.longitude

        if (data.source) attendance.source = data.source
        const outPhoto = data.checkOutPhoto || data.check_out_photo || data.selfieUrl || null
        const devicePhotos = this.extractPhotosFromDeviceInfo(attendance.deviceInfo)
        const preservedIn = attendance.checkInPhoto || devicePhotos.checkInPhoto || attendance.selfieUrl || undefined
        const hasPhotoCols = await AttendanceService.ensureAttendancePhotoColumns()
        if (hasPhotoCols) {
            if (!attendance.checkInPhoto && preservedIn) {
                attendance.checkInPhoto = preservedIn
            }
            if (outPhoto) {
                attendance.checkOutPhoto = outPhoto
            }
        }
        if (data.biometricRef) attendance.biometricRef = data.biometricRef
        if (data.deviceInfo) attendance.deviceInfo = data.deviceInfo
        if (!hasPhotoCols) {
            attendance.deviceInfo = this.mergePhotosIntoDeviceInfo(attendance.deviceInfo, {
                ...(preservedIn ? { checkInPhoto: preservedIn } : {}),
                ...(outPhoto ? { checkOutPhoto: outPhoto } : {}),
            })
        }
        if (outPhoto) attendance.selfieUrl = outPhoto

        try {
            await attendance.save()
        } catch (error: any) {
            if (!AttendanceService.isUnknownPhotoColumnError(error)) {
                throw error
            }
            AttendanceService.isPhotoColumnsEnsured = false
            delete (attendance.$attributes as any).checkInPhoto
            delete (attendance.$attributes as any).checkOutPhoto
            delete (attendance.$dirty as any).checkInPhoto
            delete (attendance.$dirty as any).checkOutPhoto
            attendance.deviceInfo = this.mergePhotosIntoDeviceInfo(attendance.deviceInfo, {
                ...(preservedIn ? { checkInPhoto: preservedIn } : {}),
                ...(outPhoto ? { checkOutPhoto: outPhoto } : {}),
            })
            await attendance.save()
        }

        if (!Attendance.persistsWorkHours() && attendance.checkIn) {
            attendance.$attributes.workHours = computedWorkHours
            attendance.$original.workHours = computedWorkHours
        }
        return attendance
    }

    private extractPhotosFromDeviceInfo(existing: string | null | undefined): { checkInPhoto?: string; checkOutPhoto?: string } {
        if (!existing) return {}
        try {
            const parsed = typeof existing === 'string' ? JSON.parse(existing) : existing
            if (parsed && typeof parsed === 'object') {
                return {
                    ...(parsed.checkInPhoto ? { checkInPhoto: String(parsed.checkInPhoto) } : {}),
                    ...(parsed.checkOutPhoto ? { checkOutPhoto: String(parsed.checkOutPhoto) } : {}),
                }
            }
        } catch {}
        return {}
    }

    private stripPhotoFromDeviceInfo(
        existing: string | null | undefined,
        remove: 'check_out' | 'both'
    ): string | null {
        if (!existing) return null
        try {
            const parsed = typeof existing === 'string' ? JSON.parse(existing) : existing
            if (parsed && typeof parsed === 'object') {
                const clone = { ...parsed }
                if (remove === 'check_out' || remove === 'both') {
                    delete clone.checkOutPhoto
                    delete clone.check_out_photo
                }
                if (remove === 'both') {
                    delete clone.checkInPhoto
                    delete clone.check_in_photo
                    delete clone.selfieUrl
                }
                return Object.keys(clone).length ? JSON.stringify(clone) : null
            }
        } catch {}
        return existing
    }

    private mergePhotosIntoDeviceInfo(
        existing: string | null | undefined,
        photos: { checkInPhoto?: string; checkOutPhoto?: string }
    ): string {
        let base: Record<string, any> = {}
        if (existing) {
            try {
                const parsed = typeof existing === 'string' ? JSON.parse(existing) : existing
                if (parsed && typeof parsed === 'object') {
                    base = parsed
                } else {
                    base = { raw: String(existing) }
                }
            } catch {
                base = { raw: String(existing) }
            }
        }
        return JSON.stringify({
            ...base,
            ...(photos.checkInPhoto && !base.checkInPhoto ? { checkInPhoto: photos.checkInPhoto } : {}),
            ...(photos.checkOutPhoto ? { checkOutPhoto: photos.checkOutPhoto } : {}),
        })
    }

    private toIsoDateTimeString(value: any): string | null {
        if (!value) return null
        if (value instanceof DateTime) return value.toISO()
        if (value instanceof Date) return DateTime.fromJSDate(value).toISO()
        const str = String(value).trim()
        if (!str) return null
        const parsed = DateTime.fromISO(str)
        if (parsed.isValid) return parsed.toISO()
        const sqlParsed = DateTime.fromSQL(str)
        if (sqlParsed.isValid) return sqlParsed.toISO()
        return str
    }

    /**
     * Get attendance history
     */
    async getHistory(employeeId: number, orgId: number, startDate: string, endDate: string) {
        await AttendanceService.ensureAttendancePhotoColumns()
        return await Attendance.query()
            .where('employee_id', employeeId)
            .where('org_id', orgId)
            .whereRaw('DATE(attendance_date) >= ? AND DATE(attendance_date) <= ?', [startDate, endDate])
            .preload('employee', (q) => {
                q.select('id', 'first_name', 'last_name', 'email', 'employee_code', 'avatar', 'department_id', 'designation_id')
                q.preload('department')
                q.preload('designation')
            })
            .preload('shift')
            .orderBy('attendance_date', 'desc')
            .orderBy('id', 'desc')
    }

    /**
     * Get today's attendance for an employee
     */
    private resolveExpectedHours(shift?: { startTime?: string | null; endTime?: string | null } | null): number {
        if (shift?.startTime && shift?.endTime) {
            const hours = this.calculateWorkingHours(shift.startTime, shift.endTime)
            if (hours > 0) return hours
        }
        return 9
    }

    async getTodayAttendance(employeeId: number) {
        await AttendanceService.ensureAttendancePhotoColumns()
        const today = DateTime.now().toISODate()!

        const attendance = await Attendance.query()
            .where('employee_id', employeeId)
            .whereRaw('DATE(attendance_date) = ?', [today])
            .preload('shift')
            .orderBy('id', 'desc')
            .first()

        if (!attendance) {
            return {
                is_clocked_in: false,
                is_clocked_out: false,
                current_status: 'offline',
                break_time_minutes: 0,
                total_work_hours: 0,
                net_work_hours: 0,
                expected_hours: 9,
                overtime_hours: 0,
                undertime_hours: 0
            }
        }

        // Calculate work hours
        let totalWorkHours = 0
        let overtimeHours = 0
        let undertimeHours = 0
        const breakTimeMinutes = Number(attendance.totalBreakMin || 0)
        const expectedHours = this.resolveExpectedHours(attendance.shift)

        if (attendance.checkIn) {
            const checkInIso = this.toIsoDateTimeString(attendance.checkIn)
            const checkOutIso = this.toIsoDateTimeString(attendance.checkOut)
            const checkInTime = checkInIso ? DateTime.fromISO(checkInIso) : DateTime.now()
            const checkOutTime = checkOutIso ? DateTime.fromISO(checkOutIso) : DateTime.now()

            if (checkInTime.isValid && checkOutTime.isValid) {
                const diff = checkOutTime.diff(checkInTime, ['hours', 'minutes']).toObject()
                totalWorkHours = Math.max(0, parseFloat(((diff.hours || 0) + (diff.minutes || 0) / 60).toFixed(2)))
            } else if (attendance.workHours) {
                totalWorkHours = Number(attendance.workHours) || 0
            }

            if (totalWorkHours > expectedHours) {
                overtimeHours = parseFloat((totalWorkHours - expectedHours).toFixed(2))
            } else if (attendance.checkOut && totalWorkHours < expectedHours) {
                undertimeHours = parseFloat((expectedHours - totalWorkHours).toFixed(2))
            }
        }

        const netWorkHours = Math.max(0, parseFloat((totalWorkHours - breakTimeMinutes / 60).toFixed(2)))
        const devicePhotos = this.extractPhotosFromDeviceInfo(attendance.deviceInfo)

        return {
            id: attendance.id,
            is_clocked_in: !!attendance.checkIn,
            is_clocked_out: !!attendance.checkOut,
            check_in: this.toIsoDateTimeString(attendance.checkIn),
            check_out: this.toIsoDateTimeString(attendance.checkOut),
            status: attendance.status,
            is_late: Boolean(attendance.isLate),
            is_half_day: Boolean(attendance.isHalfDay),
            source: attendance.source,
            selfie_url: attendance.selfieUrl,
            check_in_photo: attendance.checkInPhoto ?? devicePhotos.checkInPhoto ?? (!attendance.checkOut ? attendance.selfieUrl : null) ?? null,
            check_out_photo: attendance.checkOutPhoto ?? devicePhotos.checkOutPhoto ?? (attendance.checkOut ? attendance.selfieUrl : null) ?? null,
            current_status: attendance.breakStart && !attendance.breakEnd
                ? 'on_break'
                : attendance.checkIn && !attendance.checkOut
                  ? 'working'
                  : 'offline',
            break_time_minutes: breakTimeMinutes,
            total_work_hours: totalWorkHours,
            net_work_hours: netWorkHours,
            expected_hours: expectedHours,
            overtime_hours: overtimeHours,
            undertime_hours: undertimeHours,
            shift: attendance.shift ? {
                id: attendance.shift.id,
                name: attendance.shift.name,
                start_time: attendance.shift.startTime,
                end_time: attendance.shift.endTime
            } : undefined,
            last_location: attendance.checkInLat && attendance.checkInLng ? {
                lat: attendance.checkInLat,
                lng: attendance.checkInLng
            } : undefined
        }
    }

    /**
     * Start a break
     */
    async startBreak(employeeId: number, _data: { type?: string }) {
        const today = DateTime.now().toISODate()!
        
        // Find active attendance without check-out
        const attendance = await Attendance.query()
            .where('employee_id', employeeId)
            .where('attendance_date', today)
            .whereNull('check_out')
            .first()

        if (!attendance) {
            throw new Exception('No active check-in found', { status: 404 })
        }

        // Check if already on break
        if (attendance.breakStart) {
            throw new Exception('Already on break', { status: 400 })
        }

        attendance.breakStart = DateTime.now()
        await attendance.save()

        return attendance
    }

    /**
     * End a break
     */
    async endBreak(employeeId: number) {
        const today = DateTime.now().toISODate()!
        
        const attendance = await Attendance.query()
            .where('employee_id', employeeId)
            .where('attendance_date', today)
            .whereNull('check_out')
            .first()

        if (!attendance || !attendance.breakStart) {
            throw new Exception('No active break found', { status: 404 })
        }

        const breakEnd = DateTime.now()
        const breakDuration = breakEnd.diff(DateTime.fromISO(attendance.breakStart.toString()), 'minutes').minutes
        
        const roundedBreakDuration = Math.max(0, Math.round(breakDuration))

        attendance.breakEnd = breakEnd
        attendance.breakDuration = roundedBreakDuration
        attendance.totalBreakMin = Number(attendance.totalBreakMin || 0) + roundedBreakDuration
        await attendance.save()

        return attendance
    }

    /**
     * Get today's breaks
     */
    async getTodayBreaks(employeeId: number) {
        const today = DateTime.now().toISODate()!
        
        const attendance = await Attendance.query()
            .where('employee_id', employeeId)
            .where('attendance_date', today)
            .first()

        if (!attendance || !attendance.breakStart) {
            return []
        }

        return [{
            id: attendance.id,
            attendance_id: attendance.id,
            start_time: attendance.breakStart?.toISO(),
            end_time: attendance.breakEnd?.toISO(),
            duration_minutes: attendance.breakDuration || 0,
            type: 'break'
        }]
    }

    /**
     * Get attendance statistics
     */
    async getStats(employeeId: number, orgId: number, period: string) {
        let startDate: DateTime
        const now = DateTime.now()

        switch (period) {
            case 'week':
                startDate = now.minus({ weeks: 1 })
                break
            case 'year':
                startDate = now.minus({ years: 1 })
                break
            case 'month':
            default:
                startDate = now.minus({ months: 1 })
        }

        const records = await Attendance.query()
            .where('employee_id', employeeId)
            .where('org_id', orgId)
            .where('attendance_date', '>=', startDate.toISODate()!)
            .preload('shift')
            .exec()

        const stats = {
            total_present: 0,
            total_absent: 0,
            total_late: 0,
            total_half_day: 0,
            total_leave: 0,
            total_holiday: 0,
            total_weekend: 0,
            total_work_hours: 0,
            average_arrival_time: '09:00',
            punctuality_percentage: 0,
            overtime_hours: 0,
            undertime_hours: 0
        }

        let totalOnTime = 0
        let arrivalMinutesSum = 0
        let arrivalCount = 0

        for (const record of records) {
            switch (record.status) {
                case 'present':
                    stats.total_present++
                    totalOnTime++
                    break
                case 'absent':
                    stats.total_absent++
                    break
                case 'late':
                    stats.total_late++
                    break
                case 'half_day':
                    stats.total_half_day++
                    totalOnTime++
                    break
                case 'on_leave':
                    stats.total_leave++
                    break
                case 'holiday':
                    stats.total_holiday++
                    break
                case 'weekend':
                    stats.total_weekend++
                    break
            }

            if (record.checkIn) {
                const checkInDt = record.checkIn instanceof DateTime
                    ? record.checkIn
                    : DateTime.fromISO(String(record.checkIn))
                if (checkInDt.isValid) {
                    arrivalMinutesSum += checkInDt.hour * 60 + checkInDt.minute
                    arrivalCount++
                }
            }

            let recordHours = Number(record.workHours || 0)
            if (recordHours <= 0 && record.checkIn && record.checkOut) {
                const checkInDt = record.checkIn instanceof DateTime
                    ? record.checkIn
                    : DateTime.fromISO(String(record.checkIn))
                const checkOutDt = record.checkOut instanceof DateTime
                    ? record.checkOut
                    : DateTime.fromISO(String(record.checkOut))
                if (checkInDt.isValid && checkOutDt.isValid) {
                    const diff = checkOutDt.diff(checkInDt, ['hours', 'minutes']).toObject()
                    recordHours = Math.max(0, (diff.hours || 0) + (diff.minutes || 0) / 60)
                }
            }

            if (recordHours > 0) {
                stats.total_work_hours += recordHours
            }

            const expectedHours = this.resolveExpectedHours(record.shift)
            if (recordHours > expectedHours) {
                stats.overtime_hours += recordHours - expectedHours
            } else if (record.checkOut && recordHours > 0 && recordHours < expectedHours) {
                stats.undertime_hours += expectedHours - recordHours
            }
        }

        if (arrivalCount > 0) {
            const avgMins = Math.round(arrivalMinutesSum / arrivalCount)
            const h = Math.floor(avgMins / 60)
            const m = avgMins % 60
            stats.average_arrival_time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
        }

        stats.total_work_hours = parseFloat(stats.total_work_hours.toFixed(2))
        stats.overtime_hours = parseFloat(stats.overtime_hours.toFixed(2))
        stats.undertime_hours = parseFloat(stats.undertime_hours.toFixed(2))

        const totalDays = stats.total_present + stats.total_late + stats.total_half_day
        if (totalDays > 0) {
            stats.punctuality_percentage = Math.round((totalOnTime / totalDays) * 100)
        }

        return stats
    }

    /**
     * Get monthly attendance
     */
    async getMonthlyAttendance(employeeId: number, orgId: number, year: number, month: number) {
        const startDate = DateTime.fromObject({ year, month, day: 1 })
        const endDate = startDate.endOf('month')

        return await Attendance.query()
            .where('employee_id', employeeId)
            .where('org_id', orgId)
            .whereRaw('DATE(attendance_date) >= ? AND DATE(attendance_date) <= ?', [
                startDate.toISODate()!,
                endDate.toISODate()!,
            ])
            .preload('employee', (q) => {
                q.select('id', 'first_name', 'last_name', 'email', 'employee_code', 'avatar', 'department_id', 'designation_id')
                q.preload('department')
                q.preload('designation')
            })
            .preload('shift')
            .orderBy('attendance_date', 'asc')
    }

    /**
     * Request manual attendance
     */
    async requestManualAttendance(employeeId: number, orgId: number, data: {
        date: string,
        check_in: string,
        check_out?: string,
        reason: string
    }) {
        const regService = new RegularizationService()
        return await regService.submitRequest(employeeId, orgId, {
            regularizationDate: data.date,
            checkIn: data.check_in,
            checkOut: data.check_out,
            reason: data.reason,
            type: 'missed_punch',
        })
    }

    /**
     * Get manual attendance requests
     */
    async getManualRequests(employeeId: number) {
        await RegularizationService.ensureRegularizationSchema()

        const results = await db.from('attendance_regularizations')
            .where('employee_id', employeeId)
            .orderBy('created_at', 'desc')
            .limit(50)

        return results.map(r => ({
            id: r.id,
            employee_id: r.employee_id,
            date: r.regularization_date,
            check_in: r.check_in,
            check_out: r.check_out,
            reason: r.reason,
            status: r.status,
            rejection_reason: r.rejection_reason ?? null,
            approved_by: r.approved_by,
            approved_at: r.approved_at,
            created_at: r.created_at
        }))
    }

    /**
     * Withdraw a pending manual attendance request
     */
    async withdrawManualRequest(requestId: number, employeeId: number, orgId: number, reason?: string) {
        const regService = new RegularizationService()
        const updated = await regService.withdrawRequest(requestId, employeeId, orgId, reason)

        return {
            id: updated.id,
            employee_id: updated.employeeId,
            date: updated.regularizationDate?.toISODate?.() || String(updated.regularizationDate),
            check_in: updated.checkIn,
            check_out: updated.checkOut,
            reason: updated.reason,
            status: updated.status,
            rejection_reason: updated.rejectionReason ?? null,
            approved_by: updated.approvedBy,
            approved_at: updated.approvedAt,
            created_at: updated.createdAt,
        }
    }

    /**
     * Admin-only: withdraw/reset an employee's recorded Time In / Time Out punch
     */
    async withdrawAttendancePunch(
        attendanceId: number,
        orgId: number,
        adminId: number,
        punchType: 'check_in' | 'check_out' | 'both',
        reason?: string
    ) {
        const hasPhotoCols = await AttendanceService.ensureAttendancePhotoColumns()
        const attendance = await Attendance.query()
            .where('id', attendanceId)
            .where('org_id', orgId)
            .first()

        if (!attendance) {
            throw new Exception('Attendance record not found in your organization', { status: 404 })
        }

        const lockDate = attendance.attendanceDate instanceof DateTime
            ? attendance.attendanceDate
            : DateTime.fromISO(String(attendance.attendanceDate))
        if (lockDate.isValid && await this.isPayrollLockedForDate(attendance.employeeId, orgId, lockDate)) {
            throw new Exception('Attendance for this period is locked because payroll has already been processed or paid', { status: 400 })
        }

        const normalizedDate = attendance.attendanceDate instanceof DateTime
            ? attendance.attendanceDate.toISODate()
            : String(attendance.attendanceDate).slice(0, 10)

        if (punchType === 'check_in') {
            if (!attendance.checkIn) {
                throw new Exception('No Time In punch exists to withdraw', { status: 400 })
            }
            if (attendance.checkOut) {
                throw new Exception('Time Out punch exists. Withdraw Time Out first or withdraw full session.', { status: 400 })
            }
            await attendance.delete()
            return {
                withdrawn: 'check_in' as const,
                deleted: true,
                attendance_id: attendanceId,
                employee_id: attendance.employeeId,
                date: normalizedDate,
                message: 'Time In punch withdrawn successfully',
            }
        }

        if (punchType === 'both') {
            if (!attendance.checkIn && !attendance.checkOut) {
                throw new Exception('No attendance punches exist to withdraw', { status: 400 })
            }
            await attendance.delete()
            return {
                withdrawn: 'both' as const,
                deleted: true,
                attendance_id: attendanceId,
                employee_id: attendance.employeeId,
                date: normalizedDate,
                message: 'Time In and Time Out punches withdrawn successfully',
            }
        }

        // punchType === 'check_out': reset check-out fields so employee returns to clocked-in state
        if (!attendance.checkOut) {
            throw new Exception('No Time Out punch exists to withdraw', { status: 400 })
        }

        const devicePhotos = this.extractPhotosFromDeviceInfo(attendance.deviceInfo)
        const preservedInPhoto = attendance.checkInPhoto || devicePhotos.checkInPhoto || null

        attendance.checkOut = null
        attendance.checkOutLat = null
        attendance.checkOutLng = null
        attendance.netWorkHours = 0
        attendance.isHalfDay = false
        attendance.isOvertime = false
        attendance.status = attendance.isLate ? 'late' : 'present'
        attendance.selfieUrl = preservedInPhoto
        attendance.deviceInfo = this.stripPhotoFromDeviceInfo(attendance.deviceInfo, 'check_out')
        attendance.modifiedBy = adminId
        attendance.modifiedAt = DateTime.now()

        if (hasPhotoCols) {
            attendance.checkOutPhoto = null
            if (!attendance.checkInPhoto && preservedInPhoto) {
                attendance.checkInPhoto = preservedInPhoto
            }
        }

        if (Attendance.persistsWorkHours()) {
            attendance.workHours = null
        }

        const auditNote = `[Punch Withdrawn: check_out${reason ? ` - ${reason}` : ''}]`
        const combinedNotes = attendance.notes ? `${attendance.notes} ${auditNote}` : auditNote
        attendance.notes = combinedNotes.slice(0, 500)

        try {
            await attendance.save()
        } catch (error: any) {
            if (!AttendanceService.isUnknownPhotoColumnError(error)) {
                throw error
            }
            AttendanceService.isPhotoColumnsEnsured = false
            delete (attendance.$attributes as any).checkInPhoto
            delete (attendance.$attributes as any).checkOutPhoto
            delete (attendance.$dirty as any).checkInPhoto
            delete (attendance.$dirty as any).checkOutPhoto
            await attendance.save()
        }

        return {
            withdrawn: 'check_out' as const,
            deleted: false,
            attendance_id: attendance.id,
            employee_id: attendance.employeeId,
            date: normalizedDate,
            attendance,
            message: 'Time Out punch withdrawn successfully',
        }
    }

    /**
     * Process manual attendance request
     */
    async processManualRequest(requestId: number, adminId: number, action: 'approved' | 'rejected', reason?: string) {
        const request = await db.from('attendance_regularizations')
            .where('id', requestId)
            .first()

        if (!request) {
            throw new Exception('Request not found', { status: 404 })
        }

        const regService = new RegularizationService()
        await regService.processRequest(requestId, adminId, request.org_id, action, reason)

        return { success: true, action }
    }

    /**
     * Request overtime
     */
    async requestOvertime(employeeId: number, orgId: number, data: {
        date: string,
        hours: number,
        reason: string
    }) {
        const result = await db.table('overtime_requests').insert({
            employee_id: employeeId,
            org_id: orgId,
            date: data.date,
            hours: data.hours,
            reason: data.reason,
            status: 'pending',
            created_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss')
        })

        return result
    }

    /**
     * Get overtime records
     */
    async getOvertimeRecords(employeeId: number) {
        const results = await db.from('overtime_requests')
            .where('employee_id', employeeId)
            .orderBy('date', 'desc')
            .limit(50)

        return results
    }

    /**
     * Validate location (simple distance check)
     */
    async validateLocation(lat: number, lng: number, orgId: number) {
        // Get organization's geo-fence centers
        if (!(await this.hasOrgLocationsTable())) {
            return { valid: true }
        }

        const zones = await db.from('org_locations')
            .where('org_id', orgId)
            .where('is_active', 1)
            .limit(10)

        if (zones.length === 0) {
            // No zones defined - allow all
            return { valid: true }
        }

        for (const zone of zones) {
            const distance = this.calculateDistance(lat, lng, zone.latitude, zone.longitude)
            if (distance <= zone.radius_meters) {
                return {
                    valid: true,
                    zone: {
                        id: zone.id,
                        name: zone.name,
                        center_lat: zone.latitude,
                        center_lng: zone.longitude,
                        radius_meters: zone.radius_meters
                    },
                    distance: Math.round(distance)
                }
            }
        }

        return { valid: false }
    }

    /**
     * Calculate distance between two points (Haversine formula)
     */
    private calculateDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
        const R = 6371000 // Earth's radius in meters
        const dLat = this.toRad(lat2 - lat1)
        const dLng = this.toRad(lng2 - lng1)
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(this.toRad(lat1)) * Math.cos(this.toRad(lat2)) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2)
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
        return R * c
    }

    private toRad(deg: number): number {
        return deg * (Math.PI / 180)
    }

    /**
     * Get geo-fence zones
     */
    async getGeoFenceZones(orgId: number) {
        const zones = await db.from('org_locations')
            .where('org_id', orgId)
            .orderBy('name', 'asc')

        return zones.map((zone) => this.mapZoneRecord(zone))
    }

    async createGeoFenceZone(orgId: number, data: {
        name: string
        latitude: number
        longitude: number
        radius_meters: number
        is_active?: boolean
        address?: string | null
    }) {
        const [id] = await db.table('org_locations').insert({
            org_id: orgId,
            name: data.name,
            latitude: data.latitude,
            longitude: data.longitude,
            radius_meters: data.radius_meters,
            is_active: data.is_active ?? true,
            address: data.address ?? null,
            created_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
            updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
        })

        const created = await db.from('org_locations').where('id', id).first()
        return this.mapZoneRecord(created)
    }

    async updateGeoFenceZone(orgId: number, id: number, data: {
        name?: string
        latitude?: number
        longitude?: number
        radius_meters?: number
        is_active?: boolean
        address?: string | null
    }) {
        const zone = await db.from('org_locations')
            .where('org_id', orgId)
            .where('id', id)
            .first()

        if (!zone) {
            throw new Exception('Geo-fence zone not found', { status: 404 })
        }

        await db.from('org_locations')
            .where('org_id', orgId)
            .where('id', id)
            .update({
                name: data.name ?? zone.name,
                latitude: data.latitude ?? zone.latitude,
                longitude: data.longitude ?? zone.longitude,
                radius_meters: data.radius_meters ?? zone.radius_meters,
                is_active: data.is_active ?? zone.is_active,
                address: data.address ?? zone.address,
                updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
            })

        const updated = await db.from('org_locations').where('id', id).first()
        return this.mapZoneRecord(updated)
    }

    async deleteGeoFenceZone(orgId: number, id: number) {
        const affectedRows = await db.from('org_locations')
            .where('org_id', orgId)
            .where('id', id)
            .delete()

        if (!affectedRows) {
            throw new Exception('Geo-fence zone not found', { status: 404 })
        }

        return { success: true }
    }

    async getGeoFenceSettings(orgId: number) {
        const organization = await db.from('organizations').where('id', orgId).first()

        if (!organization) {
            throw new Exception('Organization not found', { status: 404 })
        }

        return {
            geofence_enabled: Boolean(organization.geofence_enabled ?? false),
            require_geofence_for_all: Boolean(organization.require_geofence_for_all ?? false),
            default_geofence_id: organization.default_geofence_id ?? null,
            zones: await this.getGeoFenceZones(orgId),
        }
    }

    async updateGeoFenceSettings(orgId: number, data: {
        geofence_enabled?: boolean
        require_geofence_for_all?: boolean
        default_geofence_id?: number | null
    }) {
        const organization = await db.from('organizations').where('id', orgId).first()

        if (!organization) {
            throw new Exception('Organization not found', { status: 404 })
        }

        if (data.default_geofence_id !== undefined && data.default_geofence_id !== null) {
            const zone = await db.from('org_locations')
                .where('org_id', orgId)
                .where('id', data.default_geofence_id)
                .first()

            if (!zone) {
                throw new Exception('Default geo-fence zone not found', { status: 404 })
            }
        }

        const payload: Record<string, any> = {}
        if (data.geofence_enabled !== undefined) {
            payload.geofence_enabled = data.geofence_enabled
        }
        if (data.require_geofence_for_all !== undefined) {
            payload.require_geofence_for_all = data.require_geofence_for_all
        }
        if (data.default_geofence_id !== undefined) {
            payload.default_geofence_id = data.default_geofence_id
        }

        if (Object.keys(payload).length > 0) {
            try {
                await db.from('organizations').where('id', orgId).update(payload)
            } catch {
                // Keep the API stable for older databases that do not yet have geofence columns.
            }
        }

        return this.getGeoFenceSettings(orgId)
    }

    /**
     * Get all attendance (admin)
     */
    async getAllAttendance(orgId: number, filters: {
        startDate?: string,
        endDate?: string,
        employeeId?: number,
        departmentId?: number,
        status?: string
    }) {
        await AttendanceService.ensureAttendancePhotoColumns()
        let query = Attendance.query()
            .where('org_id', orgId)
            .preload('employee', (q) => {
                q.select('id', 'first_name', 'last_name', 'email', 'employee_code', 'avatar', 'department_id', 'designation_id')
                q.preload('department')
                q.preload('designation')
            })
            .preload('shift')

        if (filters.startDate) {
            query = query.whereRaw('DATE(attendance_date) >= ?', [filters.startDate])
        }
        if (filters.endDate) {
            query = query.whereRaw('DATE(attendance_date) <= ?', [filters.endDate])
        }
        if (filters.employeeId) {
            query = query.where('employee_id', filters.employeeId)
        }
        if (filters.departmentId) {
            query = query.whereHas('employee', (empQuery) => {
                empQuery.where('department_id', filters.departmentId!)
            })
        }
        if (filters.status) {
            query = query.where('status', filters.status)
        }

        return await query.orderBy('attendance_date', 'desc').orderBy('id', 'desc').limit(500)
    }

    /**
     * Get today's all attendance (admin)
     */
    async getTodayAllAttendance(orgId: number) {
        await AttendanceService.ensureAttendancePhotoColumns()
        const today = DateTime.now().toISODate()!

        return await Attendance.query()
            .where('org_id', orgId)
            .whereRaw('DATE(attendance_date) = ?', [today])
            .preload('employee', (query) => {
                query.select('id', 'first_name', 'last_name', 'email', 'employee_code', 'avatar', 'department_id', 'designation_id')
                query.preload('department')
                query.preload('designation')
            })
            .preload('shift')
            .orderBy('check_in', 'asc')
    }

    /**
     * Get shifts
     */
    async getShifts(orgId: number) {
        await AttendanceService.ensureShiftsTable()

        const shifts = await db.from('shifts')
            .where('org_id', orgId)
            .orderBy('start_time', 'asc')

        return shifts.map((shift) => this.mapShiftRecord(shift))
    }

    async createShift(orgId: number, data: {
        name: string
        start_time: string
        end_time: string
        grace_time?: number
        is_active?: boolean
    }) {
        await AttendanceService.ensureShiftsTable()

        const hasLegacyName = await db
            .connection()
            .schema.hasColumn('shifts', 'name')
            .catch(() => false)
        const hasLegacyGraceTime = await db
            .connection()
            .schema.hasColumn('shifts', 'grace_time')
            .catch(() => false)

        const [id] = await db.table('shifts').insert({
            org_id: orgId,
            shift_name: data.name,
            ...(hasLegacyName ? { name: data.name } : {}),
            start_time: data.start_time,
            end_time: data.end_time,
            grace_minutes: data.grace_time ?? 0,
            ...(hasLegacyGraceTime ? { grace_time: data.grace_time ?? 0 } : {}),
            is_active: data.is_active ?? true,
        })

        const created = await db.from('shifts').where('id', id).first()
        return this.mapShiftRecord(created)
    }

    async updateShift(orgId: number, id: number, data: {
        name?: string
        start_time?: string
        end_time?: string
        grace_time?: number
        is_active?: boolean
    }) {
        await AttendanceService.ensureShiftsTable()

        const shift = await db.from('shifts')
            .where('org_id', orgId)
            .where('id', id)
            .first()

        if (!shift) {
            throw new Exception('Shift not found', { status: 404 })
        }

        const hasLegacyName = await db
            .connection()
            .schema.hasColumn('shifts', 'name')
            .catch(() => false)
        const hasLegacyGraceTime = await db
            .connection()
            .schema.hasColumn('shifts', 'grace_time')
            .catch(() => false)

        const nextName = data.name ?? shift.shift_name ?? shift.name
        const nextGrace = data.grace_time ?? shift.grace_minutes ?? shift.grace_time ?? 0

        await db.from('shifts')
            .where('org_id', orgId)
            .where('id', id)
            .update({
                shift_name: nextName,
                ...(hasLegacyName ? { name: nextName } : {}),
                start_time: data.start_time ?? shift.start_time,
                end_time: data.end_time ?? shift.end_time,
                grace_minutes: nextGrace,
                ...(hasLegacyGraceTime ? { grace_time: nextGrace } : {}),
                is_active: data.is_active ?? shift.is_active,
            })

        const updated = await db.from('shifts').where('id', id).first()
        return this.mapShiftRecord(updated)
    }

    async getShiftAssignments(
        orgId: number,
        filters: {
            search?: string
            fromDate?: string
            toDate?: string
            employeeId?: number
            start?: number
            end?: number
        } = {}
    ) {
        await AttendanceService.ensureShiftsTable()
        await AttendanceService.ensureEmployeeShiftsTable()

        const hasId = await db.connection().schema.hasColumn('employee_shifts', 'id').catch(() => false)
        const hasEffectiveFrom = await db.connection().schema.hasColumn('employee_shifts', 'effective_from').catch(() => false)
        const hasEffectiveTo = await db.connection().schema.hasColumn('employee_shifts', 'effective_to').catch(() => false)
        const hasAssignedAt = await db.connection().schema.hasColumn('employee_shifts', 'assigned_at').catch(() => false)

        const query = db
            .from('employee_shifts as es')
            .join('employees as e', 'e.id', 'es.employee_id')
            .join('shifts as s', 's.id', 'es.shift_id')
            .where('e.org_id', orgId)
            .where('s.org_id', orgId)
            .select(
                hasId ? 'es.id as id' : db.raw('0 as id'),
                'es.employee_id as employee_id',
                'es.shift_id as shift_id',
                hasEffectiveFrom ? 'es.effective_from as effective_from' : db.raw('NULL as effective_from'),
                hasEffectiveTo ? 'es.effective_to as effective_to' : db.raw('NULL as effective_to'),
                hasAssignedAt ? 'es.assigned_at as assigned_at' : db.raw('NULL as assigned_at'),
                'e.first_name as first_name',
                'e.last_name as last_name',
                'e.employee_code as employee_code',
                's.*'
            )

        // Re-select unambiguous columns for id / shift fields
        query.clearSelect()
        const selectFields: any[] = [
            hasId ? 'es.id as assignment_id' : db.raw('0 as assignment_id'),
            'es.employee_id as employee_id',
            'es.shift_id as shift_id',
            hasEffectiveFrom ? 'es.effective_from as effective_from' : db.raw('NULL as effective_from'),
            hasEffectiveTo ? 'es.effective_to as effective_to' : db.raw('NULL as effective_to'),
            hasAssignedAt ? 'es.assigned_at as assigned_at' : db.raw('NULL as assigned_at'),
            'e.first_name as first_name',
            'e.last_name as last_name',
            'e.employee_code as employee_code',
            's.start_time as start_time',
            's.end_time as end_time',
        ]
        const hasShiftName = await db.connection().schema.hasColumn('shifts', 'shift_name').catch(() => false)
        const hasLegacyName = await db.connection().schema.hasColumn('shifts', 'name').catch(() => false)
        if (hasShiftName) selectFields.push('s.shift_name as shift_name')
        if (hasLegacyName) selectFields.push('s.name as legacy_shift_name')
        query.select(...selectFields)

        if (filters.employeeId && Number.isFinite(Number(filters.employeeId))) {
            query.where('es.employee_id', Number(filters.employeeId))
        }
        if (filters.fromDate && hasEffectiveFrom) {
            query.where('es.effective_from', '>=', filters.fromDate)
        }
        if (filters.toDate && hasEffectiveFrom) {
            query.where('es.effective_from', '<=', filters.toDate)
        }
        if (filters.search && filters.search.trim()) {
            const term = `%${filters.search.trim().toLowerCase()}%`
            query.where((builder) => {
                builder
                    .whereRaw('LOWER(e.first_name) LIKE ?', [term])
                    .orWhereRaw('LOWER(e.last_name) LIKE ?', [term])
                    .orWhereRaw('LOWER(COALESCE(e.employee_code, \'\')) LIKE ?', [term])
                if (hasShiftName) {
                    builder.orWhereRaw('LOWER(COALESCE(s.shift_name, \'\')) LIKE ?', [term])
                }
                if (hasLegacyName) {
                    builder.orWhereRaw('LOWER(COALESCE(s.name, \'\')) LIKE ?', [term])
                }
            })
        }

        if (hasEffectiveFrom) {
            query.orderBy('es.effective_from', 'desc')
        }
        if (hasId) {
            query.orderBy('es.id', 'desc')
        }

        const start = Number(filters.start ?? 0)
        const end = Number(filters.end ?? 0)
        if (Number.isFinite(end) && end > start) {
            query.offset(Math.max(0, start)).limit(Math.min(500, end - start))
        } else {
            query.limit(250)
        }

        const rows = await query
        return rows.map((row: any, idx: number) => {
            const shiftName = row.shift_name ?? row.legacy_shift_name ?? 'Shift'
            const fromDate = row.effective_from ? String(row.effective_from).slice(0, 10) : ''
            const toDate = row.effective_to ? String(row.effective_to).slice(0, 10) : ''
            return {
                id: Number(row.assignment_id) || idx + 1,
                employeeId: Number(row.employee_id),
                shiftId: Number(row.shift_id),
                employeeCode: String(row.employee_code ?? ''),
                empName: `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim() || 'Employee',
                defaultShift: '—',
                newShift: shiftName,
                date: fromDate && toDate ? `${fromDate} → ${toDate}` : fromDate || 'Ongoing',
                effectiveFrom: fromDate || null,
                effectiveTo: toDate || null,
                timeIn: String(row.start_time ?? '').slice(0, 5),
                timeOut: String(row.end_time ?? '').slice(0, 5),
            }
        })
    }

    async assignShifts(
        orgId: number,
        data: {
            empList?: number[]
            applyToAll?: boolean
            shiftRotArray: Array<{
                scheduledate: string
                scheduledateto?: string | null
                shiftid: number
            }>
        }
    ) {
        await AttendanceService.ensureShiftsTable()
        await AttendanceService.ensureEmployeeShiftsTable()

        if (!Array.isArray(data.shiftRotArray) || data.shiftRotArray.length === 0) {
            throw new Exception('At least one shift rotation is required', { status: 400 })
        }

        // Resolve target employees strictly within orgId
        let targetEmployees: Array<{ id: number }> = []
        if (data.applyToAll) {
            targetEmployees = await db
                .from('employees')
                .where('org_id', orgId)
                .where('status', 'active')
                .select('id')
        } else {
            const rawIds = [...new Set((data.empList || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
            if (rawIds.length === 0) {
                throw new Exception('Select at least one employee or choose Apply to entire organization', { status: 400 })
            }
            targetEmployees = await db
                .from('employees')
                .where('org_id', orgId)
                .whereIn('id', rawIds)
                .select('id')
        }

        if (targetEmployees.length === 0) {
            throw new Exception('No valid employees found in your organization', { status: 404 })
        }

        const shiftIds = [...new Set(data.shiftRotArray.map((r) => Number(r.shiftid)).filter((id) => Number.isInteger(id) && id > 0))]
        const validShifts = await db
            .from('shifts')
            .where('org_id', orgId)
            .whereIn('id', shiftIds)
            .select('id')
        const validShiftSet = new Set(validShifts.map((s: any) => Number(s.id)))

        for (const rot of data.shiftRotArray) {
            if (!validShiftSet.has(Number(rot.shiftid))) {
                throw new Exception('One or more selected shifts do not exist in your organization', { status: 404 })
            }
            const fromDate = String(rot.scheduledate || '').trim()
            if (!fromDate || !DateTime.fromISO(fromDate).isValid) {
                throw new Exception('A valid From Date is required for each shift assignment', { status: 400 })
            }
            const toDate = rot.scheduledateto ? String(rot.scheduledateto).trim() : null
            if (toDate) {
                if (!DateTime.fromISO(toDate).isValid) {
                    throw new Exception('Invalid To Date provided', { status: 400 })
                }
                if (toDate < fromDate) {
                    throw new Exception('To Date cannot be earlier than From Date', { status: 400 })
                }
            }
        }

        const hasEffectiveFrom = await db.connection().schema.hasColumn('employee_shifts', 'effective_from').catch(() => false)
        const hasEffectiveTo = await db.connection().schema.hasColumn('employee_shifts', 'effective_to').catch(() => false)
        const hasAssignedAt = await db.connection().schema.hasColumn('employee_shifts', 'assigned_at').catch(() => false)

        const employeeIds = targetEmployees.map((e) => Number(e.id))
        const nowStr = DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss')
        let assignedCount = 0

        await db.transaction(async (trx) => {
            for (const rot of data.shiftRotArray) {
                const shiftId = Number(rot.shiftid)
                const fromDate = String(rot.scheduledate).trim().slice(0, 10)
                const toDate = rot.scheduledateto ? String(rot.scheduledateto).trim().slice(0, 10) : null

                for (const employeeId of employeeIds) {
                    // Close any prior open-ended assignment that started before this permanent/new shift
                    if (hasEffectiveFrom && hasEffectiveTo && !toDate) {
                        const prevDay = DateTime.fromISO(fromDate).minus({ days: 1 }).toISODate()!
                        await trx
                            .from('employee_shifts')
                            .where('employee_id', employeeId)
                            .whereNull('effective_to')
                            .where('effective_from', '<', fromDate)
                            .update({ effective_to: prevDay })
                    }

                    // Remove exact duplicate starting on the same date so re-assigning updates cleanly
                    if (hasEffectiveFrom) {
                        await trx
                            .from('employee_shifts')
                            .where('employee_id', employeeId)
                            .where('effective_from', fromDate)
                            .delete()
                    }

                    const insertPayload: Record<string, any> = {
                        employee_id: employeeId,
                        shift_id: shiftId,
                    }
                    if (hasEffectiveFrom) insertPayload.effective_from = fromDate
                    if (hasEffectiveTo) insertPayload.effective_to = toDate
                    if (hasAssignedAt) insertPayload.assigned_at = nowStr

                    await trx.table('employee_shifts').insert(insertPayload)
                    assignedCount++
                }
            }
        })

        return {
            employeeCount: employeeIds.length,
            assignedCount,
        }
    }

    async deleteShiftAssignment(orgId: number, id: number) {
        await AttendanceService.ensureEmployeeShiftsTable()
        const hasId = await db.connection().schema.hasColumn('employee_shifts', 'id').catch(() => false)
        if (!hasId) {
            throw new Exception('Deleting individual shift assignments is not supported on this table schema', { status: 400 })
        }

        const existing = await db
            .from('employee_shifts as es')
            .join('employees as e', 'e.id', 'es.employee_id')
            .where('es.id', id)
            .where('e.org_id', orgId)
            .select('es.id')
            .first()

        if (!existing) {
            throw new Exception('Shift assignment not found in your organization', { status: 404 })
        }

        await db.from('employee_shifts').where('id', id).delete()
        return { success: true }
    }

    public static async applyApprovedShiftChangeRequest(
        orgId: number,
        employeeId: number,
        request: {
            title?: string | null
            requestDate?: string | null
            startDate?: string | null
            endDate?: string | null
            meta?: Record<string, any> | null
        }
    ): Promise<boolean> {
        try {
            const title = String(request.title || '').trim()
            const isShiftChange =
                title.toLowerCase().startsWith('shift change:') ||
                Number(request.meta?.shiftId ?? 0) > 0
            if (!isShiftChange) return false

            await AttendanceService.ensureShiftsTable()
            await AttendanceService.ensureEmployeeShiftsTable()

            let targetShiftId = Number(request.meta?.shiftId ?? 0) || null

            if (targetShiftId) {
                const shiftRow = await db
                    .from('shifts')
                    .where('org_id', orgId)
                    .where('id', targetShiftId)
                    .select('id')
                    .first()
                if (!shiftRow) targetShiftId = null
            }

            if (!targetShiftId && title.toLowerCase().startsWith('shift change:')) {
                const shiftName = title.slice('shift change:'.length).trim().toLowerCase()
                if (shiftName) {
                    const hasShiftName = await db.connection().schema.hasColumn('shifts', 'shift_name').catch(() => false)
                    const hasLegacyName = await db.connection().schema.hasColumn('shifts', 'name').catch(() => false)
                    const shiftQuery = db.from('shifts').where('org_id', orgId)
                    shiftQuery.where((builder) => {
                        if (hasShiftName) {
                            builder.whereRaw('LOWER(shift_name) = ?', [shiftName])
                        }
                        if (hasLegacyName) {
                            builder.orWhereRaw('LOWER(name) = ?', [shiftName])
                        }
                    })
                    const matchedShift = await shiftQuery.select('id').first()
                    if (matchedShift) {
                        targetShiftId = Number(matchedShift.id)
                    }
                }
            }

            if (!targetShiftId) {
                return false
            }

            const effectiveFrom =
                String(request.startDate || request.requestDate || DateTime.now().toISODate()).slice(0, 10)
            const effectiveTo = request.endDate ? String(request.endDate).slice(0, 10) : effectiveFrom

            const service = new AttendanceService()
            await service.assignShifts(orgId, {
                empList: [employeeId],
                shiftRotArray: [
                    {
                        scheduledate: effectiveFrom,
                        scheduledateto: effectiveTo >= effectiveFrom ? effectiveTo : effectiveFrom,
                        shiftid: targetShiftId,
                    },
                ],
            })
            return true
        } catch (error) {
            console.warn('[AttendanceService] applyApprovedShiftChangeRequest warning:', error)
            return false
        }
    }

    async deleteShift(orgId: number, id: number) {
        const affectedRows = await db.from('shifts')
            .where('org_id', orgId)
            .where('id', id)
            .delete()

        if (!affectedRows) {
            throw new Exception('Shift not found', { status: 404 })
        }

        return { success: true }
    }

    /**
     * Process manual attendance (admin)
     */
    async processManualAttendance(requestId: number, action: 'approved' | 'rejected', reason?: string, adminId?: number) {
        return this.processManualRequest(requestId, adminId || 0, action, reason)
    }
}

