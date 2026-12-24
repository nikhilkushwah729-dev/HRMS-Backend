import { HttpContext } from '@adonisjs/core/http'
import AttendanceService from '#services/AttendanceService'
import AuthorizationService from '#services/AuthorizationService'
import MediaUploadService from '#services/MediaUploadService'
import { inject } from '@adonisjs/core'
import vine from '@vinejs/vine'
import { DateTime } from 'luxon'

@inject()
export default class AttendancesController {
    constructor(
        protected attendanceService: AttendanceService,
        protected mediaUploadService: MediaUploadService
    ) { }

    static checkInValidator = vine.compile(
        vine.object({
            shiftId: vine.number().optional(),
            latitude: vine.number().optional(),
            longitude: vine.number().optional(),
            deviceInfo: vine.string().optional(),
            source: vine.enum(['manual', 'biometric', 'mobile', 'web', 'geo_fence', 'camera', 'face']).optional(),
            selfieUrl: vine.string().optional(),
            biometricRef: vine.string().optional(),
            notes: vine.string().trim().optional(),
        })
    )

    static checkOutValidator = vine.compile(
        vine.object({
            latitude: vine.number().optional(),
            longitude: vine.number().optional(),
            deviceInfo: vine.string().optional(),
            source: vine.enum(['manual', 'biometric', 'mobile', 'web', 'geo_fence', 'camera', 'face']).optional(),
            selfieUrl: vine.string().optional(),
            biometricRef: vine.string().optional(),
            notes: vine.string().trim().optional(),
        })
    )

    static manualAttendanceValidator = vine.compile(
        vine.object({
            date: vine.string(),
            check_in: vine.string(),
            check_out: vine.string().optional(),
            reason: vine.string(),
        })
    )

    static overtimeValidator = vine.compile(
        vine.object({
            date: vine.string(),
            hours: vine.number(),
            reason: vine.string(),
        })
    )

    static shiftPlannerValidator = vine.compile(
        vine.object({
            empList: vine.array(vine.number()).optional(),
            applyToAll: vine.boolean().optional(),
            shiftRotArray: vine.array(
                vine.object({
                    scheduledate: vine.string().trim(),
                    scheduledateto: vine.string().trim().nullable().optional(),
                    shiftid: vine.number(),
                })
            ).minLength(1),
        })
    )

    static shiftValidator = vine.compile(
        vine.object({
            name: vine.string().trim().minLength(2).maxLength(100),
            start_time: vine.string().trim(),
            end_time: vine.string().trim(),
            grace_time: vine.number().min(0).max(180).optional(),
            is_active: vine.boolean().optional(),
        })
    )

    static geoFenceZoneValidator = vine.compile(
        vine.object({
            name: vine.string().trim().minLength(2).maxLength(255),
            latitude: vine.number(),
            longitude: vine.number(),
            radius_meters: vine.number().min(10).max(100000),
            is_active: vine.boolean().optional(),
            address: vine.string().optional(),
        })
    )

    static geoFenceSettingsValidator = vine.compile(
        vine.object({
            geofence_enabled: vine.boolean().optional(),
            require_geofence_for_all: vine.boolean().optional(),
            default_geofence_id: vine.number().nullable().optional(),
        })
    )

    static processManualValidator = vine.compile(
        vine.object({
            request_id: vine.number(),
            action: vine.enum(['approved', 'rejected']),
            reason: vine.string().optional(),
        })
    )

    static withdrawPunchValidator = vine.compile(
        vine.object({
            punchType: vine.enum(['check_in', 'check_out', 'both']),
            reason: vine.string().trim().minLength(2).maxLength(300).optional(),
        })
    )

    /**
     * Check-in
     */
    async checkIn({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.checkInValidator)

        // Handle Base64 Selfie Image
        if (data.selfieUrl) {
            const storedSelfie = await this.mediaUploadService.storeImage(data.selfieUrl, 'attendances')
            if (storedSelfie) {
                data.selfieUrl = storedSelfie
            }
        }

        const result = await this.attendanceService.checkIn(employee.id, employee.orgId, data)
        return response.created({
            status: 'success',
            message: 'Checked-in successfully',
            data: result,
        })
    }

