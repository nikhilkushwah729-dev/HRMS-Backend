import Announcement from '#models/announcement'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'

export default class AnnouncementService {
    private static schemaEnsured = false

    async ensureAnnouncementsSchema(): Promise<void> {
        if (AnnouncementService.schemaEnsured) return

        const hasTable = await db.connection().schema.hasTable('announcements')
        if (!hasTable) {
            await db.connection().schema.createTable('announcements', (table) => {
                table.increments('id').unsigned().primary()
                table.integer('org_id').unsigned().nullable()
                table.string('title', 255).notNullable()
                table.text('content').nullable()
                table.string('target', 32).notNullable().defaultTo('all')
                table.integer('target_id').unsigned().nullable()
                table.dateTime('published_at').nullable()
                table.dateTime('expires_at').nullable()
                table.integer('created_by').unsigned().nullable()
                table.timestamp('deleted_at', { useTz: false }).nullable()
                table.timestamp('created_at', { useTz: false }).nullable()
                table.timestamp('updated_at', { useTz: false }).nullable()
            })
            AnnouncementService.schemaEnsured = true
            return
        }

        const hasDeletedAt = await db.connection().schema.hasColumn('announcements', 'deleted_at')
        const hasUpdatedAt = await db.connection().schema.hasColumn('announcements', 'updated_at')
        const hasCreatedAt = await db.connection().schema.hasColumn('announcements', 'created_at')
        const hasPublishedAt = await db.connection().schema.hasColumn('announcements', 'published_at')
        const hasExpiresAt = await db.connection().schema.hasColumn('announcements', 'expires_at')
        const hasTarget = await db.connection().schema.hasColumn('announcements', 'target')
        const hasTargetId = await db.connection().schema.hasColumn('announcements', 'target_id')
        const hasCreatedBy = await db.connection().schema.hasColumn('announcements', 'created_by')

        if (
            !hasDeletedAt ||
            !hasUpdatedAt ||
            !hasCreatedAt ||
            !hasPublishedAt ||
            !hasExpiresAt ||
            !hasTarget ||
            !hasTargetId ||
            !hasCreatedBy
        ) {
            await db.connection().schema.alterTable('announcements', (table) => {
                if (!hasTarget) {
                    table.string('target', 32).notNullable().defaultTo('all')
                }
                if (!hasTargetId) {
                    table.integer('target_id').unsigned().nullable()
                }
                if (!hasPublishedAt) {
                    table.dateTime('published_at').nullable()
                }
                if (!hasExpiresAt) {
                    table.dateTime('expires_at').nullable()
                }
                if (!hasCreatedBy) {
                    table.integer('created_by').unsigned().nullable()
                }
                if (!hasDeletedAt) {
                    table.timestamp('deleted_at', { useTz: false }).nullable()
                }
                if (!hasCreatedAt) {
                    table.timestamp('created_at', { useTz: false }).nullable()
                }
                if (!hasUpdatedAt) {
                    table.timestamp('updated_at', { useTz: false }).nullable()
                }
            })
        }

        AnnouncementService.schemaEnsured = true
    }

    async list(orgId: number) {
        await this.ensureAnnouncementsSchema()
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
        await this.ensureAnnouncementsSchema()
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
        await this.ensureAnnouncementsSchema()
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
        await this.ensureAnnouncementsSchema()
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
