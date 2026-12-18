# CCV Module Deployment Notes

> **BACKUP WARNING:** Before deploying updated Firestore security rules or migrating production data, export a full backup from **Backup Center** (`JSON` + `Excel`) and verify `.data/erp-state.json` (if running staff server mode) is safely archived.

## Step-by-Step Deployment Checklist

1. **Pre-Deployment Backup**
   - Sign in as Admin and open **Auto-Backup & Server Save** (`B1`) to download a full JSON snapshot.
2. **Deploy Updated Firestore Security Rules & Blueprint**
   - Validate rules: `npx eslint firestore.rules`
   - Deploy `firestore.rules` (adds `/ccvs`, `/ccvInvoiceLocks`, `/ccvCounters`, `/ccvNotifications`, `ccvLabel` in `settings`, `ccvPermissions` in `users`/`roleInvites`, and raises `allowedModules` cap to `40`).
   - *(Optional SQL mirror)*: If syncing to a relational SQL warehouse DB, run `docs/ccv_migration_reference.sql` inside a transaction after backing up.
3. **Verify Pure Engine & Integrity Tests**
   - Run `npx --yes tsx --test src/lib/ccvEngine.test.ts` (covers duplicate-invoice lock rejection, concurrent save guard, cancellation lock release, handover lock/reopen audit, and company-separated A–Z stock summary).
4. **Configure Organization Label & Staff Permissions**
   - Open **Organization Settings** (`S1`) and choose the desired CCV menu label (`CCV`, `Summary`, or `DC`).
   - Open **Team & Access Control** (`U1`) to grant/restrict CCV permissions (`Create`, `Edit`, `Cancel`, `Print`, `Handover`, `Reopen`, `Warehouse Queue`) per Manager/Staff user.
5. **Rollout & Verification**
   - Create a test CCV (`C1`), generate & send to Warehouse (`C7`), inspect Company-grouped A–Z Print/PDF (`LISKO`, `STERIES`, etc.), update picking status (`Received` -> `Picking` -> `Ready`), complete **Handover**, and confirm the handed-over CCV is locked unless reopened with a mandatory reason.
