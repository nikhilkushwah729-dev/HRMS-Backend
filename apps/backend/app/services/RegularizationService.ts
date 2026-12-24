import AttendanceRegularization from '#models/attendance_regularization'
import Attendance from '#models/attendance'
import Payroll from '#models/payroll'
import { DateTime } from 'luxon'
import { Exception } from '@adonisjs/core/exceptions'
import db from '@adonisjs/lucid/services/db'

type RegularizationColumnSpec = {
    name: 'check_in' | 'check_out' | 'admin_notes' | 'rejection_reason' | 'updated_at'
    sqlDefinition: string
    addToTable: (table: any) => void
}

const REQUIRED_REGULARIZATION_COLUMNS: RegularizationColumnSpec[] = [
    {
        name: 'check_in',
        sqlDefinition: 'TIME NULL',
        addToTable: (table) => table.time('check_in').nullable(),
    },
    {
        name: 'check_out',
        sqlDefinition: 'TIME NULL',
        addToTable: (table) => table.time('check_out').nullable(),
    },
    {
        name: 'admin_notes',
        sqlDefinition: 'TEXT NULL',
        addToTable: (table) => table.text('admin_notes').nullable(),
    },
    {
        name: 'rejection_reason',
        sqlDefinition: 'TEXT NULL',
        addToTable: (table) => table.text('rejection_reason').nullable(),
    },
    {
        name: 'updated_at',
        sqlDefinition: 'TIMESTAMP NULL',
        addToTable: (table) => table.timestamp('updated_at').nullable(),
    },
]

export default class RegularizationService {
    private static isSchemaEnsured = false
    private static schemaEnsurePromise: Promise<boolean> | null = null

    private static async hasRegularizationColumn(
        columnName: RegularizationColumnSpec['name']
    ): Promise<boolean> {
        try {
            await db.rawQuery(`SELECT ${columnName} FROM attendance_regularizations LIMIT 0`)
            return true
        } catch {
            return false
        }
    }

    public static async ensureRegularizationSchema(): Promise<boolean> {
        if (RegularizationService.isSchemaEnsured) return true
        if (RegularizationService.schemaEnsurePromise) {
            return RegularizationService.schemaEnsurePromise
        }

        RegularizationService.schemaEnsurePromise = (async () => {
            try {
                const isSqlite =
                    db.connection().dialect.name.includes('sqlite') ||
                    process.env.DB_CONNECTION === 'sqlite'

                const missingCols: RegularizationColumnSpec[] = []
                for (const col of REQUIRED_REGULARIZATION_COLUMNS) {
                    const exists = await RegularizationService.hasRegularizationColumn(col.name)
                    if (!exists) missingCols.push(col)
                }

                if (missingCols.length > 0) {
                    const hasTable = await db
                        .connection()
                        .schema.hasTable('attendance_regularizations')
                        .catch(() => false)
                    if (!hasTable) return false

                    if (!isSqlite && missingCols.length > 1) {
                        const addClauses = missingCols
                            .map((col) => `ADD COLUMN \`${col.name}\` ${col.sqlDefinition}`)
                            .join(', ')
                        try {
                            await db.rawQuery(
                                `ALTER TABLE attendance_regularizations ${addClauses};`
                            )
                        } catch {
                            // Fall back to per-column alterations below
                        }
                    }

                    for (const col of missingCols) {
                        const existsNow = await RegularizationService.hasRegularizationColumn(
                            col.name
                        )
                        if (existsNow) continue
                        try {
                            await db.rawQuery(
                                `ALTER TABLE attendance_regularizations ADD COLUMN ${col.name} ${col.sqlDefinition};`
                            )
                        } catch {
                            try {
                                await db
                                    .connection()
                                    .schema.alterTable('attendance_regularizations', (table) => {
                                        col.addToTable(table)
                                    })
                            } catch {}
                        }
                    }
                }

                if (!isSqlite) {
                    try {
                        const result: any = await db.rawQuery(
                            "SHOW COLUMNS FROM attendance_regularizations WHERE Field IN ('type', 'status')"
                        )
                        const rows: Array<{ Field: string; Type: string }> = Array.isArray(result)
                            ? result[0] || []
                            : result?.rows || []

                        for (const row of rows) {
                            const colType = String(row.Type || '').toLowerCase()
                            if (row.Field === 'type' && colType.startsWith('enum(')) {
                                await db.rawQuery(
                                    "ALTER TABLE attendance_regularizations MODIFY `type` VARCHAR(50) NOT NULL DEFAULT 'missed_punch'"
                                )
                            } else if (row.Field === 'status' && colType.startsWith('enum(')) {
                                await db.rawQuery(
                                    "ALTER TABLE attendance_regularizations MODIFY `status` VARCHAR(30) NOT NULL DEFAULT 'pending'"
                                )
                            }
                        }
                    } catch (error) {
                        console.warn(
                            '[RegularizationService] Failed to widen type/status columns:',
                            error
                        )
                    }
                }

                let allPresent = true
                for (const col of REQUIRED_REGULARIZATION_COLUMNS) {
                    const exists = await RegularizationService.hasRegularizationColumn(col.name)
                    if (!exists) {
                        allPresent = false
                        break
                    }
                }

                if (allPresent) {
                    RegularizationService.isSchemaEnsured = true
                }
                return allPresent
            } catch (error) {
                console.warn('[RegularizationService] ensureRegularizationSchema warning:', error)
                return false
            } finally {
                if (!RegularizationService.isSchemaEnsured) {
                    RegularizationService.schemaEnsurePromise = null
                }
            }
        })()

        return RegularizationService.schemaEnsurePromise
    }

