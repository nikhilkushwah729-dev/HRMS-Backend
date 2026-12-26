import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import { setupTestTenants } from '../helpers/tenant_harness.js'

test.group('Leave Workspace APIs', () => {
  test('prefixes requestKind safely, supports withdraw rules, adjusts balance onto base quota, and isolates tenants', async ({
    client,
    assert,
  }) => {
    const { tenantA, tenantB } = await setupTestTenants()

    // Ensure Employee role (5) has self-service leave_read & leave_create permissions in fresh SQLite test DB
    for (const key of ['leave_read', 'leave_create']) {
      let perm = await db.from('permissions').where('permission_key', key).first()
      if (!perm) {
        const [permId] = await db.table('permissions').insert({
          permission_key: key,
          module: 'leave_management',
          resource: 'leave',
          action: key.split('_')[1],
          description: key,
        })
        perm = { id: permId }
      }
      const existingRolePerm = await db
        .from('role_permissions')
        .where('role_id', tenantA.employee.roleId!)
        .where('permission_id', perm.id)
        .first()
      if (!existingRolePerm) {
        await db.table('role_permissions').insert({
          role_id: tenantA.employee.roleId!,
          permission_id: perm.id,
        })
      }
    }

    const [leaveTypeId] = await db.table('leave_types').insert({
      org_id: tenantA.org.id,
      type_name: 'Casual Leave',
      days_allowed: 12,
      carry_forward: false,
      max_carry_days: 0,
      is_paid: true,
      requires_doc: false,
    })

    // 1. Short day request strips requestKind and prefixes reason
    const shortDayRes = await client
      .post('/api/leaves')
      .loginAs(tenantA.employee)
      .json({
        leaveTypeId: Number(leaveTypeId),
        startDate: '2026-11-12',
        endDate: '2026-11-12',
        durationType: 'half_day',
        halfDaySession: 'first_half',
        requestKind: 'short-day',
        reason: 'Bank visit',
      })
    shortDayRes.assertStatus(201)
    const shortDayLeave: any = shortDayRes.body().data
    assert.equal(shortDayLeave.reason, '[Short Day Leave] Bank visit')
    assert.equal(shortDayLeave.totalDays, 0.5)

    // 2. Time off request prefixes reason
    const timeOffRes = await client
      .post('/api/leaves')
      .loginAs(tenantA.employee)
      .json({
        leaveTypeId: Number(leaveTypeId),
        startDate: '2026-11-13',
        endDate: '2026-11-13',
        durationType: 'half_day',
        halfDaySession: 'second_half',
        requestKind: 'under-time',
        reason: '15:00-17:00 - Dentist',
      })
    timeOffRes.assertStatus(201)
    const timeOffLeave: any = timeOffRes.body().data
    assert.equal(timeOffLeave.reason, '[Time Off] 15:00-17:00 - Dentist')

    // 3. Another employee cannot withdraw someone else's leave
    const unauthorizedWithdraw = await client
      .post(`/api/leaves/${shortDayLeave.id}/withdraw`)
      .loginAs(tenantA.admin)
      .json({})
    unauthorizedWithdraw.assertStatus(403)

    // 4. Owner withdraws own pending leave
    const withdrawRes = await client
      .post(`/api/leaves/${shortDayLeave.id}/withdraw`)
      .loginAs(tenantA.employee)
      .json({ reason: 'Plan changed' })
    withdrawRes.assertStatus(200)
    assert.equal(withdrawRes.body().data.status, 'cancelled')

    // 5. Cannot withdraw already cancelled leave
    const secondWithdraw = await client
      .post(`/api/leaves/${shortDayLeave.id}/withdraw`)
      .loginAs(tenantA.employee)
      .json({})
    secondWithdraw.assertStatus(400)

    // 6. Admin self-only filter returns only admin's own requests (excludes employee's requests)
    const adminSelfRes = await client.get('/api/leaves?self=true').loginAs(tenantA.admin)
    adminSelfRes.assertStatus(200)
    const adminSelfRows: any[] = adminSelfRes.body().data
    assert.isTrue(adminSelfRows.every((l) => Number(l.employeeId) === Number(tenantA.admin.id)))
    assert.isUndefined(adminSelfRows.find((l) => Number(l.id) === Number(shortDayLeave.id)))
    assert.isUndefined(adminSelfRows.find((l) => Number(l.id) === Number(timeOffLeave.id)))

    // 7. First-time adjustBalance adds onto base days_allowed (12 + 2 = 14)
    const adjustRes = await client
      .post('/api/leaves/balances/adjust')
      .loginAs(tenantA.admin)
      .json({
        employeeId: tenantA.employee.id,
        leaveTypeId: Number(leaveTypeId),
        year: 2026,
        adjustment: 2,
        reason: 'Comp-off credit',
      })
    adjustRes.assertStatus(200)
    assert.equal(Number(adjustRes.body().data.totalDays), 14)

    // 8. Employee balances reflect custom override
    const empBalRes = await client.get('/api/leaves/balances?year=2026').loginAs(tenantA.employee)
    empBalRes.assertStatus(200)
    const casualBal = empBalRes.body().data.find((b: any) => Number(b.id) === Number(leaveTypeId))
    assert.exists(casualBal)
    assert.equal(casualBal.total, 14)
    assert.equal(casualBal.remaining, 14)

    // 9. Admin balances/all includes Tenant A employees only (no Tenant B)
    const allBalRes = await client.get('/api/leaves/balances/all?year=2026').loginAs(tenantA.admin)
    allBalRes.assertStatus(200)
    const rows: any[] = allBalRes.body().data
    const empRow = rows.find((r) => Number(r.employeeId) === Number(tenantA.employee.id))
    assert.exists(empRow)
    const empCasual = empRow.balances.find((b: any) => Number(b.leaveTypeId) === Number(leaveTypeId))
    assert.exists(empCasual)
    assert.equal(empCasual.total, 14)
    assert.equal(empRow.totalAllocated, empRow.balances.reduce((s: number, b: any) => s + Number(b.total), 0))
    assert.isUndefined(rows.find((r) => Number(r.employeeId) === Number(tenantB.employee.id)))

    // 10. Regular employee cannot call balances/all
    const forbiddenBalRes = await client.get('/api/leaves/balances/all?year=2026').loginAs(tenantA.employee)
    forbiddenBalRes.assertStatus(403)

    // 11. Admin cannot adjust balance for employee in another tenant
    const crossTenantAdjust = await client
      .post('/api/leaves/balances/adjust')
      .loginAs(tenantA.admin)
      .json({
        employeeId: tenantB.employee.id,
        leaveTypeId: Number(leaveTypeId),
        year: 2026,
        adjustment: 3,
        reason: 'Cross-tenant attempt',
      })
    crossTenantAdjust.assertStatus(404)
  })
})
