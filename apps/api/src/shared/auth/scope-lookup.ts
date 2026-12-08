import type { DbClient } from '../../infrastructure/database/transaction.js';

/**
 * The resource-scope facts policies depend on (AUTHORIZATION §4–5). Kept behind an interface
 * so policies stay pure and unit-testable; the Prisma implementation reads PostgreSQL, which
 * is the source of truth for every authorisation decision (CACHING_STRATEGY: never cached).
 */
export interface ScopeLookup {
  /** Instructor has an ACTIVE assignment to the group. */
  hasActiveAssignment(instructorId: string, groupId: string): Promise<boolean>;
  /** Student has an ACTIVE enrollment in the group. */
  hasActiveEnrollment(studentId: string, groupId: string): Promise<boolean>;
  /** User has GRANTED explicit access to the meeting. */
  hasMeetingAccess(userId: string, meetingId: string): Promise<boolean>;
}

export class PrismaScopeLookup implements ScopeLookup {
  constructor(private readonly db: DbClient) {}

  async hasActiveAssignment(instructorId: string, groupId: string): Promise<boolean> {
    const row = await this.db.instructorAssignment.findFirst({
      where: { instructorId, groupId, status: 'ACTIVE' },
      select: { id: true },
    });
    return row !== null;
  }

  async hasActiveEnrollment(studentId: string, groupId: string): Promise<boolean> {
    const row = await this.db.enrollment.findFirst({
      where: { studentId, groupId, status: 'ACTIVE' },
      select: { id: true },
    });
    return row !== null;
  }

  async hasMeetingAccess(userId: string, meetingId: string): Promise<boolean> {
    const row = await this.db.meetingAccess.findFirst({
      where: { userId, meetingId, status: 'GRANTED' },
      select: { id: true },
    });
    return row !== null;
  }
}
