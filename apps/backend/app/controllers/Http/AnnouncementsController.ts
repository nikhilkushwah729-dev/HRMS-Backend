import { HttpContext } from '@adonisjs/core/http'
import AnnouncementService from '#services/AnnouncementService'
import { inject } from '@adonisjs/core'
import vine from '@vinejs/vine'
import { Exception } from '@adonisjs/core/exceptions'

@inject()
export default class AnnouncementsController {
    constructor(protected announcementService: AnnouncementService) { }

    static announcementValidator = vine.compile(
        vine.object({
            title: vine.string().maxLength(200),
            content: vine.string(),
            target: vine.enum(['all', 'department', 'role'] as const),
            targetId: vine.number().nullable().optional(),
            target_id: vine.number().nullable().optional(),
            publishedAt: vine.string().nullable().optional(),
            published_at: vine.string().nullable().optional(),
            expiresAt: vine.string().nullable().optional(),
            expires_at: vine.string().nullable().optional(),
        })
    )

    async index({ auth, response }: HttpContext) {
        const employee = auth.user!
        const announcements = await this.announcementService.list(employee.orgId)
        return response.ok({ status: 'success', data: announcements })
    }

    async show({ auth, params, response }: HttpContext) {
        const employee = auth.user!
        const announcement = await this.announcementService.show(employee.orgId, Number(params.id))

        if (!announcement) {
            return response.notFound({ status: 'error', message: 'Announcement not found' })
        }

        return response.ok({ status: 'success', data: announcement })
    }

    async store({ auth, request, response }: HttpContext) {
        const employee = auth.user!
        const data = await request.validateUsing(AnnouncementsController.announcementValidator)
        const announcement = await this.announcementService.create(employee.orgId, employee.id, {
            title: data.title,
            content: data.content,
            target: data.target,
            targetId: data.targetId ?? data.target_id ?? null,
            publishedAt: data.publishedAt ?? data.published_at ?? null,
            expiresAt: data.expiresAt ?? data.expires_at ?? null,
        })
        return response.created({ status: 'success', data: announcement })
    }

    async update({ auth, params, request, response }: HttpContext) {
        const employee = auth.user!
        const payload = await request.validateUsing(
            vine.compile(
                vine.object({
                    title: vine.string().maxLength(200).optional(),
                    content: vine.string().optional(),
                    target: vine.enum(['all', 'department', 'role'] as const).optional(),
                    targetId: vine.number().nullable().optional(),
                    target_id: vine.number().nullable().optional(),
                    publishedAt: vine.string().nullable().optional(),
                    published_at: vine.string().nullable().optional(),
                    expiresAt: vine.string().nullable().optional(),
                    expires_at: vine.string().nullable().optional(),
                    deleted_at: vine.string().nullable().optional(),
                    deletedAt: vine.string().nullable().optional(),
                })
            )
        )

        const resolvedTargetId = payload.targetId !== undefined ? payload.targetId : payload.target_id
        const resolvedPublishedAt = payload.publishedAt !== undefined ? payload.publishedAt : payload.published_at
        const resolvedExpiresAt = payload.expiresAt !== undefined ? payload.expiresAt : payload.expires_at
        const resolvedDeletedAt = payload.deletedAt !== undefined ? payload.deletedAt : payload.deleted_at

        const updateData = {
            ...(payload.title !== undefined ? { title: payload.title } : {}),
            ...(payload.content !== undefined ? { content: payload.content } : {}),
            ...(payload.target !== undefined ? { target: payload.target } : {}),
            ...(resolvedTargetId !== undefined ? { targetId: resolvedTargetId } : {}),
            ...(resolvedPublishedAt !== undefined ? { publishedAt: resolvedPublishedAt } : {}),
            ...(resolvedExpiresAt !== undefined ? { expiresAt: resolvedExpiresAt } : {}),
            ...(resolvedDeletedAt !== undefined ? { deletedAt: resolvedDeletedAt } : {}),
        }

        if (!Object.keys(updateData).length) {
            throw new Exception('No valid announcement fields provided', { status: 400 })
        }

        const announcement = await this.announcementService.update(employee.orgId, Number(params.id), updateData)
        return response.ok({ status: 'success', data: announcement })
    }
}
