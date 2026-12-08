/**
 * The complete OpenAPI document: the registry plus every module's path registrations.
 * Import `generateOpenApiDocument` from here (not from registry.ts), so no module is missed.
 */
import '../modules/auth/auth.openapi.js';
import '../modules/users/users.openapi.js';

export { generateOpenApiDocument } from './registry.js';
