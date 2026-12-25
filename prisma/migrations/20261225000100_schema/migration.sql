-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "platform_role" AS ENUM ('OWNER', 'ADMIN', 'SUPPORT', 'BILLING', 'READ_ONLY');

-- CreateEnum
CREATE TYPE "tenant_status" AS ENUM ('PROSPECT', 'TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "deployment_mode" AS ENUM ('CLOUD', 'HYBRID_LOCAL');

-- CreateEnum
CREATE TYPE "legal_form" AS ENUM ('PERSONNE_PHYSIQUE', 'EURL', 'SARL', 'SPA', 'SPAS', 'SNC', 'SCS', 'SCA', 'COOPERATIVE', 'EPE', 'GROUPEMENT', 'AUTRE');

-- CreateEnum
CREATE TYPE "tax_regime" AS ENUM ('REEL', 'REEL_SIMPLIFIE', 'IFU', 'EXONERE');

-- CreateEnum
CREATE TYPE "billing_cycle" AS ENUM ('MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL');

-- CreateEnum
CREATE TYPE "subscription_status" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "subscription_payment_method" AS ENUM ('CASH', 'CHECK', 'BANK_TRANSFER', 'CCP', 'CIB', 'EDAHABIA', 'BARIDIMOB');

-- CreateEnum
CREATE TYPE "subscription_payment_status" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "module_availability" AS ENUM ('GA', 'PLANNED');

-- CreateEnum
CREATE TYPE "override_state" AS ENUM ('INHERIT', 'ON', 'OFF');

-- CreateEnum
CREATE TYPE "locale" AS ENUM ('fr', 'ar', 'en');

-- CreateEnum
CREATE TYPE "legal_ruleset_status" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "contribution_fund" AS ENUM ('CNAS', 'CACOBATPH');

-- CreateEnum
CREATE TYPE "contribution_payer" AS ENUM ('EMPLOYEE', 'EMPLOYER');

-- CreateEnum
CREATE TYPE "legal_confidence" AS ENUM ('A', 'B', 'C');

-- CreateEnum
CREATE TYPE "payment_mode" AS ENUM ('CASH', 'CHECK', 'DRAFT', 'BANK_TRANSFER', 'CARD', 'CASH_BANK_DEPOSIT', 'ON_CREDIT', 'MIXED');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('INVITED', 'ACTIVE', 'LOCKED', 'DISABLED');

-- CreateEnum
CREATE TYPE "sync_node_kind" AS ENUM ('CLOUD', 'LOCAL_SERVER', 'VAN_DEVICE');

-- CreateEnum
CREATE TYPE "sync_node_status" AS ENUM ('PENDING', 'ACTIVE', 'QUARANTINED', 'RETIRED');

-- CreateEnum
CREATE TYPE "van_issue_mode" AS ENUM ('BL_THEN_FACTURE', 'DIRECT_FACTURE');

-- CreateEnum
CREATE TYPE "permission_effect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "custom_field_entity" AS ENUM ('PRODUCT', 'PARTNER', 'SALES_DOCUMENT', 'PURCHASE_DOCUMENT', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "custom_field_type" AS ENUM ('TEXT', 'LONG_TEXT', 'INTEGER', 'DECIMAL', 'BOOLEAN', 'DATE', 'SELECT', 'MULTI_SELECT');

-- CreateEnum
CREATE TYPE "print_document_kind" AS ENUM ('DEVIS', 'BC', 'BL', 'FACTURE', 'AVOIR', 'THERMAL_RECEIPT', 'LOADING_MANIFEST', 'TRANSFER_SLIP', 'PAYMENT_RECEIPT', 'CUSTOMER_STATEMENT', 'Z_REPORT', 'PAYSLIP');

-- CreateEnum
CREATE TYPE "paper_format" AS ENUM ('A4', 'A5', 'THERMAL_80', 'THERMAL_58');

-- CreateEnum
CREATE TYPE "scan_status" AS ENUM ('PENDING', 'CLEAN', 'INFECTED');

-- CreateEnum
CREATE TYPE "product_kind" AS ENUM ('GOODS', 'SERVICE');

-- CreateEnum
CREATE TYPE "product_status" AS ENUM ('ACTIVE', 'BLOCKED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "unit_dimension" AS ENUM ('COUNT', 'WEIGHT', 'VOLUME', 'LENGTH');

-- CreateEnum
CREATE TYPE "packaging_level" AS ENUM ('BASE', 'INNER', 'CARTON', 'PALLET');

-- CreateEnum
CREATE TYPE "barcode_type" AS ENUM ('EAN13', 'EAN8', 'UPCA', 'CODE128', 'ITF14', 'GS1_128', 'QR', 'INTERNAL');

-- CreateEnum
CREATE TYPE "price_list_kind" AS ENUM ('TIER', 'CLIENT');

-- CreateEnum
CREATE TYPE "promotion_kind" AS ENUM ('FREE_UNITS', 'PERCENT_DISCOUNT', 'AMOUNT_DISCOUNT');

-- CreateEnum
CREATE TYPE "partner_kind" AS ENUM ('COMPANY', 'INDIVIDUAL', 'PUBLIC_BODY', 'FOREIGN');

-- CreateEnum
CREATE TYPE "verification_kind" AS ENUM ('RC', 'NIF', 'NIS', 'AI');

-- CreateEnum
CREATE TYPE "verification_status" AS ENUM ('PENDING', 'VERIFIED', 'INVALID', 'EXPIRED');

-- CreateEnum
CREATE TYPE "credit_policy" AS ENUM ('INHERIT', 'WARN', 'BLOCK', 'UNLIMITED');

-- CreateEnum
CREATE TYPE "warehouse_kind" AS ENUM ('DEPOT', 'STORE', 'VAN', 'TRANSIT', 'QUARANTINE');

-- CreateEnum
CREATE TYPE "stock_operation_type" AS ENUM ('OPENING', 'PURCHASE_RECEIPT', 'PURCHASE_RETURN', 'SALE_ISSUE', 'SALE_RETURN', 'TRANSFER_OUT', 'TRANSFER_IN', 'VAN_LOADING', 'VAN_UNLOADING', 'ADJUSTMENT', 'INVENTORY_COUNT', 'LOSS', 'COST_REVALUATION', 'COST_ASSIGNMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "stock_operation_status" AS ENUM ('DRAFT', 'VALIDATED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "transfer_kind" AS ENUM ('INTER_WAREHOUSE', 'VAN_LOADING', 'VAN_RETURN');

-- CreateEnum
CREATE TYPE "transfer_status" AS ENUM ('DRAFT', 'IN_TRANSIT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "reservation_status" AS ENUM ('ACTIVE', 'CONSUMED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "inventory_count_status" AS ENUM ('DRAFT', 'COUNTING', 'REVIEW', 'VALIDATED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "lot_status" AS ENUM ('AVAILABLE', 'BLOCKED', 'RECALLED');

-- CreateEnum
CREATE TYPE "packaging_flow" AS ENUM ('OUT_TO_PARTNER', 'RETURNED_BY_PARTNER', 'IN_FROM_PARTNER', 'RETURNED_TO_PARTNER', 'LOSS_CHARGED', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "sales_document_type" AS ENUM ('DEVIS', 'BC', 'BL', 'FACTURE', 'AVOIR');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('DRAFT', 'VALIDATED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "invoice_kind" AS ENUM ('STANDARD', 'RECAPITULATIVE');

-- CreateEnum
CREATE TYPE "avoir_kind" AS ENUM ('FULL', 'PARTIAL');

-- CreateEnum
CREATE TYPE "avoir_reason" AS ENUM ('RETURN', 'PRICE_CORRECTION', 'QUANTITY_CORRECTION', 'DISCOUNT', 'CANCELLATION', 'OTHER');

-- CreateEnum
CREATE TYPE "sales_channel" AS ENUM ('OFFICE', 'COUNTER', 'VAN', 'PORTAL', 'RECOVERED');

-- CreateEnum
CREATE TYPE "settlement_status" AS ENUM ('UNPAID', 'PARTIAL', 'PAID');

-- CreateEnum
CREATE TYPE "cancellation_status" AS ENUM ('NONE', 'PARTIALLY_CREDITED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "fulfilment_status" AS ENUM ('NOT_APPLICABLE', 'OPEN', 'PARTIAL', 'COMPLETE', 'CLOSED');

-- CreateEnum
CREATE TYPE "document_link_kind" AS ENUM ('CONVERTS', 'INVOICES', 'CORRECTS');

-- CreateEnum
CREATE TYPE "party_role" AS ENUM ('SELLER', 'BUYER');

-- CreateEnum
CREATE TYPE "purchase_document_type" AS ENUM ('BON_COMMANDE', 'BON_RECEPTION', 'FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR');

-- CreateEnum
CREATE TYPE "ledger_side" AS ENUM ('CUSTOMER', 'SUPPLIER');

-- CreateEnum
CREATE TYPE "ledger_entry_kind" AS ENUM ('OPENING', 'FACTURE', 'BL_UNINVOICED', 'AVOIR', 'PAYMENT', 'REFUND', 'BOUNCED_CHECK', 'WRITE_OFF', 'ADJUSTMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "treasury_account_kind" AS ENUM ('CASHBOX', 'VAN_CASHBOX', 'BANK', 'CCP', 'CHECK_PORTFOLIO');

-- CreateEnum
CREATE TYPE "treasury_direction" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "treasury_transaction_kind" AS ENUM ('OPENING', 'CUSTOMER_RECEIPT', 'CUSTOMER_REFUND', 'SUPPLIER_PAYMENT', 'SUPPLIER_REFUND', 'EXPENSE', 'INTERNAL_TRANSFER', 'CHECK_DEPOSIT', 'CHECK_BOUNCED', 'BANK_FEE', 'PAYROLL', 'TAX_PAYMENT', 'CASH_DIFFERENCE', 'OTHER', 'REVERSAL');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('DRAFT', 'VALIDATED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "instrument_kind" AS ENUM ('CHEQUE', 'EFFET');

-- CreateEnum
CREATE TYPE "instrument_direction" AS ENUM ('RECEIVED', 'ISSUED');

-- CreateEnum
CREATE TYPE "instrument_status" AS ENUM ('RECU', 'REMIS_EN_BANQUE', 'ENCAISSE', 'IMPAYE', 'RESTITUE', 'ENDOSSE', 'ANNULE');

-- CreateEnum
CREATE TYPE "schedule_status" AS ENUM ('PLANNED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "closing_line_kind" AS ENUM ('PAYMENT_MODE', 'TRANSACTION_KIND', 'TVA_RATE', 'SERIES');

-- CreateEnum
CREATE TYPE "cash_session_status" AS ENUM ('OPEN', 'COUNTING', 'CLOSED');

-- CreateEnum
CREATE TYPE "numbered_document" AS ENUM ('DEVIS', 'BC', 'BL', 'FACTURE', 'AVOIR', 'BON_COMMANDE', 'BON_RECEPTION', 'FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR', 'PAYMENT_RECEIPT', 'PAYMENT_OUT', 'STOCK_OPERATION', 'STOCK_TRANSFER', 'INVENTORY_COUNT');

-- CreateEnum
CREATE TYPE "series_status" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "chain_status" AS ENUM ('ACTIVE', 'CLOSED', 'QUARANTINED');

-- CreateEnum
CREATE TYPE "chain_record_type" AS ENUM ('SALES_DOCUMENT', 'PURCHASE_DOCUMENT', 'STOCK_OPERATION', 'TREASURY_TRANSACTION', 'DAILY_CLOSING', 'PAYROLL_RUN', 'G50_FILING', 'ACCOUNTING_PERIOD_LOCK', 'CHAIN_EVENT');

-- CreateEnum
CREATE TYPE "tax_entry_kind" AS ENUM ('TVA_COLLECTED', 'TVA_DEDUCTIBLE', 'TVA_REGULARISATION', 'STAMP_DUTY', 'IRG_WITHHELD');

-- CreateEnum
CREATE TYPE "tax_source" AS ENUM ('SALES_DOCUMENT', 'PURCHASE_DOCUMENT', 'PAYMENT', 'PAYROLL_RUN', 'EXPENSE', 'IMPORT_CHARGE', 'MANUAL');

-- CreateEnum
CREATE TYPE "filing_status" AS ENUM ('OPEN', 'READY', 'FILED');

-- CreateEnum
CREATE TYPE "non_deductible_reason" AS ENUM ('CASH_OVER_LIMIT', 'EXEMPT_USE', 'MISSING_IDENTITY', 'PRORATA', 'EXPIRED');

-- CreateEnum
CREATE TYPE "tax_statement_kind" AS ENUM ('CLIENT_ANNUAL_ETAT_104', 'CLIENT_MONTHLY', 'SUPPLIER_MONTHLY');

-- CreateEnum
CREATE TYPE "chain_event_kind" AS ENUM ('RESTORE', 'NODE_RETIREMENT', 'RECOVERED_IMPORT');

-- CreateEnum
CREATE TYPE "export_status" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "verification_result" AS ENUM ('VALID', 'BROKEN');

-- CreateEnum
CREATE TYPE "tour_status" AS ENUM ('PLANNED', 'LOADED', 'OPEN', 'RETURNED', 'RECONCILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "visit_outcome" AS ENUM ('PENDING', 'SALE', 'COLLECTION_ONLY', 'NO_SALE', 'CLOSED_SHOP', 'SKIPPED');

-- CreateEnum
CREATE TYPE "reconciliation_status" AS ENUM ('DRAFT', 'VALIDATED');

-- CreateEnum
CREATE TYPE "commission_basis" AS ENUM ('COLLECTED_AMOUNT', 'COLLECTED_MARGIN');

-- CreateEnum
CREATE TYPE "commission_status" AS ENUM ('DRAFT', 'VALIDATED', 'PAID');

-- CreateEnum
CREATE TYPE "import_file_status" AS ENUM ('OPEN', 'IN_TRANSIT', 'CUSTOMS', 'RECEIVED', 'COSTED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "incoterm" AS ENUM ('EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP');

-- CreateEnum
CREATE TYPE "import_charge_kind" AS ENUM ('FREIGHT', 'INSURANCE', 'CUSTOMS_DUTY', 'CUSTOMS_TVA', 'CUSTOMS_OTHER', 'TRANSIT', 'PORT', 'DEMURRAGE', 'BANK_FEE', 'INLAND_TRANSPORT', 'OTHER');

-- CreateEnum
CREATE TYPE "allocation_key" AS ENUM ('VALUE', 'WEIGHT', 'VOLUME', 'QUANTITY');

-- CreateEnum
CREATE TYPE "contract_type" AS ENUM ('CDI', 'CDD', 'APPRENTICESHIP', 'CTA', 'PART_TIME', 'OTHER');

-- CreateEnum
CREATE TYPE "marital_status" AS ENUM ('SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED');

-- CreateEnum
CREATE TYPE "pay_item_kind" AS ENUM ('EARNING', 'DEDUCTION', 'EMPLOYER_CHARGE', 'INFORMATION');

-- CreateEnum
CREATE TYPE "pay_item_method" AS ENUM ('FIXED', 'RATE_OF_BASE', 'UNITS_TIMES_RATE', 'FORMULA');

-- CreateEnum
CREATE TYPE "payroll_run_status" AS ENUM ('DRAFT', 'CALCULATED', 'VALIDATED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "leave_kind" AS ENUM ('ANNUAL', 'SICK', 'MATERNITY', 'UNPAID', 'EXCEPTIONAL', 'RECUPERATION');

-- CreateEnum
CREATE TYPE "leave_status" AS ENUM ('REQUESTED', 'APPROVED', 'REFUSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "hr_declaration_kind" AS ENUM ('CNAS_MONTHLY', 'CACOBATPH', 'DAS', 'ATS', 'IRG');

-- CreateEnum
CREATE TYPE "gl_account_type" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "journal_kind" AS ENUM ('SALES', 'PURCHASES', 'CASH', 'BANK', 'PAYROLL', 'OD', 'OPENING', 'CLOSING');

-- CreateEnum
CREATE TYPE "journal_entry_status" AS ENUM ('DRAFT', 'POSTED');

-- CreateEnum
CREATE TYPE "period_status" AS ENUM ('OPEN', 'CLOSED', 'LOCKED');

-- CreateEnum
CREATE TYPE "posting_source" AS ENUM ('SALES_DOCUMENT', 'PURCHASE_DOCUMENT', 'TREASURY_TRANSACTION', 'PAYROLL_RUN', 'STOCK_OPERATION', 'MANUAL');

-- CreateEnum
CREATE TYPE "alert_channel_kind" AS ENUM ('IN_APP', 'TELEGRAM', 'WHATSAPP', 'WEBHOOK', 'EMAIL');

-- CreateEnum
CREATE TYPE "alert_severity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "envelope_status" AS ENUM ('RECEIVED', 'APPLIED', 'QUARANTINED', 'RELAYED');

-- CreateEnum
CREATE TYPE "anomaly_kind" AS ENUM ('CREDIT_LIMIT_EXCEEDED', 'NEGATIVE_STOCK', 'PRICE_BELOW_MINIMUM', 'UNKNOWN_PARTNER', 'CLOSED_PERIOD', 'CLOCK_SKEW', 'OTHER');

-- CreateEnum
CREATE TYPE "anomaly_status" AS ENUM ('OPEN', 'ACCEPTED', 'CORRECTED');

-- CreateEnum
CREATE TYPE "change_operation" AS ENUM ('UPSERT', 'DELETE');

-- CreateTable
CREATE TABLE "platform_users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "full_name" VARCHAR(160) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "role" "platform_role" NOT NULL,
    "mfa_secret_enc" TEXT,
    "mfa_enabled_at" TIMESTAMPTZ(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_sessions" (
    "id" UUID NOT NULL,
    "platform_user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "ip_address" VARCHAR(45),
    "user_agent" VARCHAR(400),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_audit_logs" (
    "id" UUID NOT NULL,
    "platform_user_id" UUID,
    "tenant_id" UUID,
    "action" VARCHAR(120) NOT NULL,
    "entity_type" VARCHAR(80) NOT NULL,
    "entity_id" UUID,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip_address" VARCHAR(45),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(63) NOT NULL,
    "display_name" VARCHAR(200) NOT NULL,
    "status" "tenant_status" NOT NULL DEFAULT 'TRIAL',
    "deployment_mode" "deployment_mode" NOT NULL DEFAULT 'CLOUD',
    "preset_id" UUID,
    "wilaya_id" UUID,
    "contact_name" VARCHAR(160),
    "contact_phone" VARCHAR(30),
    "contact_email" VARCHAR(254),
    "default_locale" "locale" NOT NULL DEFAULT 'fr',
    "timezone" VARCHAR(60) NOT NULL DEFAULT 'Africa/Algiers',
    "trial_ends_at" TIMESTAMPTZ(3),
    "suspended_at" TIMESTAMPTZ(3),
    "suspension_reason" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "internal_notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name_fr" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160) NOT NULL,
    "preset_id" UUID NOT NULL,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_prices" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "billing_cycle" "billing_cycle" NOT NULL,
    "amount_ht" DECIMAL(18,4) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "status" "subscription_status" NOT NULL,
    "billing_cycle" "billing_cycle" NOT NULL,
    "amount_ht" DECIMAL(18,4) NOT NULL,
    "started_on" DATE NOT NULL,
    "current_period_start" DATE NOT NULL,
    "current_period_end" DATE NOT NULL,
    "renews_on" DATE,
    "grace_days" INTEGER NOT NULL DEFAULT 14,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancellation_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "method" "subscription_payment_method" NOT NULL,
    "status" "subscription_payment_status" NOT NULL DEFAULT 'PENDING',
    "amount" DECIMAL(18,4) NOT NULL,
    "paid_on" DATE NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "reference" VARCHAR(120),
    "proof_storage_key" VARCHAR(400),
    "recorded_by_id" UUID NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules" (
    "key" VARCHAR(60) NOT NULL,
    "name_fr" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160) NOT NULL,
    "description_fr" TEXT,
    "description_ar" TEXT,
    "is_core" BOOLEAN NOT NULL DEFAULT false,
    "availability" "module_availability" NOT NULL DEFAULT 'GA',
    "default_enabled" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "module_dependencies" (
    "module_key" VARCHAR(60) NOT NULL,
    "requires_key" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "module_dependencies_pkey" PRIMARY KEY ("module_key","requires_key")
);

-- CreateTable
CREATE TABLE "micro_flags" (
    "key" VARCHAR(80) NOT NULL,
    "module_key" VARCHAR(60) NOT NULL,
    "name_fr" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200) NOT NULL,
    "description_fr" TEXT,
    "description_ar" TEXT,
    "default_enabled" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "micro_flags_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "quota_definitions" (
    "key" VARCHAR(60) NOT NULL,
    "name_fr" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160) NOT NULL,
    "unit" VARCHAR(20) NOT NULL,
    "is_monthly" BOOLEAN NOT NULL DEFAULT false,
    "default_limit" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quota_definitions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "presets" (
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name_fr" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160) NOT NULL,
    "description_fr" TEXT,
    "description_ar" TEXT,
    "parent_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "presets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "preset_modules" (
    "id" UUID NOT NULL,
    "preset_id" UUID NOT NULL,
    "module_key" VARCHAR(60) NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "preset_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "preset_flags" (
    "id" UUID NOT NULL,
    "preset_id" UUID NOT NULL,
    "flag_key" VARCHAR(80) NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "preset_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "preset_quotas" (
    "id" UUID NOT NULL,
    "preset_id" UUID NOT NULL,
    "quota_key" VARCHAR(60) NOT NULL,
    "limit_value" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "preset_quotas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_module_overrides" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "module_key" VARCHAR(60) NOT NULL,
    "state" "override_state" NOT NULL,
    "expires_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "set_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_module_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_flag_overrides" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "flag_key" VARCHAR(80) NOT NULL,
    "state" "override_state" NOT NULL,
    "expires_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "set_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_flag_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_quota_overrides" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quota_key" VARCHAR(60) NOT NULL,
    "limit_value" BIGINT,
    "expires_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "set_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_quota_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entitlement_snapshots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "modules" JSONB NOT NULL,
    "flags" JSONB NOT NULL,
    "quotas" JSONB NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entitlement_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quota_usages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quota_key" VARCHAR(60) NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "used" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quota_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "license_signing_keys" (
    "id" UUID NOT NULL,
    "key_id" VARCHAR(60) NOT NULL,
    "public_key_pem" TEXT NOT NULL,
    "active_from" TIMESTAMPTZ(3) NOT NULL,
    "retired_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "license_signing_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "licenses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "signing_key_id" UUID NOT NULL,
    "snapshot_id" UUID NOT NULL,
    "serial" VARCHAR(60) NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "token" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "grace_days" INTEGER NOT NULL DEFAULT 14,
    "issued_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "licenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "license_revocations" (
    "id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "revoked_by_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "license_revocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publisher_commitments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "app_version" VARCHAR(40) NOT NULL,
    "document_storage_key" VARCHAR(400) NOT NULL,
    "document_sha256" CHAR(64) NOT NULL,
    "issued_on" DATE NOT NULL,
    "issued_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publisher_commitments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "impersonation_sessions" (
    "id" UUID NOT NULL,
    "platform_user_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "ip_address" VARCHAR(45),
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "impersonation_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wilayas" (
    "id" UUID NOT NULL,
    "code" VARCHAR(2) NOT NULL,
    "name_fr" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wilayas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "communes" (
    "id" UUID NOT NULL,
    "wilaya_id" UUID NOT NULL,
    "postal_code" VARCHAR(5),
    "name_fr" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "communes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "currencies" (
    "code" VARCHAR(3) NOT NULL,
    "name_fr" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "symbol" VARCHAR(8) NOT NULL,
    "decimals" INTEGER NOT NULL DEFAULT 2,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "currencies_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "legal_rulesets" (
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "title_fr" VARCHAR(240) NOT NULL,
    "title_ar" VARCHAR(240) NOT NULL,
    "legal_reference" TEXT NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "status" "legal_ruleset_status" NOT NULL DEFAULT 'DRAFT',
    "content_sha256" CHAR(64),
    "supersedes_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "published_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_rulesets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_tva_rates" (
    "id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "rate" DECIMAL(9,4) NOT NULL,
    "is_exempt" BOOLEAN NOT NULL DEFAULT false,
    "legal_mention_fr" TEXT,
    "legal_mention_ar" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_tva_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_stamp_brackets" (
    "id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "lower_exclusive" DECIMAL(18,4) NOT NULL,
    "upper_inclusive" DECIMAL(18,4),
    "duty_per_tranche" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_stamp_brackets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_irg_brackets" (
    "id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "lower_exclusive" DECIMAL(18,4) NOT NULL,
    "upper_inclusive" DECIMAL(18,4),
    "rate" DECIMAL(9,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_irg_brackets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_contribution_rates" (
    "id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "scheme" VARCHAR(40) NOT NULL,
    "payer" "contribution_payer" NOT NULL,
    "rate" DECIMAL(9,4) NOT NULL,
    "base_code" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_contribution_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_parameters" (
    "id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "value_numeric" DECIMAL(18,4),
    "value_text" TEXT,
    "legal_reference" TEXT,
    "confidence" "legal_confidence" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_payment_modes" (
    "id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "mode" "payment_mode" NOT NULL,
    "is_stampable" BOOLEAN NOT NULL,
    "requires_reference" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_payment_modes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_g50_lines" (
    "id" UUID NOT NULL,
    "ruleset_id" UUID NOT NULL,
    "internal_key" VARCHAR(60) NOT NULL,
    "official_code" VARCHAR(30),
    "label_fr" VARCHAR(240) NOT NULL,
    "label_ar" VARCHAR(240) NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_g50_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dossiers" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "legal_name" VARCHAR(240) NOT NULL,
    "legal_name_ar" VARCHAR(240),
    "trade_name" VARCHAR(240),
    "legal_form" "legal_form" NOT NULL,
    "tax_regime" "tax_regime" NOT NULL DEFAULT 'REEL',
    "activity_label" VARCHAR(240),
    "activity_code" VARCHAR(20),
    "share_capital" DECIMAL(18,4),
    "rc" VARCHAR(30) NOT NULL,
    "nif" VARCHAR(20) NOT NULL,
    "nis" VARCHAR(20) NOT NULL,
    "ai" VARCHAR(20) NOT NULL,
    "address" TEXT NOT NULL,
    "address_ar" TEXT,
    "commune_id" UUID,
    "wilaya_id" UUID NOT NULL,
    "phone" VARCHAR(60),
    "email" VARCHAR(254),
    "website" VARCHAR(200),
    "stamp_refund_reduces_g50" BOOLEAN NOT NULL DEFAULT false,
    "closing_grace_time" VARCHAR(5) NOT NULL DEFAULT '12:00',
    "tax_office" VARCHAR(160),
    "cnas_employer_number" VARCHAR(30),
    "cacobatph_number" VARCHAR(30),
    "van_issue_mode" "van_issue_mode" NOT NULL DEFAULT 'BL_THEN_FACTURE',
    "bl_authorization_no" VARCHAR(80),
    "bl_authorization_date" DATE,
    "home_node_id" UUID,
    "logo_file_id" UUID,
    "fiscal_year_start_month" INTEGER NOT NULL DEFAULT 1,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dossiers_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "dossier_prorata" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "rate" DECIMAL(9,4) NOT NULL DEFAULT 100,
    "is_definitive" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dossier_prorata_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "establishments" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160),
    "address" TEXT NOT NULL,
    "address_ar" TEXT,
    "commune_id" UUID,
    "wilaya_id" UUID NOT NULL,
    "phone" VARCHAR(60),
    "nis" VARCHAR(20),
    "ai" VARCHAR(20),
    "is_head_office" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "establishments_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "users" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "username" VARCHAR(80) NOT NULL,
    "email" VARCHAR(254),
    "phone" VARCHAR(30),
    "full_name" VARCHAR(160) NOT NULL,
    "full_name_ar" VARCHAR(160),
    "password_hash" VARCHAR(255) NOT NULL,
    "pin_hash" VARCHAR(255),
    "mfa_secret_enc" TEXT,
    "locale" "locale" NOT NULL DEFAULT 'fr',
    "status" "user_status" NOT NULL DEFAULT 'INVITED',
    "is_tenant_owner" BOOLEAN NOT NULL DEFAULT false,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "failed_logins" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "preferences" JSONB NOT NULL DEFAULT '{}',
    "disabled_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "key" VARCHAR(120) NOT NULL,
    "module_key" VARCHAR(60) NOT NULL,
    "name_fr" VARCHAR(200) NOT NULL,
    "name_ar" VARCHAR(200) NOT NULL,
    "is_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "roles" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(60) NOT NULL,
    "name_fr" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_key" VARCHAR(120) NOT NULL,
    "effect" "permission_effect" NOT NULL DEFAULT 'ALLOW',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "scope_dossier_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "user_warehouse_access" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "can_issue" BOOLEAN NOT NULL DEFAULT true,
    "can_receive" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_warehouse_access_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sync_nodes" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" "sync_node_kind" NOT NULL,
    "status" "sync_node_status" NOT NULL DEFAULT 'PENDING',
    "public_key" TEXT NOT NULL,
    "fingerprint_hash" CHAR(64),
    "license_id" UUID,
    "app_version" VARCHAR(40),
    "last_node_seq" BIGINT NOT NULL DEFAULT 0,
    "last_seen_at" TIMESTAMPTZ(3),
    "last_sync_at" TIMESTAMPTZ(3),
    "quarantine_reason" TEXT,
    "retired_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_nodes_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "user_sessions" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "node_id" UUID,
    "refresh_token_hash" CHAR(64) NOT NULL,
    "ip_address" VARCHAR(45),
    "user_agent" VARCHAR(400),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "scope_dossier_id" UUID,
    "user_id" UUID,
    "impersonation_session_id" UUID,
    "node_id" UUID,
    "action" VARCHAR(120) NOT NULL,
    "entity_type" VARCHAR(80) NOT NULL,
    "entity_id" UUID,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip_address" VARCHAR(45),
    "request_id" VARCHAR(80),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "custom_field_definitions" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "entity" "custom_field_entity" NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "type" "custom_field_type" NOT NULL,
    "label_fr" VARCHAR(160) NOT NULL,
    "label_ar" VARCHAR(160) NOT NULL,
    "options" JSONB,
    "validation" JSONB,
    "default_value" JSONB,
    "is_required" BOOLEAN NOT NULL DEFAULT false,
    "show_in_list" BOOLEAN NOT NULL DEFAULT false,
    "show_on_print" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "custom_field_definitions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "print_templates" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "scope_dossier_id" UUID,
    "kind" "print_document_kind" NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "paper" "paper_format" NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "print_templates_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "print_template_versions" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "html" TEXT NOT NULL,
    "css" TEXT NOT NULL,
    "published_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "print_template_versions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stored_files" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "storage_key" VARCHAR(400) NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "scan_status" "scan_status" NOT NULL DEFAULT 'PENDING',
    "uploaded_by_id" UUID,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "entity_type" VARCHAR(80) NOT NULL,
    "entity_id" UUID NOT NULL,
    "label" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "units" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(12) NOT NULL,
    "name_fr" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "dimension" "unit_dimension" NOT NULL,
    "allows_decimals" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "units_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "product_families" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name_fr" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160),
    "parent_id" UUID,
    "min_margin_rate" DECIMAL(9,4),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_families_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "brands" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "products" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sku" VARCHAR(60) NOT NULL,
    "kind" "product_kind" NOT NULL DEFAULT 'GOODS',
    "name_fr" VARCHAR(240) NOT NULL,
    "name_ar" VARCHAR(240),
    "family_id" UUID,
    "brand_id" UUID,
    "base_unit_id" UUID NOT NULL,
    "tva_code" VARCHAR(20) NOT NULL,
    "tracks_lots" BOOLEAN NOT NULL DEFAULT false,
    "shelf_life_days" INTEGER,
    "min_margin_rate" DECIMAL(9,4),
    "min_stock" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "max_stock" DECIMAL(18,4),
    "hs_code" VARCHAR(20),
    "origin_country" VARCHAR(2),
    "image_id" UUID,
    "status" "product_status" NOT NULL DEFAULT 'ACTIVE',
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "products_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "product_packagings" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "level" "packaging_level" NOT NULL,
    "name_fr" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80),
    "contains_id" UUID,
    "contains_quantity" DECIMAL(18,8) NOT NULL DEFAULT 1,
    "base_quantity" DECIMAL(18,8) NOT NULL,
    "gross_weight_kg" DECIMAL(18,4),
    "volume_m3" DECIMAL(18,4),
    "is_sales_default" BOOLEAN NOT NULL DEFAULT false,
    "is_purchase_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_packagings_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "product_barcodes" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "packaging_id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "type" "barcode_type" NOT NULL DEFAULT 'EAN13',
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_barcodes_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "price_tiers" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name_fr" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_tiers_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "price_lists" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "kind" "price_list_kind" NOT NULL,
    "tier_id" UUID,
    "partner_id" UUID,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_lists_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "price_list_items" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "price_list_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "packaging_id" UUID NOT NULL,
    "min_quantity" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "unit_price_ht" DECIMAL(18,4) NOT NULL,
    "discount_rate" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_list_items_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "promotions" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name_fr" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160),
    "kind" "promotion_kind" NOT NULL,
    "tier_id" UUID,
    "partner_id" UUID,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "promotion_rules" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "product_id" UUID,
    "family_id" UUID,
    "packaging_id" UUID,
    "buy_quantity" DECIMAL(18,4) NOT NULL,
    "free_product_id" UUID,
    "free_packaging_id" UUID,
    "free_quantity" DECIMAL(18,4),
    "discount_value" DECIMAL(18,4),
    "is_repeatable" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotion_rules_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "partners" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "kind" "partner_kind" NOT NULL DEFAULT 'COMPANY',
    "is_customer" BOOLEAN NOT NULL DEFAULT false,
    "is_supplier" BOOLEAN NOT NULL DEFAULT false,
    "legal_name" VARCHAR(240) NOT NULL,
    "legal_name_ar" VARCHAR(240),
    "trade_name" VARCHAR(240),
    "legal_form" "legal_form",
    "rc" VARCHAR(30),
    "nif" VARCHAR(20),
    "nis" VARCHAR(20),
    "ai" VARCHAR(20),
    "dgi_registration_no" VARCHAR(40),
    "activity_label" VARCHAR(240),
    "address" TEXT,
    "address_ar" TEXT,
    "commune_id" UUID,
    "wilaya_id" UUID,
    "phone" VARCHAR(60),
    "whatsapp" VARCHAR(30),
    "email" VARCHAR(254),
    "latitude" VARCHAR(20),
    "longitude" VARCHAR(20),
    "tva_exempt" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "partner_contacts" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "full_name" VARCHAR(160) NOT NULL,
    "job_title" VARCHAR(120),
    "phone" VARCHAR(60),
    "email" VARCHAR(254),
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_contacts_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "partner_tax_exemptions" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "certificate_number" VARCHAR(80) NOT NULL,
    "issued_on" DATE NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE NOT NULL,
    "file_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_tax_exemptions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "partner_verifications" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "kind" "verification_kind" NOT NULL,
    "checked_value" VARCHAR(40) NOT NULL,
    "status" "verification_status" NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "checked_by_id" UUID,
    "method" VARCHAR(80) NOT NULL,
    "proof_file_id" UUID,
    "expires_on" DATE,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_verifications_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "customer_accounts" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "price_tier_id" UUID,
    "sales_rep_id" UUID,
    "territory_id" UUID,
    "is_regular" BOOLEAN NOT NULL DEFAULT false,
    "credit_limit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credit_policy" "credit_policy" NOT NULL DEFAULT 'INHERIT',
    "payment_term_days" INTEGER NOT NULL DEFAULT 0,
    "max_overdue_days" INTEGER,
    "is_blocked" BOOLEAN NOT NULL DEFAULT false,
    "blocked_reason" TEXT,
    "flagged_for_bounced_check" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_accounts_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "supplier_accounts" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "payment_term_days" INTEGER NOT NULL DEFAULT 0,
    "lead_time_days" INTEGER,
    "is_blocked" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_accounts_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "supplier_products" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "packaging_id" UUID,
    "supplier_sku" VARCHAR(80),
    "last_price_ht" DECIMAL(18,4),
    "last_purchased_on" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_products_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "establishment_id" UUID,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160),
    "kind" "warehouse_kind" NOT NULL DEFAULT 'DEPOT',
    "address" TEXT,
    "manager_id" UUID,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "product_lots" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_number" VARCHAR(80) NOT NULL,
    "supplier_id" UUID,
    "production_date" DATE,
    "expiry_date" DATE,
    "status" "lot_status" NOT NULL DEFAULT 'AVAILABLE',
    "blocked_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_lots_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stock_operations" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "type" "stock_operation_type" NOT NULL,
    "status" "stock_operation_status" NOT NULL DEFAULT 'DRAFT',
    "number" VARCHAR(60),
    "series_id" UUID,
    "number_value" BIGINT,
    "operation_date" DATE NOT NULL,
    "sales_document_id" UUID,
    "purchase_document_id" UUID,
    "transfer_id" UUID,
    "inventory_count_id" UUID,
    "reverses_id" UUID,
    "reason" TEXT,
    "created_by_id" UUID,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_operations_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "operation_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_id" UUID,
    "packaging_id" UUID,
    "packaging_quantity" DECIMAL(18,4),
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_cost" DECIMAL(18,4),
    "value" DECIMAL(18,4),
    "quantity_after" DECIMAL(18,4),
    "value_after" DECIMAL(18,4),
    "pmp_after" DECIMAL(18,4),
    "cost_of_id" UUID,
    "replaces_cost_id" UUID,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "sales_line_id" UUID,
    "purchase_line_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stock_levels" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_id" UUID,
    "quantity_on_hand" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "quantity_reserved" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_levels_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "product_costs" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity_on_hand" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stock_value" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "pmp" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "last_purchase_cost" DECIMAL(18,4),
    "last_movement_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_costs_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stock_thresholds" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "min_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reorder_quantity" DECIMAL(18,4),
    "max_quantity" DECIMAL(18,4),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_thresholds_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stock_reservations" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sales_line_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_id" UUID,
    "quantity" DECIMAL(18,4) NOT NULL,
    "consumed_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "status" "reservation_status" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_reservations_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stock_transfers" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "transfer_kind" NOT NULL DEFAULT 'INTER_WAREHOUSE',
    "status" "transfer_status" NOT NULL DEFAULT 'DRAFT',
    "number" VARCHAR(60),
    "series_id" UUID,
    "number_value" BIGINT,
    "from_warehouse_id" UUID NOT NULL,
    "to_warehouse_id" UUID NOT NULL,
    "tour_id" UUID,
    "transfer_date" DATE NOT NULL,
    "shipped_at" TIMESTAMPTZ(3),
    "shipped_by_id" UUID,
    "received_at" TIMESTAMPTZ(3),
    "received_by_id" UUID,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "stock_transfer_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "packaging_id" UUID NOT NULL,
    "lot_id" UUID,
    "packaging_quantity" DECIMAL(18,4) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "received_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "discrepancy_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "inventory_counts" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "number" VARCHAR(60),
    "series_id" UUID,
    "number_value" BIGINT,
    "warehouse_id" UUID NOT NULL,
    "status" "inventory_count_status" NOT NULL DEFAULT 'DRAFT',
    "count_date" DATE NOT NULL,
    "is_partial" BOOLEAN NOT NULL DEFAULT false,
    "validated_at" TIMESTAMPTZ(3),
    "validated_by_id" UUID,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_counts_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "inventory_count_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_id" UUID,
    "expected_quantity" DECIMAL(18,4) NOT NULL,
    "counted_quantity" DECIMAL(18,4),
    "unit_cost" DECIMAL(18,4) NOT NULL,
    "counted_by_id" UUID,
    "counted_at" TIMESTAMPTZ(3),
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_count_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "returnable_packagings" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name_fr" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120),
    "deposit_amount" DECIMAL(18,4) NOT NULL,
    "product_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "returnable_packagings_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "product_returnables" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "product_packaging_id" UUID NOT NULL,
    "returnable_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_returnables_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "packaging_deposit_movements" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "returnable_id" UUID NOT NULL,
    "flow" "packaging_flow" NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_deposit" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "occurred_on" DATE NOT NULL,
    "sales_document_id" UUID,
    "purchase_document_id" UUID,
    "tour_id" UUID,
    "reverses_id" UUID,
    "created_by_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "packaging_deposit_movements_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "packaging_deposit_balances" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "returnable_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "packaging_deposit_balances_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_documents" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "type" "sales_document_type" NOT NULL,
    "status" "document_status" NOT NULL DEFAULT 'DRAFT',
    "draft_ref" VARCHAR(40),
    "series_id" UUID,
    "fiscal_year" INTEGER,
    "number_value" BIGINT,
    "number" VARCHAR(60),
    "invoice_kind" "invoice_kind",
    "avoir_kind" "avoir_kind",
    "avoir_reason" "avoir_reason",
    "corrects_id" UUID,
    "issue_date" DATE NOT NULL,
    "due_date" DATE,
    "valid_until" DATE,
    "delivery_date" DATE,
    "period_start" DATE,
    "period_end" DATE,
    "channel" "sales_channel" NOT NULL DEFAULT 'OFFICE',
    "establishment_id" UUID,
    "partner_id" UUID NOT NULL,
    "warehouse_id" UUID,
    "sales_rep_id" UUID,
    "tour_id" UUID,
    "price_tier_id" UUID,
    "ruleset_id" UUID,
    "payment_mode" "payment_mode",
    "payment_reference" VARCHAR(120),
    "bl_authorization_no" VARCHAR(80),
    "bl_authorization_date" DATE,
    "delivery_address" TEXT,
    "vehicle_plate" VARCHAR(30),
    "driver_name" VARCHAR(160),
    "driver_id_number" VARCHAR(40),
    "customer_order_ref" VARCHAR(80),
    "gross_ht" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "line_discount_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "global_discount_rate" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "global_discount_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_ht" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_tva" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_ttc" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stamp_duty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "packaging_deposit_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "net_payable" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "amount_in_words_fr" TEXT,
    "amount_in_words_ar" TEXT,
    "below_margin_approved_by_id" UUID,
    "credit_override_by_id" UUID,
    "override_reason" TEXT,
    "notes" TEXT,
    "internal_notes" TEXT,
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "print_template_version_id" UUID,
    "created_by_id" UUID,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "discarded_at" TIMESTAMPTZ(3),
    "discard_reason" TEXT,
    "cost_total" DECIMAL(18,4),
    "margin_total" DECIMAL(18,4),
    "settled_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credited_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "settlement_status" "settlement_status" NOT NULL DEFAULT 'UNPAID',
    "cancellation_status" "cancellation_status" NOT NULL DEFAULT 'NONE',
    "fulfilment_status" "fulfilment_status" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "print_count" INTEGER NOT NULL DEFAULT 0,
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_documents_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_document_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID,
    "packaging_id" UUID,
    "warehouse_id" UUID,
    "description" TEXT NOT NULL,
    "description_ar" TEXT,
    "packaging_label" VARCHAR(80),
    "packaging_quantity" DECIMAL(18,4) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_price_ht" DECIMAL(18,4) NOT NULL,
    "price_list_item_id" UUID,
    "discount_rate" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "discount_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "is_free_goods" BOOLEAN NOT NULL DEFAULT false,
    "promotion_id" UUID,
    "free_for_line_id" UUID,
    "global_discount_share" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "line_ht" DECIMAL(18,4) NOT NULL,
    "tva_code" VARCHAR(20) NOT NULL,
    "tva_rate" DECIMAL(9,4) NOT NULL,
    "unit_cost" DECIMAL(18,4),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_document_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_line_lots" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "is_manual_choice" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_line_lots_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_document_taxes" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "tva_code" VARCHAR(20) NOT NULL,
    "tva_rate" DECIMAL(9,4) NOT NULL,
    "base_ht" DECIMAL(18,4) NOT NULL,
    "tva_amount" DECIMAL(18,4) NOT NULL,
    "exemption_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_document_taxes_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_document_parties" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "role" "party_role" NOT NULL,
    "legal_name" VARCHAR(240) NOT NULL,
    "legal_name_ar" VARCHAR(240),
    "legal_form" VARCHAR(60),
    "activity" VARCHAR(240),
    "address" TEXT NOT NULL,
    "address_ar" TEXT,
    "rc" VARCHAR(30),
    "nif" VARCHAR(20),
    "nis" VARCHAR(20),
    "ai" VARCHAR(20),
    "share_capital" DECIMAL(18,4),
    "phone" VARCHAR(60),
    "bank_account" VARCHAR(60),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_document_parties_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_document_links" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "kind" "document_link_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_document_links_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_line_links" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "source_line_id" UUID NOT NULL,
    "target_line_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_line_links_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "document_prints" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "template_version_id" UUID,
    "copy_no" INTEGER NOT NULL,
    "channel" VARCHAR(20) NOT NULL,
    "user_id" UUID,
    "printed_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_prints_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "purchase_documents" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "type" "purchase_document_type" NOT NULL,
    "status" "document_status" NOT NULL DEFAULT 'DRAFT',
    "draft_ref" VARCHAR(40),
    "series_id" UUID,
    "fiscal_year" INTEGER,
    "number_value" BIGINT,
    "number" VARCHAR(60),
    "supplier_number" VARCHAR(80),
    "supplier_date" DATE,
    "corrects_id" UUID,
    "issue_date" DATE NOT NULL,
    "due_date" DATE,
    "expected_on" DATE,
    "establishment_id" UUID,
    "partner_id" UUID NOT NULL,
    "warehouse_id" UUID,
    "import_file_id" UUID,
    "ruleset_id" UUID,
    "payment_mode" "payment_mode",
    "currency_code" VARCHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,8) NOT NULL DEFAULT 1,
    "total_ht" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "discount_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_tva" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_ttc" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stamp_duty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "packaging_deposit_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "net_payable" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "supplier_rc" VARCHAR(30),
    "supplier_nif" VARCHAR(20),
    "supplier_legal_name" VARCHAR(240),
    "scan_file_id" UUID,
    "notes" TEXT,
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "created_by_id" UUID,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "discarded_at" TIMESTAMPTZ(3),
    "discard_reason" TEXT,
    "settled_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credited_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "settlement_status" "settlement_status" NOT NULL DEFAULT 'UNPAID',
    "cancellation_status" "cancellation_status" NOT NULL DEFAULT 'NONE',
    "fulfilment_status" "fulfilment_status" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_documents_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "purchase_document_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID,
    "packaging_id" UUID,
    "warehouse_id" UUID,
    "description" TEXT NOT NULL,
    "packaging_quantity" DECIMAL(18,4) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_price_ht" DECIMAL(18,4) NOT NULL,
    "discount_rate" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "discount_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "line_ht" DECIMAL(18,4) NOT NULL,
    "tva_code" VARCHAR(20) NOT NULL,
    "tva_rate" DECIMAL(9,4) NOT NULL,
    "landed_unit_cost" DECIMAL(18,4),
    "lot_number" VARCHAR(80),
    "production_date" DATE,
    "expiry_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_document_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "purchase_document_taxes" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "tva_code" VARCHAR(20) NOT NULL,
    "tva_rate" DECIMAL(9,4) NOT NULL,
    "base_ht" DECIMAL(18,4) NOT NULL,
    "tva_amount" DECIMAL(18,4) NOT NULL,
    "is_deductible" BOOLEAN NOT NULL DEFAULT true,
    "non_deductible_reason" "non_deductible_reason",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_document_taxes_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "purchase_document_links" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "kind" "document_link_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_document_links_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "purchase_line_links" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "source_line_id" UUID NOT NULL,
    "target_line_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_line_links_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "partner_ledger_entries" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "side" "ledger_side" NOT NULL,
    "kind" "ledger_entry_kind" NOT NULL,
    "entry_date" DATE NOT NULL,
    "due_date" DATE,
    "amount" DECIMAL(18,4) NOT NULL,
    "reference" VARCHAR(120),
    "label" VARCHAR(240),
    "sales_document_id" UUID,
    "purchase_document_id" UUID,
    "payment_id" UUID,
    "instrument_id" UUID,
    "reverses_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_ledger_entries_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "settlement_allocations" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "debit_entry_id" UUID NOT NULL,
    "credit_entry_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "allocated_on" DATE NOT NULL,
    "reverses_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlement_allocations_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "partner_balances" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "side" "ledger_side" NOT NULL,
    "balance" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "uninvoiced_deliveries" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "checks_in_portfolio" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "oldest_due_date" DATE,
    "last_entry_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_balances_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "treasury_accounts" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160),
    "kind" "treasury_account_kind" NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "establishment_id" UUID,
    "responsible_id" UUID,
    "bank_name" VARCHAR(120),
    "agency" VARCHAR(120),
    "rib" VARCHAR(20),
    "iban" VARCHAR(34),
    "allow_negative" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "treasury_accounts_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "cash_sessions" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "cashier_id" UUID NOT NULL,
    "tour_id" UUID,
    "status" "cash_session_status" NOT NULL DEFAULT 'OPEN',
    "opened_at" TIMESTAMPTZ(3) NOT NULL,
    "opening_amount" DECIMAL(18,4) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "expected_amount" DECIMAL(18,4),
    "counted_amount" DECIMAL(18,4),
    "difference_amount" DECIMAL(18,4),
    "denominations" JSONB,
    "difference_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_sessions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "payments" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "direction" "treasury_direction" NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'DRAFT',
    "number" VARCHAR(60),
    "series_id" UUID,
    "number_value" BIGINT,
    "group_id" UUID,
    "partner_id" UUID,
    "account_id" UUID NOT NULL,
    "mode" "payment_mode" NOT NULL,
    "payment_date" DATE NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "stamp_base" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stamp_tranches" INTEGER NOT NULL DEFAULT 0,
    "stamp_rate" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stamp_duty_before_cap" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stamp_duty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stamp_credit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reference" VARCHAR(120),
    "sales_rep_id" UUID,
    "tour_id" UUID,
    "expense_id" UUID,
    "refund_of_id" UUID,
    "ruleset_id" UUID,
    "cash_threshold_warned" BOOLEAN NOT NULL DEFAULT false,
    "cash_threshold_reason" TEXT,
    "cash_threshold_ack_by_id" UUID,
    "notes" TEXT,
    "created_by_id" UUID,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "treasury_transactions" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" "treasury_transaction_kind" NOT NULL,
    "direction" "treasury_direction" NOT NULL,
    "mode" "payment_mode" NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "balance_after" DECIMAL(18,4) NOT NULL,
    "transaction_date" DATE NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "payment_id" UUID,
    "instrument_id" UUID,
    "session_id" UUID,
    "closing_id" UUID,
    "ruleset_id" UUID,
    "stamp_duty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "transfer_group_id" UUID,
    "reverses_id" UUID,
    "reference" VARCHAR(120),
    "label" VARCHAR(240) NOT NULL,
    "created_by_id" UUID,
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "treasury_transactions_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "payment_instruments" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "instrument_kind" NOT NULL,
    "direction" "instrument_direction" NOT NULL,
    "status" "instrument_status" NOT NULL DEFAULT 'RECU',
    "partner_id" UUID NOT NULL,
    "payment_id" UUID,
    "number" VARCHAR(60) NOT NULL,
    "bank_name" VARCHAR(120) NOT NULL,
    "drawer_name" VARCHAR(200),
    "drawer_rib" VARCHAR(20),
    "amount" DECIMAL(18,4) NOT NULL,
    "issued_on" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "deposit_account_id" UUID,
    "deposit_slip_no" VARCHAR(60),
    "endorsed_to_id" UUID,
    "scan_file_id" UUID,
    "bounced_count" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_instruments_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "instrument_events" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "instrument_id" UUID NOT NULL,
    "from_status" "instrument_status",
    "to_status" "instrument_status" NOT NULL,
    "event_date" DATE NOT NULL,
    "reason" TEXT,
    "bank_fee" DECIMAL(18,4),
    "reversal_transaction_id" UUID,
    "user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instrument_events_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name_fr" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160),
    "parent_id" UUID,
    "gl_account_code" VARCHAR(20),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "partner_id" UUID,
    "tour_id" UUID,
    "expense_date" DATE NOT NULL,
    "label" VARCHAR(240) NOT NULL,
    "amount_ht" DECIMAL(18,4) NOT NULL,
    "tva_code" VARCHAR(20),
    "tva_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "is_tva_deductible" BOOLEAN NOT NULL DEFAULT false,
    "amount_ttc" DECIMAL(18,4) NOT NULL,
    "receipt_file_id" UUID,
    "status" "document_status" NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "payment_schedules" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "purchase_document_id" UUID,
    "due_date" DATE NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "mode" "payment_mode",
    "account_id" UUID,
    "status" "schedule_status" NOT NULL DEFAULT 'PLANNED',
    "payment_id" UUID,
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_schedules_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "daily_closings" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "covers_from" DATE NOT NULL,
    "z_number" BIGINT NOT NULL,
    "opening_balance" DECIMAL(18,4) NOT NULL,
    "total_in" DECIMAL(18,4) NOT NULL,
    "total_out" DECIMAL(18,4) NOT NULL,
    "expected_balance" DECIMAL(18,4) NOT NULL,
    "counted_balance" DECIMAL(18,4) NOT NULL,
    "difference" DECIMAL(18,4) NOT NULL,
    "difference_reason" TEXT,
    "sales_count" INTEGER NOT NULL,
    "avoir_count" INTEGER NOT NULL,
    "sales_ht" DECIMAL(18,4) NOT NULL,
    "sales_ttc" DECIMAL(18,4) NOT NULL,
    "avoir_ttc" DECIMAL(18,4) NOT NULL,
    "total_tva" DECIMAL(18,4) NOT NULL,
    "total_stamp_duty" DECIMAL(18,4) NOT NULL,
    "cumulative_sales_ttc" DECIMAL(18,4) NOT NULL,
    "first_sequence_no" BIGINT,
    "last_sequence_no" BIGINT,
    "denominations" JSONB,
    "closed_by_id" UUID NOT NULL,
    "closed_at" TIMESTAMPTZ(3) NOT NULL,
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_closings_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "daily_closing_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "closing_id" UUID NOT NULL,
    "line_kind" "closing_line_kind" NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "operations_count" INTEGER NOT NULL,
    "amount_in" DECIMAL(18,4) NOT NULL,
    "amount_out" DECIMAL(18,4) NOT NULL,
    "tva_base" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tva_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "first_number" VARCHAR(60),
    "last_number" VARCHAR(60),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_closing_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "numbering_series" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "document_type" "numbered_document" NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "series_code" VARCHAR(20) NOT NULL DEFAULT 'MAIN',
    "prefix" VARCHAR(20) NOT NULL,
    "owner_node_id" UUID NOT NULL,
    "last_value" BIGINT NOT NULL DEFAULT 0,
    "last_issue_date" DATE,
    "padding" INTEGER NOT NULL DEFAULT 6,
    "status" "series_status" NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMPTZ(3),
    "closed_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "numbering_series_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "isca_chains" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "genesis_hash" CHAR(64) NOT NULL,
    "head_sequence_no" BIGINT NOT NULL DEFAULT 0,
    "head_hash" CHAR(64) NOT NULL,
    "status" "chain_status" NOT NULL DEFAULT 'ACTIVE',
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "isca_chains_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "isca_chain_entries" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "chain_id" UUID NOT NULL,
    "sequence_no" BIGINT NOT NULL,
    "record_type" "chain_record_type" NOT NULL,
    "record_id" UUID NOT NULL,
    "document_number" VARCHAR(60),
    "format_version" INTEGER NOT NULL DEFAULT 1,
    "canonical_text" TEXT NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "prev_hash" CHAR(64) NOT NULL,
    "record_hash" CHAR(64) NOT NULL,
    "signature" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "isca_chain_entries_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "isca_chain_events" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "chain_event_kind" NOT NULL,
    "details" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID,
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "isca_chain_events_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "isca_tenant_seals" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "seal_no" BIGINT NOT NULL,
    "heads_text" TEXT NOT NULL,
    "heads_hash" CHAR(64) NOT NULL,
    "prev_hash" CHAR(64) NOT NULL,
    "seal_hash" CHAR(64) NOT NULL,
    "node_id" UUID NOT NULL,
    "signature" TEXT NOT NULL,
    "sealed_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "isca_tenant_seals_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "isca_seal_countersignatures" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "seal_id" UUID NOT NULL,
    "signing_key_id" VARCHAR(60) NOT NULL,
    "signature" TEXT NOT NULL,
    "signed_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "isca_seal_countersignatures_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "chain_verifications" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "chain_id" UUID NOT NULL,
    "from_sequence_no" BIGINT NOT NULL,
    "to_sequence_no" BIGINT NOT NULL,
    "result" "verification_result" NOT NULL,
    "first_broken_sequence_no" BIGINT,
    "findings" JSONB NOT NULL DEFAULT '[]',
    "run_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chain_verifications_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "tax_entries" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "tax_entry_kind" NOT NULL,
    "source" "tax_source" NOT NULL,
    "source_id" UUID NOT NULL,
    "source_line_key" VARCHAR(40) NOT NULL DEFAULT '-',
    "ruleset_id" UUID NOT NULL,
    "tva_code" VARCHAR(20),
    "rate" DECIMAL(9,4),
    "base_ht" DECIMAL(18,4) NOT NULL,
    "tax_amount" DECIMAL(18,4) NOT NULL,
    "tax_point_date" DATE NOT NULL,
    "declared_period" DATE NOT NULL,
    "original_period" DATE NOT NULL,
    "is_late" BOOLEAN NOT NULL DEFAULT false,
    "is_deductible" BOOLEAN NOT NULL DEFAULT true,
    "non_deductible_reason" "non_deductible_reason",
    "prorata_rate" DECIMAL(9,4),
    "is_capital_good" BOOLEAN NOT NULL DEFAULT false,
    "is_wholesale" BOOLEAN NOT NULL DEFAULT true,
    "document_number" VARCHAR(80),
    "document_date" DATE,
    "partner_id" UUID,
    "partner_name" VARCHAR(240),
    "partner_nif" VARCHAR(20),
    "partner_rc" VARCHAR(30),
    "partner_ai" VARCHAR(20),
    "partner_address" TEXT,
    "partner_dgi_registration_no" VARCHAR(40),
    "reverses_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_entries_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "g50_filings" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "period" DATE NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" "filing_status" NOT NULL DEFAULT 'OPEN',
    "ruleset_id" UUID NOT NULL,
    "rectifies_id" UUID,
    "turnover_ht" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "turnover_exempt" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tva_collected" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tva_regularisation" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tva_deductible" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tva_deductible_late" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credit_brought_forward" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credit_carried_forward" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "tva_payable" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stamp_duty" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "irg_salaries" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "other_payable" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_payable" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "filed_on" DATE,
    "filing_reference" VARCHAR(120),
    "payment_id" UUID,
    "file_id" UUID,
    "prepared_by_id" UUID,
    "filed_by_id" UUID,
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "g50_filings_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "g50_filing_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "filing_id" UUID NOT NULL,
    "internal_key" VARCHAR(60) NOT NULL,
    "official_code" VARCHAR(30),
    "label_fr" VARCHAR(240) NOT NULL,
    "base" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "rate" DECIMAL(9,4),
    "amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "entries_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "g50_filing_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "tax_statements" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "tax_statement_kind" NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" "filing_status" NOT NULL DEFAULT 'OPEN',
    "ruleset_id" UUID NOT NULL,
    "total_ht" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_tva" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "outside_statement_tva" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "g50_tva_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reconciliation_gap" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "gap_explanation" TEXT,
    "blocking_issues" INTEGER NOT NULL DEFAULT 0,
    "file_id" UUID,
    "filed_on" DATE,
    "filing_reference" VARCHAR(120),
    "prepared_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_statements_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "tax_statement_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "partner_id" UUID,
    "partner_name" VARCHAR(240) NOT NULL,
    "nif" VARCHAR(20),
    "rc" VARCHAR(30),
    "ai" VARCHAR(20),
    "address" TEXT,
    "dgi_registration_no" VARCHAR(40),
    "document_number" VARCHAR(80),
    "document_date" DATE,
    "amount_ht" DECIMAL(18,4) NOT NULL,
    "amount_tva" DECIMAL(18,4) NOT NULL,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_statement_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "audit_exports" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" "export_status" NOT NULL DEFAULT 'QUEUED',
    "file_id" UUID,
    "manifest_hash" CHAR(64),
    "records_count" INTEGER,
    "retain_until" DATE NOT NULL,
    "requested_by_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_exports_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_reps" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "full_name" VARCHAR(160) NOT NULL,
    "user_id" UUID,
    "employee_id" UUID,
    "is_driver" BOOLEAN NOT NULL DEFAULT false,
    "id_card_number" VARCHAR(40),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_reps_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sales_territories" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "name_ar" VARCHAR(160),
    "parent_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_territories_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "plate" VARCHAR(30) NOT NULL,
    "label" VARCHAR(120),
    "warehouse_id" UUID NOT NULL,
    "cashbox_id" UUID,
    "node_id" UUID,
    "default_driver_id" UUID,
    "capacity_kg" DECIMAL(18,4),
    "capacity_m3" DECIMAL(18,4),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "delivery_routes" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "territory_id" UUID,
    "weekdays" JSONB NOT NULL DEFAULT '[]',
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_routes_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "delivery_route_stops" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_route_stops_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "van_tours" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "number" VARCHAR(60),
    "route_id" UUID,
    "vehicle_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "node_id" UUID,
    "status" "tour_status" NOT NULL DEFAULT 'PLANNED',
    "tour_date" DATE NOT NULL,
    "opening_cash" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "odometer_start" INTEGER,
    "odometer_end" INTEGER,
    "started_at" TIMESTAMPTZ(3),
    "returned_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "van_tours_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "tour_visits" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "tour_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "outcome" "visit_outcome" NOT NULL DEFAULT 'PENDING',
    "no_sale_reason" VARCHAR(200),
    "arrived_at" TIMESTAMPTZ(3),
    "left_at" TIMESTAMPTZ(3),
    "latitude" VARCHAR(20),
    "longitude" VARCHAR(20),
    "gps_accuracy_m" INTEGER,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tour_visits_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "tour_reconciliations" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "tour_id" UUID NOT NULL,
    "status" "reconciliation_status" NOT NULL DEFAULT 'DRAFT',
    "expected_cash" DECIMAL(18,4) NOT NULL,
    "counted_cash" DECIMAL(18,4) NOT NULL,
    "cash_difference" DECIMAL(18,4) NOT NULL,
    "expected_checks" DECIMAL(18,4) NOT NULL,
    "counted_checks" DECIMAL(18,4) NOT NULL,
    "stock_difference_value" DECIMAL(18,4) NOT NULL,
    "charged_to_driver" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "comment" TEXT,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tour_reconciliations_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "tour_reconciliation_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "reconciliation_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_id" UUID,
    "loaded_quantity" DECIMAL(18,4) NOT NULL,
    "sold_quantity" DECIMAL(18,4) NOT NULL,
    "free_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "returned_by_customers" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "expected_quantity" DECIMAL(18,4) NOT NULL,
    "counted_quantity" DECIMAL(18,4) NOT NULL,
    "difference_quantity" DECIMAL(18,4) NOT NULL,
    "unit_cost" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tour_reconciliation_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "commission_plans" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "basis" "commission_basis" NOT NULL DEFAULT 'COLLECTED_AMOUNT',
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_plans_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "commission_tiers" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "family_id" UUID,
    "position" INTEGER NOT NULL,
    "amount_from" DECIMAL(18,4) NOT NULL,
    "amount_to" DECIMAL(18,4),
    "rate" DECIMAL(9,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_tiers_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "commission_assignments" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "sales_rep_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "monthly_target" DECIMAL(18,4),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_assignments_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "commission_accruals" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sales_rep_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "allocation_id" UUID NOT NULL,
    "sales_document_id" UUID,
    "base_amount" DECIMAL(18,4) NOT NULL,
    "collected_on" DATE NOT NULL,
    "statement_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_accruals_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "commission_statements" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "sales_rep_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "collected_base" DECIMAL(18,4) NOT NULL,
    "commission_amount" DECIMAL(18,4) NOT NULL,
    "adjustment_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "status" "commission_status" NOT NULL DEFAULT 'DRAFT',
    "breakdown" JSONB NOT NULL,
    "payment_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_statements_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "exchange_rates" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "rate_date" DATE NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "source" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "import_files" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "number" VARCHAR(60) NOT NULL,
    "partner_id" UUID NOT NULL,
    "status" "import_file_status" NOT NULL DEFAULT 'OPEN',
    "incoterm" "incoterm" NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "domiciliation_no" VARCHAR(80),
    "bank_name" VARCHAR(120),
    "d10_number" VARCHAR(80),
    "d10_date" DATE,
    "customs_office" VARCHAR(120),
    "customs_rate" DECIMAL(18,8),
    "bill_of_lading" VARCHAR(80),
    "container_numbers" JSONB NOT NULL DEFAULT '[]',
    "origin_country" VARCHAR(2),
    "shipped_on" DATE,
    "arrived_on" DATE,
    "cleared_on" DATE,
    "costed_at" TIMESTAMPTZ(3),
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_files_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "import_invoices" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "import_file_id" UUID NOT NULL,
    "number" VARCHAR(80) NOT NULL,
    "invoice_date" DATE NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,8) NOT NULL,
    "amount_foreign" DECIMAL(18,4) NOT NULL,
    "amount_dzd" DECIMAL(18,4) NOT NULL,
    "file_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_invoices_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "import_invoice_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "hs_code" VARCHAR(20),
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_price_foreign" DECIMAL(18,4) NOT NULL,
    "amount_foreign" DECIMAL(18,4) NOT NULL,
    "net_weight_kg" DECIMAL(18,4),
    "volume_m3" DECIMAL(18,4),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_invoice_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "import_charges" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "import_file_id" UUID NOT NULL,
    "kind" "import_charge_kind" NOT NULL,
    "partner_id" UUID,
    "purchase_document_id" UUID,
    "label" VARCHAR(240) NOT NULL,
    "amount_foreign" DECIMAL(18,4),
    "currency_code" VARCHAR(3),
    "exchange_rate" DECIMAL(18,8),
    "amount_dzd" DECIMAL(18,4) NOT NULL,
    "tva_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "is_capitalised" BOOLEAN NOT NULL DEFAULT true,
    "allocation_key" "allocation_key" NOT NULL DEFAULT 'VALUE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_charges_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "landed_cost_allocations" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "charge_id" UUID NOT NULL,
    "invoice_line_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "landed_cost_allocations_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "employees" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "first_name" VARCHAR(120) NOT NULL,
    "last_name_ar" VARCHAR(120),
    "first_name_ar" VARCHAR(120),
    "birth_date" DATE,
    "birth_place" VARCHAR(160),
    "national_id" VARCHAR(30),
    "social_security_no" VARCHAR(20),
    "marital_status" "marital_status",
    "dependent_children" INTEGER NOT NULL DEFAULT 0,
    "address" TEXT,
    "phone" VARCHAR(60),
    "bank_name" VARCHAR(120),
    "rib" VARCHAR(20),
    "department" VARCHAR(120),
    "job_title" VARCHAR(160),
    "contribution_fund" "contribution_fund" NOT NULL DEFAULT 'CNAS',
    "irg_reduced_regime" BOOLEAN NOT NULL DEFAULT false,
    "hired_on" DATE NOT NULL,
    "left_on" DATE,
    "leave_reason" VARCHAR(200),
    "biometric_id" VARCHAR(40),
    "custom_fields" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "employment_contracts" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type" "contract_type" NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "trial_ends_on" DATE,
    "base_salary" DECIMAL(18,4) NOT NULL,
    "monthly_hours" DECIMAL(18,4) NOT NULL DEFAULT 173.33,
    "classification" VARCHAR(80),
    "file_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_contracts_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "pay_items" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "label_fr" VARCHAR(160) NOT NULL,
    "label_ar" VARCHAR(160),
    "kind" "pay_item_kind" NOT NULL,
    "method" "pay_item_method" NOT NULL,
    "default_value" DECIMAL(18,4),
    "default_rate" DECIMAL(9,4),
    "formula" TEXT,
    "is_contributory" BOOLEAN NOT NULL,
    "is_taxable" BOOLEAN NOT NULL,
    "gl_account_code" VARCHAR(20),
    "position" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pay_items_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "employee_pay_items" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "pay_item_id" UUID NOT NULL,
    "value" DECIMAL(18,4),
    "rate" DECIMAL(9,4),
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_pay_items_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "attendance_imports" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "rows_total" INTEGER NOT NULL,
    "rows_rejected" INTEGER NOT NULL,
    "rejections" JSONB NOT NULL DEFAULT '[]',
    "imported_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_imports_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "import_id" UUID,
    "work_date" DATE NOT NULL,
    "check_in" TIMESTAMPTZ(3),
    "check_out" TIMESTAMPTZ(3),
    "worked_hours" DECIMAL(18,4) NOT NULL,
    "overtime50" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "overtime75" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "overtime100" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "absence_hours" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "absence_reason" VARCHAR(120),
    "corrected_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "leave_kind" NOT NULL,
    "status" "leave_status" NOT NULL DEFAULT 'REQUESTED',
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "days" DECIMAL(18,4) NOT NULL,
    "approved_by_id" UUID,
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "salary_advances" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "granted_on" DATE NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "instalments" INTEGER NOT NULL DEFAULT 1,
    "payment_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_advances_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "period_year" INTEGER NOT NULL,
    "period_month" INTEGER NOT NULL,
    "run_no" INTEGER NOT NULL DEFAULT 1,
    "status" "payroll_run_status" NOT NULL DEFAULT 'DRAFT',
    "ruleset_id" UUID NOT NULL,
    "corrects_id" UUID,
    "total_gross" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_employee_contributions" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_employer_contributions" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_irg" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_net" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMPTZ(3),
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "contract_id" UUID,
    "worked_days" DECIMAL(18,4) NOT NULL,
    "worked_hours" DECIMAL(18,4) NOT NULL,
    "gross_salary" DECIMAL(18,4) NOT NULL,
    "contribution_base" DECIMAL(18,4) NOT NULL,
    "employee_contributions" DECIMAL(18,4) NOT NULL,
    "employer_contributions" DECIMAL(18,4) NOT NULL,
    "irg_base" DECIMAL(18,4) NOT NULL,
    "irg_amount" DECIMAL(18,4) NOT NULL,
    "other_deductions" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "net_pay" DECIMAL(18,4) NOT NULL,
    "net_pay_in_words_fr" TEXT,
    "payment_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "payslip_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "payslip_id" UUID NOT NULL,
    "pay_item_id" UUID,
    "line_no" INTEGER NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "kind" "pay_item_kind" NOT NULL,
    "base" DECIMAL(18,4),
    "rate" DECIMAL(9,4),
    "units" DECIMAL(18,4),
    "amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslip_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "hr_declarations" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "kind" "hr_declaration_kind" NOT NULL,
    "period_year" INTEGER NOT NULL,
    "period_month" INTEGER,
    "employee_id" UUID,
    "file_id" UUID NOT NULL,
    "totals" JSONB NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hr_declarations_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "gl_accounts" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name_fr" VARCHAR(240) NOT NULL,
    "name_ar" VARCHAR(240),
    "type" "gl_account_type" NOT NULL,
    "parent_id" UUID,
    "is_postable" BOOLEAN NOT NULL DEFAULT true,
    "is_reconcilable" BOOLEAN NOT NULL DEFAULT false,
    "statement_line" VARCHAR(40),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gl_accounts_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "journals" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "name_fr" VARCHAR(120) NOT NULL,
    "name_ar" VARCHAR(120),
    "kind" "journal_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journals_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "fiscal_years" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "label" VARCHAR(20) NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" "period_status" NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fiscal_years_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "accounting_periods" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "fiscal_year_id" UUID NOT NULL,
    "period_no" INTEGER NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" "period_status" NOT NULL DEFAULT 'OPEN',
    "locked_at" TIMESTAMPTZ(3),
    "locked_by_id" UUID,
    "chain_id" UUID,
    "sequence_no" BIGINT,
    "prev_hash" CHAR(64),
    "record_hash" CHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounting_periods_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "journal_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "status" "journal_entry_status" NOT NULL DEFAULT 'DRAFT',
    "entry_no" BIGINT,
    "entry_date" DATE NOT NULL,
    "reference" VARCHAR(120),
    "label" VARCHAR(240) NOT NULL,
    "source" "posting_source" NOT NULL DEFAULT 'MANUAL',
    "source_id" UUID,
    "reverses_id" UUID,
    "created_by_id" UUID,
    "posted_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "journal_entry_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "partner_id" UUID,
    "label" VARCHAR(240),
    "debit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "due_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entry_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "lettrage_groups" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "partner_id" UUID,
    "code" VARCHAR(10) NOT NULL,
    "lettered_at" TIMESTAMPTZ(3) NOT NULL,
    "lettered_by_id" UUID,
    "is_balanced" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lettrage_groups_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "lettrage_lines" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "entry_line_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lettrage_lines_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "posting_rules" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "source" "posting_source" NOT NULL,
    "event_key" VARCHAR(80) NOT NULL,
    "journal_id" UUID NOT NULL,
    "debit_account_id" UUID NOT NULL,
    "credit_account_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "posting_rules_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "alert_channels" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "user_id" UUID,
    "kind" "alert_channel_kind" NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "target" VARCHAR(400) NOT NULL,
    "secret_enc" TEXT,
    "verified_at" TIMESTAMPTZ(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_channels_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "alert_rules" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "scope_dossier_id" UUID,
    "code" VARCHAR(60) NOT NULL,
    "severity" "alert_severity" NOT NULL DEFAULT 'WARNING',
    "threshold" DECIMAL(18,4),
    "parameters" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_rules_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "alert_rule_channels" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_rule_channels_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "alert_events" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "scope_dossier_id" UUID,
    "severity" "alert_severity" NOT NULL,
    "entity_type" VARCHAR(80),
    "entity_id" UUID,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_events_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "alert_deliveries" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "status" "delivery_status" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_deliveries_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "daily_metrics" (
    "tenant_id" UUID NOT NULL,
    "dossier_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "metric_date" DATE NOT NULL,
    "sales_ht" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "sales_ttc" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "gross_margin" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "collected_cash" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "collected_checks" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "collected_bank" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "receivables" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "overdue_receivables" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stock_value" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "documents_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_metrics_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "portal_users" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "full_name" VARCHAR(160) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "locale" "locale" NOT NULL DEFAULT 'fr',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_users_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sync_envelopes" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "node_seq" BIGINT NOT NULL,
    "scope_dossier_id" UUID,
    "payload_type" VARCHAR(80) NOT NULL,
    "payload" JSONB NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "signature" TEXT NOT NULL,
    "status" "envelope_status" NOT NULL DEFAULT 'RECEIVED',
    "created_on_node_at" TIMESTAMPTZ(3) NOT NULL,
    "applied_at" TIMESTAMPTZ(3),
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_envelopes_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "sync_anomalies" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "envelope_id" UUID NOT NULL,
    "scope_dossier_id" UUID,
    "kind" "anomaly_kind" NOT NULL,
    "status" "anomaly_status" NOT NULL DEFAULT 'OPEN',
    "entity_type" VARCHAR(80) NOT NULL,
    "entity_id" UUID NOT NULL,
    "details" JSONB NOT NULL,
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "resolution" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_anomalies_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "change_feed" (
    "tenant_id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "scope_dossier_id" UUID,
    "entity_type" VARCHAR(80) NOT NULL,
    "entity_id" UUID NOT NULL,
    "operation" "change_operation" NOT NULL,
    "entity_version" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_feed_pkey" PRIMARY KEY ("tenant_id","seq")
);

-- CreateTable
CREATE TABLE "sync_cursors" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "stream" VARCHAR(60) NOT NULL,
    "last_seq" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_cursors_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "scope_dossier_id" UUID,
    "event_type" VARCHAR(160) NOT NULL,
    "aggregate_type" VARCHAR(80) NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "tenant_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "user_id" UUID,
    "key" VARCHAR(120) NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "response_status" INTEGER,
    "response_body" JSONB,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("tenant_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_users_email_key" ON "platform_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "platform_sessions_token_hash_key" ON "platform_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "platform_sessions_platform_user_id_idx" ON "platform_sessions"("platform_user_id");

-- CreateIndex
CREATE INDEX "platform_audit_logs_entity_type_entity_id_idx" ON "platform_audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "platform_audit_logs_created_at_idx" ON "platform_audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "platform_audit_logs_platform_user_id_idx" ON "platform_audit_logs"("platform_user_id");

-- CreateIndex
CREATE INDEX "platform_audit_logs_tenant_id_idx" ON "platform_audit_logs"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE INDEX "tenants_status_idx" ON "tenants"("status");

-- CreateIndex
CREATE INDEX "tenants_preset_id_idx" ON "tenants"("preset_id");

-- CreateIndex
CREATE INDEX "tenants_wilaya_id_idx" ON "tenants"("wilaya_id");

-- CreateIndex
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- CreateIndex
CREATE INDEX "plans_preset_id_idx" ON "plans"("preset_id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_prices_plan_id_billing_cycle_valid_from_key" ON "plan_prices"("plan_id", "billing_cycle", "valid_from");

-- CreateIndex
CREATE INDEX "subscriptions_renews_on_idx" ON "subscriptions"("renews_on");

-- CreateIndex
CREATE INDEX "subscriptions_tenant_id_idx" ON "subscriptions"("tenant_id");

-- CreateIndex
CREATE INDEX "subscriptions_plan_id_idx" ON "subscriptions"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_tenant_id_id_key" ON "subscriptions"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "subscription_payments_tenant_id_subscription_id_idx" ON "subscription_payments"("tenant_id", "subscription_id");

-- CreateIndex
CREATE INDEX "module_dependencies_requires_key_idx" ON "module_dependencies"("requires_key");

-- CreateIndex
CREATE INDEX "micro_flags_module_key_idx" ON "micro_flags"("module_key");

-- CreateIndex
CREATE UNIQUE INDEX "presets_code_key" ON "presets"("code");

-- CreateIndex
CREATE INDEX "presets_parent_id_idx" ON "presets"("parent_id");

-- CreateIndex
CREATE INDEX "preset_modules_module_key_idx" ON "preset_modules"("module_key");

-- CreateIndex
CREATE UNIQUE INDEX "preset_modules_preset_id_module_key_key" ON "preset_modules"("preset_id", "module_key");

-- CreateIndex
CREATE INDEX "preset_flags_flag_key_idx" ON "preset_flags"("flag_key");

-- CreateIndex
CREATE UNIQUE INDEX "preset_flags_preset_id_flag_key_key" ON "preset_flags"("preset_id", "flag_key");

-- CreateIndex
CREATE INDEX "preset_quotas_quota_key_idx" ON "preset_quotas"("quota_key");

-- CreateIndex
CREATE UNIQUE INDEX "preset_quotas_preset_id_quota_key_key" ON "preset_quotas"("preset_id", "quota_key");

-- CreateIndex
CREATE INDEX "tenant_module_overrides_module_key_idx" ON "tenant_module_overrides"("module_key");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_module_overrides_tenant_id_module_key_key" ON "tenant_module_overrides"("tenant_id", "module_key");

-- CreateIndex
CREATE INDEX "tenant_flag_overrides_flag_key_idx" ON "tenant_flag_overrides"("flag_key");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_flag_overrides_tenant_id_flag_key_key" ON "tenant_flag_overrides"("tenant_id", "flag_key");

-- CreateIndex
CREATE INDEX "tenant_quota_overrides_quota_key_idx" ON "tenant_quota_overrides"("quota_key");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_quota_overrides_tenant_id_quota_key_key" ON "tenant_quota_overrides"("tenant_id", "quota_key");

-- CreateIndex
CREATE UNIQUE INDEX "entitlement_snapshots_tenant_id_id_key" ON "entitlement_snapshots"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "entitlement_snapshots_tenant_id_version_key" ON "entitlement_snapshots"("tenant_id", "version");

-- CreateIndex
CREATE INDEX "quota_usages_quota_key_idx" ON "quota_usages"("quota_key");

-- CreateIndex
CREATE UNIQUE INDEX "quota_usages_tenant_id_quota_key_period_key" ON "quota_usages"("tenant_id", "quota_key", "period");

-- CreateIndex
CREATE UNIQUE INDEX "license_signing_keys_key_id_key" ON "license_signing_keys"("key_id");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_serial_key" ON "licenses"("serial");

-- CreateIndex
CREATE INDEX "licenses_tenant_id_idx" ON "licenses"("tenant_id");

-- CreateIndex
CREATE INDEX "licenses_signing_key_id_idx" ON "licenses"("signing_key_id");

-- CreateIndex
CREATE INDEX "licenses_tenant_id_snapshot_id_idx" ON "licenses"("tenant_id", "snapshot_id");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_tenant_id_id_key" ON "licenses"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "license_revocations_license_id_key" ON "license_revocations"("license_id");

-- CreateIndex
CREATE UNIQUE INDEX "publisher_commitments_tenant_id_app_version_key" ON "publisher_commitments"("tenant_id", "app_version");

-- CreateIndex
CREATE UNIQUE INDEX "impersonation_sessions_token_hash_key" ON "impersonation_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "impersonation_sessions_platform_user_id_idx" ON "impersonation_sessions"("platform_user_id");

-- CreateIndex
CREATE INDEX "impersonation_sessions_tenant_id_idx" ON "impersonation_sessions"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "wilayas_code_key" ON "wilayas"("code");

-- CreateIndex
CREATE UNIQUE INDEX "communes_wilaya_id_name_fr_key" ON "communes"("wilaya_id", "name_fr");

-- CreateIndex
CREATE INDEX "legal_rulesets_status_effective_from_idx" ON "legal_rulesets"("status", "effective_from");

-- CreateIndex
CREATE INDEX "legal_rulesets_supersedes_id_idx" ON "legal_rulesets"("supersedes_id");

-- CreateIndex
CREATE UNIQUE INDEX "legal_rulesets_code_version_key" ON "legal_rulesets"("code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "legal_tva_rates_ruleset_id_code_key" ON "legal_tva_rates"("ruleset_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "legal_stamp_brackets_ruleset_id_lower_exclusive_key" ON "legal_stamp_brackets"("ruleset_id", "lower_exclusive");

-- CreateIndex
CREATE UNIQUE INDEX "legal_irg_brackets_ruleset_id_lower_exclusive_key" ON "legal_irg_brackets"("ruleset_id", "lower_exclusive");

-- CreateIndex
CREATE UNIQUE INDEX "legal_contribution_rates_ruleset_id_scheme_payer_key" ON "legal_contribution_rates"("ruleset_id", "scheme", "payer");

-- CreateIndex
CREATE UNIQUE INDEX "legal_parameters_ruleset_id_key_key" ON "legal_parameters"("ruleset_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "legal_payment_modes_ruleset_id_mode_key" ON "legal_payment_modes"("ruleset_id", "mode");

-- CreateIndex
CREATE UNIQUE INDEX "legal_g50_lines_ruleset_id_internal_key_key" ON "legal_g50_lines"("ruleset_id", "internal_key");

-- CreateIndex
CREATE INDEX "dossiers_commune_id_idx" ON "dossiers"("commune_id");

-- CreateIndex
CREATE INDEX "dossiers_wilaya_id_idx" ON "dossiers"("wilaya_id");

-- CreateIndex
CREATE INDEX "dossiers_tenant_id_home_node_id_idx" ON "dossiers"("tenant_id", "home_node_id");

-- CreateIndex
CREATE INDEX "dossiers_tenant_id_logo_file_id_idx" ON "dossiers"("tenant_id", "logo_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "dossiers_tenant_id_code_key" ON "dossiers"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "dossiers_tenant_id_nif_key" ON "dossiers"("tenant_id", "nif");

-- CreateIndex
CREATE UNIQUE INDEX "dossier_prorata_tenant_id_dossier_id_year_key" ON "dossier_prorata"("tenant_id", "dossier_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "establishments_tenant_id_dossier_id_id_key" ON "establishments"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "establishments_tenant_id_dossier_id_code_key" ON "establishments"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_id_username_key" ON "users"("tenant_id", "username");

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_id_email_key" ON "users"("tenant_id", "email");

-- CreateIndex
CREATE INDEX "permissions_module_key_idx" ON "permissions"("module_key");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_code_key" ON "roles"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "role_permissions_permission_key_idx" ON "role_permissions"("permission_key");

-- CreateIndex
CREATE UNIQUE INDEX "role_permissions_tenant_id_role_id_permission_key_key" ON "role_permissions"("tenant_id", "role_id", "permission_key");

-- CreateIndex
CREATE INDEX "user_roles_tenant_id_user_id_idx" ON "user_roles"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "user_roles_tenant_id_role_id_idx" ON "user_roles"("tenant_id", "role_id");

-- CreateIndex
CREATE INDEX "user_roles_tenant_id_scope_dossier_id_idx" ON "user_roles"("tenant_id", "scope_dossier_id");

-- CreateIndex
CREATE INDEX "user_warehouse_access_tenant_id_dossier_id_warehouse_id_idx" ON "user_warehouse_access"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_warehouse_access_tenant_id_user_id_warehouse_id_key" ON "user_warehouse_access"("tenant_id", "user_id", "warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "sync_nodes_tenant_id_code_key" ON "sync_nodes"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_refresh_token_hash_key" ON "user_sessions"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "user_sessions_tenant_id_user_id_idx" ON "user_sessions"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "user_sessions_tenant_id_node_id_idx" ON "user_sessions"("tenant_id", "node_id");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_entity_type_entity_id_idx" ON "audit_logs"("tenant_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_created_at_idx" ON "audit_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_user_id_idx" ON "audit_logs"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_field_definitions_tenant_id_entity_key_key" ON "custom_field_definitions"("tenant_id", "entity", "key");

-- CreateIndex
CREATE INDEX "print_templates_tenant_id_kind_idx" ON "print_templates"("tenant_id", "kind");

-- CreateIndex
CREATE INDEX "print_templates_tenant_id_scope_dossier_id_idx" ON "print_templates"("tenant_id", "scope_dossier_id");

-- CreateIndex
CREATE UNIQUE INDEX "print_template_versions_tenant_id_template_id_version_no_key" ON "print_template_versions"("tenant_id", "template_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_tenant_id_storage_key_key" ON "stored_files"("tenant_id", "storage_key");

-- CreateIndex
CREATE INDEX "attachments_tenant_id_entity_type_entity_id_idx" ON "attachments"("tenant_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "attachments_tenant_id_file_id_idx" ON "attachments"("tenant_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "units_tenant_id_code_key" ON "units"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "product_families_tenant_id_parent_id_idx" ON "product_families"("tenant_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_families_tenant_id_code_key" ON "product_families"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "brands_tenant_id_name_key" ON "brands"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "products_tenant_id_status_name_fr_idx" ON "products"("tenant_id", "status", "name_fr");

-- CreateIndex
CREATE INDEX "products_tenant_id_family_id_idx" ON "products"("tenant_id", "family_id");

-- CreateIndex
CREATE INDEX "products_tenant_id_brand_id_idx" ON "products"("tenant_id", "brand_id");

-- CreateIndex
CREATE INDEX "products_tenant_id_base_unit_id_idx" ON "products"("tenant_id", "base_unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_tenant_id_sku_key" ON "products"("tenant_id", "sku");

-- CreateIndex
CREATE INDEX "product_packagings_tenant_id_contains_id_idx" ON "product_packagings"("tenant_id", "contains_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_packagings_tenant_id_product_id_level_base_quantity_key" ON "product_packagings"("tenant_id", "product_id", "level", "base_quantity");

-- CreateIndex
CREATE INDEX "product_barcodes_tenant_id_packaging_id_idx" ON "product_barcodes"("tenant_id", "packaging_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_barcodes_tenant_id_code_key" ON "product_barcodes"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "price_tiers_tenant_id_code_key" ON "price_tiers"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "price_lists_tenant_id_tier_id_idx" ON "price_lists"("tenant_id", "tier_id");

-- CreateIndex
CREATE INDEX "price_lists_tenant_id_partner_id_idx" ON "price_lists"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_lists_tenant_id_code_key" ON "price_lists"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "price_list_items_tenant_id_product_id_idx" ON "price_list_items"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "price_list_items_tenant_id_packaging_id_idx" ON "price_list_items"("tenant_id", "packaging_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_items_tenant_id_price_list_id_packaging_id_min_q_key" ON "price_list_items"("tenant_id", "price_list_id", "packaging_id", "min_quantity");

-- CreateIndex
CREATE INDEX "promotions_tenant_id_tier_id_idx" ON "promotions"("tenant_id", "tier_id");

-- CreateIndex
CREATE INDEX "promotions_tenant_id_partner_id_idx" ON "promotions"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "promotions_tenant_id_code_key" ON "promotions"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_promotion_id_idx" ON "promotion_rules"("tenant_id", "promotion_id");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_product_id_idx" ON "promotion_rules"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_family_id_idx" ON "promotion_rules"("tenant_id", "family_id");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_packaging_id_idx" ON "promotion_rules"("tenant_id", "packaging_id");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_free_product_id_idx" ON "promotion_rules"("tenant_id", "free_product_id");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_free_packaging_id_idx" ON "promotion_rules"("tenant_id", "free_packaging_id");

-- CreateIndex
CREATE INDEX "partners_tenant_id_legal_name_idx" ON "partners"("tenant_id", "legal_name");

-- CreateIndex
CREATE INDEX "partners_tenant_id_nif_idx" ON "partners"("tenant_id", "nif");

-- CreateIndex
CREATE INDEX "partners_commune_id_idx" ON "partners"("commune_id");

-- CreateIndex
CREATE INDEX "partners_wilaya_id_idx" ON "partners"("wilaya_id");

-- CreateIndex
CREATE UNIQUE INDEX "partners_tenant_id_code_key" ON "partners"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "partner_contacts_tenant_id_partner_id_idx" ON "partner_contacts"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "partner_tax_exemptions_tenant_id_partner_id_idx" ON "partner_tax_exemptions"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "partner_verifications_tenant_id_partner_id_idx" ON "partner_verifications"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "customer_accounts_tenant_id_partner_id_idx" ON "customer_accounts"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "customer_accounts_tenant_id_price_tier_id_idx" ON "customer_accounts"("tenant_id", "price_tier_id");

-- CreateIndex
CREATE INDEX "customer_accounts_tenant_id_dossier_id_sales_rep_id_idx" ON "customer_accounts"("tenant_id", "dossier_id", "sales_rep_id");

-- CreateIndex
CREATE INDEX "customer_accounts_tenant_id_dossier_id_territory_id_idx" ON "customer_accounts"("tenant_id", "dossier_id", "territory_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_accounts_tenant_id_dossier_id_partner_id_key" ON "customer_accounts"("tenant_id", "dossier_id", "partner_id");

-- CreateIndex
CREATE INDEX "supplier_accounts_tenant_id_partner_id_idx" ON "supplier_accounts"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_accounts_tenant_id_dossier_id_partner_id_key" ON "supplier_accounts"("tenant_id", "dossier_id", "partner_id");

-- CreateIndex
CREATE INDEX "supplier_products_tenant_id_product_id_idx" ON "supplier_products"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "supplier_products_tenant_id_packaging_id_idx" ON "supplier_products"("tenant_id", "packaging_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_products_tenant_id_partner_id_product_id_key" ON "supplier_products"("tenant_id", "partner_id", "product_id");

-- CreateIndex
CREATE INDEX "warehouses_tenant_id_dossier_id_establishment_id_idx" ON "warehouses"("tenant_id", "dossier_id", "establishment_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_tenant_id_dossier_id_id_key" ON "warehouses"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_tenant_id_dossier_id_code_key" ON "warehouses"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "product_lots_tenant_id_dossier_id_expiry_date_idx" ON "product_lots"("tenant_id", "dossier_id", "expiry_date");

-- CreateIndex
CREATE INDEX "product_lots_tenant_id_product_id_idx" ON "product_lots"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_lots_tenant_id_dossier_id_id_key" ON "product_lots"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_lots_tenant_id_dossier_id_product_id_lot_number_key" ON "product_lots"("tenant_id", "dossier_id", "product_id", "lot_number");

-- CreateIndex
CREATE INDEX "stock_operations_tenant_id_dossier_id_operation_date_idx" ON "stock_operations"("tenant_id", "dossier_id", "operation_date");

-- CreateIndex
CREATE INDEX "stock_operations_tenant_id_dossier_id_sales_document_id_idx" ON "stock_operations"("tenant_id", "dossier_id", "sales_document_id");

-- CreateIndex
CREATE INDEX "stock_operations_tenant_id_dossier_id_purchase_document_id_idx" ON "stock_operations"("tenant_id", "dossier_id", "purchase_document_id");

-- CreateIndex
CREATE INDEX "stock_operations_tenant_id_dossier_id_transfer_id_idx" ON "stock_operations"("tenant_id", "dossier_id", "transfer_id");

-- CreateIndex
CREATE INDEX "stock_operations_tenant_id_dossier_id_inventory_count_id_idx" ON "stock_operations"("tenant_id", "dossier_id", "inventory_count_id");

-- CreateIndex
CREATE INDEX "stock_operations_tenant_id_dossier_id_reverses_id_idx" ON "stock_operations"("tenant_id", "dossier_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_operations_tenant_id_dossier_id_id_key" ON "stock_operations"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_operations_tenant_id_dossier_id_series_id_number_valu_key" ON "stock_operations"("tenant_id", "dossier_id", "series_id", "number_value");

-- CreateIndex
CREATE UNIQUE INDEX "stock_operations_tenant_id_dossier_id_chain_id_sequence_no_key" ON "stock_operations"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_dossier_id_product_id_occurred_at_idx" ON "stock_movements"("tenant_id", "dossier_id", "product_id", "occurred_at");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_dossier_id_warehouse_id_product_i_idx" ON "stock_movements"("tenant_id", "dossier_id", "warehouse_id", "product_id", "occurred_at");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_dossier_id_operation_id_idx" ON "stock_movements"("tenant_id", "dossier_id", "operation_id");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_product_id_idx" ON "stock_movements"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_dossier_id_lot_id_idx" ON "stock_movements"("tenant_id", "dossier_id", "lot_id");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_dossier_id_cost_of_id_idx" ON "stock_movements"("tenant_id", "dossier_id", "cost_of_id");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_dossier_id_sales_line_id_idx" ON "stock_movements"("tenant_id", "dossier_id", "sales_line_id");

-- CreateIndex
CREATE INDEX "stock_movements_tenant_id_dossier_id_purchase_line_id_idx" ON "stock_movements"("tenant_id", "dossier_id", "purchase_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_tenant_id_dossier_id_id_key" ON "stock_movements"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_tenant_id_operation_id_line_no_key" ON "stock_movements"("tenant_id", "operation_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_tenant_id_dossier_id_replaces_cost_id_key" ON "stock_movements"("tenant_id", "dossier_id", "replaces_cost_id");

-- CreateIndex
CREATE INDEX "stock_levels_tenant_id_dossier_id_warehouse_id_idx" ON "stock_levels"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "stock_levels_tenant_id_product_id_idx" ON "stock_levels"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_levels_tenant_id_dossier_id_lot_id_idx" ON "stock_levels"("tenant_id", "dossier_id", "lot_id");

-- CreateIndex
CREATE INDEX "product_costs_tenant_id_product_id_idx" ON "product_costs"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_costs_tenant_id_dossier_id_product_id_key" ON "product_costs"("tenant_id", "dossier_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_thresholds_tenant_id_dossier_id_warehouse_id_idx" ON "stock_thresholds"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "stock_thresholds_tenant_id_product_id_idx" ON "stock_thresholds"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_thresholds_tenant_id_warehouse_id_product_id_key" ON "stock_thresholds"("tenant_id", "warehouse_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_reservations_tenant_id_dossier_id_sales_line_id_idx" ON "stock_reservations"("tenant_id", "dossier_id", "sales_line_id");

-- CreateIndex
CREATE INDEX "stock_reservations_tenant_id_dossier_id_warehouse_id_idx" ON "stock_reservations"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "stock_reservations_tenant_id_product_id_idx" ON "stock_reservations"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_reservations_tenant_id_dossier_id_lot_id_idx" ON "stock_reservations"("tenant_id", "dossier_id", "lot_id");

-- CreateIndex
CREATE INDEX "stock_transfers_tenant_id_dossier_id_from_warehouse_id_idx" ON "stock_transfers"("tenant_id", "dossier_id", "from_warehouse_id");

-- CreateIndex
CREATE INDEX "stock_transfers_tenant_id_dossier_id_to_warehouse_id_idx" ON "stock_transfers"("tenant_id", "dossier_id", "to_warehouse_id");

-- CreateIndex
CREATE INDEX "stock_transfers_tenant_id_dossier_id_tour_id_idx" ON "stock_transfers"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_dossier_id_id_key" ON "stock_transfers"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_tenant_id_dossier_id_series_id_number_value_key" ON "stock_transfers"("tenant_id", "dossier_id", "series_id", "number_value");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_tenant_id_dossier_id_transfer_id_idx" ON "stock_transfer_lines"("tenant_id", "dossier_id", "transfer_id");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_tenant_id_product_id_idx" ON "stock_transfer_lines"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_tenant_id_dossier_id_lot_id_idx" ON "stock_transfer_lines"("tenant_id", "dossier_id", "lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_lines_tenant_id_transfer_id_line_no_key" ON "stock_transfer_lines"("tenant_id", "transfer_id", "line_no");

-- CreateIndex
CREATE INDEX "inventory_counts_tenant_id_dossier_id_warehouse_id_idx" ON "inventory_counts"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_tenant_id_dossier_id_id_key" ON "inventory_counts"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_tenant_id_dossier_id_series_id_number_valu_key" ON "inventory_counts"("tenant_id", "dossier_id", "series_id", "number_value");

-- CreateIndex
CREATE INDEX "inventory_count_lines_tenant_id_dossier_id_count_id_idx" ON "inventory_count_lines"("tenant_id", "dossier_id", "count_id");

-- CreateIndex
CREATE INDEX "inventory_count_lines_tenant_id_product_id_idx" ON "inventory_count_lines"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "inventory_count_lines_tenant_id_dossier_id_lot_id_idx" ON "inventory_count_lines"("tenant_id", "dossier_id", "lot_id");

-- CreateIndex
CREATE INDEX "returnable_packagings_tenant_id_product_id_idx" ON "returnable_packagings"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "returnable_packagings_tenant_id_code_key" ON "returnable_packagings"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "product_returnables_tenant_id_returnable_id_idx" ON "product_returnables"("tenant_id", "returnable_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_returnables_tenant_id_product_packaging_id_returnab_key" ON "product_returnables"("tenant_id", "product_packaging_id", "returnable_id");

-- CreateIndex
CREATE INDEX "packaging_deposit_movements_tenant_id_partner_id_idx" ON "packaging_deposit_movements"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "packaging_deposit_movements_tenant_id_returnable_id_idx" ON "packaging_deposit_movements"("tenant_id", "returnable_id");

-- CreateIndex
CREATE INDEX "packaging_deposit_movements_tenant_id_dossier_id_sales_docu_idx" ON "packaging_deposit_movements"("tenant_id", "dossier_id", "sales_document_id");

-- CreateIndex
CREATE INDEX "packaging_deposit_movements_tenant_id_dossier_id_purchase_d_idx" ON "packaging_deposit_movements"("tenant_id", "dossier_id", "purchase_document_id");

-- CreateIndex
CREATE INDEX "packaging_deposit_movements_tenant_id_dossier_id_tour_id_idx" ON "packaging_deposit_movements"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE INDEX "packaging_deposit_movements_tenant_id_dossier_id_reverses_i_idx" ON "packaging_deposit_movements"("tenant_id", "dossier_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "packaging_deposit_movements_tenant_id_dossier_id_id_key" ON "packaging_deposit_movements"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "packaging_deposit_balances_tenant_id_partner_id_idx" ON "packaging_deposit_balances"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "packaging_deposit_balances_tenant_id_returnable_id_idx" ON "packaging_deposit_balances"("tenant_id", "returnable_id");

-- CreateIndex
CREATE UNIQUE INDEX "packaging_deposit_balances_tenant_id_dossier_id_partner_id__key" ON "packaging_deposit_balances"("tenant_id", "dossier_id", "partner_id", "returnable_id");

-- CreateIndex
CREATE INDEX "sales_documents_tenant_id_dossier_id_type_status_issue_date_idx" ON "sales_documents"("tenant_id", "dossier_id", "type", "status", "issue_date");

-- CreateIndex
CREATE INDEX "sales_documents_tenant_id_dossier_id_partner_id_issue_date_idx" ON "sales_documents"("tenant_id", "dossier_id", "partner_id", "issue_date");

-- CreateIndex
CREATE INDEX "sales_documents_tenant_id_dossier_id_corrects_id_idx" ON "sales_documents"("tenant_id", "dossier_id", "corrects_id");

-- CreateIndex
CREATE INDEX "sales_documents_tenant_id_partner_id_idx" ON "sales_documents"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "sales_documents_tenant_id_dossier_id_warehouse_id_idx" ON "sales_documents"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "sales_documents_tenant_id_dossier_id_sales_rep_id_idx" ON "sales_documents"("tenant_id", "dossier_id", "sales_rep_id");

-- CreateIndex
CREATE INDEX "sales_documents_tenant_id_dossier_id_tour_id_idx" ON "sales_documents"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE INDEX "sales_documents_ruleset_id_idx" ON "sales_documents"("ruleset_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_documents_tenant_id_dossier_id_id_key" ON "sales_documents"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_documents_tenant_id_dossier_id_series_id_number_value_key" ON "sales_documents"("tenant_id", "dossier_id", "series_id", "number_value");

-- CreateIndex
CREATE UNIQUE INDEX "sales_documents_tenant_id_dossier_id_type_number_key" ON "sales_documents"("tenant_id", "dossier_id", "type", "number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_documents_tenant_id_dossier_id_chain_id_sequence_no_key" ON "sales_documents"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "sales_document_lines_tenant_id_dossier_id_document_id_idx" ON "sales_document_lines"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE INDEX "sales_document_lines_tenant_id_product_id_idx" ON "sales_document_lines"("tenant_id", "product_id");

-- CreateIndex
CREATE INDEX "sales_document_lines_tenant_id_dossier_id_free_for_line_id_idx" ON "sales_document_lines"("tenant_id", "dossier_id", "free_for_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_document_lines_tenant_id_dossier_id_id_key" ON "sales_document_lines"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_document_lines_tenant_id_document_id_line_no_key" ON "sales_document_lines"("tenant_id", "document_id", "line_no");

-- CreateIndex
CREATE INDEX "sales_line_lots_tenant_id_dossier_id_line_id_idx" ON "sales_line_lots"("tenant_id", "dossier_id", "line_id");

-- CreateIndex
CREATE INDEX "sales_line_lots_tenant_id_dossier_id_lot_id_idx" ON "sales_line_lots"("tenant_id", "dossier_id", "lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_line_lots_tenant_id_line_id_lot_id_key" ON "sales_line_lots"("tenant_id", "line_id", "lot_id");

-- CreateIndex
CREATE INDEX "sales_document_taxes_tenant_id_dossier_id_document_id_idx" ON "sales_document_taxes"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_document_taxes_tenant_id_document_id_tva_code_key" ON "sales_document_taxes"("tenant_id", "document_id", "tva_code");

-- CreateIndex
CREATE INDEX "sales_document_parties_tenant_id_dossier_id_document_id_idx" ON "sales_document_parties"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_document_parties_tenant_id_document_id_role_key" ON "sales_document_parties"("tenant_id", "document_id", "role");

-- CreateIndex
CREATE INDEX "sales_document_links_tenant_id_dossier_id_source_id_idx" ON "sales_document_links"("tenant_id", "dossier_id", "source_id");

-- CreateIndex
CREATE INDEX "sales_document_links_tenant_id_dossier_id_target_id_idx" ON "sales_document_links"("tenant_id", "dossier_id", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_document_links_tenant_id_source_id_target_id_kind_key" ON "sales_document_links"("tenant_id", "source_id", "target_id", "kind");

-- CreateIndex
CREATE INDEX "sales_line_links_tenant_id_dossier_id_source_line_id_idx" ON "sales_line_links"("tenant_id", "dossier_id", "source_line_id");

-- CreateIndex
CREATE INDEX "sales_line_links_tenant_id_dossier_id_target_line_id_idx" ON "sales_line_links"("tenant_id", "dossier_id", "target_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_line_links_tenant_id_source_line_id_target_line_id_key" ON "sales_line_links"("tenant_id", "source_line_id", "target_line_id");

-- CreateIndex
CREATE INDEX "document_prints_tenant_id_dossier_id_document_id_idx" ON "document_prints"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE INDEX "purchase_documents_tenant_id_dossier_id_type_status_issue_d_idx" ON "purchase_documents"("tenant_id", "dossier_id", "type", "status", "issue_date");

-- CreateIndex
CREATE INDEX "purchase_documents_tenant_id_dossier_id_partner_id_supplier_idx" ON "purchase_documents"("tenant_id", "dossier_id", "partner_id", "supplier_number");

-- CreateIndex
CREATE INDEX "purchase_documents_tenant_id_dossier_id_corrects_id_idx" ON "purchase_documents"("tenant_id", "dossier_id", "corrects_id");

-- CreateIndex
CREATE INDEX "purchase_documents_tenant_id_partner_id_idx" ON "purchase_documents"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "purchase_documents_tenant_id_dossier_id_warehouse_id_idx" ON "purchase_documents"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "purchase_documents_tenant_id_dossier_id_import_file_id_idx" ON "purchase_documents"("tenant_id", "dossier_id", "import_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_documents_tenant_id_dossier_id_id_key" ON "purchase_documents"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_documents_tenant_id_dossier_id_series_id_number_va_key" ON "purchase_documents"("tenant_id", "dossier_id", "series_id", "number_value");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_documents_tenant_id_dossier_id_chain_id_sequence_n_key" ON "purchase_documents"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "purchase_document_lines_tenant_id_dossier_id_document_id_idx" ON "purchase_document_lines"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE INDEX "purchase_document_lines_tenant_id_product_id_idx" ON "purchase_document_lines"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_document_lines_tenant_id_dossier_id_id_key" ON "purchase_document_lines"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_document_lines_tenant_id_document_id_line_no_key" ON "purchase_document_lines"("tenant_id", "document_id", "line_no");

-- CreateIndex
CREATE INDEX "purchase_document_taxes_tenant_id_dossier_id_document_id_idx" ON "purchase_document_taxes"("tenant_id", "dossier_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_document_taxes_tenant_id_document_id_tva_code_key" ON "purchase_document_taxes"("tenant_id", "document_id", "tva_code");

-- CreateIndex
CREATE INDEX "purchase_document_links_tenant_id_dossier_id_source_id_idx" ON "purchase_document_links"("tenant_id", "dossier_id", "source_id");

-- CreateIndex
CREATE INDEX "purchase_document_links_tenant_id_dossier_id_target_id_idx" ON "purchase_document_links"("tenant_id", "dossier_id", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_document_links_tenant_id_source_id_target_id_kind_key" ON "purchase_document_links"("tenant_id", "source_id", "target_id", "kind");

-- CreateIndex
CREATE INDEX "purchase_line_links_tenant_id_dossier_id_source_line_id_idx" ON "purchase_line_links"("tenant_id", "dossier_id", "source_line_id");

-- CreateIndex
CREATE INDEX "purchase_line_links_tenant_id_dossier_id_target_line_id_idx" ON "purchase_line_links"("tenant_id", "dossier_id", "target_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_line_links_tenant_id_source_line_id_target_line_id_key" ON "purchase_line_links"("tenant_id", "source_line_id", "target_line_id");

-- CreateIndex
CREATE INDEX "partner_ledger_entries_tenant_id_dossier_id_partner_id_side_idx" ON "partner_ledger_entries"("tenant_id", "dossier_id", "partner_id", "side", "entry_date");

-- CreateIndex
CREATE INDEX "partner_ledger_entries_tenant_id_partner_id_idx" ON "partner_ledger_entries"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "partner_ledger_entries_tenant_id_dossier_id_sales_document__idx" ON "partner_ledger_entries"("tenant_id", "dossier_id", "sales_document_id");

-- CreateIndex
CREATE INDEX "partner_ledger_entries_tenant_id_dossier_id_purchase_docume_idx" ON "partner_ledger_entries"("tenant_id", "dossier_id", "purchase_document_id");

-- CreateIndex
CREATE INDEX "partner_ledger_entries_tenant_id_dossier_id_payment_id_idx" ON "partner_ledger_entries"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE INDEX "partner_ledger_entries_tenant_id_dossier_id_instrument_id_idx" ON "partner_ledger_entries"("tenant_id", "dossier_id", "instrument_id");

-- CreateIndex
CREATE INDEX "partner_ledger_entries_tenant_id_dossier_id_reverses_id_idx" ON "partner_ledger_entries"("tenant_id", "dossier_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "partner_ledger_entries_tenant_id_dossier_id_id_key" ON "partner_ledger_entries"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "settlement_allocations_tenant_id_dossier_id_debit_entry_id_idx" ON "settlement_allocations"("tenant_id", "dossier_id", "debit_entry_id");

-- CreateIndex
CREATE INDEX "settlement_allocations_tenant_id_dossier_id_credit_entry_id_idx" ON "settlement_allocations"("tenant_id", "dossier_id", "credit_entry_id");

-- CreateIndex
CREATE INDEX "settlement_allocations_tenant_id_dossier_id_reverses_id_idx" ON "settlement_allocations"("tenant_id", "dossier_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_allocations_tenant_id_dossier_id_id_key" ON "settlement_allocations"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "partner_balances_tenant_id_partner_id_idx" ON "partner_balances"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "partner_balances_tenant_id_dossier_id_partner_id_side_key" ON "partner_balances"("tenant_id", "dossier_id", "partner_id", "side");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_accounts_tenant_id_dossier_id_id_key" ON "treasury_accounts"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_accounts_tenant_id_dossier_id_code_key" ON "treasury_accounts"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "cash_sessions_tenant_id_dossier_id_account_id_idx" ON "cash_sessions"("tenant_id", "dossier_id", "account_id");

-- CreateIndex
CREATE INDEX "cash_sessions_tenant_id_cashier_id_idx" ON "cash_sessions"("tenant_id", "cashier_id");

-- CreateIndex
CREATE INDEX "cash_sessions_tenant_id_dossier_id_tour_id_idx" ON "cash_sessions"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_sessions_tenant_id_dossier_id_id_key" ON "cash_sessions"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_dossier_id_payment_date_idx" ON "payments"("tenant_id", "dossier_id", "payment_date");

-- CreateIndex
CREATE INDEX "payments_tenant_id_group_id_idx" ON "payments"("tenant_id", "group_id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_partner_id_idx" ON "payments"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_dossier_id_account_id_idx" ON "payments"("tenant_id", "dossier_id", "account_id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_dossier_id_sales_rep_id_idx" ON "payments"("tenant_id", "dossier_id", "sales_rep_id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_dossier_id_tour_id_idx" ON "payments"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_dossier_id_expense_id_idx" ON "payments"("tenant_id", "dossier_id", "expense_id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_dossier_id_refund_of_id_idx" ON "payments"("tenant_id", "dossier_id", "refund_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenant_id_dossier_id_id_key" ON "payments"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenant_id_dossier_id_series_id_number_value_key" ON "payments"("tenant_id", "dossier_id", "series_id", "number_value");

-- CreateIndex
CREATE INDEX "treasury_transactions_tenant_id_dossier_id_account_id_occur_idx" ON "treasury_transactions"("tenant_id", "dossier_id", "account_id", "occurred_at");

-- CreateIndex
CREATE INDEX "treasury_transactions_tenant_id_dossier_id_payment_id_idx" ON "treasury_transactions"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE INDEX "treasury_transactions_tenant_id_dossier_id_instrument_id_idx" ON "treasury_transactions"("tenant_id", "dossier_id", "instrument_id");

-- CreateIndex
CREATE INDEX "treasury_transactions_tenant_id_dossier_id_session_id_idx" ON "treasury_transactions"("tenant_id", "dossier_id", "session_id");

-- CreateIndex
CREATE INDEX "treasury_transactions_tenant_id_dossier_id_closing_id_idx" ON "treasury_transactions"("tenant_id", "dossier_id", "closing_id");

-- CreateIndex
CREATE INDEX "treasury_transactions_tenant_id_dossier_id_reverses_id_idx" ON "treasury_transactions"("tenant_id", "dossier_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_transactions_tenant_id_dossier_id_id_key" ON "treasury_transactions"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_transactions_tenant_id_dossier_id_chain_id_sequenc_key" ON "treasury_transactions"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "payment_instruments_tenant_id_dossier_id_status_due_date_idx" ON "payment_instruments"("tenant_id", "dossier_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "payment_instruments_tenant_id_dossier_id_number_idx" ON "payment_instruments"("tenant_id", "dossier_id", "number");

-- CreateIndex
CREATE INDEX "payment_instruments_tenant_id_partner_id_idx" ON "payment_instruments"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "payment_instruments_tenant_id_dossier_id_payment_id_idx" ON "payment_instruments"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_instruments_tenant_id_dossier_id_deposit_account_id_idx" ON "payment_instruments"("tenant_id", "dossier_id", "deposit_account_id");

-- CreateIndex
CREATE INDEX "payment_instruments_tenant_id_endorsed_to_id_idx" ON "payment_instruments"("tenant_id", "endorsed_to_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_instruments_tenant_id_dossier_id_id_key" ON "payment_instruments"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "instrument_events_tenant_id_dossier_id_instrument_id_idx" ON "instrument_events"("tenant_id", "dossier_id", "instrument_id");

-- CreateIndex
CREATE INDEX "instrument_events_tenant_id_dossier_id_reversal_transaction_idx" ON "instrument_events"("tenant_id", "dossier_id", "reversal_transaction_id");

-- CreateIndex
CREATE INDEX "expense_categories_tenant_id_parent_id_idx" ON "expense_categories"("tenant_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_tenant_id_code_key" ON "expense_categories"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_category_id_idx" ON "expenses"("tenant_id", "category_id");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_partner_id_idx" ON "expenses"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "expenses_tenant_id_dossier_id_tour_id_idx" ON "expenses"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_tenant_id_dossier_id_id_key" ON "expenses"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "payment_schedules_tenant_id_dossier_id_status_due_date_idx" ON "payment_schedules"("tenant_id", "dossier_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "payment_schedules_tenant_id_partner_id_idx" ON "payment_schedules"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "payment_schedules_tenant_id_dossier_id_purchase_document_id_idx" ON "payment_schedules"("tenant_id", "dossier_id", "purchase_document_id");

-- CreateIndex
CREATE INDEX "payment_schedules_tenant_id_dossier_id_account_id_idx" ON "payment_schedules"("tenant_id", "dossier_id", "account_id");

-- CreateIndex
CREATE INDEX "payment_schedules_tenant_id_dossier_id_payment_id_idx" ON "payment_schedules"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_closings_tenant_id_dossier_id_id_key" ON "daily_closings"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_closings_tenant_id_dossier_id_account_id_business_dat_key" ON "daily_closings"("tenant_id", "dossier_id", "account_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "daily_closings_tenant_id_dossier_id_account_id_z_number_key" ON "daily_closings"("tenant_id", "dossier_id", "account_id", "z_number");

-- CreateIndex
CREATE UNIQUE INDEX "daily_closings_tenant_id_dossier_id_chain_id_sequence_no_key" ON "daily_closings"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "daily_closing_lines_tenant_id_dossier_id_closing_id_idx" ON "daily_closing_lines"("tenant_id", "dossier_id", "closing_id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_closing_lines_tenant_id_closing_id_line_kind_key_key" ON "daily_closing_lines"("tenant_id", "closing_id", "line_kind", "key");

-- CreateIndex
CREATE INDEX "numbering_series_tenant_id_owner_node_id_idx" ON "numbering_series"("tenant_id", "owner_node_id");

-- CreateIndex
CREATE UNIQUE INDEX "numbering_series_tenant_id_dossier_id_id_key" ON "numbering_series"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "numbering_series_tenant_id_dossier_id_document_type_fiscal__key" ON "numbering_series"("tenant_id", "dossier_id", "document_type", "fiscal_year", "series_code");

-- CreateIndex
CREATE INDEX "isca_chains_tenant_id_node_id_idx" ON "isca_chains"("tenant_id", "node_id");

-- CreateIndex
CREATE UNIQUE INDEX "isca_chains_tenant_id_dossier_id_id_key" ON "isca_chains"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "isca_chains_tenant_id_dossier_id_node_id_key" ON "isca_chains"("tenant_id", "dossier_id", "node_id");

-- CreateIndex
CREATE INDEX "isca_chain_entries_tenant_id_dossier_id_chain_id_idx" ON "isca_chain_entries"("tenant_id", "dossier_id", "chain_id");

-- CreateIndex
CREATE UNIQUE INDEX "isca_chain_entries_tenant_id_chain_id_sequence_no_key" ON "isca_chain_entries"("tenant_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE UNIQUE INDEX "isca_chain_entries_tenant_id_record_type_record_id_key" ON "isca_chain_entries"("tenant_id", "record_type", "record_id");

-- CreateIndex
CREATE UNIQUE INDEX "isca_chain_events_tenant_id_dossier_id_chain_id_sequence_no_key" ON "isca_chain_events"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "isca_tenant_seals_tenant_id_node_id_idx" ON "isca_tenant_seals"("tenant_id", "node_id");

-- CreateIndex
CREATE UNIQUE INDEX "isca_tenant_seals_tenant_id_seal_no_key" ON "isca_tenant_seals"("tenant_id", "seal_no");

-- CreateIndex
CREATE UNIQUE INDEX "isca_seal_countersignatures_tenant_id_seal_id_key" ON "isca_seal_countersignatures"("tenant_id", "seal_id");

-- CreateIndex
CREATE INDEX "chain_verifications_tenant_id_dossier_id_chain_id_idx" ON "chain_verifications"("tenant_id", "dossier_id", "chain_id");

-- CreateIndex
CREATE INDEX "tax_entries_tenant_id_dossier_id_declared_period_kind_idx" ON "tax_entries"("tenant_id", "dossier_id", "declared_period", "kind");

-- CreateIndex
CREATE INDEX "tax_entries_tenant_id_partner_id_idx" ON "tax_entries"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "tax_entries_tenant_id_dossier_id_reverses_id_idx" ON "tax_entries"("tenant_id", "dossier_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_entries_tenant_id_dossier_id_id_key" ON "tax_entries"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_entries_tenant_id_dossier_id_kind_source_source_id_sour_key" ON "tax_entries"("tenant_id", "dossier_id", "kind", "source", "source_id", "source_line_key");

-- CreateIndex
CREATE INDEX "g50_filings_tenant_id_dossier_id_rectifies_id_idx" ON "g50_filings"("tenant_id", "dossier_id", "rectifies_id");

-- CreateIndex
CREATE INDEX "g50_filings_tenant_id_dossier_id_payment_id_idx" ON "g50_filings"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "g50_filings_tenant_id_dossier_id_id_key" ON "g50_filings"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "g50_filings_tenant_id_dossier_id_period_revision_key" ON "g50_filings"("tenant_id", "dossier_id", "period", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "g50_filings_tenant_id_dossier_id_chain_id_sequence_no_key" ON "g50_filings"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "g50_filing_lines_tenant_id_dossier_id_filing_id_idx" ON "g50_filing_lines"("tenant_id", "dossier_id", "filing_id");

-- CreateIndex
CREATE UNIQUE INDEX "g50_filing_lines_tenant_id_filing_id_internal_key_key" ON "g50_filing_lines"("tenant_id", "filing_id", "internal_key");

-- CreateIndex
CREATE UNIQUE INDEX "tax_statements_tenant_id_dossier_id_id_key" ON "tax_statements"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_statements_tenant_id_dossier_id_kind_year_month_revisio_key" ON "tax_statements"("tenant_id", "dossier_id", "kind", "year", "month", "revision");

-- CreateIndex
CREATE INDEX "tax_statement_lines_tenant_id_dossier_id_statement_id_idx" ON "tax_statement_lines"("tenant_id", "dossier_id", "statement_id");

-- CreateIndex
CREATE INDEX "tax_statement_lines_tenant_id_partner_id_idx" ON "tax_statement_lines"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_statement_lines_tenant_id_statement_id_line_no_key" ON "tax_statement_lines"("tenant_id", "statement_id", "line_no");

-- CreateIndex
CREATE INDEX "audit_exports_tenant_id_file_id_idx" ON "audit_exports"("tenant_id", "file_id");

-- CreateIndex
CREATE INDEX "audit_exports_tenant_id_dossier_id_idx" ON "audit_exports"("tenant_id", "dossier_id");

-- CreateIndex
CREATE INDEX "sales_reps_tenant_id_user_id_idx" ON "sales_reps"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "sales_reps_tenant_id_dossier_id_employee_id_idx" ON "sales_reps"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_reps_tenant_id_dossier_id_id_key" ON "sales_reps"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_reps_tenant_id_dossier_id_code_key" ON "sales_reps"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "sales_territories_tenant_id_dossier_id_parent_id_idx" ON "sales_territories"("tenant_id", "dossier_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_territories_tenant_id_dossier_id_id_key" ON "sales_territories"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_territories_tenant_id_dossier_id_code_key" ON "sales_territories"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "vehicles_tenant_id_dossier_id_cashbox_id_idx" ON "vehicles"("tenant_id", "dossier_id", "cashbox_id");

-- CreateIndex
CREATE INDEX "vehicles_tenant_id_node_id_idx" ON "vehicles"("tenant_id", "node_id");

-- CreateIndex
CREATE INDEX "vehicles_tenant_id_dossier_id_default_driver_id_idx" ON "vehicles"("tenant_id", "dossier_id", "default_driver_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_tenant_id_dossier_id_id_key" ON "vehicles"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_tenant_id_dossier_id_plate_key" ON "vehicles"("tenant_id", "dossier_id", "plate");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_tenant_id_dossier_id_warehouse_id_key" ON "vehicles"("tenant_id", "dossier_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "delivery_routes_tenant_id_dossier_id_territory_id_idx" ON "delivery_routes"("tenant_id", "dossier_id", "territory_id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_routes_tenant_id_dossier_id_id_key" ON "delivery_routes"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_routes_tenant_id_dossier_id_code_key" ON "delivery_routes"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "delivery_route_stops_tenant_id_dossier_id_route_id_idx" ON "delivery_route_stops"("tenant_id", "dossier_id", "route_id");

-- CreateIndex
CREATE INDEX "delivery_route_stops_tenant_id_partner_id_idx" ON "delivery_route_stops"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_route_stops_tenant_id_route_id_partner_id_key" ON "delivery_route_stops"("tenant_id", "route_id", "partner_id");

-- CreateIndex
CREATE INDEX "van_tours_tenant_id_dossier_id_tour_date_idx" ON "van_tours"("tenant_id", "dossier_id", "tour_date");

-- CreateIndex
CREATE INDEX "van_tours_tenant_id_dossier_id_route_id_idx" ON "van_tours"("tenant_id", "dossier_id", "route_id");

-- CreateIndex
CREATE INDEX "van_tours_tenant_id_dossier_id_vehicle_id_idx" ON "van_tours"("tenant_id", "dossier_id", "vehicle_id");

-- CreateIndex
CREATE INDEX "van_tours_tenant_id_dossier_id_driver_id_idx" ON "van_tours"("tenant_id", "dossier_id", "driver_id");

-- CreateIndex
CREATE INDEX "van_tours_tenant_id_node_id_idx" ON "van_tours"("tenant_id", "node_id");

-- CreateIndex
CREATE UNIQUE INDEX "van_tours_tenant_id_dossier_id_id_key" ON "van_tours"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "van_tours_tenant_id_dossier_id_number_key" ON "van_tours"("tenant_id", "dossier_id", "number");

-- CreateIndex
CREATE INDEX "tour_visits_tenant_id_tour_id_position_idx" ON "tour_visits"("tenant_id", "tour_id", "position");

-- CreateIndex
CREATE INDEX "tour_visits_tenant_id_dossier_id_tour_id_idx" ON "tour_visits"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE INDEX "tour_visits_tenant_id_partner_id_idx" ON "tour_visits"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "tour_reconciliations_tenant_id_dossier_id_id_key" ON "tour_reconciliations"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tour_reconciliations_tenant_id_dossier_id_tour_id_key" ON "tour_reconciliations"("tenant_id", "dossier_id", "tour_id");

-- CreateIndex
CREATE INDEX "tour_reconciliation_lines_tenant_id_dossier_id_reconciliati_idx" ON "tour_reconciliation_lines"("tenant_id", "dossier_id", "reconciliation_id");

-- CreateIndex
CREATE INDEX "tour_reconciliation_lines_tenant_id_product_id_idx" ON "tour_reconciliation_lines"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_plans_tenant_id_dossier_id_id_key" ON "commission_plans"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_plans_tenant_id_dossier_id_code_key" ON "commission_plans"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "commission_tiers_tenant_id_dossier_id_plan_id_idx" ON "commission_tiers"("tenant_id", "dossier_id", "plan_id");

-- CreateIndex
CREATE INDEX "commission_tiers_tenant_id_family_id_idx" ON "commission_tiers"("tenant_id", "family_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_tiers_tenant_id_plan_id_position_key" ON "commission_tiers"("tenant_id", "plan_id", "position");

-- CreateIndex
CREATE INDEX "commission_assignments_tenant_id_dossier_id_plan_id_idx" ON "commission_assignments"("tenant_id", "dossier_id", "plan_id");

-- CreateIndex
CREATE INDEX "commission_assignments_tenant_id_dossier_id_sales_rep_id_idx" ON "commission_assignments"("tenant_id", "dossier_id", "sales_rep_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_assignments_tenant_id_plan_id_sales_rep_id_valid_key" ON "commission_assignments"("tenant_id", "plan_id", "sales_rep_id", "valid_from");

-- CreateIndex
CREATE INDEX "commission_accruals_tenant_id_dossier_id_sales_rep_id_colle_idx" ON "commission_accruals"("tenant_id", "dossier_id", "sales_rep_id", "collected_on");

-- CreateIndex
CREATE INDEX "commission_accruals_tenant_id_dossier_id_plan_id_idx" ON "commission_accruals"("tenant_id", "dossier_id", "plan_id");

-- CreateIndex
CREATE INDEX "commission_accruals_tenant_id_dossier_id_sales_document_id_idx" ON "commission_accruals"("tenant_id", "dossier_id", "sales_document_id");

-- CreateIndex
CREATE INDEX "commission_accruals_tenant_id_dossier_id_statement_id_idx" ON "commission_accruals"("tenant_id", "dossier_id", "statement_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_accruals_tenant_id_dossier_id_allocation_id_key" ON "commission_accruals"("tenant_id", "dossier_id", "allocation_id");

-- CreateIndex
CREATE INDEX "commission_statements_tenant_id_dossier_id_plan_id_idx" ON "commission_statements"("tenant_id", "dossier_id", "plan_id");

-- CreateIndex
CREATE INDEX "commission_statements_tenant_id_dossier_id_payment_id_idx" ON "commission_statements"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_statements_tenant_id_dossier_id_id_key" ON "commission_statements"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_statements_tenant_id_dossier_id_sales_rep_id_pla_key" ON "commission_statements"("tenant_id", "dossier_id", "sales_rep_id", "plan_id", "period_start");

-- CreateIndex
CREATE INDEX "exchange_rates_currency_code_idx" ON "exchange_rates"("currency_code");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rates_tenant_id_currency_code_rate_date_source_key" ON "exchange_rates"("tenant_id", "currency_code", "rate_date", "source");

-- CreateIndex
CREATE INDEX "import_files_tenant_id_partner_id_idx" ON "import_files"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_files_tenant_id_dossier_id_id_key" ON "import_files"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_files_tenant_id_dossier_id_number_key" ON "import_files"("tenant_id", "dossier_id", "number");

-- CreateIndex
CREATE INDEX "import_invoices_tenant_id_dossier_id_import_file_id_idx" ON "import_invoices"("tenant_id", "dossier_id", "import_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_invoices_tenant_id_dossier_id_id_key" ON "import_invoices"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_invoices_tenant_id_import_file_id_number_key" ON "import_invoices"("tenant_id", "import_file_id", "number");

-- CreateIndex
CREATE INDEX "import_invoice_lines_tenant_id_dossier_id_invoice_id_idx" ON "import_invoice_lines"("tenant_id", "dossier_id", "invoice_id");

-- CreateIndex
CREATE INDEX "import_invoice_lines_tenant_id_product_id_idx" ON "import_invoice_lines"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_invoice_lines_tenant_id_dossier_id_id_key" ON "import_invoice_lines"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "import_invoice_lines_tenant_id_invoice_id_line_no_key" ON "import_invoice_lines"("tenant_id", "invoice_id", "line_no");

-- CreateIndex
CREATE INDEX "import_charges_tenant_id_dossier_id_import_file_id_idx" ON "import_charges"("tenant_id", "dossier_id", "import_file_id");

-- CreateIndex
CREATE INDEX "import_charges_tenant_id_partner_id_idx" ON "import_charges"("tenant_id", "partner_id");

-- CreateIndex
CREATE INDEX "import_charges_tenant_id_dossier_id_purchase_document_id_idx" ON "import_charges"("tenant_id", "dossier_id", "purchase_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_charges_tenant_id_dossier_id_id_key" ON "import_charges"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "landed_cost_allocations_tenant_id_dossier_id_charge_id_idx" ON "landed_cost_allocations"("tenant_id", "dossier_id", "charge_id");

-- CreateIndex
CREATE INDEX "landed_cost_allocations_tenant_id_dossier_id_invoice_line_i_idx" ON "landed_cost_allocations"("tenant_id", "dossier_id", "invoice_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "landed_cost_allocations_tenant_id_charge_id_invoice_line_id_key" ON "landed_cost_allocations"("tenant_id", "charge_id", "invoice_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "employees_tenant_id_dossier_id_id_key" ON "employees"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employees_tenant_id_dossier_id_code_key" ON "employees"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "employment_contracts_tenant_id_dossier_id_employee_id_idx" ON "employment_contracts"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "employment_contracts_tenant_id_dossier_id_id_key" ON "employment_contracts"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pay_items_tenant_id_dossier_id_id_key" ON "pay_items"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pay_items_tenant_id_dossier_id_code_key" ON "pay_items"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE INDEX "employee_pay_items_tenant_id_dossier_id_employee_id_idx" ON "employee_pay_items"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE INDEX "employee_pay_items_tenant_id_dossier_id_pay_item_id_idx" ON "employee_pay_items"("tenant_id", "dossier_id", "pay_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_pay_items_tenant_id_employee_id_pay_item_id_valid__key" ON "employee_pay_items"("tenant_id", "employee_id", "pay_item_id", "valid_from");

-- CreateIndex
CREATE INDEX "attendance_imports_tenant_id_file_id_idx" ON "attendance_imports"("tenant_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_imports_tenant_id_dossier_id_id_key" ON "attendance_imports"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE INDEX "attendance_records_tenant_id_dossier_id_employee_id_idx" ON "attendance_records"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE INDEX "attendance_records_tenant_id_dossier_id_import_id_idx" ON "attendance_records"("tenant_id", "dossier_id", "import_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_records_tenant_id_employee_id_work_date_key" ON "attendance_records"("tenant_id", "employee_id", "work_date");

-- CreateIndex
CREATE INDEX "leave_requests_tenant_id_dossier_id_employee_id_idx" ON "leave_requests"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE INDEX "salary_advances_tenant_id_dossier_id_employee_id_idx" ON "salary_advances"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE INDEX "salary_advances_tenant_id_dossier_id_payment_id_idx" ON "salary_advances"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE INDEX "payroll_runs_ruleset_id_idx" ON "payroll_runs"("ruleset_id");

-- CreateIndex
CREATE INDEX "payroll_runs_tenant_id_dossier_id_corrects_id_idx" ON "payroll_runs"("tenant_id", "dossier_id", "corrects_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_tenant_id_dossier_id_id_key" ON "payroll_runs"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_tenant_id_dossier_id_period_year_period_month__key" ON "payroll_runs"("tenant_id", "dossier_id", "period_year", "period_month", "run_no");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_tenant_id_dossier_id_chain_id_sequence_no_key" ON "payroll_runs"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "payslips_tenant_id_dossier_id_run_id_idx" ON "payslips"("tenant_id", "dossier_id", "run_id");

-- CreateIndex
CREATE INDEX "payslips_tenant_id_dossier_id_employee_id_idx" ON "payslips"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE INDEX "payslips_tenant_id_dossier_id_payment_id_idx" ON "payslips"("tenant_id", "dossier_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_tenant_id_dossier_id_id_key" ON "payslips"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_tenant_id_run_id_employee_id_key" ON "payslips"("tenant_id", "run_id", "employee_id");

-- CreateIndex
CREATE INDEX "payslip_lines_tenant_id_dossier_id_payslip_id_idx" ON "payslip_lines"("tenant_id", "dossier_id", "payslip_id");

-- CreateIndex
CREATE INDEX "payslip_lines_tenant_id_dossier_id_pay_item_id_idx" ON "payslip_lines"("tenant_id", "dossier_id", "pay_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_lines_tenant_id_payslip_id_line_no_key" ON "payslip_lines"("tenant_id", "payslip_id", "line_no");

-- CreateIndex
CREATE INDEX "hr_declarations_tenant_id_dossier_id_employee_id_idx" ON "hr_declarations"("tenant_id", "dossier_id", "employee_id");

-- CreateIndex
CREATE INDEX "hr_declarations_tenant_id_file_id_idx" ON "hr_declarations"("tenant_id", "file_id");

-- CreateIndex
CREATE INDEX "gl_accounts_tenant_id_dossier_id_parent_id_idx" ON "gl_accounts"("tenant_id", "dossier_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "gl_accounts_tenant_id_dossier_id_id_key" ON "gl_accounts"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "gl_accounts_tenant_id_dossier_id_code_key" ON "gl_accounts"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "journals_tenant_id_dossier_id_id_key" ON "journals"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "journals_tenant_id_dossier_id_code_key" ON "journals"("tenant_id", "dossier_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_years_tenant_id_dossier_id_id_key" ON "fiscal_years"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_years_tenant_id_dossier_id_label_key" ON "fiscal_years"("tenant_id", "dossier_id", "label");

-- CreateIndex
CREATE INDEX "accounting_periods_tenant_id_dossier_id_starts_on_idx" ON "accounting_periods"("tenant_id", "dossier_id", "starts_on");

-- CreateIndex
CREATE INDEX "accounting_periods_tenant_id_dossier_id_fiscal_year_id_idx" ON "accounting_periods"("tenant_id", "dossier_id", "fiscal_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_periods_tenant_id_dossier_id_id_key" ON "accounting_periods"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_periods_tenant_id_fiscal_year_id_period_no_key" ON "accounting_periods"("tenant_id", "fiscal_year_id", "period_no");

-- CreateIndex
CREATE UNIQUE INDEX "accounting_periods_tenant_id_dossier_id_chain_id_sequence_n_key" ON "accounting_periods"("tenant_id", "dossier_id", "chain_id", "sequence_no");

-- CreateIndex
CREATE INDEX "journal_entries_tenant_id_dossier_id_source_source_id_idx" ON "journal_entries"("tenant_id", "dossier_id", "source", "source_id");

-- CreateIndex
CREATE INDEX "journal_entries_tenant_id_dossier_id_entry_date_idx" ON "journal_entries"("tenant_id", "dossier_id", "entry_date");

-- CreateIndex
CREATE INDEX "journal_entries_tenant_id_dossier_id_period_id_idx" ON "journal_entries"("tenant_id", "dossier_id", "period_id");

-- CreateIndex
CREATE INDEX "journal_entries_tenant_id_dossier_id_reverses_id_idx" ON "journal_entries"("tenant_id", "dossier_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_tenant_id_dossier_id_id_key" ON "journal_entries"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_tenant_id_dossier_id_journal_id_period_id_e_key" ON "journal_entries"("tenant_id", "dossier_id", "journal_id", "period_id", "entry_no");

-- CreateIndex
CREATE INDEX "journal_entry_lines_tenant_id_dossier_id_entry_id_idx" ON "journal_entry_lines"("tenant_id", "dossier_id", "entry_id");

-- CreateIndex
CREATE INDEX "journal_entry_lines_tenant_id_dossier_id_account_id_idx" ON "journal_entry_lines"("tenant_id", "dossier_id", "account_id");

-- CreateIndex
CREATE INDEX "journal_entry_lines_tenant_id_partner_id_idx" ON "journal_entry_lines"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_lines_tenant_id_dossier_id_id_key" ON "journal_entry_lines"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_lines_tenant_id_entry_id_line_no_key" ON "journal_entry_lines"("tenant_id", "entry_id", "line_no");

-- CreateIndex
CREATE INDEX "lettrage_groups_tenant_id_partner_id_idx" ON "lettrage_groups"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "lettrage_groups_tenant_id_dossier_id_id_key" ON "lettrage_groups"("tenant_id", "dossier_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "lettrage_groups_tenant_id_dossier_id_account_id_code_key" ON "lettrage_groups"("tenant_id", "dossier_id", "account_id", "code");

-- CreateIndex
CREATE INDEX "lettrage_lines_tenant_id_dossier_id_group_id_idx" ON "lettrage_lines"("tenant_id", "dossier_id", "group_id");

-- CreateIndex
CREATE UNIQUE INDEX "lettrage_lines_tenant_id_dossier_id_entry_line_id_key" ON "lettrage_lines"("tenant_id", "dossier_id", "entry_line_id");

-- CreateIndex
CREATE INDEX "posting_rules_tenant_id_dossier_id_journal_id_idx" ON "posting_rules"("tenant_id", "dossier_id", "journal_id");

-- CreateIndex
CREATE INDEX "posting_rules_tenant_id_dossier_id_debit_account_id_idx" ON "posting_rules"("tenant_id", "dossier_id", "debit_account_id");

-- CreateIndex
CREATE INDEX "posting_rules_tenant_id_dossier_id_credit_account_id_idx" ON "posting_rules"("tenant_id", "dossier_id", "credit_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "posting_rules_tenant_id_dossier_id_source_event_key_key" ON "posting_rules"("tenant_id", "dossier_id", "source", "event_key");

-- CreateIndex
CREATE INDEX "alert_channels_tenant_id_user_id_idx" ON "alert_channels"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "alert_rules_tenant_id_code_idx" ON "alert_rules"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "alert_rules_tenant_id_scope_dossier_id_idx" ON "alert_rules"("tenant_id", "scope_dossier_id");

-- CreateIndex
CREATE INDEX "alert_rule_channels_tenant_id_channel_id_idx" ON "alert_rule_channels"("tenant_id", "channel_id");

-- CreateIndex
CREATE UNIQUE INDEX "alert_rule_channels_tenant_id_rule_id_channel_id_key" ON "alert_rule_channels"("tenant_id", "rule_id", "channel_id");

-- CreateIndex
CREATE INDEX "alert_events_tenant_id_created_at_idx" ON "alert_events"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "alert_events_tenant_id_rule_id_idx" ON "alert_events"("tenant_id", "rule_id");

-- CreateIndex
CREATE INDEX "alert_deliveries_tenant_id_channel_id_idx" ON "alert_deliveries"("tenant_id", "channel_id");

-- CreateIndex
CREATE UNIQUE INDEX "alert_deliveries_tenant_id_event_id_channel_id_key" ON "alert_deliveries"("tenant_id", "event_id", "channel_id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_metrics_tenant_id_dossier_id_metric_date_key" ON "daily_metrics"("tenant_id", "dossier_id", "metric_date");

-- CreateIndex
CREATE INDEX "portal_users_tenant_id_partner_id_idx" ON "portal_users"("tenant_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "portal_users_tenant_id_email_key" ON "portal_users"("tenant_id", "email");

-- CreateIndex
CREATE INDEX "sync_envelopes_tenant_id_status_idx" ON "sync_envelopes"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sync_envelopes_tenant_id_node_id_node_seq_key" ON "sync_envelopes"("tenant_id", "node_id", "node_seq");

-- CreateIndex
CREATE INDEX "sync_anomalies_tenant_id_status_idx" ON "sync_anomalies"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "sync_anomalies_tenant_id_envelope_id_idx" ON "sync_anomalies"("tenant_id", "envelope_id");

-- CreateIndex
CREATE INDEX "sync_anomalies_tenant_id_scope_dossier_id_idx" ON "sync_anomalies"("tenant_id", "scope_dossier_id");

-- CreateIndex
CREATE UNIQUE INDEX "sync_cursors_tenant_id_node_id_stream_key" ON "sync_cursors"("tenant_id", "node_id", "stream");

-- CreateIndex
CREATE INDEX "outbox_events_processed_at_available_at_idx" ON "outbox_events"("processed_at", "available_at");

-- CreateIndex
CREATE INDEX "outbox_events_tenant_id_aggregate_type_aggregate_id_idx" ON "outbox_events"("tenant_id", "aggregate_type", "aggregate_id");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_tenant_id_key_key" ON "idempotency_keys"("tenant_id", "key");

-- AddForeignKey
ALTER TABLE "platform_sessions" ADD CONSTRAINT "platform_sessions_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "presets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_wilaya_id_fkey" FOREIGN KEY ("wilaya_id") REFERENCES "wilayas"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "plans" ADD CONSTRAINT "plans_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "presets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_tenant_id_subscription_id_fkey" FOREIGN KEY ("tenant_id", "subscription_id") REFERENCES "subscriptions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "module_dependencies" ADD CONSTRAINT "module_dependencies_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "module_dependencies" ADD CONSTRAINT "module_dependencies_requires_key_fkey" FOREIGN KEY ("requires_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "micro_flags" ADD CONSTRAINT "micro_flags_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "presets" ADD CONSTRAINT "presets_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "presets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "preset_modules" ADD CONSTRAINT "preset_modules_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "presets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "preset_modules" ADD CONSTRAINT "preset_modules_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "preset_flags" ADD CONSTRAINT "preset_flags_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "presets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "preset_flags" ADD CONSTRAINT "preset_flags_flag_key_fkey" FOREIGN KEY ("flag_key") REFERENCES "micro_flags"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "preset_quotas" ADD CONSTRAINT "preset_quotas_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "presets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "preset_quotas" ADD CONSTRAINT "preset_quotas_quota_key_fkey" FOREIGN KEY ("quota_key") REFERENCES "quota_definitions"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_module_overrides" ADD CONSTRAINT "tenant_module_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_module_overrides" ADD CONSTRAINT "tenant_module_overrides_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_module_overrides" ADD CONSTRAINT "tenant_module_overrides_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_flag_overrides" ADD CONSTRAINT "tenant_flag_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_flag_overrides" ADD CONSTRAINT "tenant_flag_overrides_flag_key_fkey" FOREIGN KEY ("flag_key") REFERENCES "micro_flags"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_flag_overrides" ADD CONSTRAINT "tenant_flag_overrides_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_quota_overrides" ADD CONSTRAINT "tenant_quota_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_quota_overrides" ADD CONSTRAINT "tenant_quota_overrides_quota_key_fkey" FOREIGN KEY ("quota_key") REFERENCES "quota_definitions"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tenant_quota_overrides" ADD CONSTRAINT "tenant_quota_overrides_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entitlement_snapshots" ADD CONSTRAINT "entitlement_snapshots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quota_usages" ADD CONSTRAINT "quota_usages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "quota_usages" ADD CONSTRAINT "quota_usages_quota_key_fkey" FOREIGN KEY ("quota_key") REFERENCES "quota_definitions"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_signing_key_id_fkey" FOREIGN KEY ("signing_key_id") REFERENCES "license_signing_keys"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_tenant_id_snapshot_id_fkey" FOREIGN KEY ("tenant_id", "snapshot_id") REFERENCES "entitlement_snapshots"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "license_revocations" ADD CONSTRAINT "license_revocations_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "licenses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "license_revocations" ADD CONSTRAINT "license_revocations_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publisher_commitments" ADD CONSTRAINT "publisher_commitments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publisher_commitments" ADD CONSTRAINT "publisher_commitments_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "impersonation_sessions" ADD CONSTRAINT "impersonation_sessions_platform_user_id_fkey" FOREIGN KEY ("platform_user_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "impersonation_sessions" ADD CONSTRAINT "impersonation_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "communes" ADD CONSTRAINT "communes_wilaya_id_fkey" FOREIGN KEY ("wilaya_id") REFERENCES "wilayas"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_rulesets" ADD CONSTRAINT "legal_rulesets_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_rulesets" ADD CONSTRAINT "legal_rulesets_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "platform_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_tva_rates" ADD CONSTRAINT "legal_tva_rates_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_stamp_brackets" ADD CONSTRAINT "legal_stamp_brackets_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_irg_brackets" ADD CONSTRAINT "legal_irg_brackets_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_contribution_rates" ADD CONSTRAINT "legal_contribution_rates_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_parameters" ADD CONSTRAINT "legal_parameters_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_payment_modes" ADD CONSTRAINT "legal_payment_modes_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "legal_g50_lines" ADD CONSTRAINT "legal_g50_lines_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_commune_id_fkey" FOREIGN KEY ("commune_id") REFERENCES "communes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_wilaya_id_fkey" FOREIGN KEY ("wilaya_id") REFERENCES "wilayas"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_tenant_id_home_node_id_fkey" FOREIGN KEY ("tenant_id", "home_node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dossiers" ADD CONSTRAINT "dossiers_tenant_id_logo_file_id_fkey" FOREIGN KEY ("tenant_id", "logo_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "dossier_prorata" ADD CONSTRAINT "dossier_prorata_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "establishments" ADD CONSTRAINT "establishments_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "establishments" ADD CONSTRAINT "establishments_commune_id_fkey" FOREIGN KEY ("commune_id") REFERENCES "communes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "establishments" ADD CONSTRAINT "establishments_wilaya_id_fkey" FOREIGN KEY ("wilaya_id") REFERENCES "wilayas"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "permissions" ADD CONSTRAINT "permissions_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_key_fkey" FOREIGN KEY ("permission_key") REFERENCES "permissions"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_warehouse_access" ADD CONSTRAINT "user_warehouse_access_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_warehouse_access" ADD CONSTRAINT "user_warehouse_access_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_nodes" ADD CONSTRAINT "sync_nodes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_nodes" ADD CONSTRAINT "sync_nodes_tenant_id_license_id_fkey" FOREIGN KEY ("tenant_id", "license_id") REFERENCES "licenses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "custom_field_definitions" ADD CONSTRAINT "custom_field_definitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "print_templates" ADD CONSTRAINT "print_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "print_templates" ADD CONSTRAINT "print_templates_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "print_template_versions" ADD CONSTRAINT "print_template_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "print_template_versions" ADD CONSTRAINT "print_template_versions_tenant_id_template_id_fkey" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "print_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "print_template_versions" ADD CONSTRAINT "print_template_versions_tenant_id_published_by_id_fkey" FOREIGN KEY ("tenant_id", "published_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_tenant_id_uploaded_by_id_fkey" FOREIGN KEY ("tenant_id", "uploaded_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_families" ADD CONSTRAINT "product_families_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_families" ADD CONSTRAINT "product_families_tenant_id_parent_id_fkey" FOREIGN KEY ("tenant_id", "parent_id") REFERENCES "product_families"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_family_id_fkey" FOREIGN KEY ("tenant_id", "family_id") REFERENCES "product_families"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_brand_id_fkey" FOREIGN KEY ("tenant_id", "brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_base_unit_id_fkey" FOREIGN KEY ("tenant_id", "base_unit_id") REFERENCES "units"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_image_id_fkey" FOREIGN KEY ("tenant_id", "image_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_packagings" ADD CONSTRAINT "product_packagings_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_packagings" ADD CONSTRAINT "product_packagings_tenant_id_contains_id_fkey" FOREIGN KEY ("tenant_id", "contains_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_tiers" ADD CONSTRAINT "price_tiers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_tenant_id_tier_id_fkey" FOREIGN KEY ("tenant_id", "tier_id") REFERENCES "price_tiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_tenant_id_price_list_id_fkey" FOREIGN KEY ("tenant_id", "price_list_id") REFERENCES "price_lists"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "price_list_items" ADD CONSTRAINT "price_list_items_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_tenant_id_tier_id_fkey" FOREIGN KEY ("tenant_id", "tier_id") REFERENCES "price_tiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_tenant_id_promotion_id_fkey" FOREIGN KEY ("tenant_id", "promotion_id") REFERENCES "promotions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_tenant_id_family_id_fkey" FOREIGN KEY ("tenant_id", "family_id") REFERENCES "product_families"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_tenant_id_free_product_id_fkey" FOREIGN KEY ("tenant_id", "free_product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_tenant_id_free_packaging_id_fkey" FOREIGN KEY ("tenant_id", "free_packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_commune_id_fkey" FOREIGN KEY ("commune_id") REFERENCES "communes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_wilaya_id_fkey" FOREIGN KEY ("wilaya_id") REFERENCES "wilayas"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_contacts" ADD CONSTRAINT "partner_contacts_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_tax_exemptions" ADD CONSTRAINT "partner_tax_exemptions_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_tax_exemptions" ADD CONSTRAINT "partner_tax_exemptions_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_verifications" ADD CONSTRAINT "partner_verifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_verifications" ADD CONSTRAINT "partner_verifications_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_verifications" ADD CONSTRAINT "partner_verifications_tenant_id_checked_by_id_fkey" FOREIGN KEY ("tenant_id", "checked_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_verifications" ADD CONSTRAINT "partner_verifications_tenant_id_proof_file_id_fkey" FOREIGN KEY ("tenant_id", "proof_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_tenant_id_price_tier_id_fkey" FOREIGN KEY ("tenant_id", "price_tier_id") REFERENCES "price_tiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_tenant_id_dossier_id_sales_rep_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_rep_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_tenant_id_dossier_id_territory_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "territory_id") REFERENCES "sales_territories"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "supplier_accounts" ADD CONSTRAINT "supplier_accounts_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "supplier_accounts" ADD CONSTRAINT "supplier_accounts_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "supplier_accounts" ADD CONSTRAINT "supplier_accounts_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_dossier_id_establishment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "establishment_id") REFERENCES "establishments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_manager_id_fkey" FOREIGN KEY ("tenant_id", "manager_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_lots" ADD CONSTRAINT "product_lots_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_lots" ADD CONSTRAINT "product_lots_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_lots" ADD CONSTRAINT "product_lots_tenant_id_supplier_id_fkey" FOREIGN KEY ("tenant_id", "supplier_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_series_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "series_id") REFERENCES "numbering_series"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_sales_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_purchase_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_transfer_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "transfer_id") REFERENCES "stock_transfers"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_inventory_count_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "inventory_count_id") REFERENCES "inventory_counts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reverses_id") REFERENCES "stock_operations"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_validated_by_id_fkey" FOREIGN KEY ("tenant_id", "validated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_operations" ADD CONSTRAINT "stock_operations_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_operation_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "operation_id") REFERENCES "stock_operations"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "lot_id") REFERENCES "product_lots"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_cost_of_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "cost_of_id") REFERENCES "stock_movements"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_replaces_cost_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "replaces_cost_id") REFERENCES "stock_movements"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_sales_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_line_id") REFERENCES "sales_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_dossier_id_purchase_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_line_id") REFERENCES "purchase_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_tenant_id_dossier_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "lot_id") REFERENCES "product_lots"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_costs" ADD CONSTRAINT "product_costs_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_costs" ADD CONSTRAINT "product_costs_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_thresholds" ADD CONSTRAINT "stock_thresholds_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_thresholds" ADD CONSTRAINT "stock_thresholds_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_tenant_id_dossier_id_sales_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_line_id") REFERENCES "sales_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_tenant_id_dossier_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "lot_id") REFERENCES "product_lots"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_dossier_id_series_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "series_id") REFERENCES "numbering_series"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_dossier_id_from_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "from_warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_dossier_id_to_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "to_warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_shipped_by_id_fkey" FOREIGN KEY ("tenant_id", "shipped_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_received_by_id_fkey" FOREIGN KEY ("tenant_id", "received_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_tenant_id_dossier_id_transfer_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "transfer_id") REFERENCES "stock_transfers"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_tenant_id_dossier_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "lot_id") REFERENCES "product_lots"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_dossier_id_series_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "series_id") REFERENCES "numbering_series"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_validated_by_id_fkey" FOREIGN KEY ("tenant_id", "validated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_dossier_id_count_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "count_id") REFERENCES "inventory_counts"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_dossier_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "lot_id") REFERENCES "product_lots"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_counted_by_id_fkey" FOREIGN KEY ("tenant_id", "counted_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "returnable_packagings" ADD CONSTRAINT "returnable_packagings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "returnable_packagings" ADD CONSTRAINT "returnable_packagings_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_returnables" ADD CONSTRAINT "product_returnables_tenant_id_product_packaging_id_fkey" FOREIGN KEY ("tenant_id", "product_packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_returnables" ADD CONSTRAINT "product_returnables_tenant_id_returnable_id_fkey" FOREIGN KEY ("tenant_id", "returnable_id") REFERENCES "returnable_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_returnable_id_fkey" FOREIGN KEY ("tenant_id", "returnable_id") REFERENCES "returnable_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_dossier_id_sales_doc_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_dossier_id_purchase__fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_dossier_id_reverses__fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reverses_id") REFERENCES "packaging_deposit_movements"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_movements" ADD CONSTRAINT "packaging_deposit_movements_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_balances" ADD CONSTRAINT "packaging_deposit_balances_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_balances" ADD CONSTRAINT "packaging_deposit_balances_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "packaging_deposit_balances" ADD CONSTRAINT "packaging_deposit_balances_tenant_id_returnable_id_fkey" FOREIGN KEY ("tenant_id", "returnable_id") REFERENCES "returnable_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_series_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "series_id") REFERENCES "numbering_series"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_corrects_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "corrects_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_establishment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "establishment_id") REFERENCES "establishments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_sales_rep_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_rep_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_price_tier_id_fkey" FOREIGN KEY ("tenant_id", "price_tier_id") REFERENCES "price_tiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_below_margin_approved_by_id_fkey" FOREIGN KEY ("tenant_id", "below_margin_approved_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_credit_override_by_id_fkey" FOREIGN KEY ("tenant_id", "credit_override_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_print_template_version_id_fkey" FOREIGN KEY ("tenant_id", "print_template_version_id") REFERENCES "print_template_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_validated_by_id_fkey" FOREIGN KEY ("tenant_id", "validated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_lines" ADD CONSTRAINT "sales_document_lines_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_lines" ADD CONSTRAINT "sales_document_lines_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_lines" ADD CONSTRAINT "sales_document_lines_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_lines" ADD CONSTRAINT "sales_document_lines_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_lines" ADD CONSTRAINT "sales_document_lines_tenant_id_promotion_id_fkey" FOREIGN KEY ("tenant_id", "promotion_id") REFERENCES "promotions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_lines" ADD CONSTRAINT "sales_document_lines_tenant_id_dossier_id_free_for_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "free_for_line_id") REFERENCES "sales_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_line_lots" ADD CONSTRAINT "sales_line_lots_tenant_id_dossier_id_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "line_id") REFERENCES "sales_document_lines"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_line_lots" ADD CONSTRAINT "sales_line_lots_tenant_id_dossier_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "lot_id") REFERENCES "product_lots"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_taxes" ADD CONSTRAINT "sales_document_taxes_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_parties" ADD CONSTRAINT "sales_document_parties_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_links" ADD CONSTRAINT "sales_document_links_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_links" ADD CONSTRAINT "sales_document_links_tenant_id_dossier_id_source_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "source_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_document_links" ADD CONSTRAINT "sales_document_links_tenant_id_dossier_id_target_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "target_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_line_links" ADD CONSTRAINT "sales_line_links_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_line_links" ADD CONSTRAINT "sales_line_links_tenant_id_dossier_id_source_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "source_line_id") REFERENCES "sales_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_line_links" ADD CONSTRAINT "sales_line_links_tenant_id_dossier_id_target_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "target_line_id") REFERENCES "sales_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_prints" ADD CONSTRAINT "document_prints_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_prints" ADD CONSTRAINT "document_prints_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_prints" ADD CONSTRAINT "document_prints_tenant_id_template_version_id_fkey" FOREIGN KEY ("tenant_id", "template_version_id") REFERENCES "print_template_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_prints" ADD CONSTRAINT "document_prints_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_dossier_id_series_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "series_id") REFERENCES "numbering_series"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_dossier_id_corrects_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "corrects_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_dossier_id_establishment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "establishment_id") REFERENCES "establishments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_dossier_id_import_file_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "import_file_id") REFERENCES "import_files"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_scan_file_id_fkey" FOREIGN KEY ("tenant_id", "scan_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_validated_by_id_fkey" FOREIGN KEY ("tenant_id", "validated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_lines" ADD CONSTRAINT "purchase_document_lines_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_lines" ADD CONSTRAINT "purchase_document_lines_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_lines" ADD CONSTRAINT "purchase_document_lines_tenant_id_packaging_id_fkey" FOREIGN KEY ("tenant_id", "packaging_id") REFERENCES "product_packagings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_lines" ADD CONSTRAINT "purchase_document_lines_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_taxes" ADD CONSTRAINT "purchase_document_taxes_tenant_id_dossier_id_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_links" ADD CONSTRAINT "purchase_document_links_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_links" ADD CONSTRAINT "purchase_document_links_tenant_id_dossier_id_source_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "source_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_document_links" ADD CONSTRAINT "purchase_document_links_tenant_id_dossier_id_target_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "target_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_line_links" ADD CONSTRAINT "purchase_line_links_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_line_links" ADD CONSTRAINT "purchase_line_links_tenant_id_dossier_id_source_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "source_line_id") REFERENCES "purchase_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_line_links" ADD CONSTRAINT "purchase_line_links_tenant_id_dossier_id_target_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "target_line_id") REFERENCES "purchase_document_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_dossier_id_sales_document_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_dossier_id_purchase_docum_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_dossier_id_instrument_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "instrument_id") REFERENCES "payment_instruments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_dossier_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reverses_id") REFERENCES "partner_ledger_entries"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_ledger_entries" ADD CONSTRAINT "partner_ledger_entries_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "settlement_allocations" ADD CONSTRAINT "settlement_allocations_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "settlement_allocations" ADD CONSTRAINT "settlement_allocations_tenant_id_dossier_id_debit_entry_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "debit_entry_id") REFERENCES "partner_ledger_entries"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "settlement_allocations" ADD CONSTRAINT "settlement_allocations_tenant_id_dossier_id_credit_entry_i_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "credit_entry_id") REFERENCES "partner_ledger_entries"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "settlement_allocations" ADD CONSTRAINT "settlement_allocations_tenant_id_dossier_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reverses_id") REFERENCES "settlement_allocations"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "settlement_allocations" ADD CONSTRAINT "settlement_allocations_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_balances" ADD CONSTRAINT "partner_balances_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "partner_balances" ADD CONSTRAINT "partner_balances_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_accounts" ADD CONSTRAINT "treasury_accounts_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_accounts" ADD CONSTRAINT "treasury_accounts_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_accounts" ADD CONSTRAINT "treasury_accounts_tenant_id_dossier_id_establishment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "establishment_id") REFERENCES "establishments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_accounts" ADD CONSTRAINT "treasury_accounts_tenant_id_responsible_id_fkey" FOREIGN KEY ("tenant_id", "responsible_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_tenant_id_dossier_id_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "account_id") REFERENCES "treasury_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_tenant_id_cashier_id_fkey" FOREIGN KEY ("tenant_id", "cashier_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_dossier_id_series_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "series_id") REFERENCES "numbering_series"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_dossier_id_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "account_id") REFERENCES "treasury_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_dossier_id_sales_rep_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_rep_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_dossier_id_expense_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "expense_id") REFERENCES "expenses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_dossier_id_refund_of_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "refund_of_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_cash_threshold_ack_by_id_fkey" FOREIGN KEY ("tenant_id", "cash_threshold_ack_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_validated_by_id_fkey" FOREIGN KEY ("tenant_id", "validated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "account_id") REFERENCES "treasury_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_instrument_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "instrument_id") REFERENCES "payment_instruments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_session_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "session_id") REFERENCES "cash_sessions"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_closing_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "closing_id") REFERENCES "daily_closings"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reverses_id") REFERENCES "treasury_transactions"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "treasury_transactions" ADD CONSTRAINT "treasury_transactions_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_instruments" ADD CONSTRAINT "payment_instruments_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_instruments" ADD CONSTRAINT "payment_instruments_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_instruments" ADD CONSTRAINT "payment_instruments_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_instruments" ADD CONSTRAINT "payment_instruments_tenant_id_dossier_id_deposit_account_i_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "deposit_account_id") REFERENCES "treasury_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_instruments" ADD CONSTRAINT "payment_instruments_tenant_id_endorsed_to_id_fkey" FOREIGN KEY ("tenant_id", "endorsed_to_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_instruments" ADD CONSTRAINT "payment_instruments_tenant_id_scan_file_id_fkey" FOREIGN KEY ("tenant_id", "scan_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "instrument_events" ADD CONSTRAINT "instrument_events_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "instrument_events" ADD CONSTRAINT "instrument_events_tenant_id_dossier_id_instrument_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "instrument_id") REFERENCES "payment_instruments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "instrument_events" ADD CONSTRAINT "instrument_events_tenant_id_dossier_id_reversal_transactio_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reversal_transaction_id") REFERENCES "treasury_transactions"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "instrument_events" ADD CONSTRAINT "instrument_events_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_parent_id_fkey" FOREIGN KEY ("tenant_id", "parent_id") REFERENCES "expense_categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_category_id_fkey" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "expense_categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_receipt_file_id_fkey" FOREIGN KEY ("tenant_id", "receipt_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_schedules" ADD CONSTRAINT "payment_schedules_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_schedules" ADD CONSTRAINT "payment_schedules_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_schedules" ADD CONSTRAINT "payment_schedules_tenant_id_dossier_id_purchase_document_i_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_schedules" ADD CONSTRAINT "payment_schedules_tenant_id_dossier_id_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "account_id") REFERENCES "treasury_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_schedules" ADD CONSTRAINT "payment_schedules_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "daily_closings" ADD CONSTRAINT "daily_closings_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "daily_closings" ADD CONSTRAINT "daily_closings_tenant_id_dossier_id_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "account_id") REFERENCES "treasury_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "daily_closings" ADD CONSTRAINT "daily_closings_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "daily_closings" ADD CONSTRAINT "daily_closings_tenant_id_closed_by_id_fkey" FOREIGN KEY ("tenant_id", "closed_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "daily_closings" ADD CONSTRAINT "daily_closings_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "daily_closing_lines" ADD CONSTRAINT "daily_closing_lines_tenant_id_dossier_id_closing_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "closing_id") REFERENCES "daily_closings"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "numbering_series" ADD CONSTRAINT "numbering_series_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "numbering_series" ADD CONSTRAINT "numbering_series_tenant_id_owner_node_id_fkey" FOREIGN KEY ("tenant_id", "owner_node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_chains" ADD CONSTRAINT "isca_chains_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_chains" ADD CONSTRAINT "isca_chains_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_chain_entries" ADD CONSTRAINT "isca_chain_entries_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_chain_entries" ADD CONSTRAINT "isca_chain_entries_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_chain_events" ADD CONSTRAINT "isca_chain_events_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_chain_events" ADD CONSTRAINT "isca_chain_events_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_chain_events" ADD CONSTRAINT "isca_chain_events_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_tenant_seals" ADD CONSTRAINT "isca_tenant_seals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_tenant_seals" ADD CONSTRAINT "isca_tenant_seals_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_seal_countersignatures" ADD CONSTRAINT "isca_seal_countersignatures_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "isca_seal_countersignatures" ADD CONSTRAINT "isca_seal_countersignatures_tenant_id_seal_id_fkey" FOREIGN KEY ("tenant_id", "seal_id") REFERENCES "isca_tenant_seals"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chain_verifications" ADD CONSTRAINT "chain_verifications_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chain_verifications" ADD CONSTRAINT "chain_verifications_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chain_verifications" ADD CONSTRAINT "chain_verifications_tenant_id_run_by_id_fkey" FOREIGN KEY ("tenant_id", "run_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_entries" ADD CONSTRAINT "tax_entries_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_entries" ADD CONSTRAINT "tax_entries_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_entries" ADD CONSTRAINT "tax_entries_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_entries" ADD CONSTRAINT "tax_entries_tenant_id_dossier_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reverses_id") REFERENCES "tax_entries"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_tenant_id_dossier_id_rectifies_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "rectifies_id") REFERENCES "g50_filings"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_tenant_id_prepared_by_id_fkey" FOREIGN KEY ("tenant_id", "prepared_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_tenant_id_filed_by_id_fkey" FOREIGN KEY ("tenant_id", "filed_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filings" ADD CONSTRAINT "g50_filings_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "g50_filing_lines" ADD CONSTRAINT "g50_filing_lines_tenant_id_dossier_id_filing_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "filing_id") REFERENCES "g50_filings"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_statements" ADD CONSTRAINT "tax_statements_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_statements" ADD CONSTRAINT "tax_statements_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_statements" ADD CONSTRAINT "tax_statements_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_statements" ADD CONSTRAINT "tax_statements_tenant_id_prepared_by_id_fkey" FOREIGN KEY ("tenant_id", "prepared_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_statement_lines" ADD CONSTRAINT "tax_statement_lines_tenant_id_dossier_id_statement_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "statement_id") REFERENCES "tax_statements"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_statement_lines" ADD CONSTRAINT "tax_statement_lines_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_exports" ADD CONSTRAINT "audit_exports_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_exports" ADD CONSTRAINT "audit_exports_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_exports" ADD CONSTRAINT "audit_exports_tenant_id_requested_by_id_fkey" FOREIGN KEY ("tenant_id", "requested_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_reps" ADD CONSTRAINT "sales_reps_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_reps" ADD CONSTRAINT "sales_reps_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_reps" ADD CONSTRAINT "sales_reps_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_territories" ADD CONSTRAINT "sales_territories_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sales_territories" ADD CONSTRAINT "sales_territories_tenant_id_dossier_id_parent_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "parent_id") REFERENCES "sales_territories"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_dossier_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_dossier_id_cashbox_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "cashbox_id") REFERENCES "treasury_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_dossier_id_default_driver_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "default_driver_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_tenant_id_dossier_id_territory_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "territory_id") REFERENCES "sales_territories"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "delivery_route_stops" ADD CONSTRAINT "delivery_route_stops_tenant_id_dossier_id_route_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "route_id") REFERENCES "delivery_routes"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "delivery_route_stops" ADD CONSTRAINT "delivery_route_stops_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "van_tours" ADD CONSTRAINT "van_tours_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "van_tours" ADD CONSTRAINT "van_tours_tenant_id_dossier_id_route_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "route_id") REFERENCES "delivery_routes"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "van_tours" ADD CONSTRAINT "van_tours_tenant_id_dossier_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "van_tours" ADD CONSTRAINT "van_tours_tenant_id_dossier_id_driver_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "driver_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "van_tours" ADD CONSTRAINT "van_tours_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_visits" ADD CONSTRAINT "tour_visits_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_visits" ADD CONSTRAINT "tour_visits_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_reconciliations" ADD CONSTRAINT "tour_reconciliations_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_reconciliations" ADD CONSTRAINT "tour_reconciliations_tenant_id_dossier_id_tour_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "tour_id") REFERENCES "van_tours"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_reconciliations" ADD CONSTRAINT "tour_reconciliations_tenant_id_validated_by_id_fkey" FOREIGN KEY ("tenant_id", "validated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_reconciliation_lines" ADD CONSTRAINT "tour_reconciliation_lines_tenant_id_dossier_id_reconciliat_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reconciliation_id") REFERENCES "tour_reconciliations"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_reconciliation_lines" ADD CONSTRAINT "tour_reconciliation_lines_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tour_reconciliation_lines" ADD CONSTRAINT "tour_reconciliation_lines_tenant_id_dossier_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "lot_id") REFERENCES "product_lots"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_plans" ADD CONSTRAINT "commission_plans_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_tiers" ADD CONSTRAINT "commission_tiers_tenant_id_dossier_id_plan_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "plan_id") REFERENCES "commission_plans"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_tiers" ADD CONSTRAINT "commission_tiers_tenant_id_family_id_fkey" FOREIGN KEY ("tenant_id", "family_id") REFERENCES "product_families"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_assignments" ADD CONSTRAINT "commission_assignments_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_assignments" ADD CONSTRAINT "commission_assignments_tenant_id_dossier_id_plan_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "plan_id") REFERENCES "commission_plans"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_assignments" ADD CONSTRAINT "commission_assignments_tenant_id_dossier_id_sales_rep_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_rep_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_accruals" ADD CONSTRAINT "commission_accruals_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_accruals" ADD CONSTRAINT "commission_accruals_tenant_id_dossier_id_sales_rep_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_rep_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_accruals" ADD CONSTRAINT "commission_accruals_tenant_id_dossier_id_plan_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "plan_id") REFERENCES "commission_plans"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_accruals" ADD CONSTRAINT "commission_accruals_tenant_id_dossier_id_allocation_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "allocation_id") REFERENCES "settlement_allocations"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_accruals" ADD CONSTRAINT "commission_accruals_tenant_id_dossier_id_sales_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_document_id") REFERENCES "sales_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_accruals" ADD CONSTRAINT "commission_accruals_tenant_id_dossier_id_statement_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "statement_id") REFERENCES "commission_statements"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_tenant_id_dossier_id_sales_rep_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "sales_rep_id") REFERENCES "sales_reps"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_tenant_id_dossier_id_plan_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "plan_id") REFERENCES "commission_plans"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_invoices" ADD CONSTRAINT "import_invoices_tenant_id_dossier_id_import_file_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "import_file_id") REFERENCES "import_files"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_invoices" ADD CONSTRAINT "import_invoices_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_invoices" ADD CONSTRAINT "import_invoices_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_invoice_lines" ADD CONSTRAINT "import_invoice_lines_tenant_id_dossier_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "invoice_id") REFERENCES "import_invoices"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_invoice_lines" ADD CONSTRAINT "import_invoice_lines_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charges" ADD CONSTRAINT "import_charges_tenant_id_dossier_id_import_file_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "import_file_id") REFERENCES "import_files"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charges" ADD CONSTRAINT "import_charges_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charges" ADD CONSTRAINT "import_charges_tenant_id_dossier_id_purchase_document_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "purchase_document_id") REFERENCES "purchase_documents"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "import_charges" ADD CONSTRAINT "import_charges_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "landed_cost_allocations" ADD CONSTRAINT "landed_cost_allocations_tenant_id_dossier_id_charge_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "charge_id") REFERENCES "import_charges"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "landed_cost_allocations" ADD CONSTRAINT "landed_cost_allocations_tenant_id_dossier_id_invoice_line__fkey" FOREIGN KEY ("tenant_id", "dossier_id", "invoice_line_id") REFERENCES "import_invoice_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "pay_items" ADD CONSTRAINT "pay_items_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "employee_pay_items" ADD CONSTRAINT "employee_pay_items_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "employee_pay_items" ADD CONSTRAINT "employee_pay_items_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "employee_pay_items" ADD CONSTRAINT "employee_pay_items_tenant_id_dossier_id_pay_item_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "pay_item_id") REFERENCES "pay_items"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_imports" ADD CONSTRAINT "attendance_imports_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_imports" ADD CONSTRAINT "attendance_imports_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_imports" ADD CONSTRAINT "attendance_imports_tenant_id_imported_by_id_fkey" FOREIGN KEY ("tenant_id", "imported_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_tenant_id_dossier_id_import_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "import_id") REFERENCES "attendance_imports"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_tenant_id_corrected_by_id_fkey" FOREIGN KEY ("tenant_id", "corrected_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_tenant_id_approved_by_id_fkey" FOREIGN KEY ("tenant_id", "approved_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_ruleset_id_fkey" FOREIGN KEY ("ruleset_id") REFERENCES "legal_rulesets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_tenant_id_dossier_id_corrects_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "corrects_id") REFERENCES "payroll_runs"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_tenant_id_validated_by_id_fkey" FOREIGN KEY ("tenant_id", "validated_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_tenant_id_dossier_id_run_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "run_id") REFERENCES "payroll_runs"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_tenant_id_dossier_id_contract_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "contract_id") REFERENCES "employment_contracts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_tenant_id_dossier_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payment_id") REFERENCES "payments"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_tenant_id_dossier_id_payslip_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "payslip_id") REFERENCES "payslips"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_tenant_id_dossier_id_pay_item_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "pay_item_id") REFERENCES "pay_items"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "hr_declarations" ADD CONSTRAINT "hr_declarations_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "hr_declarations" ADD CONSTRAINT "hr_declarations_tenant_id_dossier_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "employee_id") REFERENCES "employees"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "hr_declarations" ADD CONSTRAINT "hr_declarations_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "hr_declarations" ADD CONSTRAINT "hr_declarations_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "gl_accounts" ADD CONSTRAINT "gl_accounts_tenant_id_dossier_id_parent_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "parent_id") REFERENCES "gl_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journals" ADD CONSTRAINT "journals_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_tenant_id_closed_by_id_fkey" FOREIGN KEY ("tenant_id", "closed_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_tenant_id_dossier_id_fiscal_year_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "fiscal_year_id") REFERENCES "fiscal_years"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_tenant_id_locked_by_id_fkey" FOREIGN KEY ("tenant_id", "locked_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_tenant_id_dossier_id_chain_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "chain_id") REFERENCES "isca_chains"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_dossier_id_journal_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "journal_id") REFERENCES "journals"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_dossier_id_period_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "period_id") REFERENCES "accounting_periods"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_dossier_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "reverses_id") REFERENCES "journal_entries"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_tenant_id_created_by_id_fkey" FOREIGN KEY ("tenant_id", "created_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_tenant_id_dossier_id_entry_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "entry_id") REFERENCES "journal_entries"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_tenant_id_dossier_id_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "account_id") REFERENCES "gl_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lettrage_groups" ADD CONSTRAINT "lettrage_groups_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lettrage_groups" ADD CONSTRAINT "lettrage_groups_tenant_id_dossier_id_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "account_id") REFERENCES "gl_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lettrage_groups" ADD CONSTRAINT "lettrage_groups_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lettrage_groups" ADD CONSTRAINT "lettrage_groups_tenant_id_lettered_by_id_fkey" FOREIGN KEY ("tenant_id", "lettered_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lettrage_lines" ADD CONSTRAINT "lettrage_lines_tenant_id_dossier_id_group_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "group_id") REFERENCES "lettrage_groups"("tenant_id", "dossier_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lettrage_lines" ADD CONSTRAINT "lettrage_lines_tenant_id_dossier_id_entry_line_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "entry_line_id") REFERENCES "journal_entry_lines"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "posting_rules" ADD CONSTRAINT "posting_rules_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "posting_rules" ADD CONSTRAINT "posting_rules_tenant_id_dossier_id_journal_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "journal_id") REFERENCES "journals"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "posting_rules" ADD CONSTRAINT "posting_rules_tenant_id_dossier_id_debit_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "debit_account_id") REFERENCES "gl_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "posting_rules" ADD CONSTRAINT "posting_rules_tenant_id_dossier_id_credit_account_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id", "credit_account_id") REFERENCES "gl_accounts"("tenant_id", "dossier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_channels" ADD CONSTRAINT "alert_channels_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_channels" ADD CONSTRAINT "alert_channels_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_rule_channels" ADD CONSTRAINT "alert_rule_channels_tenant_id_rule_id_fkey" FOREIGN KEY ("tenant_id", "rule_id") REFERENCES "alert_rules"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_rule_channels" ADD CONSTRAINT "alert_rule_channels_tenant_id_channel_id_fkey" FOREIGN KEY ("tenant_id", "channel_id") REFERENCES "alert_channels"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_tenant_id_rule_id_fkey" FOREIGN KEY ("tenant_id", "rule_id") REFERENCES "alert_rules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_deliveries" ADD CONSTRAINT "alert_deliveries_tenant_id_event_id_fkey" FOREIGN KEY ("tenant_id", "event_id") REFERENCES "alert_events"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "alert_deliveries" ADD CONSTRAINT "alert_deliveries_tenant_id_channel_id_fkey" FOREIGN KEY ("tenant_id", "channel_id") REFERENCES "alert_channels"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "daily_metrics" ADD CONSTRAINT "daily_metrics_tenant_id_dossier_id_fkey" FOREIGN KEY ("tenant_id", "dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "portal_users" ADD CONSTRAINT "portal_users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "portal_users" ADD CONSTRAINT "portal_users_tenant_id_partner_id_fkey" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "partners"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_envelopes" ADD CONSTRAINT "sync_envelopes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_envelopes" ADD CONSTRAINT "sync_envelopes_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_envelopes" ADD CONSTRAINT "sync_envelopes_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_anomalies" ADD CONSTRAINT "sync_anomalies_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_anomalies" ADD CONSTRAINT "sync_anomalies_tenant_id_envelope_id_fkey" FOREIGN KEY ("tenant_id", "envelope_id") REFERENCES "sync_envelopes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_anomalies" ADD CONSTRAINT "sync_anomalies_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_anomalies" ADD CONSTRAINT "sync_anomalies_tenant_id_resolved_by_id_fkey" FOREIGN KEY ("tenant_id", "resolved_by_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_feed" ADD CONSTRAINT "change_feed_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "change_feed" ADD CONSTRAINT "change_feed_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sync_cursors" ADD CONSTRAINT "sync_cursors_tenant_id_node_id_fkey" FOREIGN KEY ("tenant_id", "node_id") REFERENCES "sync_nodes"("tenant_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_scope_dossier_id_fkey" FOREIGN KEY ("tenant_id", "scope_dossier_id") REFERENCES "dossiers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

