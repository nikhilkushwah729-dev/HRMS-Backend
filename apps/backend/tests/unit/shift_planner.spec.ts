import { test } from '@japa/runner'
import { setupTestTenants } from '#tests/helpers/tenant_harness'
import AttendanceService from '#services/AttendanceService'
import { DateTime } from 'luxon'

test.group('Shift Planner & Bulk Org Assignment', () => {
  test('assigns shift to entire active organization with strict tenant isolation, lists, filters, and deletes', async ({ assert }) => {
    const { tenantA, tenantB } = await setupTestTenants()
    const attendanceService = new AttendanceService()

    const shiftA = await attendanceService.createShift(tenantA.org.id, {
      name: 'General Org Shift',
      start_time: '09:30',
      end_time: '18:30',
      grace_time: 15,
      is_active: true,
    })

    const shiftB = await attendanceService.createShift(tenantB.org.id, {
      name: 'Tenant B Shift',
      start_time: '10:00',
      end_time: '19:00',
      grace_time: 10,
      is_active: true,
    })

    const today = DateTime.now().toISODate()!

    // Assign shiftA to entire active org A
    const bulkResult = await attendanceService.assignShifts(tenantA.org.id, {
      applyToAll: true,
      shiftRotArray: [{ scheduledate: today, scheduledateto: null, shiftid: shiftA.id }],
    })

    assert.isAbove(bulkResult.employeeCount, 0)
    assert.equal(bulkResult.assignedCount, bulkResult.employeeCount)

    // Cross-tenant shift assignment must fail
    await assert.rejects(
      () =>
        attendanceService.assignShifts(tenantA.org.id, {
          empList: [tenantA.employee.id],
          shiftRotArray: [{ scheduledate: today, scheduledateto: null, shiftid: shiftB.id }],
        }),
      /do not exist in your organization/
    )

    // Tenant A history contains employee's new shift, not Tenant B's
    const listA = await attendanceService.getShiftAssignments(tenantA.org.id, {
      employeeId: tenantA.employee.id,
    })
    assert.isAbove(listA.length, 0)
    assert.equal(listA[0].newShift, 'General Org Shift')
    assert.equal(listA[0].timeIn, '09:30')

    // Cross-tenant delete must fail
    await assert.rejects(
      () => attendanceService.deleteShiftAssignment(tenantB.org.id, listA[0].id),
      /not found in your organization/
    )

    // Same-tenant delete succeeds
    const deleted = await attendanceService.deleteShiftAssignment(tenantA.org.id, listA[0].id)
    assert.isTrue(deleted.success)

    // Re-assign via approved shift change request helper
    const applied = await AttendanceService.applyApprovedShiftChangeRequest(
      tenantA.org.id,
      tenantA.employee.id,
      {
        title: 'Shift Change: General Org Shift',
        requestDate: today,
        startDate: today,
        endDate: today,
        meta: { shiftId: shiftA.id },
      }
    )
    assert.isTrue(applied)

    const afterApproval = await attendanceService.getShiftAssignments(tenantA.org.id, {
      employeeId: tenantA.employee.id,
    })
    assert.equal(afterApproval[0].shiftId, shiftA.id)
  })
})
