import type { PermissionKey, PortalUser } from '../types';

export function hasUserPermission(
  user: PortalUser,
  permission: PermissionKey,
  fallback: boolean
): boolean {
  if (Array.isArray(user.permissions)) {
    return user.permissions.includes(permission);
  }
  return fallback;
}
