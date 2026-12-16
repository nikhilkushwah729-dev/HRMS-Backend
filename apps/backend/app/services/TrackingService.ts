import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import Employee from '#models/employee'
import Attendance from '#models/attendance'
import EmployeeLocation from '#models/employee_location'
import AuthorizationService from '#services/AuthorizationService'

export interface UpdateLocationInput {
    latitude: number
    longitude: number
    address?: string | null
    accuracy?: number | null
    speed?: number | null
    source?: string
    activityStatus?: string
}

export interface TrackingHistoryOptions {
    date?: string
    startDate?: string
    endDate?: string
    limit?: number
}

interface OrgZoneRow {
    id: number
    name: string
    latitude: number
    longitude: number
    radius_meters: number
}

@inject()
export default class TrackingService {
    constructor(protected authorizationService: AuthorizationService) {}

    private async hasTable(tableName: string): Promise<boolean> {
        try {
            return await db.connection().schema.hasTable(tableName)
        } catch {
            return false
        }
    }

    calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
        const R = 6371e3
        const phi1 = (lat1 * Math.PI) / 180
        const phi2 = (lat2 * Math.PI) / 180
        const deltaPhi = ((lat2 - lat1) * Math.PI) / 180
        const deltaLambda = ((lon2 - lon1) * Math.PI) / 180

