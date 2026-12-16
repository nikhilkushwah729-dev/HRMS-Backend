import { test } from '@japa/runner'
import { setupTestTenants } from '#tests/helpers/tenant_harness'
import RegularizationService from '#services/RegularizationService'
import AttendanceService from '#services/AttendanceService'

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
})