    private async isPayrollLockedForPeriod(orgId: number, employeeId: number, month: number, year: number): Promise<boolean> {
        try {
            const lockedRecord = await Payroll.query()
                .where('org_id', orgId)
                .where('month', month)
                .where('year', year)
                .where((q) => {
                    q.where('employee_id', employeeId).orWhere('is_locked', true)
                })
                .where((q) => {
                    q.where('is_locked', true).orWhereIn('status', ['processed', 'paid'])
                })
                .first()
            return !!lockedRecord
        } catch {
            return false
        }
    }

    /**
     * Submit a regularization request
     */
    async submitRequest(employeeId: number, orgId: number, data: any) {
        await RegularizationService.ensureRegularizationSchema()

        const rawDate = data.date || data.regularizationDate
        if (!rawDate) {
            throw new Exception('Date is required for regularization', { status: 400 })
        }

        const date = DateTime.fromISO(String(rawDate))
        if (!date.isValid) {
            throw new Exception('Invalid date provided for regularization', { status: 400 })
        }

        // Attendance locking: prevent changes if payroll has been processed or paid for this month
        const isPayrollLocked = await this.isPayrollLockedForPeriod(orgId, employeeId, date.month, date.year)
        if (isPayrollLocked) {
            throw new Exception('Attendance for this period is locked because payroll has already been processed or paid', { status: 400 })
        }

        const checkIn = data.checkIn || data.check_in || null
        const checkOut = data.checkOut || data.check_out || null

        // Check if an existing attendance record exists for this employee and date
        let attendanceId = data.attendanceId ? Number(data.attendanceId) : null
        if (!attendanceId) {
            const existingAttendance = await Attendance.query()
                .where('employee_id', employeeId)
                .where('org_id', orgId)
                .where('attendance_date', date.toISODate()!)
                .first()

            if (existingAttendance) {
                attendanceId = existingAttendance.id
            }
        }

        return await AttendanceRegularization.create({
            employeeId,
            orgId,
            attendanceId,
            regularizationDate: date,
            checkIn: checkIn ? String(checkIn).trim() : null,
            checkOut: checkOut ? String(checkOut).trim() : null,
            type: data.type || 'missed_punch',
            reason: String(data.reason || '').trim(),
            status: 'pending',
        })
    }

    /**
     * Employee withdraws a pending attendance/regularization request
     */
    async withdrawRequest(requestId: number, employeeId: number, orgId: number, reason?: string) {
        await RegularizationService.ensureRegularizationSchema()

        const request = await AttendanceRegularization.query()
            .where('id', requestId)
            .where('org_id', orgId)
            .first()

        if (!request) {
            throw new Exception('Attendance request not found in your organization', { status: 404 })
        }

        if (request.employeeId !== employeeId) {
            throw new Exception('You can only withdraw your own attendance request', { status: 403 })
        }

        if (request.status !== 'pending') {
            throw new Exception(`Only pending attendance requests can be withdrawn (current status: ${request.status})`, { status: 400 })
        }

        const regMonth = request.regularizationDate instanceof DateTime
            ? request.regularizationDate.month
            : DateTime.fromISO(String(request.regularizationDate)).month
        const regYear = request.regularizationDate instanceof DateTime
            ? request.regularizationDate.year
            : DateTime.fromISO(String(request.regularizationDate)).year

        const isPayrollLocked = await this.isPayrollLockedForPeriod(orgId, request.employeeId, regMonth, regYear)
        if (isPayrollLocked) {
            throw new Exception('Cannot withdraw request: attendance for this period is locked because payroll has already been processed or paid', { status: 400 })
        }

        request.status = 'withdrawn'
        request.rejectionReason = reason?.trim() || 'Withdrawn by employee'
        request.approvedBy = null
        request.approvedAt = null

        await request.save()
        await request.load('employee')
        return request
    }

