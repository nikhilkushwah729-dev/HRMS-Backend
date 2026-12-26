import { HttpContext } from '@adonisjs/core/http'
import LeaveService from '#services/LeaveService'
import AuditLogService from '#services/AuditLogService'
import AuthorizationService from '#services/AuthorizationService'
import { inject } from '@adonisjs/core'
import vine from '@vinejs/vine'
import LeaveBalance from '#models/leave_balance'
import Employee from '#models/employee'
import LeaveType from '#models/leave_type'

@inject()
export default class LeavesController {
    constructor(
        protected leaveService: LeaveService,
        protected auditLogService: AuditLogService,
        protected authorizationService: AuthorizationService
    ) { }

    static leaveValidator = vine.compile(
        vine.object({
            leaveTypeId: vine.number(),
            startDate: vine.date(),
            endDate: vine.date(),
            reason: vine.string().trim().optional(),
            durationType: vine.enum(['full_day', 'half_day'] as const).optional(),
            halfDaySession: vine.enum(['first_half', 'second_half'] as const).optional(),
            requestKind: vine.enum(['leave', 'short-day', 'under-time', 'wfh', 'outdoor-duty'] as const).optional(),
        })
    )

    static statusValidator = vine.compile(
        vine.object({
            status: vine.enum(['approved', 'rejected'] as const),
            rejectionNote: vine.string().trim().nullable().optional()
        })
    )

    static balanceValidator = vine.compile(
        vine.object({
            leaveTypeId: vine.number(),
            employeeId: vine.number().optional(),
            year: vine.number().optional(),
            adjustment: vine.number(), // positive or negative
            reason: vine.string().trim(),
        })
    )

    static leaveTypeValidator = vine.compile(
        vine.object({
            typeName: vine.string().trim().minLength(2).maxLength(100),
            daysAllowed: vine.number(),
            carryForward: vine.boolean().optional(),
            maxCarryDays: vine.number().optional(),
            isPaid: vine.boolean().optional(),
            requiresDoc: vine.boolean().optional(),
        })
    )

