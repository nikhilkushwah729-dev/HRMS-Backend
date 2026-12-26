import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'
import fs from 'node:fs/promises'
import path from 'node:path'

// Controllers
const AuthController = () => import('#controllers/Http/AuthController')
const OrganizationsController = () => import('#controllers/Http/OrganizationsController')
const EmployeesController = () => import('#controllers/Http/EmployeesController')
const AttendancesController = () => import('#controllers/Http/AttendancesController')
const LeavesController = () => import('#controllers/Http/LeavesController')
const NotificationsController = () => import('#controllers/Http/NotificationsController')
const DocumentsController = () => import('#controllers/Http/DocumentsController')
const EmployeeExperiencesController = () => import('#controllers/Http/EmployeeExperiencesController')
const EmployeeEducationsController = () => import('#controllers/Http/EmployeeEducationsController')
const RolesController = () => import('#controllers/Http/RolesController')
const HolidaysController = () => import('#controllers/Http/HolidaysController')
const VisitManagementController = () => import('#controllers/Http/VisitManagementController')
const EmployeeSelfServiceController = () => import('#controllers/Http/EmployeeSelfServiceController')
const SubscriptionsController = () => import('#controllers/Http/SubscriptionsController')
const EmployeeInvitationsController = () => import('#controllers/Http/EmployeeInvitationsController')
const PlatformController = () => import('#controllers/Http/PlatformController')
const KiosksController = () => import('#controllers/Http/KiosksController')
const KioskAttendanceController = () => import('#controllers/Http/KioskAttendanceController')
const FaceProfilesController = () => import('#controllers/Http/FaceProfilesController')

router.get('/', async () => {
  return { status: 'online', version: '1.0.0' }
})

