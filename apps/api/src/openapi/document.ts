/**
 * The complete OpenAPI document: the registry plus every module's path registrations.
 * Import `generateOpenApiDocument` from here (not from registry.ts), so no module is missed.
 */
// Registration order is document order: keep new modules last, so the contract diff stays small.
import '../modules/auth/auth.openapi.js';
import '../modules/users/users.openapi.js';
import '../modules/admin/admin.openapi.js';
import '../modules/groups/groups.openapi.js';
import '../modules/meetings/meetings.openapi.js';
import '../modules/notifications/notifications.openapi.js';
import '../modules/admin/admin-notifications.openapi.js';
import '../modules/attendance/attendance.openapi.js';
import '../modules/app-version/app-version.openapi.js';

export { generateOpenApiDocument } from './registry.js';