    /**
     * Check-out
     */
    async checkOut({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.checkOutValidator)

        // Handle Base64 Selfie Image
        if (data.selfieUrl) {
            const storedSelfie = await this.mediaUploadService.storeImage(data.selfieUrl, 'attendances')
            if (storedSelfie) {
                data.selfieUrl = storedSelfie
            }
        }

        const result = await this.attendanceService.checkOut(employee.id, data)
        return response.ok({
            status: 'success',
            message: 'Checked-out successfully',
            data: result,
        })
    }

    /**
     * Get employee attendance history
     */
    async history({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const qs = request.qs()
        let startDate = (qs.startDate ?? qs.start_date) as string | undefined
        let endDate = (qs.endDate ?? qs.end_date) as string | undefined

        // Default to current month if dates not provided
        if (!startDate || !endDate) {
            const now = DateTime.now()
            startDate = startDate || now.startOf('month').toISODate()!
            endDate = endDate || now.endOf('month').toISODate()!
        }

        const history = await this.attendanceService.getHistory(employee.id, employee.orgId, startDate, endDate)
        return response.ok({
            status: 'success',
            data: history,
        })
    }

    /**
     * Get today's attendance
     */
    async getToday({ auth, response }: HttpContext) {
        const employee = auth.user!
        const today = await this.attendanceService.getTodayAttendance(employee.id)
        return response.ok({
            status: 'success',
            data: today,
        })
    }

    /**
     * Start a break
     */
    async startBreak({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const { type } = request.body() || {}
        const result = await this.attendanceService.startBreak(employee.id, { type })
        return response.ok({
            status: 'success',
            message: 'Break started',
            data: result,
        })
    }

    /**
     * End a break
     */
    async endBreak({ auth, response }: HttpContext) {
        const employee = auth.user!
        const result = await this.attendanceService.endBreak(employee.id)
        return response.ok({
            status: 'success',
            message: 'Break ended',
            data: result,
        })
    }

    /**
     * Get today's breaks
     */
    async getTodayBreaks({ auth, response }: HttpContext) {
        const employee = auth.user!
        const breaks = await this.attendanceService.getTodayBreaks(employee.id)
        return response.ok({
            status: 'success',
            data: breaks,
        })
    }

    /**
     * Get attendance statistics
     */
    async getStats({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const { period = 'month' } = request.qs()
        const stats = await this.attendanceService.getStats(employee.id, employee.orgId, period)
        return response.ok({
            status: 'success',
            data: stats,
        })
    }

    /**
     * Get monthly attendance
     */
    async getMonthly({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const { year, month } = request.qs()

        const currentYear = year ? parseInt(year as string) : DateTime.now().year
        const currentMonth = month ? parseInt(month as string) : DateTime.now().month

        const records = await this.attendanceService.getMonthlyAttendance(
            employee.id,
            employee.orgId,
            currentYear,
            currentMonth
        )

        return response.ok({
            status: 'success',
            data: records,
        })
    }

    /**
     * Request manual attendance
     */
    async requestManual({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.manualAttendanceValidator)

        const result = await this.attendanceService.requestManualAttendance(
            employee.id,
            employee.orgId,
            data
        )

        return response.ok({
            status: 'success',
            message: 'Manual attendance request submitted',
            data: result,
        })
    }

    /**
     * Get manual attendance requests
     */
    async getManualRequests({ auth, response }: HttpContext) {
        const employee = auth.user!
        const requests = await this.attendanceService.getManualRequests(employee.id)
        return response.ok({
            status: 'success',
            data: requests,
        })
    }

    /**
     * Process manual attendance (admin)
     */
    async processManual({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.processManualValidator)

        const result = await this.attendanceService.processManualAttendance(
            data.request_id,
            data.action,
            data.reason,
            employee.id
        )

        return response.ok({
            status: 'success',
            message: `Request ${data.action}`,
            data: result,
        })
    }

    /**
     * Withdraw a pending manual attendance request (self-service)
     */
    async withdrawManual({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const rawId = params.id ?? request.input('request_id') ?? request.input('requestId')
        const requestId = Number(rawId)

        if (!Number.isInteger(requestId) || requestId <= 0) {
            return response.badRequest({
                status: 'error',
                message: 'Valid manual request ID is required',
            })
        }

        const reason = request.input('reason') ? String(request.input('reason')) : undefined
        const result = await this.attendanceService.withdrawManualRequest(
            requestId,
            employee.id,
            employee.orgId,
            reason
        )

        return response.ok({
            status: 'success',
            message: 'Manual attendance request withdrawn successfully',
            data: result,
        })
    }

    /**
     * Admin-only: withdraw an employee's Time In / Time Out punch
     */
    async withdrawPunch({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const authService = new AuthorizationService()
        const canUpdateAttendance = await authService.ensurePermission(employee, 'attendance_update')
        if (!canUpdateAttendance) {
            return response.forbidden({
                status: 'error',
                message: 'Only authorized administrators can withdraw employee Time In / Time Out punches.',
            })
        }

        const attendanceId = Number(params.id)
        if (!Number.isInteger(attendanceId) || attendanceId <= 0) {
            return response.badRequest({
                status: 'error',
                message: 'Valid attendance record ID is required',
            })
        }

        const data = await request.validateUsing(AttendancesController.withdrawPunchValidator)
        const result = await this.attendanceService.withdrawAttendancePunch(
            attendanceId,
            employee.orgId,
            employee.id,
            data.punchType,
            data.reason
        )

        return response.ok({
            status: 'success',
            message: result.message,
            data: result,
        })
    }

    /**
     * Request overtime
     */
    async requestOvertime({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.overtimeValidator)

        const result = await this.attendanceService.requestOvertime(
            employee.id,
            employee.orgId,
            data
        )

        return response.ok({
            status: 'success',
            message: 'Overtime request submitted',
            data: result,
        })
    }

    /**
     * Get overtime records
     */
    async getOvertime({ auth, response }: HttpContext) {
        const employee = auth.user!
        const records = await this.attendanceService.getOvertimeRecords(employee.id)
        return response.ok({
            status: 'success',
            data: records,
        })
    }

    /**
     * Validate location
     */
    async validateLocation({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const { lat, lng } = request.qs()

        if (!lat || !lng) {
            return response.badRequest({ status: 'error', message: 'lat and lng are required' })
        }

        const result = await this.attendanceService.validateLocation(
            parseFloat(lat as string),
            parseFloat(lng as string),
            employee.orgId
        )

        return response.ok({
            status: 'success',
            data: result,
        })
    }

    /**
     * Get geo-fence zones
     */
    async getZones({ auth, response }: HttpContext) {
        const employee = auth.user!
        const zones = await this.attendanceService.getGeoFenceZones(employee.orgId)
        return response.ok({
            status: 'success',
            data: zones,
        })
    }

    async createZone({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.geoFenceZoneValidator)
        const zone = await this.attendanceService.createGeoFenceZone(employee.orgId, data)

        return response.created({
            status: 'success',
            message: 'Geo-fence zone created successfully',
            data: zone,
        })
    }

    async updateZone({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.geoFenceZoneValidator)
        const zone = await this.attendanceService.updateGeoFenceZone(employee.orgId, Number(params.id), data)

        return response.ok({
            status: 'success',
            message: 'Geo-fence zone updated successfully',
            data: zone,
        })
    }

    async deleteZone({ auth, params, response }: HttpContext) {
        const employee = auth.user!
        const result = await this.attendanceService.deleteGeoFenceZone(employee.orgId, Number(params.id))

        return response.ok({
            status: 'success',
            message: 'Geo-fence zone deleted successfully',
            data: result,
        })
    }

    async getGeoFenceSettings({ auth, response }: HttpContext) {
        const employee = auth.user!
        const settings = await this.attendanceService.getGeoFenceSettings(employee.orgId)
        return response.ok({
            status: 'success',
            data: settings,
        })
    }

    async updateGeoFenceSettings({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.geoFenceSettingsValidator)
        const settings = await this.attendanceService.updateGeoFenceSettings(employee.orgId, data)

        return response.ok({
            status: 'success',
            message: 'Geo-fence settings updated successfully',
            data: settings,
        })
    }

    /**
     * Get all attendance (admin)
     */
    async getAll({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const qs = request.qs()
        const startDate = (qs.startDate ?? qs.start_date) as string | undefined
        const endDate = (qs.endDate ?? qs.end_date) as string | undefined
        const rawEmployeeId = qs.employeeId ?? qs.employee_id
        const rawDepartmentId = qs.departmentId ?? qs.department_id
        const status = qs.status as string | undefined

        const records = await this.attendanceService.getAllAttendance(employee.orgId, {
            startDate,
            endDate,
            employeeId: rawEmployeeId ? parseInt(String(rawEmployeeId)) : undefined,
            departmentId: rawDepartmentId ? parseInt(String(rawDepartmentId)) : undefined,
            status,
        })

        return response.ok({
            status: 'success',
            data: records,
        })
    }

    /**
     * Get today's all attendance (admin)
     */
    async getTodayAll({ auth, response }: HttpContext) {
        const employee = auth.user!
        const records = await this.attendanceService.getTodayAllAttendance(employee.orgId)
        return response.ok({
            status: 'success',
            data: records,
        })
    }

    /**
     * Get shifts
     */
    async getShifts({ auth, response }: HttpContext) {
        const employee = auth.user!
        const shifts = await this.attendanceService.getShifts(employee.orgId)
        return response.ok({
            status: 'success',
            data: shifts,
        })
    }

    async createShift({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.shiftValidator)
        const shift = await this.attendanceService.createShift(employee.orgId, data)

        return response.created({
            status: 'success',
            message: 'Shift created successfully',
            data: shift,
        })
    }

    async updateShift({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.shiftValidator)
        const shift = await this.attendanceService.updateShift(employee.orgId, Number(params.id), data)

        return response.ok({
            status: 'success',
            message: 'Shift updated successfully',
            data: shift,
        })
    }

    async deleteShift({ auth, params, response }: HttpContext) {
        const employee = auth.user!
        const result = await this.attendanceService.deleteShift(employee.orgId, Number(params.id))

        return response.ok({
            status: 'success',
            message: 'Shift deleted successfully',
            data: result,
        })
    }

    async getShiftPlanner({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const qs = request.qs()
        const assignments = await this.attendanceService.getShiftAssignments(employee.orgId, {
            search: qs.search ? String(qs.search) : undefined,
            fromDate: qs.from_date ? String(qs.from_date) : undefined,
            toDate: qs.to_date ? String(qs.to_date) : undefined,
            employeeId: qs.employee_id ? Number(qs.employee_id) : undefined,
            start: qs.start !== undefined ? Number(qs.start) : undefined,
            end: qs.end !== undefined ? Number(qs.end) : undefined,
        })

        return response.ok({
            status: 'success',
            data: assignments,
        })
    }

    async createShiftPlanner({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AttendancesController.shiftPlannerValidator)
        const result = await this.attendanceService.assignShifts(employee.orgId, data)

        return response.created({
            status: 'success',
            message: `Shift assigned to ${result.employeeCount} employee(s) successfully`,
            data: result,
        })
    }

    async deleteShiftPlanner({ auth, params, response }: HttpContext) {
        const employee = auth.user!
        const result = await this.attendanceService.deleteShiftAssignment(employee.orgId, Number(params.id))

        return response.ok({
            status: 'success',
            message: 'Shift assignment deleted successfully',
            data: result,
        })
    }
}