router.get('uploads/:folder/:file', async ({ params, response }) => {
  const safeFolder = String(params.folder || '').replace(/[^a-zA-Z0-9_-]/g, '')
  const safeFile = path.basename(String(params.file || ''))
  const filePath = path.join(process.cwd(), 'public', 'uploads', safeFolder, safeFile)

  try {
    const fileBuffer = await fs.readFile(filePath)
    const extension = path.extname(safeFile).toLowerCase()
    const mimeTypeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.gif': 'image/gif',
    }

    response.header('Content-Type', mimeTypeMap[extension] || 'application/octet-stream')
    response.header('Cache-Control', 'public, max-age=86400')
    return response.send(fileBuffer)
  } catch {
    const extension = path.extname(safeFile).toLowerCase()
    if (safeFolder === 'avatars' || ['.webp', '.png', '.jpg', '.jpeg', '.svg'].includes(extension)) {
      const defaultSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><circle cx="64" cy="64" r="64" fill="#6366f1"/><circle cx="64" cy="46" r="22" fill="#ffffff" opacity="0.95"/><path d="M64 74c-24 0-42 14-46 34 8 12 24 20 46 20s38-8 46-20c-4-20-22-34-46-34z" fill="#ffffff" opacity="0.95"/></svg>`
      response.header('Content-Type', 'image/svg+xml; charset=utf-8')
      response.header('Cache-Control', 'public, max-age=3600')
      return response.send(Buffer.from(defaultSvg, 'utf-8'))
    }
    return response.notFound({ status: 'error', message: 'File not found' })
  }
})

/**
 * Authentication Routes
 */
const OrgRegistrationController = () => import('#controllers/org_registration_controller')
const SocialAuthController = () => import('#controllers/Http/SocialAuthController')
const CountriesController = () => import('#controllers/Http/CountriesController')

router.group(() => {
  router.get('countries', [CountriesController, 'index'])
  router.post('register', [OrgRegistrationController, 'register'])
  router.get('verify-email', [OrgRegistrationController, 'verifyEmail'])
  router.post('login', [AuthController, 'login'])
  router.post('verify-otp', [AuthController, 'verifyOtp'])
  router.post('check-identifier', [AuthController, 'checkIdentifier'])

  // New email-first login flow endpoints
  router.post('request-email-otp', [AuthController, 'requestEmailOtp'])
  router.post('verify-email-otp', [AuthController, 'verifyEmailOtp'])
  router.post('login-with-verified-email', [AuthController, 'loginWithVerifiedEmail'])

  router.post('forgot-password', [AuthController, 'forgotPassword'])
  router.post('reset-password', [AuthController, 'resetPassword'])
  router.post('logout', [AuthController, 'logout']).use(middleware.auth())
  router.get('me', [AuthController, 'me']).use(middleware.auth())

  // OAuth Routes
  router.get('google', [SocialAuthController, 'redirectToGoogle'])
  router.get('google/callback', [SocialAuthController, 'handleGoogleCallback'])
  router.get('microsoft', [SocialAuthController, 'redirectToMicrosoft'])
  router.get('microsoft/callback', [SocialAuthController, 'handleMicrosoftCallback'])

  // Phone OTP Routes
  router.post('phone/request-otp', [SocialAuthController, 'requestPhoneOtp'])
  router.post('phone/verify', [SocialAuthController, 'verifyPhoneOtp'])
  router.post('phone/resend', [SocialAuthController, 'resendPhoneOtp'])
  router.post('phone/enable', [SocialAuthController, 'enablePhoneAuth']).use(middleware.auth())
  router.post('phone/disable', [SocialAuthController, 'disablePhoneAuth']).use(middleware.auth())

  // Social Account Linking
  router.post('social/link', [SocialAuthController, 'linkSocialAccount']).use(middleware.auth())
}).prefix('api/auth')

/**
 * Organization Routes
 */
router.group(() => {
  router.get('/', [OrganizationsController, 'show'])
  router.put('/', [OrganizationsController, 'update'])
  router.get('departments', [OrganizationsController, 'getDepartments'])
  router.post('departments', [OrganizationsController, 'storeDepartment'])
  router.put('departments/:id', [OrganizationsController, 'updateDepartment'])
  router.delete('departments/:id', [OrganizationsController, 'destroyDepartment'])
  router.get('designations', [OrganizationsController, 'getDesignations'])
  router.post('designations', [OrganizationsController, 'storeDesignation'])
  router.put('designations/:id', [OrganizationsController, 'updateDesignation'])
  router.delete('designations/:id', [OrganizationsController, 'destroyDesignation'])
  router.get('settings/:key', [OrganizationsController, 'getSettingCollection'])
  router.put('settings/:key', [OrganizationsController, 'saveSettingCollection'])
  router.get('holidays', [HolidaysController, 'index'])
  router.post('holidays', [HolidaysController, 'store'])
  router.put('holidays/:id', [HolidaysController, 'update'])
  router.delete('holidays/:id', [HolidaysController, 'destroy'])
  router.get('addons', [OrganizationsController, 'getAddons'])
  router.post('addons/toggle', [OrganizationsController, 'toggleAddon'])
}).prefix('api/organization').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'ESS' }))


/**
 * Platform / Tenant Management Routes
 */
router.group(() => {
  router.get('overview', [PlatformController, 'overview'])
  router.post('organizations', [PlatformController, 'createOrganization'])
  router.put('organizations/:id', [PlatformController, 'updateOrganization'])
  router.delete('organizations/:id', [PlatformController, 'deleteOrganization'])
  router.get('organizations/:id/addons', [PlatformController, 'getOrganizationAddons'])
  router.post('organizations/:id/addons', [PlatformController, 'updateOrganizationAddons'])
  router.get('organizations/:id/users', [PlatformController, 'getOrganizationUsers'])
  router.post('users/:userId/reset-password', [PlatformController, 'resetUserPassword'])

  // Platform Catalog APIs (Plans)
  router.get('plans', [PlatformController, 'getPlans']).as('platform.plans.index')
  router.post('plans', [PlatformController, 'createPlan']).as('platform.plans.store')
  router.put('plans/:id', [PlatformController, 'updatePlan']).as('platform.plans.update')
  router.patch('plans/:id/toggle', [PlatformController, 'togglePlan']).as('platform.plans.toggle')

  // Platform Catalog APIs (Add-ons)
  router.get('addons', [PlatformController, 'getAddons']).as('platform.addons.index')
  router.put('addons/:id', [PlatformController, 'updateAddon']).as('platform.addons.update')
}).prefix('api/platform').use(middleware.auth())

// Explicit RESTful v1 platform catalog endpoints
router.group(() => {
  router.get('plans', [PlatformController, 'getPlans']).as('v1.platform.plans.index')
  router.post('plans', [PlatformController, 'createPlan']).as('v1.platform.plans.store')
  router.put('plans/:id', [PlatformController, 'updatePlan']).as('v1.platform.plans.update')
  router.patch('plans/:id/toggle', [PlatformController, 'togglePlan']).as('v1.platform.plans.toggle')

  router.get('addons', [PlatformController, 'getAddons']).as('v1.platform.addons.index')
  router.put('addons/:id', [PlatformController, 'updateAddon']).as('v1.platform.addons.update')
}).prefix('api/v1/platform').use(middleware.auth())


router
  .get('api/employees/my-team', [EmployeesController, 'myTeam'])
  .use(middleware.auth())
  .use(middleware.tenant())

router.group(() => {
  router.post('register', [KiosksController, 'register'])
  router.post('validate', [KiosksController, 'validate'])
}).prefix('api/kiosks')

router.group(() => {
  router.get('/', [KiosksController, 'index'])
  router.get(':id', [KiosksController, 'show'])
  router.patch(':id/approve', [KiosksController, 'approve'])
  router.patch(':id/block', [KiosksController, 'block'])
  router.patch(':id/toggle', [KiosksController, 'toggle'])
  router.patch(':id/reset-token', [KiosksController, 'resetToken'])
}).prefix('api/kiosks').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'kiosk' })).use(middleware.permission({ permission: 'kiosk_manage' }))

router.group(() => {
  router.post('attendance/face', [KioskAttendanceController, 'markFace'])
  router.post('attendance/pin', [KioskAttendanceController, 'markPin'])
  router.post('attendance/qr', [KioskAttendanceController, 'markQr'])
  router.post('offline-sync', [KioskAttendanceController, 'offlineSync'])
}).prefix('api/kiosk').use(middleware.kioskAuth())

router.get('api/kiosk/attendance/logs', [KioskAttendanceController, 'logs']).use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'kiosk' }))

router.group(() => {
  router.post('employees/:id/face-profile', [FaceProfilesController, 'create'])
  router.get('face-profiles/pending', [FaceProfilesController, 'pending'])
  router.patch('face-profiles/:id/approve', [FaceProfilesController, 'approve'])
  router.patch('face-profiles/:id/reject', [FaceProfilesController, 'reject'])
}).prefix('api').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'facerecognition' }))

/**
 * Employee Management Routes
 */
router.group(() => {
  router.get('/', [EmployeesController, 'index'])
  router.post('/', [EmployeesController, 'store']).use(middleware.seatLimit())
  router.get('occasions', [EmployeesController, 'occasions'])
  router.post('invite', [EmployeeInvitationsController, 'invite']).use(middleware.seatLimit())
  router.get('invitations', [EmployeeInvitationsController, 'list'])
  router.post('invitations/:id/revoke', [EmployeeInvitationsController, 'revoke'])
  router.post('invitations/:id/resend', [EmployeeInvitationsController, 'resend'])
  router.get(':id', [EmployeesController, 'show'])
  router.put(':id', [EmployeesController, 'update'])
  router.delete(':id', [EmployeesController, 'destroy'])

  // Employee Geofence Management
  router.put(':id/geofence', [EmployeesController, 'updateGeofence'])
  router.get(':id/geofence', [EmployeesController, 'getGeofence'])
  router.delete(':id/geofence', [EmployeesController, 'removeGeofence'])
  router.post(':id/kiosk-pin', [EmployeesController, 'setKioskPin'])
  router.delete(':id/kiosk-pin', [EmployeesController, 'resetKioskPin'])
  router.post(':id/unlock', [EmployeesController, 'unlock'])
}).prefix('api/employees').use(middleware.auth()).use(middleware.tenant()).use(middleware.permission({ permission: 'employee_read' }))

/**
 * Attendance & Tracking Routes
 */
router.group(() => {
  router.get('plans', [SubscriptionsController, 'listPlans'])
  router.post('webhooks/razorpay', [SubscriptionsController, 'razorpayWebhook'])
  router.post('webhooks/stripe', [SubscriptionsController, 'stripeWebhook'])
  router.get('legacy/invoice', [SubscriptionsController, 'legacyInvoice'])
}).prefix('api/billing')

router.group(() => {
  router.get('status', [SubscriptionsController, 'getStatus'])
  router.post('upgrade-intent', [SubscriptionsController, 'createUpgradeIntent'])
  router.post('verify-payment', [SubscriptionsController, 'verifyPayment'])

  // TODO: Legacy billing endpoints support backward compatibility and Razorpay fallback. Standardize to /upgrade-intent and /verify-payment in future cleanup.
  router.get('legacy/context', [SubscriptionsController, 'getLegacyContext'])
  router.post('legacy/purchase', [SubscriptionsController, 'legacyPurchase'])
  router.post('legacy/confirm', [SubscriptionsController, 'legacyConfirm'])
}).prefix('api/billing').use(middleware.auth()).use(middleware.tenant())

router.group(() => {
  router.post('check-in', [AttendancesController, 'checkIn'])
  router.post('check-out', [AttendancesController, 'checkOut'])
  router.get('history', [AttendancesController, 'history'])

  // Today's attendance
  router.get('today', [AttendancesController, 'getToday'])

  // Break management
  router.post('break/start', [AttendancesController, 'startBreak'])
  router.post('break/end', [AttendancesController, 'endBreak'])
  router.get('breaks/today', [AttendancesController, 'getTodayBreaks'])

  // Statistics
  router.get('stats', [AttendancesController, 'getStats'])
  router.get('monthly', [AttendancesController, 'getMonthly'])

  // Manual attendance
  router.post('manual/request', [AttendancesController, 'requestManual'])
  router.get('manual/requests', [AttendancesController, 'getManualRequests'])
  router.post('manual/process', [AttendancesController, 'processManual'])
  router.post('manual/withdraw', [AttendancesController, 'withdrawManual']).as('attendance.manualWithdraw')
  router.post('manual/:id/withdraw', [AttendancesController, 'withdrawManual']).as('attendance.manualWithdrawById')
  router.post('/:id/withdraw-punch', [AttendancesController, 'withdrawPunch']).as('attendance.withdrawPunch').use(middleware.permission({ permission: 'attendance_update' }))

  // Overtime
  router.post('overtime/request', [AttendancesController, 'requestOvertime'])
  router.get('overtime', [AttendancesController, 'getOvertime'])

  // Geo-fencing
  router.get('validate-location', [AttendancesController, 'validateLocation'])
  router.get('zones', [AttendancesController, 'getZones'])
  router.post('zones', [AttendancesController, 'createZone'])
  router.put('zones/:id', [AttendancesController, 'updateZone'])
  router.delete('zones/:id', [AttendancesController, 'deleteZone'])
  router.get('geofence-settings', [AttendancesController, 'getGeoFenceSettings'])
  router.put('geofence-settings', [AttendancesController, 'updateGeoFenceSettings'])

  // Admin views
  router.get('all', [AttendancesController, 'getAll'])
  router.get('all/today', [AttendancesController, 'getTodayAll'])

  // Shifts
  router.get('shifts', [AttendancesController, 'getShifts'])
  router.post('shifts', [AttendancesController, 'createShift']).use(middleware.permission({ permission: 'attendance_update' }))
  router.put('shifts/:id', [AttendancesController, 'updateShift']).use(middleware.permission({ permission: 'attendance_update' }))
  router.delete('shifts/:id', [AttendancesController, 'deleteShift']).use(middleware.permission({ permission: 'attendance_update' }))

  // Shift Planner / Bulk Assignments
  router.get('shift-planner', [AttendancesController, 'getShiftPlanner'])
  router.post('shift-planner', [AttendancesController, 'createShiftPlanner']).use(middleware.permission({ permission: 'attendance_update' }))
  router.delete('shift-planner/:id', [AttendancesController, 'deleteShiftPlanner']).use(middleware.permission({ permission: 'attendance_update' }))
}).prefix('api/attendance').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Attendance' }))

const RegularizationsController = () => import('#controllers/Http/RegularizationsController')

router.group(() => {
  router.get('/', [RegularizationsController, 'index'])
  router.post('/', [RegularizationsController, 'store'])
  router.post('/:id/withdraw', [RegularizationsController, 'withdraw']).as('regularizations.withdrawPost')
  router.patch('/:id/withdraw', [RegularizationsController, 'withdraw']).as('regularizations.withdrawPatch')
  router.put('/:id', [RegularizationsController, 'update'])
  router.put('/:id/status', [RegularizationsController, 'update']).as('regularizations.updateStatus')
}).prefix('api/regularizations').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Attendance' }))

/**
 * GPS Tracking Routes
 */
const TrackingController = () => import('#controllers/Http/TrackingController')
router.group(() => {
  router.post('update', [TrackingController, 'update'])
  router.get('history', [TrackingController, 'history'])
  router.get('current', [TrackingController, 'current'])
  router.get('team', [TrackingController, 'team'])
}).prefix('api/tracking').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'employeetracking' }))

/**
 * Leave Management Routes
 */
router.group(() => {
  router.get('/', [LeavesController, 'index'])
  router.get('/dashboard', [LeavesController, 'dashboard'])
  router.get('/types', [LeavesController, 'getTypes'])
  router.post('/types', [LeavesController, 'createType'])
  router.put('/types/:id', [LeavesController, 'updateType'])
  router.delete('/types/:id', [LeavesController, 'destroyType'])
  router.post('/', [LeavesController, 'store'])
  router.put('/:id', [LeavesController, 'update'])
  router.post('/:id/withdraw', [LeavesController, 'withdraw']).as('leaves.withdraw')
  router.put('/:id/status', [LeavesController, 'updateStatus'])
}).prefix('api/leaves').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Leaves' })).use(middleware.permission({ anyOf: ['leave_read', 'leave_create', 'leave_approve'] }))

// Backward-compatible alias for frontend path `/api/leave-types`
router.group(() => {
  router.get('/', [LeavesController, 'getTypes']).as('leave_types_alias')
}).prefix('api/leave-types').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Leaves' }))

/**
 * Payroll Routes
 */
const PayrollsController = () => import('#controllers/Http/PayrollsController')
router.group(() => {
  router.get('/', [PayrollsController, 'index']).as('payrolls.index')
  router.post('/', [PayrollsController, 'process']).as('payrolls.store') // Standard store mapped to process
  router.post('process', [PayrollsController, 'process']).as('payrolls.process')
}).prefix('api/payroll').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Payroll' })).use(middleware.permission({ anyOf: ['payroll_read', 'payroll_process'] }))

/**
 * Project Management Routes
 */
const ProjectsController = () => import('#controllers/Http/ProjectsController')

router.group(() => {
  router.get('/', [ProjectsController, 'index'])
  router.post('/', [ProjectsController, 'store'])
  router.get(':id/tasks', [ProjectsController, 'tasks'])
  router.post(':id/tasks', [ProjectsController, 'storeTask'])
}).prefix('api/projects').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Projects' }))

const AnnouncementsController = () => import('#controllers/Http/AnnouncementsController')

router.group(() => {
  router.get('/', [AnnouncementsController, 'index'])
  router.get('/:id', [AnnouncementsController, 'show'])
  router.post('/', [AnnouncementsController, 'store'])
  router.put('/:id', [AnnouncementsController, 'update'])
}).prefix('api/announcements').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'ESS' }))

const ExpensesController = () => import('#controllers/Http/ExpensesController')

router.group(() => {
  router.get('/', [ExpensesController, 'index'])
  router.post('/', [ExpensesController, 'store'])
  router.put(':id/status', [ExpensesController, 'updateStatus'])
}).prefix('api/expenses').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Expenses' }))

const TimesheetsController = () => import('#controllers/Http/TimesheetsController')

router.group(() => {
  router.get('/', [TimesheetsController, 'index'])
  router.post('/', [TimesheetsController, 'store'])
  router.get('/reports', [TimesheetsController, 'reports'])
  router.get('/approvals', [TimesheetsController, 'approvalIndex'])
  router.post('/approvals/bulk-action', [TimesheetsController, 'bulkApprovalAction'])
  router.get('/approvals/:id', [TimesheetsController, 'approvalDetail'])
  router.post('/approvals/:id/action', [TimesheetsController, 'approvalAction'])
  router.get('/:id', [TimesheetsController, 'show'])
  router.put('/:id', [TimesheetsController, 'update'])
  router.post('/:id/submit', [TimesheetsController, 'submit'])
}).prefix('api/timesheets').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Timesheets' }))

router.group(() => {
  router.get('/dashboard', [VisitManagementController, 'dashboard'])
  router.get('/references', [VisitManagementController, 'references'])
  router.get('/reports', [VisitManagementController, 'reports'])
  router.get('/reports/export', [VisitManagementController, 'exportReports'])
  router.get('/clients', [VisitManagementController, 'listClients'])
  router.post('/clients', [VisitManagementController, 'createClient'])
  router.put('/clients/:id', [VisitManagementController, 'updateClient'])
  router.get('/visitors', [VisitManagementController, 'listVisitors'])
  router.post('/visitors', [VisitManagementController, 'createVisitor'])
  router.put('/visitors/:id', [VisitManagementController, 'updateVisitor'])
  router.get('/', [VisitManagementController, 'index'])
  router.post('/', [VisitManagementController, 'store'])
  router.get('/:id', [VisitManagementController, 'show'])
  router.put('/:id', [VisitManagementController, 'update'])
  router.post('/:id/review', [VisitManagementController, 'review'])
  router.post('/:id/check-in', [VisitManagementController, 'checkIn'])
  router.post('/:id/check-out', [VisitManagementController, 'checkOut'])
  router.post('/:id/notes', [VisitManagementController, 'addNote'])
  router.post('/:id/follow-ups', [VisitManagementController, 'addFollowUp'])
  router.put('/follow-ups/:followUpId', [VisitManagementController, 'updateFollowUp'])
}).prefix('api/visits').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Visits' }))

router.group(() => {
  router.get('/', [NotificationsController, 'index'])
  router.patch('/:id/read', [NotificationsController, 'markAsRead'])
  router.post('/read-all', [NotificationsController, 'markAllAsRead'])
  router.delete('/:id', [NotificationsController, 'destroy'])
}).prefix('api/notifications').use(middleware.auth()).use(middleware.tenant())

router.group(() => {
  router.get('dashboard', [EmployeeSelfServiceController, 'dashboard'])
  router.get('requests', [EmployeeSelfServiceController, 'listRequests'])
  router.post('requests', [EmployeeSelfServiceController, 'createRequest'])
  router.post('requests/:id/cancel', [EmployeeSelfServiceController, 'cancelRequest'])
  router.get('profile-audit', [EmployeeSelfServiceController, 'profileAudit'])
  router.get('login-activity', [EmployeeSelfServiceController, 'loginActivity'])
  router.get('kiosk-qr', [EmployeeSelfServiceController, 'kioskQrToken'])
  router.post('change-password', [EmployeeSelfServiceController, 'changePassword'])
}).prefix('api/ess').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'ess' }))

router.group(() => {
  router.get('/', [EmployeeSelfServiceController, 'approvalQueue'])
  router.post('/bulk-action', [EmployeeSelfServiceController, 'bulkApprovalAction'])
  router.get('/:id', [EmployeeSelfServiceController, 'approvalDetail'])
  router.post('/:id/action', [EmployeeSelfServiceController, 'approvalAction'])
}).prefix('api/approval-center').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'ess' }))

// Audit Logs
const AuditLogsController = () => import('#controllers/Http/AuditLogsController')
router.group(() => {
  router.get('/', [AuditLogsController, 'index'])
  router.get('/statistics', [AuditLogsController, 'statistics'])
  router.get('/modules', [AuditLogsController, 'getModules'])
  router.get('/actions', [AuditLogsController, 'getActions'])
  router.get('/export', [AuditLogsController, 'export'])
  router.get('/:id', [AuditLogsController, 'show'])
}).prefix('api/audit-logs').use(middleware.auth()).use(middleware.tenant()).use(middleware.permission({ anyOf: ['audit_read', 'settings_read', 'rbac_manage'] }))

// Documents
router.group(() => {
  router.get('/', [DocumentsController, 'index'])
  router.post('/', [DocumentsController, 'store'])
  router.get('/:id/download', [DocumentsController, 'download'])
  router.delete('/:id', [DocumentsController, 'destroy'])
}).prefix('api/documents').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'ESS' })).use(middleware.permission({ anyOf: ['documents_read', 'employee_read'] }))

// Roles & Permissions
router.group(() => {
  router.get('/', [RolesController, 'index'])
  router.post('/', [RolesController, 'store'])
  router.get('/permissions', [RolesController, 'getPermissions'])
  router.get('/:id', [RolesController, 'show'])
  router.put('/:id', [RolesController, 'update'])
  router.delete('/:id', [RolesController, 'destroy'])
}).prefix('api/roles').use(middleware.auth()).use(middleware.tenant()).use(middleware.permission({ permission: 'rbac_manage' }))

// Employee Experience
router.group(() => {
  router.get('/', [EmployeeExperiencesController, 'index'])
  router.post('/', [EmployeeExperiencesController, 'store'])
  router.put('/:id', [EmployeeExperiencesController, 'update'])
  router.delete('/:id', [EmployeeExperiencesController, 'destroy'])
}).prefix('api/experiences').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'ESS' }))

// Employee Education
router.group(() => {
  router.get('/', [EmployeeEducationsController, 'index'])
  router.post('/', [EmployeeEducationsController, 'store'])
  router.put('/:id', [EmployeeEducationsController, 'update'])
  router.delete('/:id', [EmployeeEducationsController, 'destroy'])
}).prefix('api/education').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'ESS' }))

/**
 * Face Recognition Routes
 */
const FaceRecognitionController = () => import('#controllers/Http/FaceRecognitionController')

router.group(() => {
  router.post('/register', [FaceRecognitionController, 'register']).as('face.register')
  router.post('/verify', [FaceRecognitionController, 'verify']).as('face.verify')
  router.get('/status/:id', [FaceRecognitionController, 'status']).as('face.status')
  router.get('/employees', [FaceRecognitionController, 'employees']).as('face.employees')
  router.delete('/employee/:id', [FaceRecognitionController, 'delete']).as('face.delete_employee')
  router.delete('/:id', [FaceRecognitionController, 'delete']).as('face.delete')
}).prefix('api/face').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'facerecognition' }))

/**
 * Employee Invitations Routes
 */
// Public invitation routes
router.get('api/invitations/:token', [EmployeeInvitationsController, 'getByToken'])
router.get('api/invitations/:token/validate', [EmployeeInvitationsController, 'validate'])
router.post('api/invitations/:token/respond', [EmployeeInvitationsController, 'respond'])

/**
 * Leave Balances Routes
 */
router.group(() => {
  router.get('/balances', [LeavesController, 'getBalances'])
  router.get('/balances/all', [LeavesController, 'getAllBalances'])
  router.post('/balances/adjust', [LeavesController, 'adjustBalance'])
}).prefix('api/leaves').use(middleware.auth()).use(middleware.tenant())

/**
 * Reports Routes
 */
const ReportsController = () => import('#controllers/Http/ReportsController')
router.group(() => {
  router.get('/daily', [ReportsController, 'getDailyReport'])
  router.get('/monthly', [ReportsController, 'getMonthlyReport'])
  router.get('/attendance', [ReportsController, 'getAttendanceReport'])
  router.get('/attendance-dashboard', [ReportsController, 'getAttendanceDashboard'])
  router.get('/late', [ReportsController, 'getLateArrivals'])
  router.get('/absent', [ReportsController, 'getAbsentReport'])
  router.get('/summary', [ReportsController, 'getSummary'])
  router.get('/weekly', [ReportsController, 'getWeeklyAttendance'])
  router.get('/by-department', [ReportsController, 'getDepartmentWiseAttendance'])
  router.get('/export/excel', [ReportsController, 'exportExcel'])
  router.get('/export/pdf', [ReportsController, 'exportPdf'])
}).prefix('api/reports').use(middleware.auth()).use(middleware.tenant()).use(middleware.subscription({ module: 'Reports' })).use(middleware.permission({ permission: 'reports_read' }))

/**
 * AI Assistant Routes
 */
const AiAssistantController = () => import('#controllers/Http/AiAssistantController')
router.group(() => {
  router.post('query', [AiAssistantController, 'chatQuery'])
  router.post('employee-summary', [AiAssistantController, 'generateEmployeeSummary']).use(middleware.permission({ anyOf: ['ai_query', 'employee_read'] }))
  router.post('parse-resume', [AiAssistantController, 'parseResume']).use(middleware.permission({ anyOf: ['ai_query', 'employee_read'] }))
  router.post('attendance-anomalies', [AiAssistantController, 'detectAttendanceAnomalies']).use(middleware.permission({ anyOf: ['ai_query', 'employee_read'] }))
  router.post('leave-recommendation', [AiAssistantController, 'recommendLeaveApproval']).use(middleware.permission({ anyOf: ['ai_query', 'employee_read'] }))
  router.post('expense-audit', [AiAssistantController, 'auditExpenseClaim']).use(middleware.permission({ anyOf: ['ai_query', 'employee_read'] }))
}).prefix('api/ai').use(middleware.auth()).use(middleware.tenant())