        const a =
            Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
            Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2)
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
        return Math.round(R * c)
    }

    private async getActiveZones(orgId: number): Promise<OrgZoneRow[]> {
        if (!(await this.hasTable('org_locations'))) {
            return []
        }
        try {
            const rows = await db
                .from('org_locations')
                .where('org_id', orgId)
                .where('is_active', true)
                .select('id', 'name', 'latitude', 'longitude', 'radius_meters')

            return rows.map((z: any) => ({
                id: Number(z.id),
                name: String(z.name),
                latitude: Number(z.latitude),
                longitude: Number(z.longitude),
                radius_meters: Number(z.radius_meters ?? 100),
            }))
        } catch {
            return []
        }
    }

    private matchGeofence(latitude: number | null, longitude: number | null, zones: OrgZoneRow[]) {
        if (latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude) || zones.length === 0) {
            return null
        }

        let nearest: { zoneId: number; zoneName: string; insideGeofence: boolean; distanceMeters: number; radiusMeters: number } | null = null

        for (const zone of zones) {
            const distance = this.calculateDistanceMeters(latitude, longitude, zone.latitude, zone.longitude)
            const inside = distance <= zone.radius_meters
            if (!nearest || (inside && !nearest.insideGeofence) || (inside === nearest.insideGeofence && distance < nearest.distanceMeters)) {
                nearest = {
                    zoneId: zone.id,
                    zoneName: zone.name,
                    insideGeofence: inside,
                    distanceMeters: distance,
                    radiusMeters: zone.radius_meters,
                }
            }
        }

        return nearest
    }

    private deriveActivityStatus(attendance: Attendance | null): 'working' | 'on_break' | 'clocked_out' | 'offline' {
        if (!attendance || !attendance.checkIn) return 'offline'
        if (attendance.checkOut) return 'clocked_out'
        if (attendance.breakStart && !attendance.breakEnd) return 'on_break'
        return 'working'
    }

    async updateLocation(employeeId: number, orgId: number, data: UpdateLocationInput) {
        const hasTable = await this.hasTable('employee_locations')
        const todayStr = DateTime.now().toISODate()!

        let inferredStatus = data.activityStatus
        if (!inferredStatus) {
            const todayAtt = await Attendance.query()
                .where('employee_id', employeeId)
                .where('org_id', orgId)
                .where('attendance_date', todayStr)
                .first()
            inferredStatus = todayAtt ? this.deriveActivityStatus(todayAtt) : 'working'
        }

        const zones = await this.getActiveZones(orgId)
        const geofence = this.matchGeofence(data.latitude, data.longitude, zones)

        if (!hasTable) {
            return {
                id: 0,
                employeeId,
                orgId,
                latitude: Number(data.latitude),
                longitude: Number(data.longitude),
                accuracy: data.accuracy ?? null,
                speed: data.speed ?? null,
                address: data.address ?? null,
                source: data.source ?? 'gps',
                activityStatus: inferredStatus,
                capturedAt: DateTime.now().toISO(),
                geofence,
            }
        }

        const created = await EmployeeLocation.create({
            employeeId,
            orgId,
            latitude: Number(data.latitude),
            longitude: Number(data.longitude),
            accuracy: data.accuracy ?? null,
            speed: data.speed ?? null,
            address: data.address?.trim() || null,
            source: data.source || 'gps',
            activityStatus: inferredStatus,
            capturedAt: DateTime.now(),
        })

        return {
            ...created.serialize(),
            latitude: Number(created.latitude),
            longitude: Number(created.longitude),
            geofence,
        }
    }

    async getHistory(employeeId: number, orgId: number, options: TrackingHistoryOptions = {}) {
        const limit = Math.min(Math.max(Number(options.limit || 200), 1), 500)
        const singleDate = options.date?.slice(0, 10)
        const startDate = (options.startDate || singleDate || '').slice(0, 10)
        const endDate = (options.endDate || singleDate || startDate).slice(0, 10)

        let points: Array<{
            id: number
            employeeId: number
            latitude: number
            longitude: number
            accuracy: number | null
            speed: number | null
            address: string | null
            source: string
            activityStatus: string
            capturedAt: string
        }> = []

        if (await this.hasTable('employee_locations')) {
            const query = EmployeeLocation.query()
                .where('employee_id', employeeId)
                .where('org_id', orgId)
                .orderBy('captured_at', 'desc')
                .limit(limit)

            if (startDate) {
                const startSql = DateTime.fromISO(startDate).startOf('day').toSQL({ includeOffset: false })
                const endSql = DateTime.fromISO(endDate || startDate).endOf('day').toSQL({ includeOffset: false })
                if (startSql && endSql) {
                    query.whereBetween('captured_at', [startSql, endSql])
                }
            }

            const rows = await query
            points = rows.map((row) => ({
                id: row.id,
                employeeId: row.employeeId,
                latitude: Number(row.latitude),
                longitude: Number(row.longitude),
                accuracy: row.accuracy !== null && row.accuracy !== undefined ? Number(row.accuracy) : null,
                speed: row.speed !== null && row.speed !== undefined ? Number(row.speed) : null,
                address: row.address ?? null,
                source: row.source || 'gps',
                activityStatus: row.activityStatus || 'working',
                capturedAt: row.capturedAt ? row.capturedAt.toISO() || String(row.capturedAt) : '',
            }))
        }

        // Supplement with attendance check-in/check-out GPS pins so employees without background pings still show waypoints
        const attQuery = Attendance.query()
            .where('employee_id', employeeId)
            .where('org_id', orgId)
            .orderBy('attendance_date', 'desc')
            .limit(31)

        if (startDate && endDate) {
            attQuery.whereBetween('attendance_date', [startDate, endDate])
        } else if (startDate) {
            attQuery.where('attendance_date', startDate)
        }

        const attendances = await attQuery
        const syntheticPoints: typeof points = []

        for (const att of attendances) {
            if (att.checkOut && att.checkOutLat !== null && att.checkOutLng !== null) {
                syntheticPoints.push({
                    id: -Number(`${att.id}2`),
                    employeeId,
                    latitude: Number(att.checkOutLat),
                    longitude: Number(att.checkOutLng),
                    accuracy: null,
                    speed: null,
                    address: null,
                    source: 'check_out',
                    activityStatus: 'clocked_out',
                    capturedAt: att.checkOut.toISO() || '',
                })
            }
            if (att.checkIn && att.checkInLat !== null && att.checkInLng !== null) {
                syntheticPoints.push({
                    id: -Number(`${att.id}1`),
                    employeeId,
                    latitude: Number(att.checkInLat),
                    longitude: Number(att.checkInLng),
                    accuracy: null,
                    speed: null,
                    address: null,
                    source: 'check_in',
                    activityStatus: 'working',
                    capturedAt: att.checkIn.toISO() || '',
                })
            }
        }

        const merged = [...points]
        for (const sp of syntheticPoints) {
            const existsNear = merged.some(
                (p) =>
                    Math.abs(p.latitude - sp.latitude) < 0.0001 &&
                    Math.abs(p.longitude - sp.longitude) < 0.0001 &&
                    p.source === sp.source
            )
            if (!existsNear) {
                merged.push(sp)
            }
        }

        merged.sort((a, b) => new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime())
        return merged.slice(0, limit)
    }

    async getCurrent(employeeId: number, orgId: number) {
        if (await this.hasTable('employee_locations')) {
            const latest = await EmployeeLocation.query()
                .where('employee_id', employeeId)
                .where('org_id', orgId)
                .orderBy('captured_at', 'desc')
                .first()
            if (latest) {
                const zones = await this.getActiveZones(orgId)
                return {
                    ...latest.serialize(),
                    latitude: Number(latest.latitude),
                    longitude: Number(latest.longitude),
                    geofence: this.matchGeofence(Number(latest.latitude), Number(latest.longitude), zones),
                }
            }
        }

        const todayAtt = await Attendance.query()
            .where('employee_id', employeeId)
            .where('org_id', orgId)
            .whereNotNull('check_in_lat')
            .whereNotNull('check_in_lng')
            .orderBy('attendance_date', 'desc')
            .first()

        if (!todayAtt) {
            return null
        }

        const useCheckout = Boolean(todayAtt.checkOut && todayAtt.checkOutLat !== null && todayAtt.checkOutLng !== null)
        const lat = Number(useCheckout ? todayAtt.checkOutLat : todayAtt.checkInLat)
        const lng = Number(useCheckout ? todayAtt.checkOutLng : todayAtt.checkInLng)
        const zones = await this.getActiveZones(orgId)

        return {
            id: -todayAtt.id,
            employeeId,
            orgId,
            latitude: lat,
            longitude: lng,
            accuracy: null,
            speed: null,
            address: null,
            source: useCheckout ? 'check_out' : 'check_in',
            activityStatus: this.deriveActivityStatus(todayAtt),
            capturedAt: (useCheckout ? todayAtt.checkOut : todayAtt.checkIn)?.toISO() || null,
            geofence: this.matchGeofence(lat, lng, zones),
        }
    }

    async getTeamLiveLocations(actor: Employee, dateStr?: string) {
        const targetDate = (dateStr || DateTime.now().toISODate()!).slice(0, 10)
        const orgId = actor.orgId

        const empQuery = Employee.query()
            .where('status', 'active')
            .preload('department')
            .preload('designation')
        this.authorizationService.scopeEmployeesQuery(empQuery, actor)
        const employees = await empQuery.orderBy('first_name', 'asc')

        const employeeIds = employees.map((e) => e.id)
        if (employeeIds.length === 0) {
            return []
        }

        const attendances = await Attendance.query()
            .where('org_id', orgId)
            .where('attendance_date', targetDate)
            .whereIn('employee_id', employeeIds)

        const attendanceByEmp = new Map<number, Attendance>()
        for (const att of attendances) {
            attendanceByEmp.set(att.employeeId, att)
        }

        const latestPingByEmp = new Map<number, EmployeeLocation>()
        const pingCountByEmp = new Map<number, number>()

        if (await this.hasTable('employee_locations')) {
            const startSql = DateTime.fromISO(targetDate).startOf('day').toSQL({ includeOffset: false })
            const endSql = DateTime.fromISO(targetDate).endOf('day').toSQL({ includeOffset: false })

            const pingQuery = EmployeeLocation.query()
                .where('org_id', orgId)
                .whereIn('employee_id', employeeIds)
                .orderBy('captured_at', 'desc')

            if (startSql && endSql) {
                pingQuery.whereBetween('captured_at', [startSql, endSql])
            }

            const pings = await pingQuery
            for (const ping of pings) {
                pingCountByEmp.set(ping.employeeId, (pingCountByEmp.get(ping.employeeId) || 0) + 1)
                if (!latestPingByEmp.has(ping.employeeId)) {
                    latestPingByEmp.set(ping.employeeId, ping)
                }
            }
        }

        const zones = await this.getActiveZones(orgId)

        const entries = employees.map((emp) => {
            const att = attendanceByEmp.get(emp.id) || null
            const ping = latestPingByEmp.get(emp.id) || null

            let latitude: number | null = null
            let longitude: number | null = null
            let locationSource: 'live_gps' | 'check_out' | 'check_in' | null = null
            let lastPingAt: string | null = null
            let address: string | null = null
            let accuracy: number | null = null
            let speed: number | null = null

            if (ping) {
                latitude = Number(ping.latitude)
                longitude = Number(ping.longitude)
                locationSource = 'live_gps'
                lastPingAt = ping.capturedAt ? ping.capturedAt.toISO() : null
                address = ping.address ?? null
                accuracy = ping.accuracy !== null && ping.accuracy !== undefined ? Number(ping.accuracy) : null
                speed = ping.speed !== null && ping.speed !== undefined ? Number(ping.speed) : null
            } else if (att?.checkOut && att.checkOutLat !== null && att.checkOutLng !== null) {
                latitude = Number(att.checkOutLat)
                longitude = Number(att.checkOutLng)
                locationSource = 'check_out'
                lastPingAt = att.checkOut.toISO()
            } else if (att?.checkIn && att.checkInLat !== null && att.checkInLng !== null) {
                latitude = Number(att.checkInLat)
                longitude = Number(att.checkInLng)
                locationSource = 'check_in'
                lastPingAt = att.checkIn.toISO()
            }

            const status = this.deriveActivityStatus(att)
            const geofence = this.matchGeofence(latitude, longitude, zones)

            return {
                employeeId: emp.id,
                employeeCode: emp.employeeCode,
                firstName: emp.firstName,
                lastName: emp.lastName || '',
                fullName: emp.fullName,
                email: emp.email,
                avatar: emp.avatar,
                department: emp.department?.departmentName || null,
                designation: emp.designation?.designationName || null,
                status,
                attendanceStatus: att?.status || 'absent',
                checkIn: att?.checkIn ? att.checkIn.toISO() : null,
                checkOut: att?.checkOut ? att.checkOut.toISO() : null,
                workHours: att?.netWorkHours ?? att?.workHours ?? 0,
                source: att?.source || ping?.source || null,
                latitude,
                longitude,
                address,
                accuracy,
                speed,
                lastPingAt,
                pingCount: pingCountByEmp.get(emp.id) || (latitude !== null ? 1 : 0),
                locationSource,
                geofence,
            }
        })

        const priority: Record<string, number> = { working: 0, on_break: 1, clocked_out: 2, offline: 3 }
        entries.sort((a, b) => {
            const pDiff = (priority[a.status] ?? 9) - (priority[b.status] ?? 9)
            if (pDiff !== 0) return pDiff
            if (a.latitude !== null && b.latitude === null) return -1
            if (a.latitude === null && b.latitude !== null) return 1
            return a.fullName.localeCompare(b.fullName)
        })

        return entries
    }
}

