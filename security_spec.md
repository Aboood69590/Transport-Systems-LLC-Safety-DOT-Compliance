# Security Specification — Universal Work Database

## 1. Data Invariants
1. **Strict Ownership & Verified Identity**: Every record in `work_items`, `work_items/{itemId}/versions`, `work_timeline`, `work_backups`, and `work_ai_summaries` requires a verified Firebase Auth identity (`request.auth != null && request.auth.token.email_verified == true`) and must carry `ownerId == request.auth.uid` on creation.
2. **Admin Override (Verified Email Only)**: The bootstrapped workspace owner email (`ak@transportsystemsgroup.com`) only gains admin access when `request.auth.token.email_verified == true`.
3. **Permanent Archive (No Hard Deletes)**: `work_items`, `versions`, `work_timeline`, `work_backups`, and `work_ai_summaries` forbid client hard deletion (`allow delete: if false;`). Work items use soft deletion (`isDeleted: true`) so every historical record remains recoverable.
4. **Immutable Audit Trail**: `work_items/{itemId}/versions` and `work_timeline` forbid updates and deletes completely (`allow update, delete: if false;`). Every version snapshot and timeline event requires the parent `work_items/{itemId}` document to exist via `existsAfter()`.
5. **Immutable Core Fields**: `ownerId`, `code`, `createdAt`, `createdByEmail`, `sourceModule`, and `sourceRef` cannot change on update.
6. **Temporal Integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on update.
7. **Volumetric Bounds & No Shadow Fields**: Every string, number, and array enforces strict size/count limits matching `firebase-blueprint.json`. `hasAll` + `hasOnly` reject ghost/shadow fields on create, and `affectedKeys().hasOnly(...)` restricts every update action.
8. **Query Enforcement**: Every `allow list` rule enforces `resource.data.ownerId == request.auth.uid || isAdmin()`. No blanket `isSignedIn()` reads exist.
9. **Path Variable Hardening**: Every single-document `get`, `create`, `update`, `delete` enforces `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `size() <= 128`).

## 2. The "Dirty Dozen" Attack Payloads (All Must Yield PERMISSION_DENIED)
1. **Unauthenticated Create**: Creating `/work_items/item-1` without `request.auth`.
2. **Unverified Admin Email Spoof**: Creating/reading as `ak@transportsystemsgroup.com` with `email_verified: false`.
3. **Identity Spoofing on Create**: User A creating `/work_items/item-2` with `ownerId: "user-b-uid"`.
4. **Shadow/Ghost Field Injection**: Creating `/work_items/item-3` containing an extra key `isAdmin: true`.
5. **ID Poisoning**: Creating `/work_items/../../bad$id` or a 200-character document ID.
6. **Timestamp Forgery**: Creating `/work_items/item-4` with client-forged `createdAt` instead of `request.time`.
7. **Cross-Owner Update / Read**: User B calling `get` or `update` on User A's `/work_items/item-1`.
8. **Unscoped List Scraping**: User B querying `collection('work_items')` without `where('ownerId', '==', userB.uid)`.
9. **Immutable Version Tampering**: Calling `update` or `delete` on `/work_items/item-1/versions/v1`.
10. **Hard Delete Attempt**: Calling `delete` on `/work_items/item-1` (must use soft delete via `isDeleted: true`).
11. **Value Poisoning on Update**: Updating `title` to a 500KB string or setting `tags` to 50 elements.
12. **Orphaned Timeline Event**: Creating `/work_timeline/ev-99` referencing a non-existent `itemId`.