    /**
     * Approve/Reject a request with strict tenant isolation and full attendance synchronization
     */
    async processRequest(requestId: number, adminId: number, orgId: number, status: 'approved' | 'rejected', notes?: string) {
        await RegularizationService.ensureRegularizationSchema()

        const request = await AttendanceRegularization.query()
            .where('id', requestId)
            .where('org_id', orgId)
            .first()

        if (!request) {
            throw new Exception('Regularization request not found in your organization', { status: 404 })
        }

        if (request.status !== 'pending') {
            throw new Exception(`Only pending regularization requests can be processed (current status: ${request.status})`, { status: 400 })
        }

        // Attendance locking: ensure approval cannot alter attendance if payroll has already been locked/processed
        const regMonth = request.regularizationDate instanceof DateTime
            ? request.regularizationDate.month
            : DateTime.fromISO(String(request.regularizationDate)).month
        const regYear = request.regularizationDate instanceof DateTime
            ? request.regularizationDate.year
            : DateTime.fromISO(String(request.regularizationDate)).year

        const isPayrollLocked = await this.isPayrollLockedForPeriod(orgId, request.employeeId, regMonth, regYear)
        if (isPayrollLocked) {
            throw new Exception('Cannot process regularization: attendance for this period is locked because payroll has already been processed or paid', { status: 400 })
        }

        request.status = status
        request.adminNotes = notes || null
        if (status === 'rejected') {
            request.rejectionReason = notes || null
        }
        request.approvedBy = adminId
        request.approvedAt = DateTime.now()

        // If approved, create or update the attendance record with authoritative timestamps
        if (status === 'approved') {
            const dateStr = request.regularizationDate instanceof DateTime
                ? request.regularizationDate.toISODate()!
                : DateTime.fromISO(String(request.regularizationDate)).toISODate()!

            let attendance = request.attendanceId ? await Attendance.find(request.attendanceId) : null
            if (!attendance) {
                attendance = await Attendance.query()
                    .where('employee_id', request.employeeId)
                    .where('org_id', orgId)
                    .where('attendance_date', dateStr)
                    .first()
            }

            const checkInTimeStr = request.checkIn || '09:00:00'
            const checkOutTimeStr = request.checkOut || '18:00:00'

            const formattedCheckInTime = checkInTimeStr.length === 5 ? `${checkInTimeStr}:00` : checkInTimeStr
            const formattedCheckOutTime = checkOutTimeStr.length === 5 ? `${checkOutTimeStr}:00` : checkOutTimeStr

            const parsedCheckIn = DateTime.fromISO(`${dateStr}T${formattedCheckInTime}`)
            let parsedCheckOut = DateTime.fromISO(`${dateStr}T${formattedCheckOutTime}`)

            // Overnight shift handling: if check-out time is earlier than check-in time, rolls over to next morning
            if (parsedCheckIn.isValid && parsedCheckOut.isValid && parsedCheckOut < parsedCheckIn) {
                parsedCheckOut = parsedCheckOut.plus({ days: 1 })
            }

            let calculatedWorkHours = 8
            if (parsedCheckIn.isValid && parsedCheckOut.isValid) {
                const diff = parsedCheckOut.diff(parsedCheckIn, ['hours', 'minutes']).toObject()
                const hours = (diff.hours || 0) + (diff.minutes || 0) / 60
                calculatedWorkHours = Math.max(0, parseFloat(hours.toFixed(2)))
            }

            const isHalfDay = request.type === 'half_day' || (calculatedWorkHours > 0 && calculatedWorkHours < 4)
            const isOvertime = request.type === 'overtime' || calculatedWorkHours > 9

            if (attendance) {
                if (parsedCheckIn.isValid) {
                    attendance.checkIn = parsedCheckIn
                }
                if (parsedCheckOut.isValid && request.checkOut) {
                    attendance.checkOut =
                        attendance.checkIn && parsedCheckOut <= attendance.checkIn
                            ? attendance.checkIn.plus({ seconds: 1 })
                            : parsedCheckOut
                }
                if (calculatedWorkHours > 0 && Attendance.persistsWorkHours()) {
                    attendance.workHours = calculatedWorkHours
                }
                const effectiveWorkHours = calculatedWorkHours > 0
                    ? calculatedWorkHours
                    : Number(attendance.workHours || 0)
                const breakHours = Number(attendance.totalBreakMin || 0) / 60
                attendance.netWorkHours = Math.max(0, parseFloat((effectiveWorkHours - breakHours).toFixed(2)))

                // Status preservation and policy mapping:
                if (isHalfDay) {
                    attendance.status = 'half_day'
                    attendance.isHalfDay = true
                } else if (request.type === 'late_arrival') {
                    // Regularization explicitly requested to excuse late arrival
                    attendance.isLate = false
                    attendance.status = 'present'
                } else if (attendance.isLate) {
                    // Preserves late status when regularizing missed punches or other requests
                    attendance.status = 'late'
                } else {
                    attendance.status = 'present'
                }

                if (isOvertime) {
                    attendance.isOvertime = true
                }

                attendance.source = 'manual'
                attendance.modifiedBy = adminId
                attendance.modifiedAt = DateTime.now()
                await attendance.save()
                if (!Attendance.persistsWorkHours() && calculatedWorkHours > 0) {
                    attendance.$attributes.workHours = calculatedWorkHours
                    attendance.$original.workHours = calculatedWorkHours
                }
            } else {
                let initialStatus: 'present' | 'half_day' | 'late' = 'present'
                if (isHalfDay) {
                    initialStatus = 'half_day'
                }

                const createCheckIn = parsedCheckIn.isValid ? parsedCheckIn : DateTime.fromISO(`${dateStr}T09:00:00`)
                const rawCreateCheckOut = parsedCheckOut.isValid ? parsedCheckOut : DateTime.fromISO(`${dateStr}T18:00:00`)
                const createCheckOut = rawCreateCheckOut <= createCheckIn
                    ? createCheckIn.plus({ hours: 9 })
                    : rawCreateCheckOut

                attendance = await Attendance.create({
                    employeeId: request.employeeId,
                    orgId: request.orgId,
                    attendanceDate: DateTime.fromISO(dateStr),
                    checkIn: createCheckIn,
                    checkOut: createCheckOut,
                    ...(Attendance.persistsWorkHours() ? { workHours: calculatedWorkHours } : {}),
                    netWorkHours: calculatedWorkHours,
                    status: initialStatus,
                    isLate: false,
                    isHalfDay: isHalfDay,
                    isOvertime: isOvertime,
                    totalBreakMin: 0,
                    source: 'manual',
                    notes: `Regularized: ${request.reason}`,
                    modifiedBy: adminId,
                    modifiedAt: DateTime.now(),
                })
                if (!Attendance.persistsWorkHours()) {
                    attendance.$attributes.workHours = calculatedWorkHours
                    attendance.$original.workHours = calculatedWorkHours
                }
            }

            request.attendanceId = attendance.id
        }

        await request.save()
        return request
    }

    /**
     * Get regularization requests with rich filtering
     */
    async getRequests(orgId: number, filters: {
        employeeId?: number
        status?: string
        type?: string
        startDate?: string
        endDate?: string
    }) {
        await RegularizationService.ensureRegularizationSchema()

        let query = AttendanceRegularization.query()
            .where('org_id', orgId)
            .preload('employee')
            .orderBy('created_at', 'desc')

        if (filters.employeeId) {
            query = query.where('employee_id', filters.employeeId)
        }
        if (filters.status) {
            query = query.where('status', filters.status)
        }
        if (filters.type) {
            query = query.where('type', filters.type)
        }
        if (filters.startDate) {
            query = query.where('regularization_date', '>=', filters.startDate)
        }
        if (filters.endDate) {
            query = query.where('regularization_date', '<=', filters.endDate)
        }

        return await query
    }

    /**
     * Get pending requests for org (backward compatibility)
     */
    async getPendingRequests(orgId: number) {
        return this.getRequests(orgId, { status: 'pending' })
    }
}
