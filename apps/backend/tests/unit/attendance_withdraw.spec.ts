import { test } from '@japa/runner'
import { setupTestTenants } from '#tests/helpers/tenant_harness'
import RegularizationService from '#services/RegularizationService'
import AttendanceService from '#services/AttendanceService'
import AttendancesController from '#controllers/Http/AttendancesController'
import MediaUploadService from '#services/MediaUploadService'
import Attendance from '#models/attendance'
import Payroll from '#models/payroll'
import db from '@adonisjs/lucid/services/db'
import EnsureAttendanceRegularizationsColumns from '../../database/migrations/1780000075000_ensure_attendance_regularizations_columns.js'
import { DateTime } from 'luxon'

test.group('Attendance & Regularization Withdraw', () => {
  test('employee can withdraw their own pending regularization request and status becomes withdrawn', async ({ assert }) => {
    const { tenantA } = await setupTestTenants()
    const regService = new RegularizationService()

    const created = await regService.submitRequest(tenantA.employee.id, tenantA.org.id, {
      date: '2026-12-10',
      checkIn: '09:15',
      checkOut: '18:00',
      type: 'missed_punch',
      reason: 'Forgot biometric punch at gate',
    })

    assert.equal(created.status, 'pending')

    const withdrawn = await regService.withdrawRequest(
      created.id,
      tenantA.employee.id,
      tenantA.org.id,
      'Marked via biometric sync later'
    )

    assert.equal(withdrawn.status, 'withdrawn')
    assert.equal(withdrawn.rejectionReason, 'Marked via biometric sync later')
  })

  test('employee can withdraw manual attendance request and admin cannot approve/reject a withdrawn request', async ({ assert }) => {
    const { tenantA } = await setupTestTenants()
    const attendanceService = new AttendanceService()
    const regService = new RegularizationService()

    const created = await attendanceService.requestManualAttendance(tenantA.employee.id, tenantA.org.id, {
      date: '2026-12-11',
      check_in: '09:30',
      check_out: '18:15',
      reason: 'App network issue during clock in',
    })

    const withdrawn = await attendanceService.withdrawManualRequest(
      created.id,
      tenantA.employee.id,
      tenantA.org.id,
      'No longer needed'
    )
    assert.equal(withdrawn.status, 'withdrawn')

    await assert.rejects(
      () => regService.processRequest(created.id, tenantA.admin.id, tenantA.org.id, 'approved'),
      /Only pending regularization requests can be processed/
    )
  })

  test('prevents withdrawing another employee request, cross-tenant requests, or non-pending requests', async ({ assert }) => {
    const { tenantA, tenantB } = await setupTestTenants()
    const regService = new RegularizationService()

    const created = await regService.submitRequest(tenantA.employee.id, tenantA.org.id, {
      date: '2026-12-12',
      checkIn: '09:00',
      checkOut: '18:00',
      type: 'late_arrival',
      reason: 'Traffic delay on highway',
    })

    // Same-org another user cannot withdraw
    await assert.rejects(
      () => regService.withdrawRequest(created.id, tenantA.admin.id, tenantA.org.id),
      /only withdraw your own/
    )

    // Cross-tenant user gets not found
    await assert.rejects(
      () => regService.withdrawRequest(created.id, tenantB.employee.id, tenantB.org.id),
      /not found in your organization/
    )

    // Approve first, then employee cannot withdraw
    await regService.processRequest(created.id, tenantA.admin.id, tenantA.org.id, 'approved')
    await assert.rejects(
      () => regService.withdrawRequest(created.id, tenantA.employee.id, tenantA.org.id),
      /Only pending attendance requests can be withdrawn/
    )
  })

  test('admin can withdraw Time Out only and employee returns to clocked-in state with Time In photo intact', async ({ assert }) => {
    const { tenantA, tenantB } = await setupTestTenants()
    const attendanceService = new AttendanceService()
    const today = DateTime.now().toISODate()!

    await Attendance.query()
      .where('employee_id', tenantA.employee.id)
      .whereRaw('DATE(attendance_date) = ?', [today])
      .delete()

    const checkedIn = await attendanceService.checkIn(tenantA.employee.id, tenantA.org.id, {
      source: 'camera',
      latitude: 26.2183,
      longitude: 78.1828,
      selfieUrl: 'https://res.cloudinary.com/demo/image/upload/in-only.jpg',
    })

    await attendanceService.checkOut(tenantA.employee.id, {
      source: 'camera',
      latitude: 26.2184,
      longitude: 78.1829,
      selfieUrl: 'https://res.cloudinary.com/demo/image/upload/out-wrong.jpg',
    })

    // Cross-tenant admin cannot withdraw Tenant A attendance
    await assert.rejects(
      () => attendanceService.withdrawAttendancePunch(checkedIn.id, tenantB.org.id, tenantB.admin.id, 'check_out'),
      /not found in your organization/
    )

    // Admin withdraws Time Out only
    const outWithdrawn = await attendanceService.withdrawAttendancePunch(
      checkedIn.id,
      tenantA.org.id,
      tenantA.admin.id,
      'check_out',
      'Accidental tap'
    )

    assert.equal(outWithdrawn.withdrawn, 'check_out')
    assert.isFalse(outWithdrawn.deleted)

    const todayStatus = await attendanceService.getTodayAttendance(tenantA.employee.id)
    assert.isTrue(todayStatus.is_clocked_in)
    assert.isFalse(todayStatus.is_clocked_out)
    assert.equal(todayStatus.check_in_photo, 'https://res.cloudinary.com/demo/image/upload/in-only.jpg')
    assert.isNull(todayStatus.check_out_photo ?? null)
  })

  test('admin can withdraw Time In or both punches and regular employees are forbidden from withdrawing punches', async ({ assert }) => {
    const { tenantA } = await setupTestTenants()
    const attendanceService = new AttendanceService()
    const controller = new AttendancesController(attendanceService, new MediaUploadService())
    const now = DateTime.now()
    const today = now.toISODate()!

    await Attendance.query()
      .where('employee_id', tenantA.employee.id)
      .whereRaw('DATE(attendance_date) = ?', [today])
      .delete()

    const punchedIn = await attendanceService.checkIn(tenantA.employee.id, tenantA.org.id, {
      source: 'web',
    })

    // Regular employee cannot call controller withdrawPunch
    let forbiddenStatus = 200
    let forbiddenPayload: any = null
    await controller.withdrawPunch({
      auth: { user: tenantA.employee },
      params: { id: punchedIn.id },
      request: {
        validateUsing: async () => ({ punchType: 'check_in' as const }),
      },
      response: {
        forbidden: (payload: any) => { forbiddenStatus = 403; forbiddenPayload = payload; return payload },
        badRequest: (payload: any) => { forbiddenStatus = 400; forbiddenPayload = payload; return payload },
        ok: (payload: any) => { forbiddenStatus = 200; forbiddenPayload = payload; return payload },
      },
    } as any)

    assert.equal(forbiddenStatus, 403)
    assert.include(forbiddenPayload?.message || '', 'authorized administrators')

    // Admin withdraws check_in so employee can check in again
    let okStatus = 0
    let okPayload: any = null
    await controller.withdrawPunch({
      auth: { user: tenantA.admin },
      params: { id: punchedIn.id },
      request: {
        validateUsing: async () => ({ punchType: 'check_in' as const, reason: 'Wrong shift punch' }),
      },
      response: {
        forbidden: (payload: any) => { okStatus = 403; okPayload = payload; return payload },
        badRequest: (payload: any) => { okStatus = 400; okPayload = payload; return payload },
        ok: (payload: any) => { okStatus = 200; okPayload = payload; return payload },
      },
    } as any)

    assert.equal(okStatus, 200)
    assert.isTrue(okPayload?.data?.deleted)

    // Employee can re-punch Time In cleanly today
    const reCheckedIn = await attendanceService.checkIn(tenantA.employee.id, tenantA.org.id, {
      source: 'web',
    })
    assert.isAbove(reCheckedIn.id, 0)

    // Payroll lock prevents punch withdraw
    await Payroll.create({
      employeeId: tenantA.employee.id,
      orgId: tenantA.org.id,
      month: now.month,
      year: now.year,
      status: 'paid',
      isLocked: true,
    })

    await assert.rejects(
      () => attendanceService.withdrawAttendancePunch(reCheckedIn.id, tenantA.org.id, tenantA.admin.id, 'check_in'),
      /locked because payroll/
    )
  })

  test('auto-repairs legacy attendance_regularizations table missing check_in, check_out, admin_notes, rejection_reason, and updated_at', async ({ assert }) => {
    const { tenantA } = await setupTestTenants()
    const regService = new RegularizationService()

    const recreateLegacyTable = async () => {
      await db.rawQuery('PRAGMA foreign_keys=OFF;')
      await db.rawQuery('DROP TABLE IF EXISTS attendance_regularizations;')
      await db.rawQuery(`
        CREATE TABLE attendance_regularizations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL,
          org_id INTEGER NOT NULL,
          attendance_id INTEGER NULL,
          regularization_date DATE NOT NULL,
          type TEXT NOT NULL DEFAULT 'missed_punch',
          reason TEXT NOT NULL,
          status TEXT DEFAULT 'pending',
          approved_by INTEGER NULL,
          approved_at DATETIME NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `)
      await db.rawQuery('PRAGMA foreign_keys=ON;')
    }

    // 1. Verify runtime ensure repairs legacy schema and submitRequest succeeds
    await recreateLegacyTable()
    ;(RegularizationService as any).isSchemaEnsured = false
    ;(RegularizationService as any).schemaEnsurePromise = null

    const created = await regService.submitRequest(tenantA.employee.id, tenantA.org.id, {
      date: '2026-11-24',
      checkIn: '14:11',
      checkOut: '18:45',
      type: 'missed_punch',
      reason: 'test',
    })

    assert.equal(created.checkIn, '14:11')
    assert.equal(created.checkOut, '18:45')
    assert.equal(created.status, 'pending')

    // 2. Verify forward migration repairs legacy schema as well
    await recreateLegacyTable()
    const migration = new EnsureAttendanceRegularizationsColumns(
      db.connection(),
      '1780000075000_ensure_attendance_regularizations_columns.ts'
    )
    await migration.execUp()

    const columns = (await db.rawQuery('PRAGMA table_info(attendance_regularizations);')) as Array<{ name: string }>
    const columnNames = new Set(columns.map((c) => c.name))
    assert.isTrue(columnNames.has('check_in'))
    assert.isTrue(columnNames.has('check_out'))
    assert.isTrue(columnNames.has('admin_notes'))
    assert.isTrue(columnNames.has('rejection_reason'))
    assert.isTrue(columnNames.has('updated_at'))
  })
})
