import Announcement from '#models/announcement'
import { DateTime } from 'luxon'

export default class AnnouncementService {
    async list(orgId: number) {
        return await Announcement.query()
            .where((q) => {
                if (orgId) {
                    q.where('org_id', orgId).orWhereNull('org_id')
                }
            })
            .whereNull('deleted_at')
            .where((q) => {
                q.where('expires_at', '>', DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss')!)
                    .orWhereNull('expires_at')
            })
            .orderBy('published_at', 'desc')
    }

    async create(orgId: number, creatorId: number, data: any) {
        const publishedAt = data.publishedAt
            ? DateTime.fromISO(String(data.publishedAt))
            : DateTime.now()
        const expiresAt = data.expiresAt
            ? DateTime.fromISO(String(data.expiresAt))
            : null

        return await Announcement.create({
            title: data.title,
            content: data.content,
            target: data.target,
            targetId: data.targetId ?? null,
            orgId,
            createdBy: creatorId,
            publishedAt: publishedAt.isValid ? publishedAt : DateTime.now(),
            expiresAt: expiresAt && expiresAt.isValid ? expiresAt : null,
        })
    }

    async show(orgId: number, id: number) {
        return await Announcement.query()
            .where((q) => {
                if (orgId) {
                    q.where('org_id', orgId).orWhereNull('org_id')
                }
            })
            .whereNull('deleted_at')
            .where('id', id)
            .first()
    }

    async update(orgId: number, id: number, data: any) {
        const announcement = await Announcement.query()
            .where((q) => {
                if (orgId) {
                    q.where('org_id', orgId).orWhereNull('org_id')
                }
            })
            .where('id', id)
            .firstOrFail()

        const normalizedData = { ...data }
        if (typeof normalizedData.expiresAt === 'string') {
            const parsed = DateTime.fromISO(normalizedData.expiresAt)
            normalizedData.expiresAt = parsed.isValid ? parsed : null
        }
        if (typeof normalizedData.publishedAt === 'string') {
            const parsed = DateTime.fromISO(normalizedData.publishedAt)
            if (parsed.isValid) normalizedData.publishedAt = parsed
        }
        if (typeof normalizedData.deletedAt === 'string') {
            const parsed = DateTime.fromISO(normalizedData.deletedAt)
            normalizedData.deletedAt = parsed.isValid ? parsed : DateTime.now()
        }

        announcement.merge(normalizedData)
        await announcement.save()
        return announcement
    }
}
