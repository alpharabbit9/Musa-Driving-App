import type { AccountStatus, Prisma, RoleName } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import { AuditTarget } from '../../shared/audit/audit-log.js';
import { findPage, type Page } from '../../shared/http/pagination.js';
import type { AuditLogsQuery } from './admin.schemas.js';
import { activeSessionWhere, type PersonRef } from './admin-views.js';

/**
 * Read-only admin views: the dashboard counts (A1) and the activity log (A6).
 */

export interface AdminDashboardView {
  pendingRegistrations: number;
  usersByStatus: Record<AccountStatus, number>;
  activeUsersByRole: Record<RoleName, number>;
  activeSessions: number;
}

export interface AuditLogView {
  id: string;
  action: string;
  actor: PersonRef | null;
  systemActor: string | null;
  targetType: string;
  targetId: string | null;
  targetName: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  requestId: string | null;
  createdAt: Date;
}

const STATUSES: readonly AccountStatus[] = [
  'PENDING_APPROVAL',
  'ACTIVE',
  'REJECTED',
  'SUSPENDED',
  'DEACTIVATED',
];

export class AdminReportsService {
  private readonly now: () => Date;

  constructor(private readonly deps: { db: Database; now?: () => Date }) {
    this.now = deps.now ?? (() => new Date());
  }

  async dashboard(): Promise<AdminDashboardView> {
    const { db } = this.deps;
    const [byStatus, roles, activeSessions] = await Promise.all([
      db.user.groupBy({ by: ['status'], _count: { _all: true } }),
      db.role.findMany({
        select: {
          name: true,
          _count: { select: { users: { where: { user: { status: 'ACTIVE' } } } } },
        },
      }),
      db.user.count({ where: { sessions: { some: activeSessionWhere(this.now()) } } }),
    ]);

    const usersByStatus = Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<
      AccountStatus,
      number
    >;
    for (const row of byStatus) usersByStatus[row.status] = row._count._all;
    const activeUsersByRole: Record<RoleName, number> = { ADMIN: 0, INSTRUCTOR: 0, STUDENT: 0 };
    for (const role of roles) activeUsersByRole[role.name] = role._count.users;

    return {
      pendingRegistrations: usersByStatus.PENDING_APPROVAL,
      usersByStatus,
      activeUsersByRole,
      activeSessions,
    };
  }

  /** Newest first. Admin-only: the rows can contain names and reasons. */
  async auditLogs(query: AuditLogsQuery): Promise<Page<AuditLogView>> {
    const { db } = this.deps;
    const where = auditWhere(query);
    const page = await findPage(query, where, {
      count: (w) => db.auditLog.count({ where: w }),
      find: (w, skip, take) =>
        db.auditLog.findMany({
          where: w,
          select: {
            id: true,
            action: true,
            actor: { select: { id: true, name: true } },
            targetType: true,
            targetId: true,
            before: true,
            after: true,
            metadata: true,
            requestId: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
        }),
    });

    // Name the people the rows are about, in one query.
    const userIds = [
      ...new Set(
        page.items
          .filter((row) => row.targetType === AuditTarget.USER && row.targetId)
          .map((row) => row.targetId as string),
      ),
    ].filter(isUuid);
    const names = new Map(
      userIds.length === 0
        ? []
        : (
            await db.user.findMany({
              where: { id: { in: userIds } },
              select: { id: true, name: true },
            })
          ).map((user) => [user.id, user.name]),
    );

    return {
      meta: page.meta,
      items: page.items.map((row) => ({
        id: row.id,
        action: row.action,
        actor: row.actor,
        systemActor: systemActorOf(row.metadata),
        targetType: row.targetType,
        targetId: row.targetId,
        targetName:
          row.targetType === AuditTarget.USER && row.targetId
            ? (names.get(row.targetId) ?? null)
            : null,
        before: row.before,
        after: row.after,
        metadata: row.metadata,
        requestId: row.requestId,
        createdAt: row.createdAt,
      })),
    };
  }
}

function auditWhere(query: AuditLogsQuery): Prisma.AuditLogWhereInput {
  const and: Prisma.AuditLogWhereInput[] = [];
  if (query.actorId) and.push({ actorId: query.actorId });
  if (query.targetType) and.push({ targetType: query.targetType });
  if (query.targetId) and.push({ targetId: query.targetId });
  if (query.action.length > 0) {
    and.push({
      OR: query.action.map((pattern) =>
        pattern.endsWith('.*')
          ? { action: { startsWith: pattern.slice(0, -1) } }
          : { action: pattern },
      ),
    });
  }
  if (query.from || query.to) {
    and.push({
      createdAt: {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lt: new Date(query.to) } : {}),
      },
    });
  }
  return and.length > 0 ? { AND: and } : {};
}

function systemActorOf(metadata: unknown): string | null {
  if (metadata && typeof metadata === 'object' && 'systemActor' in metadata) {
    return typeof metadata.systemActor === 'string' ? metadata.systemActor : null;
  }
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID.test(value);
}
