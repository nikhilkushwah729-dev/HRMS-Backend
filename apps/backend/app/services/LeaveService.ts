import Leave from '#models/leave'
import Employee from '#models/employee'
import Holiday from '#models/holiday'
import LeaveType from '#models/leave_type'
import { Exception } from '@adonisjs/core/exceptions'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'

export default class LeaveService {
    private balanceColors = ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0891b2']

    private defaultLeaveTypes = [
        {
            typeName: 'Casual Leave',
            daysAllowed: 12,
            carryForward: false,
            maxCarryDays: 0,
            isPaid: true,
            requiresDoc: false,
        },
        {
            typeName: 'Sick Leave',
            daysAllowed: 8,
            carryForward: false,
            maxCarryDays: 0,
            isPaid: true,
            requiresDoc: true,
        },
        {
            typeName: 'Earned Leave',
            daysAllowed: 15,
            carryForward: true,
            maxCarryDays: 30,
            isPaid: true,
            requiresDoc: false,
        },
    ]

    private leaveBalancesTableEnsured = false
    private leavesSchemaEnsured = false

    /**
     * Ensure leaves table has half-day & withdrawal columns on legacy TiDB/MySQL schemas.
     */
    async ensureLeavesSchema(): Promise<void> {
        if (this.leavesSchemaEnsured) return
        const hasTable = await db.connection().schema.hasTable('leaves')
        if (!hasTable) return

        const hasDurationType = await db.connection().schema.hasColumn('leaves', 'duration_type')
        const hasHalfDaySession = await db.connection().schema.hasColumn('leaves', 'half_day_session')
        const hasRejectionNote = await db.connection().schema.hasColumn('leaves', 'rejection_note')
        const hasCancelledBy = await db.connection().schema.hasColumn('leaves', 'cancelled_by')
        const hasCancelledAt = await db.connection().schema.hasColumn('leaves', 'cancelled_at')

        if (!hasDurationType || !hasHalfDaySession || !hasRejectionNote || !hasCancelledBy || !hasCancelledAt) {
            await db.connection().schema.alterTable('leaves', (table) => {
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
        this.leavesSchemaEnsured = true
    }

    /**
     * Ensure leave_balances exists even on TiDB/MySQL environments where migration wasn't run yet.
     */
    async ensureLeaveBalancesTable(): Promise<void> {
        if (this.leaveBalancesTableEnsured) return
        const hasTable = await db.connection().schema.hasTable('leave_balances')
        if (!hasTable) {
            await db.connection().schema.createTableIfNotExists('leave_balances', (table) => {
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
        this.leaveBalancesTableEnsured = true
    }

    /**
     * List leaves for employee or organization
     */
    async list(orgId: number, employeeId?: number) {
        try {
            await this.ensureLeavesSchema()
            const query = Leave.query()
            if (orgId) {
                query.where((q) => q.where('org_id', orgId).orWhereNull('org_id'))
            }
            if (employeeId) {
                query.where('employee_id', employeeId)
            }
            return await query.preload('leaveType').preload('employee', (q) => q.preload('manager')).orderBy('created_at', 'desc')
        } catch {
            return []
        }
    }

    /**
     * Submit leave request
     */
    async create(employeeId: number, orgId: number, data: any) {
        await this.ensureLeavesSchema()
        const { requestKind, ...cleanData } = data || {}
        const kindLabelMap: Record<string, string> = {
            'short-day': '[Short Day Leave]',
            'under-time': '[Time Off]',
            'wfh': '[WFH]',
            'outdoor-duty': '[Outdoor Duty]',
        }
        if (requestKind && kindLabelMap[String(requestKind)]) {
            const prefix = kindLabelMap[String(requestKind)]
            const rawReason = String(cleanData.reason || '').trim()
            if (!rawReason.startsWith(prefix)) {
                cleanData.reason = rawReason ? `${prefix} ${rawReason}` : prefix
            }
        }
        return await Leave.create({ ...cleanData, employeeId, orgId, status: 'pending' })
    }

    /**
     * Employee withdraws their own pending leave request
     */
    async withdraw(id: number, orgId: number, employeeId: number, reason?: string) {
        await this.ensureLeavesSchema()
        const leave = await Leave.query().where('id', id).where('org_id', orgId).first()
        if (!leave) {
            throw new Exception('Leave request not found', { status: 404 })
        }
        if (leave.employeeId !== employeeId) {
            throw new Exception('You can only withdraw your own leave request', { status: 403 })
        }
        if (leave.status !== 'pending') {
            throw new Exception(`Only pending leave requests can be withdrawn (current status: ${leave.status})`, { status: 400 })
        }
        leave.status = 'cancelled'
        leave.cancelledBy = employeeId
        leave.cancelledAt = DateTime.now()
        if (reason?.trim()) {
            leave.rejectionNote = reason.trim()
        }
        await leave.save()
        return leave
    }

    /**
     * Update leave request
     */
    async update(id: number, orgId: number, data: any) {
        await this.ensureLeavesSchema()
        const leave = await Leave.query().where('id', id).where('org_id', orgId).first()
        if (!leave) {
            throw new Exception('Leave request not found', { status: 404 })
        }
        if (leave.status !== 'pending') {
            throw new Exception('Only pending leave requests can be updated', { status: 400 })
        }
        const { requestKind: _ignoredKind, ...cleanData } = data || {}
        leave.merge(cleanData)
        await leave.save()
        return leave
    }

    /**
     * Approve/Reject leave
     */
    async updateStatus(id: number, orgId: number, status: 'approved' | 'rejected', approverId: number, rejectionNote?: string) {
        const leave = await Leave.query().where('id', id).where('org_id', orgId).preload('employee').first()
        if (!leave) {
            throw new Exception('Leave request not found', { status: 404 })
        }

        // Pass user ID for audit logging
        leave.$extras.userId = approverId

        // 1. Cannot approve own leave
        if (leave.employeeId === approverId) {
            throw new Exception('You cannot approve your own leave request', { status: 403 })
        }

        const approver = await Employee.query().where('id', approverId).preload('role').first()
        if (!approver) {
            throw new Exception('Approver not found', { status: 404 })
        }

        // 2. Authorization Check:
        // - Is Manager of the employee?
        // - or Is Admin / HR / Super Admin / HR Manager?
        const approverRoleName = String(approver.role?.roleName || '').trim().toLowerCase()
        const isAdmin =
            approver.role?.id === 1 ||
            approver.role?.id === 2 ||
            approver.role?.id === 3 ||
            ['admin', 'hr', 'hr admin', 'hr manager', 'organization admin', 'super admin'].includes(approverRoleName) ||
            approverRoleName.includes('admin') ||
            approverRoleName.includes('hr manager')
        const isManager = leave.employee.managerId === approverId

        if (!isAdmin && !isManager) {
            throw new Exception('You are not authorized to approve this leave request. Only the assigned manager or an Administrator can act on it.', { status: 403 })
        }

        leave.status = status
        leave.approvedBy = approverId
        leave.approvedAt = DateTime.now()
        if (rejectionNote) {
            leave.rejectionNote = rejectionNote
        }

        await leave.save()
        return leave
    }

    /**
     * Get Leave Types
     */
    async getLeaveTypes(orgId: number, employeeId?: number, year?: number) {
        const targetYear = year ?? DateTime.now().year
        let types = await LeaveType.query().where('org_id', orgId).orderBy('id', 'asc')

        // Auto-bootstrap defaults for existing organizations that don't have leave types.
        if (types.length === 0) {
            await db.table('leave_types').multiInsert(
                this.defaultLeaveTypes.map((type) => ({
                    org_id: orgId,
                    type_name: type.typeName,
                    days_allowed: type.daysAllowed,
                    carry_forward: type.carryForward,
                    max_carry_days: type.maxCarryDays,
                    is_paid: type.isPaid,
                    requires_doc: type.requiresDoc,
                }))
            )

            types = await LeaveType.query().where('org_id', orgId).orderBy('id', 'asc')
        }

        if (!employeeId) {
            return types
        }

        const usageRows = await db
            .from('leaves')
            .where('org_id', orgId)
            .where('employee_id', employeeId)
            .where('status', 'approved')
            .where('start_date', '>=', `${targetYear}-01-01`)
            .where('start_date', '<=', `${targetYear}-12-31 23:59:59`)
            .groupBy('leave_type_id')
            .select('leave_type_id')
            .sum('total_days as used_days')

        const usageByType = new Map<number, number>()
        for (const row of usageRows as Array<{ leave_type_id: number | null; used_days: string | number }>) {
            if (!row.leave_type_id) continue
            usageByType.set(row.leave_type_id, Number(row.used_days || 0))
        }

        const customTotalByType = new Map<number, number>()
        try {
            const balanceRows = await db
                .from('leave_balances')
                .where('employee_id', employeeId)
                .where('year', targetYear)
                .select('leave_type_id', 'total_days')
            for (const row of balanceRows as Array<{ leave_type_id: number | null; total_days: string | number }>) {
                if (!row.leave_type_id) continue
                customTotalByType.set(Number(row.leave_type_id), Number(row.total_days || 0))
            }
        } catch {
            // Gracefully fall back to leave_types.days_allowed if leave_balances table is unavailable
        }

        return types.map((type, index) => {
            const baseTotal = Number(type.daysAllowed || 0)
            const total = customTotalByType.has(type.id)
                ? Number(customTotalByType.get(type.id))
                : baseTotal
            const used = usageByType.get(type.id) || 0
            const remaining = Math.max(total - used, 0)

            return {
                ...type.serialize(),
                type: type.typeName,
                color: this.balanceColors[index % this.balanceColors.length],
                year: targetYear,
                total,
                used,
                remaining,
            }
        })
    }

    /**
     * Organization-wide leave balances matrix for admin view (Current / Previous year & Comp-Off)
     */
    async getAllEmployeeBalances(orgId: number, year?: number) {
        const targetYear = year ?? DateTime.now().year
        const [employees, types, usageRows] = await Promise.all([
            Employee.query()
                .where('org_id', orgId)
                .where('status', 'active')
                .preload('department')
                .orderBy('first_name', 'asc'),
            this.getLeaveTypes(orgId),
            db
                .from('leaves')
                .where('org_id', orgId)
                .where('status', 'approved')
                .where('start_date', '>=', `${targetYear}-01-01`)
                .where('start_date', '<=', `${targetYear}-12-31 23:59:59`)
                .groupBy('employee_id', 'leave_type_id')
                .select('employee_id', 'leave_type_id')
                .sum('total_days as used_days'),
        ])

        if (employees.length === 0) {
            return []
        }

        const employeeIds = employees.map((emp) => emp.id)
        const customRows = await db
            .from('leave_balances')
            .whereIn('employee_id', employeeIds)
            .where('year', targetYear)
            .select('employee_id', 'leave_type_id', 'total_days')
            .catch(() => [])

        const usageMap = new Map<string, number>()
        for (const row of usageRows as Array<{ employee_id: number; leave_type_id: number; used_days: string | number }>) {
            usageMap.set(`${row.employee_id}:${row.leave_type_id}`, Number(row.used_days || 0))
        }

        const customMap = new Map<string, number>()
        for (const row of (customRows || []) as Array<{ employee_id: number; leave_type_id: number; total_days: string | number }>) {
            customMap.set(`${row.employee_id}:${row.leave_type_id}`, Number(row.total_days || 0))
        }

        const leaveTypesList = types as LeaveType[]
        return employees.map((emp) => {
            const balances = leaveTypesList.map((lt, idx) => {
                const key = `${emp.id}:${lt.id}`
                const total = customMap.has(key) ? customMap.get(key)! : Number(lt.daysAllowed || 0)
                const used = usageMap.get(key) || 0
                const remaining = Math.max(total - used, 0)
                return {
                    leaveTypeId: lt.id,
                    typeName: lt.typeName,
                    isPaid: Boolean(lt.isPaid),
                    color: this.balanceColors[idx % this.balanceColors.length],
                    total,
                    used,
                    remaining,
                }
            })
            return {
                employeeId: emp.id,
                employeeCode: emp.employeeCode || '',
                employeeName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email,
                department: emp.department?.departmentName || 'General',
                year: targetYear,
                totalAllocated: balances.reduce((s, b) => s + b.total, 0),
                totalUsed: balances.reduce((s, b) => s + b.used, 0),
                totalRemaining: balances.reduce((s, b) => s + b.remaining, 0),
                balances,
            }
        })
    }

    /**
     * Dashboard payload for the leave workspace.
     */
    async dashboard(orgId: number, employeeId: number, canApprove: boolean, year?: number, fromDate?: string, toDate?: string) {
        const targetYear = year ?? DateTime.now().year
        const rangeEnd = toDate ? DateTime.fromISO(toDate) : DateTime.now()
        const rangeStart = fromDate ? DateTime.fromISO(fromDate) : rangeEnd.minus({ days: 45 })
        const safeRangeStart = rangeStart.isValid ? rangeStart : DateTime.now().minus({ days: 45 })
        const safeRangeEnd = rangeEnd.isValid ? rangeEnd : DateTime.now()
        const [balances, leaves, upcomingHolidays] = await Promise.all([
            this.getLeaveTypes(orgId, employeeId, targetYear),
            this.list(orgId, canApprove ? undefined : employeeId),
            Holiday.query()
                .where('org_id', orgId)
                .where('holiday_date', '>=', DateTime.now().toISODate()!)
                .orderBy('holiday_date', 'asc')
                .limit(6),
        ])
        const totalEmployees = await Employee.query().where('org_id', orgId).where('status', 'active').count('* as total')
        const totalEmployeesCount = Number(totalEmployees[0].$extras.total || 0)

        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
        const monthlyUsage = months.map((month, index) => ({
            month,
            monthIndex: index + 1,
            paid: 0,
            unpaid: 0,
            pending: 0,
            approved: 0,
        }))

        for (const leave of leaves) {
            if (!leave.startDate || leave.startDate.year !== targetYear) continue

            const bucket = monthlyUsage[leave.startDate.month - 1]
            if (!bucket) continue

            const totalDays = Number(leave.totalDays || 0)
            if (leave.status === 'pending') {
                bucket.pending += totalDays
                continue
            }

            if (leave.status !== 'approved') continue

            bucket.approved += totalDays
            if (leave.leaveType?.isPaid === false) {
                bucket.unpaid += totalDays
            } else {
                bucket.paid += totalDays
            }
        }

        const rangeLeaves = leaves.filter((leave) => {
            if (!leave.startDate) return false
            const startMs = leave.startDate.toMillis()
            return startMs >= safeRangeStart.startOf('day').toMillis() && startMs <= safeRangeEnd.endOf('day').toMillis()
        })

        const leaveTypeUsage = new Map<string, { leaveName: string; leaveShortName: string; totalLeaveCount: number; color: string }>()
        for (const leave of rangeLeaves) {
            if (leave.status !== 'approved') continue
            const typeName = leave.leaveType?.typeName || 'Unknown'
            const existing = leaveTypeUsage.get(typeName) || {
                leaveName: typeName,
                leaveShortName: typeName.split(/\s+/).map((part) => part[0]).join('').slice(0, 3).toUpperCase(),
                totalLeaveCount: 0,
                color: '#0ea5e9',
            }
            existing.totalLeaveCount += Number(leave.totalDays || 0)
            leaveTypeUsage.set(typeName, existing)
        }

        const paidUnpaidSummary = rangeLeaves.reduce(
            (acc, leave) => {
                if (leave.status !== 'approved') return acc
                const totalDays = Number(leave.totalDays || 0)
                if (leave.leaveType?.isPaid === false) acc.unPaidCount += totalDays
                else acc.paidCount += totalDays
                return acc
            },
            { paidCount: 0, unPaidCount: 0 }
        )

        const departmentRows = await db
            .from('leaves')
            .leftJoin('employees', 'employees.id', 'leaves.employee_id')
            .leftJoin('departments', 'departments.id', 'employees.department_id')
            .where('leaves.org_id', orgId)
            .where('leaves.status', 'approved')
            .whereRaw('YEAR(leaves.start_date) = ?', [targetYear])
            .groupBy('departments.department_name')
            .select('departments.department_name as department_name')
            .sum('leaves.total_days as leave_count')

        const departmentAnnual = (departmentRows as Array<{ department_name: string | null; leave_count: string | number }>).map((row) => ({
            department: row.department_name || 'Unassigned',
            leaveCount: Number(row.leave_count || 0),
        }))

        const onLeaveToday = leaves.filter((leave) => {
            if (leave.status !== 'approved') return false
            const today = DateTime.now().startOf('day')
            return leave.startDate.toMillis() <= today.toMillis() && leave.endDate.toMillis() >= today.toMillis()
        }).length

        const summary = leaves.reduce(
            (acc, leave) => {
                acc.totalRequests += 1
                if (leave.employeeId === employeeId) acc.ownRequests += 1
                if (leave.status === 'pending') {
                    acc.pending += 1
                    if (leave.employeeId !== employeeId) acc.approvalQueue += 1
                }
                if (leave.status === 'approved') acc.approved += 1
                if (leave.status === 'rejected') acc.rejected += 1
                if (leave.status === 'cancelled') acc.cancelled += 1
                return acc
            },
            {
                totalRequests: 0,
                ownRequests: 0,
                approvalQueue: 0,
                pending: 0,
                approved: 0,
                rejected: 0,
                cancelled: 0,
            }
        )

        return {
            year: targetYear,
            canApprove,
            range: {
                from: safeRangeStart.toISODate(),
                to: safeRangeEnd.toISODate(),
            },
            balances,
            leaveTypes: balances,
            requests: leaves,
            summary: {
                ...summary,
                totalEmployees: totalEmployeesCount,
                onLeave: onLeaveToday,
                entitlement: balances.reduce((sum: number, item: any) => sum + Number(item.total || 0), 0),
                used: balances.reduce((sum: number, item: any) => sum + Number(item.used || 0), 0),
                remaining: balances.reduce((sum: number, item: any) => sum + Number(item.remaining || 0), 0),
            },
            leaveTypeUsage: Array.from(leaveTypeUsage.values()),
            paidUnpaidSummary,
            monthlyUsage,
            departmentAnnual,
            upcomingHolidays: upcomingHolidays.map((holiday) => ({
                id: holiday.id,
                name: holiday.name,
                date: holiday.holidayDate.toISODate(),
                type: holiday.type,
            })),
        }
    }

    async createLeaveType(orgId: number, data: {
        typeName: string
        daysAllowed: number
        carryForward?: boolean
        maxCarryDays?: number
        isPaid?: boolean
        requiresDoc?: boolean
    }) {
        return await LeaveType.create({
            orgId,
            typeName: data.typeName,
            daysAllowed: data.daysAllowed,
            carryForward: data.carryForward ?? false,
            maxCarryDays: data.maxCarryDays ?? 0,
            isPaid: data.isPaid ?? true,
            requiresDoc: data.requiresDoc ?? false,
        })
    }

    async updateLeaveType(orgId: number, leaveTypeId: number, data: {
        typeName: string
        daysAllowed: number
        carryForward?: boolean
        maxCarryDays?: number
        isPaid?: boolean
        requiresDoc?: boolean
    }) {
        const leaveType = await LeaveType.query()
            .where('org_id', orgId)
            .where('id', leaveTypeId)
            .first()

        if (!leaveType) {
            throw new Exception('Leave type not found', { status: 404 })
        }

        leaveType.merge({
            typeName: data.typeName,
            daysAllowed: data.daysAllowed,
            carryForward: data.carryForward ?? false,
            maxCarryDays: data.maxCarryDays ?? 0,
            isPaid: data.isPaid ?? true,
            requiresDoc: data.requiresDoc ?? false,
        })
        await leaveType.save()
        return leaveType
    }

    async deleteLeaveType(orgId: number, leaveTypeId: number) {
        const leaveType = await LeaveType.query()
            .where('org_id', orgId)
            .where('id', leaveTypeId)
            .first()

        if (!leaveType) {
            throw new Exception('Leave type not found', { status: 404 })
        }

        await leaveType.delete()
        return true
    }
}
