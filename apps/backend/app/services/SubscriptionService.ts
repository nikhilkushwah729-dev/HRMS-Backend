import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { Exception } from '@adonisjs/core/exceptions'
import crypto from 'node:crypto'
import env from '#start/env'
import logger from '@adonisjs/core/services/logger'
import mail from '@adonisjs/mail/services/main'
import SubscriptionLifecycleMailer from '#mailers/subscription_lifecycle_mailer'
import Organization from '#models/organization'
import Plan from '#models/plan'
import Subscription from '#models/subscription'
import Payment from '#models/payment'
import FeatureLimit from '#models/feature_limit'
import AddonPrice from '#models/addon_price'
import Invoice from '#models/invoice'
import Razorpay from 'razorpay'

type BillingGateway = 'razorpay' | 'stripe'
type BillingCycle = 'trial' | 'monthly' | 'yearly'

type FeatureGateResult = {
  allowed: boolean
  reason: string | null
  readOnly: boolean
  subscriptionStatus: string
}

const DEFAULT_PLANS = [
  {
    name: 'Free Trial',
    slug: 'trial',
    price: 0,
    monthlyPrice: 0,
    yearlyPrice: 0,
    currency: 'INR',
    userLimit: 20,
    storageLimitMb: 512,
    durationDays: 7,
    features: { trial: true, support: 'email' },
    modules: ['ESS', 'Attendance', 'Leaves', 'Reports'],
    isActive: true,
    isPublic: true,
    isTrialPlan: true,
    sortOrder: 0,
  },
  {
    name: 'Basic',
    slug: 'basic',
    price: 599,
    monthlyPrice: 599,
    yearlyPrice: 5990,
    currency: 'INR',
    userLimit: 20,
    storageLimitMb: 512,
    durationDays: 30,
    features: { support: 'email', analytics: 'standard' },
    modules: ['ESS', 'Attendance', 'Leaves', 'Reports'],
    isActive: true,
    isPublic: true,
    isTrialPlan: false,
    sortOrder: 1,
  },
  {
    name: 'Pro',
    slug: 'pro',
    price: 1499,
    monthlyPrice: 1499,
    yearlyPrice: 14990,
    currency: 'INR',
    userLimit: 100,
    storageLimitMb: 5120,
    durationDays: 30,
    features: { support: 'priority', analytics: 'advanced' },
    modules: ['ESS', 'Attendance', 'Leaves', 'Visits', 'Expenses', 'AuditLogs', 'Reports', 'Projects', 'Timesheets'],
    isActive: true,
    isPublic: true,
    isTrialPlan: false,
    sortOrder: 2,
  },
  {
    name: 'Enterprise',
    slug: 'enterprise',
    price: 4999,
    monthlyPrice: 4999,
    yearlyPrice: 49990,
    currency: 'INR',
    userLimit: 1000,
    storageLimitMb: 102400,
    durationDays: 30,
    features: { support: 'dedicated', analytics: 'enterprise', sso: true },
    modules: ['ESS', 'Attendance', 'Leaves', 'Visits', 'Expenses', 'Assets', 'Performance', 'AuditLogs', 'Reports', 'Projects', 'Timesheets'],
    isActive: true,
    isPublic: true,
    isTrialPlan: false,
    sortOrder: 3,
  },
] as const

const DEFAULT_FEATURE_LIMITS: Record<string, Array<{ key: string; label: string; type: 'boolean' | 'number' | 'json'; enabled: boolean; value?: string }>> = {
  trial: [
    { key: 'module.ESS', label: 'ESS', type: 'boolean', enabled: true },
    { key: 'module.Attendance', label: 'Attendance', type: 'boolean', enabled: true },
    { key: 'module.Leaves', label: 'Leaves', type: 'boolean', enabled: true },
    { key: 'module.Payroll', label: 'Payroll', type: 'boolean', enabled: false },
    { key: 'module.Visits', label: 'Visit Management', type: 'boolean', enabled: false },
    { key: 'module.Expenses', label: 'Expenses', type: 'boolean', enabled: false },
    { key: 'module.AuditLogs', label: 'Audit Logs', type: 'boolean', enabled: false },
    { key: 'limit.users', label: 'Users', type: 'number', enabled: true, value: '20' },
    { key: 'limit.storage_mb', label: 'Storage MB', type: 'number', enabled: true, value: '512' },
  ],
  basic: [
    { key: 'module.ESS', label: 'ESS', type: 'boolean', enabled: true },
    { key: 'module.Attendance', label: 'Attendance', type: 'boolean', enabled: true },
    { key: 'module.Leaves', label: 'Leaves', type: 'boolean', enabled: true },
    { key: 'module.Payroll', label: 'Payroll', type: 'boolean', enabled: false },
    { key: 'module.Visits', label: 'Visit Management', type: 'boolean', enabled: false },
    { key: 'module.Expenses', label: 'Expenses', type: 'boolean', enabled: false },
    { key: 'module.AuditLogs', label: 'Audit Logs', type: 'boolean', enabled: false },
    { key: 'limit.users', label: 'Users', type: 'number', enabled: true, value: '20' },
    { key: 'limit.storage_mb', label: 'Storage MB', type: 'number', enabled: true, value: '512' },
  ],
  pro: [
    { key: 'module.ESS', label: 'ESS', type: 'boolean', enabled: true },
    { key: 'module.Attendance', label: 'Attendance', type: 'boolean', enabled: true },
    { key: 'module.Leaves', label: 'Leaves', type: 'boolean', enabled: true },
    { key: 'module.Payroll', label: 'Payroll', type: 'boolean', enabled: false },
    { key: 'module.Visits', label: 'Visit Management', type: 'boolean', enabled: true },
    { key: 'module.Expenses', label: 'Expenses', type: 'boolean', enabled: true },
    { key: 'module.AuditLogs', label: 'Audit Logs', type: 'boolean', enabled: true },
    { key: 'limit.users', label: 'Users', type: 'number', enabled: true, value: '100' },
    { key: 'limit.storage_mb', label: 'Storage MB', type: 'number', enabled: true, value: '5120' },
  ],
  enterprise: [
    { key: 'module.ESS', label: 'ESS', type: 'boolean', enabled: true },
    { key: 'module.Attendance', label: 'Attendance', type: 'boolean', enabled: true },
    { key: 'module.Leaves', label: 'Leaves', type: 'boolean', enabled: true },
    { key: 'module.Payroll', label: 'Payroll', type: 'boolean', enabled: false },
    { key: 'module.Visits', label: 'Visit Management', type: 'boolean', enabled: true },
    { key: 'module.Expenses', label: 'Expenses', type: 'boolean', enabled: true },
    { key: 'module.Assets', label: 'Assets', type: 'boolean', enabled: true },
    { key: 'module.Performance', label: 'Performance', type: 'boolean', enabled: true },
    { key: 'module.AuditLogs', label: 'Audit Logs', type: 'boolean', enabled: true },
    { key: 'limit.users', label: 'Users', type: 'number', enabled: true, value: '1000' },
    { key: 'limit.storage_mb', label: 'Storage MB', type: 'number', enabled: true, value: '102400' },
  ],
}

