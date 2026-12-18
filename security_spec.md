# Atlas ERP Security Specification (Phase 0 TDD)

## 1. Core Data & RBAC Invariants

1. **Zero Self-Escalation**: A non-bootstrapped user creating `users/{uid}` MUST NOT assign themselves `role: 'admin'` or `role: 'manager'` unless referencing a valid, `pending` `roleInvites/{inviteId}` whose `email` matches `request.auth.token.email` (with `email_verified == true`). Self-updating `role` or `status` on `users/{uid}` is strictly forbidden for non-admins.
2. **Email Verification Mandate**: Unverified accounts (`request.auth.token.email_verified != true`) are denied all read and write access across every ERP collection.
3. **PII Isolation**: User emails and phone numbers reside in `users/{userId}/private/contact` and are readable/writable ONLY by `isOwner(userId)` or `isAdmin()`.
4. **Tiered Operational Authority**:
   - **Admin**: Full RBAC control (`users` role/status updates, `roleInvites`, `settings`), destructive deletes, invoice/PO/expense approvals, voiding, and audit log reads.
   - **Manager**: Can create/update Customers, Vendors, Products, approve/receive Purchase Orders, issue/mark-paid Invoices, and approve/reject Expenses. Cannot modify `users` roles, `roleInvites`, or `settings`, and cannot delete financial records.
   - **Employee**: Can view catalog/customers/vendors/invoices/POs, create `draft` Invoices, create `draft`/`pending_approval` Purchase Orders, and submit `pending` Expense claims (`submittedBy == request.auth.uid`). Cannot approve/reject Expenses, cannot approve/receive POs, cannot issue/paid/void Invoices, cannot read `auditLogs`, and cannot modify `settings` or `users` roles.
5. **Terminal State Locking**: Once an Invoice reaches `'paid'` or `'void'`, or a PurchaseOrder reaches `'received'` or `'cancelled'`, or an Expense reaches `'reimbursed'` or `'rejected'`, non-admins are blocked from mutating the record.
6. **Temporal & Ownership Integrity**: Every `create` enforces `createdAt == request.time`, `updatedAt == request.time`, `createdBy == request.auth.uid` (or `submittedBy` / `actorUid`), and every `update` enforces immutable `createdAt`, `createdBy`, `orgId`, and `updatedAt == request.time`.
7. **Master Gate & Parent Existence**: Creating an Invoice requires `exists(/databases/.../customers/$(customerId))`; creating a PurchaseOrder requires `exists(/databases/.../vendors/$(vendorId))`; accessing `items` subcollections requires reading the parent Invoice or PurchaseOrder.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Self-Admin Registration**: Employee signs up at `/users/emp1` with `{ uid: "emp1", role: "admin", status: "active", ... }` without an admin invite -> `PERMISSION_DENIED`.
2. **Profile Role Escalation**: Existing employee updates `/users/emp1` with `{ role: "manager" }` -> `PERMISSION_DENIED`.
3. **Unverified Admin Spoof**: Token with `email: "alharramenterprises@gmail.com"` and `email_verified: false` tries to read `/settings/atlas-hq` -> `PERMISSION_DENIED`.
4. **PII Snooping**: Manager attempts `get` on `/users/emp1/private/contact` -> `PERMISSION_DENIED`.
5. **Shadow Ghost Field Injection**: Manager creates `/products/p1` with extra field `isVerified: true` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Admin attempts write to `/customers/${"A".repeat(200)}` -> `PERMISSION_DENIED`.
7. **Client Timestamp Forgery**: Employee creates `/expenses/exp1` with client-supplied `createdAt: new Date("2020-01-01")` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Employee Self-Approval**: Employee updates own `/expenses/exp1` from `status: "pending"` to `status: "approved"` -> `PERMISSION_DENIED`.
9. **Employee Invoice Issuing**: Employee creates `/invoices/inv1` with `status: "paid"` directly -> `PERMISSION_DENIED`.
10. **Terminal State Bypass**: Manager attempts to reopen a `void` invoice `/invoices/inv1` back to `draft` -> `PERMISSION_DENIED`.
11. **Orphaned Invoice**: Manager creates `/invoices/inv2` referencing nonexistent `customerId: "fake_cust_999"` -> `PERMISSION_DENIED`.
12. **Audit Log Tampering**: Manager attempts to update or delete `/auditLogs/log1` -> `PERMISSION_DENIED`.
13. **Duplicate CCV Invoice Lock Bypass**: Manager attempts to overwrite an existing `/ccvInvoiceLocks/{lockId}` for a different CCV -> `PERMISSION_DENIED`.
14. **Locked Handover Bypass**: Manager without `ccv_reopen` attempts to modify a `Handed Over` CCV or reopen without `reopenReason` -> `PERMISSION_DENIED`.

