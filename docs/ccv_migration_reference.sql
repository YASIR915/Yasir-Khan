-- =============================================================================
-- AL-HARRAM ERP: CCV (Consolidated Challan Voucher / Summary / DC)
-- Reference Relational SQL Migration Script (PostgreSQL / SQL Server Compatible)
-- IMPORTANT: Always take a full database backup BEFORE running migrations.
-- NOTE: In the live Firebase/Firestore runtime, these structures correspond
--       to `/ccvs`, `/ccvInvoiceLocks`, `/ccvCounters`, `/ccvNotifications`,
--       `/auditLogs`, and additive `invoices.ccv` without altering existing APIs.
-- =============================================================================

-- 1. Yearly concurrency-safe sequence counter for CCV-YYYY-00001
CREATE TABLE IF NOT EXISTS ccv_counters (
  org_id VARCHAR(64) NOT NULL,
  ccv_year INT NOT NULL,
  last_sequence INT NOT NULL DEFAULT 0,
  updated_by VARCHAR(128) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (org_id, ccv_year)
);

-- 2. CCV Header table
CREATE TABLE IF NOT EXISTS ccv_headers (
  id VARCHAR(128) PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  ccv_number VARCHAR(32) NOT NULL UNIQUE,
  ccv_year INT NOT NULL,
  sequence_no INT NOT NULL,
  ccv_date DATE NOT NULL,
  area VARCHAR(120) NOT NULL,
  salesman_name VARCHAR(100) NOT NULL,
  remarks VARCHAR(500),
  status VARCHAR(32) NOT NULL CHECK (
    status IN ('Draft', 'Generated', 'Sent to Warehouse', 'Received', 'Picking', 'Ready', 'Handed Over', 'Cancelled')
  ),
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  invoice_count INT NOT NULL DEFAULT 0,
  total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  total_units DECIMAL(14,2) NOT NULL DEFAULT 0,
  total_bonus DECIMAL(14,2) NOT NULL DEFAULT 0,
  sent_to_warehouse_at TIMESTAMP NULL,
  delivered_to_warehouse_at TIMESTAMP NULL,
  seen_by_warehouse_at TIMESTAMP NULL,
  received_at TIMESTAMP NULL,
  picking_started_at TIMESTAMP NULL,
  ready_at TIMESTAMP NULL,
  cancelled_at TIMESTAMP NULL,
  cancelled_by VARCHAR(128) NULL,
  cancellation_reason VARCHAR(500) NULL,
  reopened_at TIMESTAMP NULL,
  reopened_by VARCHAR(128) NULL,
  reopen_reason VARCHAR(500) NULL,
  created_by VARCHAR(128) NOT NULL,
  created_by_name VARCHAR(100) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. CCV Details & Strict ONE INVOICE = ONE ACTIVE CCV DB Constraint
CREATE TABLE IF NOT EXISTS ccv_details (
  id VARCHAR(128) PRIMARY KEY,
  ccv_id VARCHAR(128) NOT NULL REFERENCES ccv_headers(id) ON DELETE CASCADE,
  invoice_key VARCHAR(160) NOT NULL,
  invoice_source VARCHAR(32) NOT NULL CHECK (invoice_source IN ('manual_invoice', 'distribution')),
  invoice_id VARCHAR(128) NULL,
  invoice_no VARCHAR(40) NOT NULL,
  cust_code VARCHAR(40) NOT NULL,
  cust_name VARCHAR(140) NOT NULL,
  area VARCHAR(120) NOT NULL,
  salesman_name VARCHAR(100) NOT NULL,
  amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Filtered unique index enforcing ONE INVOICE = ONE ACTIVE CCV at DB level
CREATE UNIQUE INDEX IF NOT EXISTS uq_ccv_details_active_invoice
  ON ccv_details (invoice_key)
  WHERE is_active = TRUE;

-- 4. Handover records table
CREATE TABLE IF NOT EXISTS ccv_handovers (
  id VARCHAR(128) PRIMARY KEY,
  ccv_id VARCHAR(128) NOT NULL UNIQUE REFERENCES ccv_headers(id),
  receiver_name VARCHAR(120) NOT NULL,
  receiver_type VARCHAR(20) NOT NULL CHECK (receiver_type IN ('salesman', 'staff', 'custom')),
  receiver_mobile VARCHAR(40) NULL,
  signature_data_url TEXT NULL,
  otp_code VARCHAR(16) NULL,
  handover_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  handed_over_by_uid VARCHAR(128) NOT NULL,
  handed_over_by_name VARCHAR(100) NOT NULL,
  remarks VARCHAR(300) NULL
);

-- 5. Warehouse Notifications table
CREATE TABLE IF NOT EXISTS ccv_notifications (
  id VARCHAR(128) PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  ccv_id VARCHAR(128) NOT NULL REFERENCES ccv_headers(id),
  ccv_number VARCHAR(32) NOT NULL,
  area VARCHAR(120) NOT NULL,
  salesman_name VARCHAR(100) NOT NULL,
  invoice_count INT NOT NULL,
  total_amount DECIMAL(14,2) NOT NULL,
  message VARCHAR(300) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('sent', 'delivered', 'seen')),
  sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  delivered_at TIMESTAMP NULL,
  seen_at TIMESTAMP NULL,
  seen_by_uid VARCHAR(128) NULL,
  seen_by_name VARCHAR(100) NULL,
  created_by VARCHAR(128) NOT NULL
);

-- 6. CCV Audit Logs table
CREATE TABLE IF NOT EXISTS ccv_audit_logs (
  id VARCHAR(128) PRIMARY KEY,
  ccv_id VARCHAR(128) NOT NULL REFERENCES ccv_headers(id),
  action VARCHAR(32) NOT NULL,
  actor_uid VARCHAR(128) NOT NULL,
  actor_name VARCHAR(100) NOT NULL,
  actor_role VARCHAR(20) NOT NULL,
  reason VARCHAR(500) NULL,
  details TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 7. Additive minimal column on existing invoices table (do NOT restructure existing tables)
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS ccv_id VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS ccv_number VARCHAR(32) NULL;