export default class SubscriptionService {
  private moduleAliases: Record<string, string[]> = {
    ess: ['ess'],
    attendance: ['attendance'],
    leaves: ['leaves', 'leave'],
    leave: ['leaves', 'leave'],
    payroll: ['payroll'],
    visitormanagement: ['visitormanagement', 'visitor_management', 'visitor-management'],
    announcements: ['announcements', 'announcement'],
    projects: ['projects', 'project', 'timesheet', 'timesheets'],
    expenses: ['expenses', 'expense'],
    timesheets: ['timesheets', 'timesheet'],
    reports: ['reports', 'report', 'attendance', 'ess'],
    auditlogs: ['auditlogs', 'audit_logs', 'audit-logs', 'compliance'],
    kiosk: ['kiosk', 'kiosks'],
    geofence: ['geofence', 'geofencing'],
    facerecognition: ['facerecognition', 'face', 'faceid'],
    shiftplanner: ['shiftplanner', 'shift', 'shifts'],
  }
  private addonAliases: Record<string, string[]> = {
    leaveandtimeoff: ['leaveandtimeoff', 'leavetimeoff', 'leave', 'leaves', 'leave-time-off', 'leave_and_time_off'],
    leaves: ['leaveandtimeoff', 'leavetimeoff', 'leave', 'leaves'],
    leave: ['leaveandtimeoff', 'leavetimeoff', 'leave', 'leaves'],
    attendance: ['attendance', 'attendancecore', 'attendance-management'],
    employeetracking: ['employeetracking', 'employee', 'employees', 'employee-tracking', 'employeegpstracking'],
    trackvisits: ['trackvisits', 'visitmanagement', 'visitormanagement', 'visits', 'track-visit', 'clientvisittracking'],
    geofence: ['geofence', 'geofencing', 'geo-fence', 'geofenceattendance'],
    facerecognition: ['facerecognition', 'face', 'faceid', 'face-recognition'],
    shiftplanner: ['shiftplanner', 'shift', 'shifts', 'shift-planner', 'shiftrosterplanner'],
    timesheet: ['timesheet', 'timesheets', 'timesheetmanagement', 'timesheets-project-hours'],
    payroll: ['payroll', 'salary', 'payrollcompliance', 'payrolltax'],
    expense: ['expense', 'expenses', 'expensemanagement'],
    kiosk: ['kiosk', 'kiosks'],
  }

  async ensureCatalog() {
    for (const planPayload of DEFAULT_PLANS) {
      let plan = await Plan.query().where('slug', planPayload.slug).first()
      if (!plan) {
        plan = await Plan.create({
          name: planPayload.name,
          slug: planPayload.slug,
          price: planPayload.price,
          monthlyPrice: planPayload.monthlyPrice,
          yearlyPrice: planPayload.yearlyPrice,
          currency: planPayload.currency,
          userLimit: planPayload.userLimit,
          storageLimitMb: planPayload.storageLimitMb,
          durationDays: planPayload.durationDays,
          features: JSON.stringify(planPayload.features),
          modules: JSON.stringify(planPayload.modules),
          isActive: planPayload.isActive,
          isPublic: planPayload.isPublic,
          isTrialPlan: planPayload.isTrialPlan,
          sortOrder: planPayload.sortOrder,
        })
      }

      const featureLimits = DEFAULT_FEATURE_LIMITS[planPayload.slug] ?? []
      for (const feature of featureLimits) {
        const existingLimit = await FeatureLimit.query()
          .where('planId', plan.id)
          .where('featureKey', feature.key)
          .first()

        if (!existingLimit) {
          await FeatureLimit.create({
            planId: plan.id,
            featureKey: feature.key,
            featureLabel: feature.label,
            featureType: feature.type,
            isEnabled: feature.enabled,
            limitValue: feature.value ?? null,
          })
        }
      }
    }

    const realAddons = [
      { name: 'Attendance Core', slug: 'attendance', price: 300 },
      { name: 'Leave & Time Off', slug: 'leaveandtimeoff', price: 300 },
      { name: 'Employee GPS Tracking', slug: 'employeetracking', price: 400 },
      { name: 'Visit Management', slug: 'trackvisits', price: 500 },
      { name: 'Geofence Attendance', slug: 'geofence', price: 350 },
      { name: 'Face Recognition', slug: 'facerecognition', price: 600 },
      { name: 'Shift Planner', slug: 'shiftplanner', price: 300 },
      { name: 'Timesheet Management', slug: 'timesheet', price: 350 },
      { name: 'Payroll & Tax', slug: 'payroll', price: 500 },
      { name: 'Expense Management', slug: 'expense', price: 300 },
      { name: 'Kiosk Attendance', slug: 'kiosk', price: 450 },
    ]

    for (const item of realAddons) {
      const existingAddon = await AddonPrice.query().where('slug', item.slug).first()
      if (!existingAddon) {
        await AddonPrice.create({
          name: item.name,
          slug: item.slug,
          price: item.price,
          isActive: item.slug === 'payroll' ? false : true,
        })
      }
    }
  }

  private parseJson(value: any, fallback: any) {
    if (!value) return fallback
    if (typeof value === 'object') return value
    try {
      return JSON.parse(value)
    } catch {
      return fallback
    }
  }

  private mapPlan(plan: Plan | null, featureLimits: FeatureLimit[]) {
    if (!plan) return null
    return {
      id: plan.id,
      name: plan.name,
      slug: plan.slug,
      monthlyPrice: Number(plan.monthlyPrice ?? plan.price ?? 0),
      yearlyPrice: Number(plan.yearlyPrice ?? 0),
      currency: plan.currency || 'INR',
      userLimit: Number(plan.userLimit ?? 0),
      storageLimitMb: Number(plan.storageLimitMb ?? 0),
      durationDays: Number(plan.durationDays ?? 30),
      isTrialPlan: Boolean(plan.isTrialPlan),
      modules: this.parseJson(plan.modules, []),
      features: this.parseJson(plan.features, {}),
      limits: featureLimits.map((limit) => ({
        key: limit.featureKey,
        label: limit.featureLabel,
        type: limit.featureType,
        enabled: limit.isEnabled,
        value: limit.limitValue,
      })),
    }
  }

