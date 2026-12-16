import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { setupTestTenants } from '#tests/helpers/tenant_harness'
import TrackingService from '#services/TrackingService'
import AuthorizationService from '#services/AuthorizationService'
import Attendance from '#models/attendance'

test.group('Employee Tracking Service Verification', () => {
  test('updateLocation persists GPS metadata and detects active geofence zone', async ({ assert }) => {
    const { tenantA } = await setupTestTenants()
    const trackingService = new TrackingService(new AuthorizationService())

    await db.table('org_locations').insert({
      org_id: tenantA.org.id,
      name: 'HQ Campus',
      latitude: 26.2183,
      longitude: 78.1828,
      radius_meters: 250,
      is_active: true,
    })

    const saved = await trackingService.updateLocation(tenantA.employee.id, tenantA.org.id, {
      latitude: 26.2185,
      longitude: 78.183,
      accuracy: 12.5,
      speed: 1.4,
      address: 'City Center, Gwalior',
      source: 'gps',
    })

    assert.isAbove(Number(saved.id), 0)
    assert.equal(saved.address, 'City Center, Gwalior')
    assert.isNotNull(saved.geofence)
    assert.isTrue(saved.geofence?.insideGeofence)
    assert.equal(saved.geofence?.zoneName, 'HQ Campus')
  })

  test('getHistory filters by date and supplements check-in/out attendance waypoints', async ({ assert }) => {
    const { tenantA } = await setupTestTenants()
    const trackingService = new TrackingService(new AuthorizationService())
    const today = DateTime.now().toISODate()!
    const yesterday = DateTime.now().minus({ days: 1 }).toISODate()!

    await Attendance.create({
      employeeId: tenantA.employee.id,
      orgId: tenantA.org.id,
      attendanceDate: DateTime.fromISO(today),
      checkIn: DateTime.now().set({ hour: 9, minute: 15 }),
      checkInLat: 26.218,
      checkInLng: 78.182,
      status: 'present',
      isLate: false,
      isHalfDay: false,
      isOvertime: false,
      totalBreakMin: 0,
      netWorkHours: 0,
      source: 'web',
    })

    await trackingService.updateLocation(tenantA.employee.id, tenantA.org.id, {
      latitude: 26.22,
      longitude: 78.185,
      address: 'Client Office',
    })

    const todayHistory = await trackingService.getHistory(tenantA.employee.id, tenantA.org.id, { date: today })
    assert.isAtLeast(todayHistory.length, 2)
    assert.isTrue(todayHistory.some((item) => item.source === 'gps' && item.address === 'Client Office'))
    assert.isTrue(todayHistory.some((item) => item.source === 'check_in'))

    const yesterdayHistory = await trackingService.getHistory(tenantA.employee.id, tenantA.org.id, { date: yesterday })
    assert.equal(yesterdayHistory.length, 0)
  })

  test('getTeamLiveLocations aggregates scoped org employees and isolates other tenants', async ({ assert }) => {
    const { tenantA, tenantB } = await setupTestTenants()
    const trackingService = new TrackingService(new AuthorizationService())
    const today = DateTime.now().toISODate()!

    await Attendance.query()
      .where('employee_id', tenantA.employee.id)
      .where('attendance_date', today)
      .delete()

    await Attendance.create({
      employeeId: tenantA.employee.id,
      orgId: tenantA.org.id,
      attendanceDate: DateTime.fromISO(today),
      checkIn: DateTime.now().minus({ hours: 2 }),
      checkInLat: 28.6139,
      checkInLng: 77.209,
      status: 'present',
      isLate: false,
      isHalfDay: false,
      isOvertime: false,
      totalBreakMin: 0,
      netWorkHours: 0,
      source: 'web',
    })

    await trackingService.updateLocation(tenantA.employee.id, tenantA.org.id, {
      latitude: 28.62,
      longitude: 77.215,
      address: 'Connaught Place',
    })

    const teamA = await trackingService.getTeamLiveLocations(tenantA.admin, today)
    assert.isTrue(teamA.some((entry) => entry.employeeId === tenantA.employee.id))
    assert.isFalse(teamA.some((entry) => entry.employeeId === tenantB.employee.id))

    const trackedMember = teamA.find((entry) => entry.employeeId === tenantA.employee.id)
    assert.equal(trackedMember?.status, 'working')
    assert.equal(trackedMember?.locationSource, 'live_gps')
    assert.equal(trackedMember?.address, 'Connaught Place')
  })
})