    /**
     * List leaves
     */
    async index({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        try {
            const qs = request.qs()
            const isSelfOnly = qs.self === 'true' || qs.mine === 'true'
            const canApprove = await this.authorizationService.hasPermission(employee, 'leave_approve')
            const targetEmployeeId = !isSelfOnly && canApprove
                ? (qs.employeeId ? Number(qs.employeeId) : undefined)
                : employee.id
            const leaves = await this.leaveService.list(employee.orgId, targetEmployeeId)
            return response.ok({
                status: 'success',
                data: leaves,
            })
        } catch (error) {
            console.error('Failed to list leaves:', error)
            return response.ok({
                status: 'success',
                data: [],
            })
        }
    }

    /**
     * Submit leave request
     */
    async store({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(LeavesController.leaveValidator)
        const leave = await this.leaveService.create(employee.id, employee.orgId, data)
        
        // Audit log for leave creation
        await this.auditLogService.log({
            orgId: employee.orgId,
            employeeId: employee.id,
            action: 'CREATE',
            module: 'leaves',
            entityName: 'leaves',
            entityId: leave.id,
            newValues: {
                leaveTypeId: data.leaveTypeId,
                startDate: data.startDate,
                endDate: data.endDate,
                reason: data.reason
            },
            ctx: { request } as any
        })
        
        return response.created({
            status: 'success',
            message: 'Leave request submitted',
            data: leave,
        })
    }

    /**
     * Update leave request
     */
    async update({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(LeavesController.leaveValidator)
        const leave = await this.leaveService.update(Number(params.id), employee.orgId, data)
        
        await this.auditLogService.log({
            orgId: employee.orgId,
            employeeId: employee.id,
            action: 'UPDATE',
            module: 'leaves',
            entityName: 'leaves',
            entityId: leave.id,
            newValues: data,
            ctx: { request } as any
        })
        
        return response.ok({
            status: 'success',
            message: 'Leave request updated',
            data: leave,
        })
    }

    /**
     * Get available leave types
     */
    async getTypes({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const yearParam = Number(request.input('year'))
        const year = Number.isInteger(yearParam) && yearParam > 0 ? yearParam : undefined
        const types = await this.leaveService.getLeaveTypes(employee.orgId, employee.id, year)
        return response.ok({
            status: 'success',
            data: types,
        })
    }

    /**
     * Combined dashboard payload for leave analytics.
     */
    async dashboard({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const yearParam = Number(request.input('year'))
        const year = Number.isInteger(yearParam) && yearParam > 0 ? yearParam : undefined
        const fromDate = String(request.input('from') || '').trim() || undefined
        const toDate = String(request.input('to') || '').trim() || undefined
        const canApprove = await this.authorizationService.hasPermission(employee, 'leave_approve')
        const data = await this.leaveService.dashboard(employee.orgId, employee.id, canApprove, year, fromDate, toDate)

        return response.ok({
            status: 'success',
            data,
        })
    }

    async createType({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(LeavesController.leaveTypeValidator)
        const type = await this.leaveService.createLeaveType(employee.orgId, data)
        return response.created({
            status: 'success',
            message: 'Leave type created',
            data: type,
        })
    }

    async updateType({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(LeavesController.leaveTypeValidator)
        const type = await this.leaveService.updateLeaveType(employee.orgId, Number(params.id), data)
        return response.ok({
            status: 'success',
            message: 'Leave type updated',
            data: type,
        })
    }

    async destroyType({ auth, params, response }: HttpContext) {
        const employee = auth.user!
        await this.leaveService.deleteLeaveType(employee.orgId, Number(params.id))
        return response.ok({
            status: 'success',
            message: 'Leave type deleted',
        })
    }

    /**
     * Approve/Reject leave
     */
    async updateStatus({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const id = Number(params.id)
        const { status, rejectionNote } = await request.validateUsing(LeavesController.statusValidator)
        
        // Get old leave data for audit
        const oldLeaves = await this.leaveService.list(employee.orgId)
        const oldLeave = oldLeaves.find((l: any) => Number(l.id) === id)
        
        const leave = await this.leaveService.updateStatus(id, employee.orgId, status, employee.id, rejectionNote || undefined)
        
        // Audit log for approval / rejection
        if (status === 'approved') {
            await this.auditLogService.logApproval({
                orgId: employee.orgId,
                userId: employee.id,
                module: 'LEAVE',
                entityType: 'Leave',
                entityId: id,
                oldValues: oldLeave ? { status: oldLeave.status } : null,
                newValues: { status: 'approved' },
                description: `Approved leave application #${id}`,
                ctx: { auth, request, response } as HttpContext
            })
        } else {
            await this.auditLogService.logRejection({
                orgId: employee.orgId,
                userId: employee.id,
                module: 'LEAVE',
                entityType: 'Leave',
                entityId: id,
                oldValues: oldLeave ? { status: oldLeave.status } : null,
                newValues: { status: 'rejected', rejectionNote },
                description: `Rejected leave application #${id}. Note: ${rejectionNote || 'None'}`,
                ctx: { auth, request, response } as HttpContext
            })
        }
        
        return response.ok({
            status: 'success',
            message: `Leave ${status} successfully`,
            data: leave,
        })
    }

    /**
     * Get leave balances for employee
     */
    async getBalances({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const yearParam = Number(request.input('year'))
        const employeeIdParam = Number(request.input('employeeId'))

        const year = Number.isInteger(yearParam) && yearParam > 0 ? yearParam : new Date().getFullYear()
        try {
            const canViewOthers = await this.authorizationService.hasPermission(employee, 'leave_approve')
            const targetEmployeeId = canViewOthers && employeeIdParam ? employeeIdParam : employee.id
            const balances = await this.leaveService.getLeaveTypes(employee.orgId, targetEmployeeId, year)

            return response.ok({
                status: 'success',
                data: balances,
            })
        } catch (error) {
            console.error('Failed to load leave balances:', error)
            return response.ok({
                status: 'success',
                data: [],
            })
        }
    }

    /**
     * Employee withdraws their own pending leave request
     */
    async withdraw({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const id = Number(params.id)
        const reason = String(request.input('reason') || '').trim() || undefined
        const leave = await this.leaveService.withdraw(id, employee.orgId, employee.id, reason)

        await this.auditLogService.log({
            orgId: employee.orgId,
            employeeId: employee.id,
            action: 'UPDATE',
            module: 'leaves',
            entityName: 'leaves',
            entityId: id,
            newValues: { status: 'cancelled', reason: reason || 'Withdrawn by employee' },
            ctx: { request } as any,
        })

        return response.ok({
            status: 'success',
            message: 'Leave request withdrawn successfully',
            data: leave,
        })
    }

    /**
     * Organization-wide employee leave balances (admin / approver only)
     */
    async getAllBalances({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const canView = await this.authorizationService.hasPermission(employee, 'leave_approve')
        if (!canView) {
            return response.forbidden({ status: 'error', message: 'You do not have permission to view organization leave balances.' })
        }
        const yearParam = Number(request.input('year'))
        const year = Number.isInteger(yearParam) && yearParam > 0 ? yearParam : new Date().getFullYear()
        const data = await this.leaveService.getAllEmployeeBalances(employee.orgId, year)
        return response.ok({
            status: 'success',
            data,
        })
    }

    /**
     * Adjust leave balance (admin only)
     */
    async adjustBalance({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const canAdjust = await this.authorizationService.hasPermission(employee, 'leave_process')
        if (!canAdjust) {
            return response.forbidden({ status: 'error', message: 'You do not have permission to adjust leave balances.' })
        }
        const data = await request.validateUsing(LeavesController.balanceValidator)
        
        const year = data.year || new Date().getFullYear()
        const targetEmployeeId = data.employeeId || employee.id

        const targetEmployee = await Employee.query()
            .where('id', targetEmployeeId)
            .where('org_id', employee.orgId)
            .first()
        if (!targetEmployee) {
            return response.notFound({ status: 'error', message: 'Employee not found in your organization.' })
        }

        const targetLeaveType = await LeaveType.query()
            .where('id', data.leaveTypeId)
            .where('org_id', employee.orgId)
            .first()
        if (!targetLeaveType) {
            return response.notFound({ status: 'error', message: 'Leave type not found in your organization.' })
        }

        await this.leaveService.ensureLeaveBalancesTable()

        // Look up base days_allowed so first adjustment adds cleanly instead of resetting to 0
        const [existingType] = await LeaveBalance.query()
            .where('employee_id', targetEmployeeId)
            .where('leave_type_id', data.leaveTypeId)
            .where('year', year)
            .limit(1)

        // Check if balance exists
        let balance = existingType || null

        if (balance) {
            // Update existing balance
            balance.totalDays = Math.max(0, Number(balance.totalDays || 0) + data.adjustment)
            balance.remainingDays = Math.max(0, Number(balance.remainingDays || 0) + data.adjustment)
            await balance.save()
        } else {
            const types = await this.leaveService.getLeaveTypes(employee.orgId, targetEmployeeId, year)
            const matchedType: any = (types as any[]).find((t) => Number(t.id) === Number(data.leaveTypeId))
            const baseTotal = Number(matchedType?.total ?? matchedType?.daysAllowed ?? 0)
            const baseUsed = Number(matchedType?.used ?? 0)
            const nextTotal = Math.max(0, baseTotal + data.adjustment)
            balance = await LeaveBalance.create({
                employeeId: targetEmployeeId,
                leaveTypeId: data.leaveTypeId,
                year,
                totalDays: nextTotal,
                usedDays: baseUsed,
                remainingDays: Math.max(0, nextTotal - baseUsed),
            })
        }

        // Audit log for balance adjustment
        await this.auditLogService.log({
            orgId: employee.orgId,
            employeeId: employee.id,
            action: 'LEAVE_BALANCE_ADJUSTED',
            module: 'leaves',
            entityName: 'leave_balances',
            entityId: balance.id,
            newValues: {
                employeeId: targetEmployeeId,
                leaveTypeId: data.leaveTypeId,
                year,
                adjustment: data.adjustment,
                reason: data.reason,
            },
            ctx: { request } as any
        })

        return response.ok({
            status: 'success',
            message: 'Leave balance adjusted successfully',
            data: balance,
        })
    }
}