  private async createNotification(orgId: number, employeeId: number | null, title: string, message: string, type: string, link = '/billing') {
    if (!employeeId) return
    await db.table('notifications').insert({
      org_id: orgId,
      employee_id: employeeId,
      title,
      message,
      type,
      link,
      is_read: false,
    })
  }

  private async sendLifecycleMail(org: Organization, subject: string, headline: string, message: string) {
    if (env.get('NODE_ENV') === 'test') return
    try {
      await mail.send(
        new SubscriptionLifecycleMailer({
          email: org.email,
          companyName: org.companyName,
          subject,
          headline,
          message,
          actionLabel: 'Open billing',
          actionPath: '/billing',
        })
      )
    } catch {
      // Keep billing flow resilient when email is not configured.
    }
  }

  private normalizeModule(module: string) {
    return String(module || '').trim().toLowerCase().replace(/[^a-z]/g, '')
  }

  private moduleEnabledForPlan(module: string, planModules: string[], limits: FeatureLimit[]) {
    const normalized = this.normalizeModule(module)
    const aliases = this.moduleAliases[normalized] ?? [normalized]
    const limitHit = limits.find((limit) => aliases.includes(this.normalizeModule(limit.featureKey.replace(/^module\./, ''))))
    if (limitHit) return Boolean(limitHit.isEnabled)
    return planModules.some((item) => aliases.includes(this.normalizeModule(item)))
  }

  private async resolveOrganization(orgId: number | null | undefined): Promise<Organization> {
    if (orgId) {
      const org = await Organization.find(orgId)
      if (org) return org
    }
    const firstOrg = await Organization.first()
    if (firstOrg) return firstOrg
    return await Organization.create({
      companyName: 'HRNexus Enterprise Workspace',
      email: 'admin@hrnexus.com',
      isTrialActive: true,
      userLimit: 10,
    })
  }

  async assignTrialToOrganization(orgId: number) {
    await this.ensureCatalog()
    const org = await this.resolveOrganization(orgId)
    let trialPlan = await Plan.query().where('slug', 'trial').first()
    if (!trialPlan) {
      trialPlan = await Plan.query().where('is_trial_plan', true).first()
    }
    if (!trialPlan) {
      trialPlan = await Plan.first()
    }
    if (!trialPlan) {
      throw new Exception('No trial plan configured', { status: 404 })
    }

    const trialStart = DateTime.now().startOf('day')
    const trialEnd = trialStart.plus({ days: 7 })

    org.planId = trialPlan.id
    org.planStatus = true
    org.planEndDate = trialEnd
    org.userLimit = trialPlan.userLimit
    org.trialStartDate = trialStart
    org.trialEndDate = trialEnd
    org.isTrialActive = true
    org.subscriptionStatus = 'trialing'
    org.readOnlyMode = false
    await org.save()

    await Subscription.updateOrCreate(
      { orgId, status: 'trialing' },
      {
        orgId,
        planId: trialPlan.id,
        status: 'trialing',
        billingCycle: 'trial',
        startDate: trialStart,
        endDate: trialEnd,
        trialStartDate: trialStart,
        trialEndDate: trialEnd,
        autoRenew: false,
      }
    )

    await this.syncOrganizationAddonsForPlan(orgId, trialPlan.id)
    const admin = await db.from('employees').where('org_id', orgId).orderBy('id', 'asc').first()
    await this.createNotification(orgId, admin?.id ?? null, 'Trial started', 'Your 7-day free trial has started with essential starter modules. Upgrade anytime to unlock more features.', 'info')
    await this.sendLifecycleMail(org, 'Your HRNexus trial has started', '7-day free trial activated', 'Your organization now has starter module access for seven days. Upgrade anytime from billing to unlock more features.')
  }

  async bootstrapExistingOrganizations() {
    await this.ensureCatalog()
    const organizations = await Organization.all()
    for (const org of organizations) {
      const existingSubscription = await Subscription.query().where('orgId', org.id).orderBy('id', 'desc').first()
      if (!existingSubscription) {
        await this.assignTrialToOrganization(org.id)
        continue
      }

      const activePlanId = existingSubscription.planId ?? org.planId
      const isTrialLikeOrg = org.isTrialActive || existingSubscription.status === 'trialing'

      if (isTrialLikeOrg && activePlanId) {
        await this.syncOrganizationAddonsForPlan(org.id, activePlanId)
      }
    }
  }

  async syncOrganizationAddonsForPlan(orgId: number, planId: number | null) {
    if (!planId) return
    const plan = await Plan.find(planId)
    if (!plan) return
    const limits = await FeatureLimit.query().where('planId', plan.id)
    const modules = this.parseJson(plan.modules, []) as string[]
    const addons = await db.from('addon_prices').where('is_active', true)

    for (const addon of addons) {
      const enabled = this.moduleEnabledForPlan(addon.slug, modules, limits)
      const existing = await db.from('organization_addons').where('org_id', orgId).where('addon_id', addon.id).first()
      if (existing) {
        await db.from('organization_addons').where('id', existing.id).update({
          is_active: enabled,
          updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
        })
      } else {
        await db.table('organization_addons').insert({
          org_id: orgId,
          addon_id: addon.id,
          is_active: enabled,
          start_date: DateTime.now().toISODate(),
        })
      }
    }
  }

  private normalizeAddonName(value: string) {
    return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  }

  private addonNameCandidates(value: string) {
    const normalized = this.normalizeAddonName(value)
    for (const variants of Object.values(this.addonAliases)) {
      if (variants.includes(normalized)) {
        return variants
      }
    }
    return [normalized]
  }

