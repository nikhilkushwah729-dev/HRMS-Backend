import { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import vine from '@vinejs/vine'
import TrackingService from '#services/TrackingService'
import AuthorizationService from '#services/AuthorizationService'
import Employee from '#models/employee'

@inject()
export default class TrackingController {
    constructor(
        protected trackingService: TrackingService,
        protected authorizationService: AuthorizationService
    ) {}

    static updateValidator = vine.compile(
        vine.object({
            latitude: vine.number().min(-90).max(90),
            longitude: vine.number().min(-180).max(180),
            address: vine.string().maxLength(500).optional(),
            accuracy: vine.number().min(0).optional(),
            speed: vine.number().min(0).optional(),
            source: vine.string().maxLength(50).optional(),
            activityStatus: vine.enum(['working', 'on_break', 'clocked_out', 'traveling']).optional(),
        })
    )

    private async resolveTargetEmployeeId(actor: Employee, requestedEmployeeId?: unknown): Promise<{ employeeId: number | null; forbidden: boolean }> {
        if (!requestedEmployeeId || Number(requestedEmployeeId) === actor.id) {
            return { employeeId: actor.id, forbidden: false }
        }

        const targetId = Number(requestedEmployeeId)
        if (!Number.isInteger(targetId) || targetId <= 0) {
            return { employeeId: null, forbidden: false }
        }

        const subject = await Employee.query().where('id', targetId).where('org_id', actor.orgId).first()
        if (!subject) {
            return { employeeId: null, forbidden: false }
        }

        const allowed = await this.authorizationService.canAccessEmployee(actor, subject)
        if (!allowed) {
            return { employeeId: null, forbidden: true }
        }

        return { employeeId: subject.id, forbidden: false }
    }

    /**
     * Update current location
     */
    async update({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(TrackingController.updateValidator)

        const result = await this.trackingService.updateLocation(employee.id, employee.orgId, data)

        return response.ok({
            status: 'success',
            data: result,
        })
    }

    /**
     * Get location history for self or an authorized employee
     */
    async history({ auth, request, response }: HttpContext) {
        const actor = auth.user!
        const qs = request.qs()
        const resolved = await this.resolveTargetEmployeeId(actor, qs.employeeId)

        if (resolved.forbidden) {
            return response.forbidden({ status: 'error', message: 'Not authorized to view this employee location history' })
        }
        if (!resolved.employeeId) {
            return response.ok({ status: 'success', data: [] })
        }

        const history = await this.trackingService.getHistory(resolved.employeeId, actor.orgId, {
            date: qs.date ? String(qs.date) : undefined,
            startDate: qs.startDate ? String(qs.startDate) : undefined,
            endDate: qs.endDate ? String(qs.endDate) : undefined,
            limit: qs.limit ? Number(qs.limit) : undefined,
        })

        return response.ok({
            status: 'success',
            data: history,
        })
    }

    /**
     * Get current location snapshot for self or an authorized employee
     */
    async current({ auth, request, response }: HttpContext) {
        const actor = auth.user!
        const qs = request.qs()
        const resolved = await this.resolveTargetEmployeeId(actor, qs.employeeId)

        if (resolved.forbidden) {
            return response.forbidden({ status: 'error', message: 'Not authorized to view this employee location' })
        }
        if (!resolved.employeeId) {
            return response.ok({ status: 'success', data: null })
        }

        const current = await this.trackingService.getCurrent(resolved.employeeId, actor.orgId)

        return response.ok({
            status: 'success',
            data: current,
        })
    }

    /**
     * Get live team tracking directory scoped by actor's access permissions
     */
    async team({ auth, request, response }: HttpContext) {
        const actor = auth.user!
        const dateStr = request.qs().date ? String(request.qs().date) : undefined
        const teamLocations = await this.trackingService.getTeamLiveLocations(actor, dateStr)

        return response.ok({
            status: 'success',
            data: teamLocations,
        })
    }
}