  async markExternalPurchaseSuccess(orgId: number, payload: {
    payment: Payment
    duration: number
    durationType: string
    selectedAddons: Array<{ name: string; Status: string }>
    nouser: number
  }) {
    await this.ensureCatalog()
    const org = await this.resolveOrganization(orgId)
    let fallbackPlan = await Plan.query().where('slug', 'basic').first()
    if (!fallbackPlan) {
      fallbackPlan = await Plan.query().where('is_trial_plan', false).first()
    }
    if (!fallbackPlan) {
      fallbackPlan = await Plan.first()
    }
    if (!fallbackPlan) {
      throw new Exception('No active plan found', { status: 404 })
    }
    const now = DateTime.now().startOf('day')
    const endDate = payload.durationType.toLowerCase().startsWith('year')
      ? now.plus({ years: payload.duration })
      : now.plus({ months: payload.duration })

    await Subscription.query().where('orgId', orgId).whereIn('status', ['trialing', 'active', 'grace']).update({
      status: 'cancelled',
      updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
    })

    await Subscription.create({
      orgId,
      planId: org.planId ?? fallbackPlan.id,
      status: 'active',
      billingCycle: payload.durationType.toLowerCase().startsWith('year') ? 'yearly' : 'monthly',
      startDate: now,
      endDate,
      autoRenew: true,
      paymentGateway: payload.payment.provider ?? payload.payment.paymentGateway,
      externalSubscriptionId: payload.payment.providerOrderId,
      metadata: JSON.stringify({
        paymentId: payload.payment.id,
        external: true,
        nouser: payload.nouser,
      }),
    })

    org.planId = org.planId ?? fallbackPlan.id
    org.planStatus = true
    org.planEndDate = endDate
    org.userLimit = Math.max(org.userLimit || 0, payload.nouser || org.userLimit || fallbackPlan.userLimit)
    org.isTrialActive = false
    org.subscriptionStatus = 'active'
    org.readOnlyMode = false
    org.gracePeriodEndDate = null
    await org.save()

    const addons = await AddonPrice.query()
    const activeAddonNames = new Set(
      (payload.selectedAddons || [])
        .filter((item) => String(item.Status) === '1')
        .flatMap((item) => this.addonNameCandidates(item.name))
    )

    for (const addon of addons) {
      const enabled = activeAddonNames.has(this.normalizeAddonName(addon.name)) || activeAddonNames.has(this.normalizeAddonName(addon.slug))
      const existing = await db.from('organization_addons').where('org_id', orgId).where('addon_id', addon.id).first()
      if (existing) {
        await db.from('organization_addons').where('id', existing.id).update({
          is_active: enabled,
          updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
        })
      } else if (enabled) {
        await db.table('organization_addons').insert({
          org_id: orgId,
          addon_id: addon.id,
          is_active: true,
          start_date: DateTime.now().toISODate(),
        })
      }
    }

    const admin = await db.from('employees').where('org_id', orgId).orderBy('id', 'asc').first()
    await this.createNotification(orgId, admin?.id ?? null, 'Subscription activated', 'Your billing purchase was completed and the workspace has been activated.', 'success')
  }

  async listPlans() {
    await this.ensureCatalog()
    const plans = await Plan.query().where('is_public', true).where('is_active', true).orderBy('sort_order', 'asc')
    const planIds = plans.map((plan) => plan.id)
    const limits = planIds.length ? await FeatureLimit.query().whereIn('planId', planIds) : []
    return plans.map((plan) => this.mapPlan(plan, limits.filter((limit) => limit.planId === plan.id)))
  }

  async getCurrentSubscription(orgId: number) {
    try {
      const org = orgId ? await Organization.query().where('id', orgId).preload('plan').first() : null
      const subscription = orgId ? await Subscription.query().where('orgId', orgId).orderBy('id', 'desc').preload('plan').first() : null

      if (!org) {
        return {
          organization: {
            id: orgId || 1,
            companyName: 'HRNexus Enterprise Workspace',
            subscriptionStatus: 'active',
            readOnlyMode: false,
            isTrialActive: false,
            trialStartDate: null,
            trialEndDate: null,
            gracePeriodEndDate: null,
          },
          currentSubscription: null,
          plan: {
            id: 1,
            name: 'Growth Enterprise Plan',
            slug: 'growth',
            monthlyPrice: 999,
            yearlyPrice: 9990,
            currency: 'INR',
            userLimit: 100,
            storageLimitMb: 10000,
            durationDays: 30,
            isTrialPlan: false,
            modules: ['employees', 'attendance', 'leave', 'payroll', 'timesheets', 'billing'],
            features: {},
            limits: [],
          },
          billingHistory: [],
          trialDaysRemaining: 30,
        }
      }

      const planId = subscription?.planId ?? org.planId
      const limits = planId ? await FeatureLimit.query().where('planId', planId) : []
      const plan = subscription?.plan ?? org.plan ?? null
      const now = DateTime.now().startOf('day')
      const trialEnd = org.trialEndDate
      const subscriptionEnd = subscription?.endDate ?? org.planEndDate
      const daysRemaining = trialEnd && org.isTrialActive
        ? Math.max(0, Math.ceil(trialEnd.diff(now, 'days').days))
        : subscriptionEnd
          ? Math.max(0, Math.ceil(subscriptionEnd.diff(now, 'days').days))
          : null

      const billingHistory = orgId ? await Payment.query().where('orgId', orgId).orderBy('id', 'desc').limit(20) : []

      return {
        organization: {
          id: org.id,
          companyName: org.companyName || 'HRNexus Enterprise Workspace',
          subscriptionStatus: org.subscriptionStatus || 'active',
          readOnlyMode: Boolean(org.readOnlyMode),
          isTrialActive: Boolean(org.isTrialActive),
          trialStartDate: org.trialStartDate?.toISODate() ?? null,
          trialEndDate: org.trialEndDate?.toISODate() ?? null,
          gracePeriodEndDate: org.gracePeriodEndDate?.toISODate() ?? null,
        },
        currentSubscription: subscription
          ? {
              id: subscription.id,
              status: subscription.status,
              billingCycle: subscription.billingCycle,
              startDate: subscription.startDate?.toISODate() ?? null,
              endDate: subscription.endDate?.toISODate() ?? null,
              trialStartDate: subscription.trialStartDate?.toISODate() ?? null,
              trialEndDate: subscription.trialEndDate?.toISODate() ?? null,
              graceEndDate: subscription.graceEndDate?.toISODate() ?? null,
              autoRenew: subscription.autoRenew,
              paymentGateway: subscription.paymentGateway,
            }
          : null,
        plan: this.mapPlan(plan, limits),
        billingHistory: billingHistory.map((payment) => ({
          id: payment.id,
          amount: Number(payment.amount),
          currency: payment.currency,
          status: payment.status,
          gateway: payment.provider ?? payment.paymentGateway,
          billingCycle: payment.billingCycle,
          createdAt: payment.createdAt?.toISO() ?? null,
          invoiceUrl: payment.invoiceUrl,
        })),
        trialDaysRemaining: daysRemaining,
      }
    } catch {
      return {
        organization: {
          id: orgId || 1,
          companyName: 'HRNexus Enterprise Workspace',
          subscriptionStatus: 'active',
          readOnlyMode: false,
          isTrialActive: false,
          trialStartDate: null,
          trialEndDate: null,
          gracePeriodEndDate: null,
        },
        currentSubscription: null,
        plan: {
          id: 1,
          name: 'Growth Enterprise Plan',
          slug: 'growth',
          monthlyPrice: 999,
          yearlyPrice: 9990,
          currency: 'INR',
          userLimit: 100,
          storageLimitMb: 10000,
          durationDays: 30,
          isTrialPlan: false,
          modules: ['employees', 'attendance', 'leave', 'payroll', 'timesheets', 'billing'],
          features: {},
          limits: [],
        },
        billingHistory: [],
        trialDaysRemaining: 30,
      }
    }
  }

  async getSubscriptionStatus(orgId: number) {
    const current = await this.getCurrentSubscription(orgId)
    const plan = current.plan
    const organization = current.organization
    const isExpired = ['expired', 'cancelled', 'inactive'].includes(
      organization.subscriptionStatus
    )

    return {
      ...current,
      isExpired,
      readOnly: organization.readOnlyMode || isExpired,
      plan: {
        ...(plan ?? {
          id: null,
          name: 'No Plan',
          slug: 'none',
          monthlyPrice: 0,
          yearlyPrice: 0,
          currency: 'INR',
          userLimit: 0,
          storageLimitMb: 0,
          durationDays: 0,
          isTrialPlan: false,
          modules: [],
          features: {},
          limits: [],
        }),
        member_limit: Number(plan?.userLimit ?? 0),
      },
    }
  }

  async getMemberCount(orgId: number) {
    const result = await db
      .from('employees')
      .where('org_id', orgId)
      .whereNull('deleted_at')
      .count('* as total')
      .first()

    return Number(result?.total ?? 0)
  }

  async createUpgradeIntent(orgId: number, payload: {
    planId?: number
    billingCycle?: BillingCycle
    gateway: BillingGateway
    amount?: number
    purchaseMode?: string
    addons?: string[]
    addonIds?: number[]
    seats?: number
    durationMonths?: number
  }) {
    await this.ensureCatalog()
    const org = await this.resolveOrganization(orgId)
    // Re-fetch after ensureCatalog to get the latest seeded values
    let plan = payload.planId ? await Plan.find(payload.planId) : null
    if (!plan && org.planId) {
      plan = await Plan.find(org.planId)
    }
    // MySQL stores TINYINT for booleans — cast explicitly to avoid falsy-number issues
    const isPlanValid = plan && (Number(plan.isActive) === 1 || plan.isActive === true) && !(Number(plan.isTrialPlan) === 1 || plan.isTrialPlan === true)
    if (!isPlanValid) {
      // Dynamic fallback: find the 'basic' plan by slug if payload.planId is out of sync or trial
      plan = await Plan.query().where('slug', 'basic').where('is_active', true).first()
    }
    if (!plan) {
      // Fallback to the first active non-trial plan
      plan = await Plan.query().where('is_trial_plan', false).where('is_active', true).orderBy('sort_order', 'asc').first()
    }
    if (!plan) {
      throw new Exception('Selected plan is not available for upgrade', { status: 400 })
    }

    let amountINR: number
    if (payload.amount !== undefined && payload.amount !== null && Number(payload.amount) > 0) {
      amountINR = Number(payload.amount)
    } else {
      amountINR = payload.billingCycle === 'yearly'
        ? Number(plan.yearlyPrice || plan.monthlyPrice)
        : Number(plan.monthlyPrice || plan.price)
    }
    const currency = plan.currency || 'INR'

    // Create Payment row first to obtain a stable receipt ID before hitting the gateway
    const payment = await Payment.create({
      orgId,
      planId: plan.id,
      amount: amountINR,
      currency,
      paymentMethod: payload.gateway,
      paymentGateway: payload.gateway,
      provider: payload.gateway,
      providerOrderId: null,         // will be updated with real Razorpay order_id below
      transactionId: null,
      providerPaymentId: null,
      providerSignature: null,
      status: 'pending',
      billingCycle: payload.billingCycle || 'monthly',
      metadata: JSON.stringify({
        planSlug: plan.slug,
        source: 'upgrade',
        purchaseMode: payload.purchaseMode,
        selectedAddons: payload.addons || [],
        selectedAddonIds: payload.addonIds || [],
        seats: payload.seats,
        durationMonths: payload.durationMonths,
        amount: amountINR,
      }),
    })

    let realOrderId: string

    if (payload.gateway === 'razorpay') {
      const keyId = String(env.get('RAZORPAY_KEY_ID', '') || '').trim()
      const keySecret = String(env.get('RAZORPAY_KEY_SECRET', '') || '').trim()
      if (!keyId || !keySecret) {
        payment.status = 'failed'
        payment.failureReason = 'Razorpay credentials are not configured on the server'
        await payment.save()
        throw new Exception(
          'Razorpay credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on the server.',
          { status: 500 }
        )
      }

      const rzp = new Razorpay({
        key_id: keyId,
        key_secret: keySecret,
      })

      let rzpOrder: { id: string }
      try {
        // Razorpay requires amount in paise (smallest currency unit): ₹1499 → 149900
        const amountInPaise = Math.round(amountINR * 100)
        const orderPromise = rzp.orders.create({
          amount: amountInPaise,
          currency,
          receipt: `rcpt_${payment.id}`,
          notes: {
            orgId: String(orgId),
            planSlug: plan.slug,
            billingCycle: payload.billingCycle || 'monthly',
            amount: String(amountINR),
            purchaseMode: payload.purchaseMode || 'upgrade',
            addonsCount: String((payload.addons || []).length),
          },
        }) as Promise<{ id: string }>

        const timeoutPromise = new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('Razorpay gateway timed out after 15 seconds')), 15000)
        })

        rzpOrder = await Promise.race([orderPromise, timeoutPromise])
      } catch (err: any) {
        // Mark payment as failed immediately — no orphan/stuck 'pending' rows
        payment.status = 'failed'
        payment.failureReason = err?.error?.description || err?.message || 'Razorpay order creation failed'
        await payment.save()
        logger.error({ err, orgId, planId: plan.id }, 'Razorpay orders.create() failed')
        const isTimeout = String(payment.failureReason).toLowerCase().includes('timed out')
        throw new Exception(
          `Payment gateway error: ${payment.failureReason}. Please try again or contact support.`,
          { status: isTimeout ? 504 : 502 }
        )
      }

      realOrderId = rzpOrder.id
    } else {
      // Stripe: generate a local reference (Stripe uses PaymentIntent, not orders)
      realOrderId = `pi_local_${crypto.randomUUID()}`
    }

    // Update Payment row with the real gateway order ID
    payment.providerOrderId = realOrderId
    await payment.save()

    return {
      paymentId: payment.id,
      provider: payload.gateway,
      amount: amountINR,
      amountInPaise: Math.round(amountINR * 100),
      currency,
      orderId: realOrderId,
      publishableKey: payload.gateway === 'stripe'
        ? env.get('STRIPE_PUBLISHABLE_KEY', '')
        : env.get('RAZORPAY_KEY_ID'),
      plan: {
        id: plan.id,
        name: plan.name,
        slug: plan.slug,
      },
      checkoutReference: `${payload.gateway}_${realOrderId}`,
      organizationName: org.companyName,
    }
  }


  private verifyGatewaySignature(payload: {
    gateway: BillingGateway
    orderId?: string
    paymentId?: string
    signature?: string
    rawBody?: string
  }) {
    if (payload.gateway === 'razorpay') {
      const secret = env.get('RAZORPAY_KEY_SECRET', '')
      // Fail-closed: if secret is not configured, reject the payment rather than bypass verification
      if (!secret) {
        throw new Exception('RAZORPAY_KEY_SECRET is not configured — cannot verify payment signature', { status: 500 })
      }
      if (!payload.signature) {
        throw new Exception('Missing Razorpay payment signature', { status: 400 })
      }
      const generated = crypto
        .createHmac('sha256', secret)
        .update(`${payload.orderId}|${payload.paymentId}`)
        .digest('hex')
      const sigBuf = Buffer.from(payload.signature)
      const expBuf = Buffer.from(generated)
      return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)
    }

    // Stripe client-side payment confirmation uses STRIPE_SECRET_KEY for signature,
    // not STRIPE_WEBHOOK_SECRET (which is only for server-to-server webhook verification).
    const secret = env.get('STRIPE_SECRET_KEY', '')
    if (!secret) {
      throw new Exception('STRIPE_SECRET_KEY is not configured — cannot verify payment signature', { status: 500 })
    }
    if (!payload.signature || !payload.rawBody) {
      throw new Exception('Missing Stripe payment signature or body', { status: 400 })
    }
    const generated = crypto
      .createHmac('sha256', secret)
      .update(payload.rawBody)
      .digest('hex')
    const sigBuf = Buffer.from(payload.signature)
    const expBuf = Buffer.from(generated)
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)
  }

  async verifyPayment(orgId: number, payload: {
    paymentId: number
    gateway: BillingGateway
    providerPaymentId?: string
    signature?: string
    status: 'success' | 'failed'
  }) {
    const payment = await Payment.findOrFail(payload.paymentId)
    if (payment.orgId !== orgId) {
      throw new Exception('Payment does not belong to this organization', { status: 403 })
    }

    const signatureValid = this.verifyGatewaySignature({
      gateway: payload.gateway,
      orderId: payment.providerOrderId ?? undefined,
      paymentId: payload.providerPaymentId,
      signature: payload.signature,
    })

    if (!signatureValid) {
      throw new Exception('Payment signature verification failed', { status: 400 })
    }

    payment.providerPaymentId = payload.providerPaymentId ?? payment.providerPaymentId
    payment.providerSignature = payload.signature ?? payment.providerSignature
    payment.status = payload.status
    payment.paidAt = payload.status === 'success' ? DateTime.now() : payment.paidAt
    payment.failureReason = payload.status === 'failed' ? 'Payment gateway marked the transaction as failed.' : null
    await payment.save()

    if (payload.status === 'success') {
      await this.activatePaidPlan(orgId, payment)
    }

    return payment
  }

  private async activatePaidPlan(orgId: number, payment: Payment) {
    const org = await this.resolveOrganization(orgId)
    let plan = payment.planId ? await Plan.find(payment.planId) : null
    if (!plan) {
      plan = await Plan.query().where('slug', 'basic').first()
    }
    if (!plan) {
      plan = await Plan.query().where('is_trial_plan', false).orderBy('sort_order', 'asc').first()
    }
    if (!plan) {
      throw new Exception('No eligible plan found for activation', { status: 404 })
    }

    const metadata = typeof payment.metadata === 'string' ? JSON.parse(payment.metadata || '{}') : payment.metadata || {}
    const purchaseMode = metadata.purchaseMode
    const selectedAddons: string[] = Array.isArray(metadata.selectedAddons) ? metadata.selectedAddons : []
    const selectedAddonIds: number[] = Array.isArray(metadata.selectedAddonIds) ? metadata.selectedAddonIds : []
    const seats = metadata.seats ? Number(metadata.seats) : null
    const durationMonths = metadata.durationMonths ? Number(metadata.durationMonths) : null

    const now = DateTime.now().startOf('day')

    // Determine target end date
    let endDate: DateTime
    const currentEndDate = org.planEndDate ? (typeof (org.planEndDate as any).toISODate === 'function' ? (org.planEndDate as any) : DateTime.fromJSDate(new Date(org.planEndDate as any))) : null
    if (purchaseMode === 'addon_only' && currentEndDate && currentEndDate > now) {
      // Co-term add-on with existing active subscription without altering duration
      endDate = currentEndDate
    } else if (durationMonths && durationMonths > 0) {
      endDate = now.plus({ months: durationMonths })
    } else {
      endDate = payment.billingCycle === 'yearly' ? now.plus({ year: 1 }) : now.plus({ month: 1 })
    }

    await Subscription.query().where('orgId', orgId).whereIn('status', ['trialing', 'active', 'grace']).update({
      status: 'cancelled',
      updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
    })

    await Subscription.create({
      orgId,
      planId: plan.id,
      status: 'active',
      billingCycle: (payment.billingCycle as BillingCycle) || 'monthly',
      startDate: now,
      endDate,
      autoRenew: true,
      paymentGateway: payment.provider ?? payment.paymentGateway,
      externalSubscriptionId: payment.providerOrderId,
      metadata: JSON.stringify({ paymentId: payment.id, purchaseMode, selectedAddons }),
    })

    org.planId = plan.id
    org.planStatus = true
    org.planEndDate = endDate
    if (seats && seats > 0) {
      org.userLimit = Math.max(org.userLimit || 0, seats)
    } else if (plan.userLimit) {
      org.userLimit = Math.max(org.userLimit || 0, plan.userLimit)
    }
    org.isTrialActive = false
    org.subscriptionStatus = 'active'
    org.readOnlyMode = false
    org.gracePeriodEndDate = null
    await org.save()

    // Create Invoice — tax_amount and total are GENERATED columns in DB, never insert them
    // DB schema: subtotal (not amount), tax_percent (default 18%), no invoice_date column
    await Invoice.create({
      orgId,
      paymentId: payment.id,
      invoiceNumber: `INV-${Date.now()}-${orgId}`,
      subtotal: Number(payment.amount),   // cast DECIMAL string → number to avoid string concat
      // taxPercent defaults to 18.00 in DB — omit to use default
    })

    // Step 1: Sync base plan modules
    await this.syncOrganizationAddonsForPlan(orgId, plan.id)

    // Step 2: Explicitly activate all purchased add-ons
    if (selectedAddons.length > 0 || selectedAddonIds.length > 0) {
      const allAddons = await AddonPrice.all()
      for (const addon of allAddons) {
        const idMatch = selectedAddonIds.includes(addon.id)
        const slugCandidates = this.addonNameCandidates(addon.slug)
        const nameCandidates = this.addonNameCandidates(addon.name)
        const allCandidates = new Set([addon.slug, addon.name, ...slugCandidates, ...nameCandidates].map((c) => this.normalizeAddonName(c)))

        const slugMatch = selectedAddons.some((selected) => {
          const normSelected = this.normalizeAddonName(selected)
          return allCandidates.has(normSelected)
        })

        if (idMatch || slugMatch) {
          const existing = await db.from('organization_addons').where('org_id', orgId).where('addon_id', addon.id).first()
          if (existing) {
            await db.from('organization_addons').where('id', existing.id).update({
              is_active: true,
              updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
            })
          } else {
            await db.table('organization_addons').insert({
              org_id: orgId,
              addon_id: addon.id,
              is_active: true,
              start_date: DateTime.now().toISODate(),
              created_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
              updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
            })
          }
        }
      }
    }

    const admin = await db.from('employees').where('org_id', orgId).orderBy('id', 'asc').first()
    await this.createNotification(orgId, admin?.id ?? null, 'Payment successful', `${plan.name} plan and selected add-ons are now active for your organization.`, 'success')
    await this.sendLifecycleMail(org, 'Payment successful', `${plan.name} plan activated`, `Your payment was verified successfully and ${plan.name} with selected add-ons is now active.`)
  }

  async handleGatewayWebhook(gateway: BillingGateway, payload: any, signature?: string, rawBody?: string) {
    if (gateway === 'razorpay') {
      const secret = env.get('RAZORPAY_WEBHOOK_SECRET')
      if (!secret) {
        throw new Exception('RAZORPAY_WEBHOOK_SECRET environment variable is not configured', { status: 500 })
      }
      if (!signature) {
        throw new Exception('Missing x-razorpay-signature header', { status: 400 })
      }

      const bodyToSign = rawBody || JSON.stringify(payload)
      const expectedSignature = crypto.createHmac('sha256', secret).update(bodyToSign).digest('hex')

      const signatureBuffer = Buffer.from(signature)
      const expectedBuffer = Buffer.from(expectedSignature)

      if (signatureBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) {
        throw new Exception('Invalid Razorpay webhook signature', { status: 400 })
      }

      const orderId = payload?.payload?.payment?.entity?.order_id
      const providerPaymentId = payload?.payload?.payment?.entity?.id
      const payment = await Payment.query().where('providerOrderId', orderId).first()

      if (payment && (payload?.event === 'payment.captured' || payload?.event === 'order.paid')) {
        payment.webhookEventId = payload?.event ?? payload?.id ?? null
        payment.providerPaymentId = providerPaymentId ?? payment.providerPaymentId
        payment.status = 'success'
        payment.paidAt = DateTime.now()
        await payment.save()
        await this.activatePaidPlan(payment.orgId, payment)
      }
      return
    }

    if (gateway === 'stripe') {
      const secret = env.get('STRIPE_WEBHOOK_SECRET')
      if (!secret) {
        throw new Exception('STRIPE_WEBHOOK_SECRET environment variable is not configured', { status: 500 })
      }
      if (!signature) {
        throw new Exception('Missing stripe-signature header', { status: 400 })
      }

      const signatureItems = signature.split(',').reduce<Record<string, string>>((acc, item) => {
        const [k, v] = item.split('=')
        if (k && v) acc[k.trim()] = v.trim()
        return acc
      }, {})

      const timestamp = signatureItems['t']
      const v1Signature = signatureItems['v1']

      if (!timestamp || !v1Signature) {
        throw new Exception('Invalid stripe-signature header format', { status: 400 })
      }

      const bodyToSign = `${timestamp}.${rawBody || JSON.stringify(payload)}`
      const expectedSignature = crypto.createHmac('sha256', secret).update(bodyToSign).digest('hex')

      const signatureBuffer = Buffer.from(v1Signature)
      const expectedBuffer = Buffer.from(expectedSignature)

      if (signatureBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) {
        throw new Exception('Invalid Stripe webhook signature', { status: 400 })
      }

      const eventType = payload?.type
      const object = payload?.data?.object

      if (eventType === 'checkout.session.completed' || eventType === 'payment_intent.succeeded') {
        const providerOrderId = object?.id
        const providerPaymentId = object?.payment_intent || object?.id

        const payment = await Payment.query()
          .where((q) => q.where('providerOrderId', providerOrderId).orWhere('providerPaymentId', providerPaymentId))
          .first()

        if (payment && payment.status !== 'success') {
          payment.status = 'success'
          payment.webhookEventId = payload?.id ?? null
          payment.paidAt = DateTime.now()
          payment.providerPaymentId = providerPaymentId
          await payment.save()
          await this.activatePaidPlan(payment.orgId, payment)
        }
      }
    }
  }

  private isAttendanceDependent(module: string): boolean {
    const normalized = this.normalizeModule(module)
    const dependentSlugs = ['facerecognition', 'face', 'faceid', 'geofence', 'geofencing', 'shiftplanner', 'shift', 'shifts', 'kiosk', 'kiosks']
    return dependentSlugs.includes(normalized)
  }

  private async evaluateSingleModuleAccess(org: Organization, module: string, _method = 'GET'): Promise<FeatureGateResult> {
    const orgId = org.id
    const isExpired = ['expired', 'cancelled', 'inactive'].includes(org.subscriptionStatus)
    const readOnly = Boolean(org.readOnlyMode || isExpired)

    // Check organization_addons table for direct add-on overrides
    const normalized = this.normalizeModule(module)
    const matchingAliases = Object.values(this.addonAliases).find((list) => list.includes(normalized)) ?? [normalized]
    const checkSlugs = Array.from(new Set([normalized, ...matchingAliases, ...(this.addonAliases[normalized] ?? [])]))

    const addonRow = await db
      .from('organization_addons')
      .innerJoin('addon_prices', 'addon_prices.id', 'organization_addons.addon_id')
      .where('organization_addons.org_id', orgId)
      .whereIn('addon_prices.slug', checkSlugs)
      .select('organization_addons.is_active')
      .first()

    if (addonRow !== undefined && addonRow !== null) {
      const isAddonActive = Number(addonRow.is_active) === 1 || addonRow.is_active === true
      if (isAddonActive) {
        // Level 2: Explicit active add-on row grants access
        return {
          allowed: true,
          reason: null,
          readOnly,
          subscriptionStatus: org.subscriptionStatus,
        }
      } else {
        // Level 3: Explicit inactive add-on row blocks access
        return {
          allowed: false,
          reason: `The ${module} module is currently deactivated for your organization.`,
          readOnly,
          subscriptionStatus: org.subscriptionStatus,
        }
      }
    }

    // Level 4: Fallback to Plan modules and Feature Limits
    const planId = org.planId
    if (!planId) {
      return {
        allowed: false,
        reason: 'No active plan found for this organization.',
        readOnly,
        subscriptionStatus: org.subscriptionStatus || 'active',
      }
    }

    const plan = await Plan.find(planId)
    const limits = await FeatureLimit.query().where('planId', planId)
    const planModules = this.parseJson(plan?.modules, []) as string[]
    const enabled = this.moduleEnabledForPlan(module, planModules, limits)

    if (!enabled) {
      return {
        allowed: false,
        reason: `Your current plan does not include the ${module} module. Upgrade your plan or activate the add-on.`,
        readOnly,
        subscriptionStatus: org.subscriptionStatus,
      }
    }

    return {
      allowed: true,
      reason: null,
      readOnly: false,
      subscriptionStatus: org.subscriptionStatus,
    }
  }

  async evaluateFeatureAccess(orgId: number, module: string, method = 'GET'): Promise<FeatureGateResult> {
    try {
      await this.ensureCatalog()
      if (!orgId) {
        return { allowed: true, reason: null, readOnly: false, subscriptionStatus: 'active' }
      }
      const org = await Organization.find(orgId)
      if (!org) {
        return { allowed: true, reason: null, readOnly: false, subscriptionStatus: 'active' }
      }

      const isExpired = ['expired', 'cancelled', 'inactive'].includes(org.subscriptionStatus)
      const readOnly = Boolean(org.readOnlyMode || isExpired)

      // Level 1: Read-only state blocks write mutations
      if (readOnly && method !== 'GET') {
        return {
          allowed: false,
          reason: 'Your subscription is in read-only mode. Upgrade to resume changes.',
          readOnly,
          subscriptionStatus: org.subscriptionStatus,
        }
      }

      // Check Attendance Core prerequisite for advanced attendance features
      if (this.isAttendanceDependent(module)) {
        const attendanceAccess = await this.evaluateSingleModuleAccess(org, 'attendance', method)
        if (!attendanceAccess.allowed) {
          return {
            allowed: false,
            reason: 'This feature requires an active Attendance Core subscription.',
            readOnly: attendanceAccess.readOnly,
            subscriptionStatus: org.subscriptionStatus,
          }
        }
      }

      return await this.evaluateSingleModuleAccess(org, module, method)
    } catch (error) {
      logger.error({ err: error, orgId, module }, 'evaluateFeatureAccess failed')
      return {
        allowed: false,
        reason: 'Unable to verify subscription access. Please try again or contact support.',
        readOnly: true,
        subscriptionStatus: 'unknown',
      }
    }
  }

  async syncTrialStatuses(targetOrgId?: number) {
    await this.ensureCatalog()
    const today = DateTime.now().startOf('day')
    const query = Organization.query()
    if (targetOrgId) {
      query.where('id', targetOrgId)
    }
    const organizations = await query

    for (const org of organizations) {
      const admin = await db.from('employees').where('org_id', org.id).orderBy('id', 'asc').first()

      if (org.isTrialActive && org.trialEndDate) {
        const daysRemaining = Math.ceil(org.trialEndDate.diff(today, 'days').days)
        if (daysRemaining <= 1 && daysRemaining >= 0) {
          await this.createNotification(org.id, admin?.id ?? null, 'Trial ending soon', 'Your trial ends within 24 hours. Upgrade now to avoid read-only access.', 'warning')
          await this.sendLifecycleMail(org, 'Trial ending soon', 'Your trial ends soon', 'Your 7-day trial ends within 24 hours. Upgrade now to avoid read-only access.')
        }

        if (daysRemaining < 0) {
          org.isTrialActive = false
          org.subscriptionStatus = 'expired'
          org.readOnlyMode = true
          org.gracePeriodEndDate = today.plus({ days: 3 })
          await org.save()

          await Subscription.query()
            .where('orgId', org.id)
            .where('status', 'trialing')
            .update({ status: 'expired', grace_end_date: today.plus({ days: 3 }).toISODate(), updated_at: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss') })

          await this.createNotification(org.id, admin?.id ?? null, 'Trial expired', 'Your trial has expired. Workspace is now in read-only mode until you upgrade.', 'error')
          await this.sendLifecycleMail(org, 'Trial expired', 'Trial expired', 'Your trial has expired and the workspace is now in read-only mode. Upgrade to restore write access.')
        }
      }

      if (!org.isTrialActive && org.planEndDate && org.planEndDate < today && org.subscriptionStatus === 'active') {
        org.subscriptionStatus = 'grace'
        org.readOnlyMode = true
        org.gracePeriodEndDate = today.plus({ days: 3 })
        await org.save()
        await this.createNotification(org.id, admin?.id ?? null, 'Subscription expired', 'Your paid plan expired. A short grace period has started in read-only mode.', 'warning')
      } else if (org.gracePeriodEndDate && org.gracePeriodEndDate < today && org.subscriptionStatus === 'grace') {
        org.subscriptionStatus = 'expired'
        org.readOnlyMode = true
        await org.save()
      }
    }
  }
}
