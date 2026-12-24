// Stable, machine-readable error codes returned in every API error body
// (`{ statusCode, code, message, ... }`). Clients branch on `code`, never on
// `message` — messages are human-facing and may change wording at any time.
// Add new codes; never rename or repurpose an existing one.
export enum ErrorCode {
  // --- Generic ---------------------------------------------------------------
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  BAD_REQUEST = 'BAD_REQUEST',
  NOT_FOUND = 'NOT_FOUND',
  RESOURCE_CONFLICT = 'RESOURCE_CONFLICT',
  RATE_LIMITED = 'RATE_LIMITED',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',

  // --- Auth --------------------------------------------------------------------
  AUTH_UNAUTHENTICATED = 'AUTH_UNAUTHENTICATED',
  AUTH_INVALID_CREDENTIALS = 'AUTH_INVALID_CREDENTIALS',
  AUTH_TOKEN_EXPIRED = 'AUTH_TOKEN_EXPIRED',
  AUTH_TOKEN_INVALID = 'AUTH_TOKEN_INVALID',
  AUTH_SESSION_REVOKED = 'AUTH_SESSION_REVOKED',
  AUTH_ACCOUNT_DISABLED = 'AUTH_ACCOUNT_DISABLED',
  AUTH_FORBIDDEN = 'AUTH_FORBIDDEN',
  AUTH_FORBIDDEN_ROLE = 'AUTH_FORBIDDEN_ROLE',
  AUTH_OWNER_ONLY = 'AUTH_OWNER_ONLY',
  AUTH_TENANT_REQUIRED = 'AUTH_TENANT_REQUIRED',
  EMAIL_ALREADY_IN_USE = 'EMAIL_ALREADY_IN_USE',

  // --- Restaurant / tables / QR -------------------------------------------------
  RESTAURANT_NOT_FOUND = 'RESTAURANT_NOT_FOUND',
  RESTAURANT_INACTIVE = 'RESTAURANT_INACTIVE',
  RESTAURANT_OWNER_EXISTS = 'RESTAURANT_OWNER_EXISTS',
  TABLE_NOT_FOUND = 'TABLE_NOT_FOUND',
  TABLE_TRANSITION_INVALID = 'TABLE_TRANSITION_INVALID',
  TABLE_STATUS_CONFLICT = 'TABLE_STATUS_CONFLICT',
  TABLE_OVERRIDE_REASON_REQUIRED = 'TABLE_OVERRIDE_REASON_REQUIRED',
  TABLE_NOT_READY = 'TABLE_NOT_READY',
  TABLE_SESSION_ENDED = 'TABLE_SESSION_ENDED',
  INVALID_ASSIGNEE = 'INVALID_ASSIGNEE',
  QR_INVALID = 'QR_INVALID',
  QR_REVOKED = 'QR_REVOKED',
  QR_NOT_ISSUED = 'QR_NOT_ISSUED',
  TABLE_IN_USE = 'TABLE_IN_USE',

  // --- Media uploads -------------------------------------------------------------
  UPLOAD_INVALID_TYPE = 'UPLOAD_INVALID_TYPE',
  UPLOAD_TOO_LARGE = 'UPLOAD_TOO_LARGE',
  UPLOAD_NOT_FOUND = 'UPLOAD_NOT_FOUND',
  UPLOAD_TOKEN_INVALID = 'UPLOAD_TOKEN_INVALID',

  // --- Staff invites --------------------------------------------------------------
  INVITE_INVALID = 'INVITE_INVALID',
  INVITE_EXPIRED = 'INVITE_EXPIRED',
  INVITE_PENDING = 'INVITE_PENDING',
  CANNOT_MODIFY_OWNER = 'CANNOT_MODIFY_OWNER',

  // --- Reports --------------------------------------------------------------------
  REPORT_RANGE_INVALID = 'REPORT_RANGE_INVALID',

  // --- Users ---------------------------------------------------------------------
  USER_NOT_FOUND = 'USER_NOT_FOUND',
  CANNOT_REMOVE_OWNER = 'CANNOT_REMOVE_OWNER',

  // --- Menu / orders -------------------------------------------------------------
  MENU_ITEM_NOT_FOUND = 'MENU_ITEM_NOT_FOUND',
  MENU_ITEM_UNAVAILABLE = 'MENU_ITEM_UNAVAILABLE',
  ORDER_NOT_FOUND = 'ORDER_NOT_FOUND',
  ORDER_TRANSITION_INVALID = 'ORDER_TRANSITION_INVALID',
  ORDER_STATUS_CONFLICT = 'ORDER_STATUS_CONFLICT',
  ORDER_ITEM_MISMATCH = 'ORDER_ITEM_MISMATCH',
  MENU_CATEGORY_NOT_FOUND = 'MENU_CATEGORY_NOT_FOUND',
  MENU_CATEGORY_NOT_EMPTY = 'MENU_CATEGORY_NOT_EMPTY',
  MENU_REORDER_MISMATCH = 'MENU_REORDER_MISMATCH',

  // --- Waiter app / payments (Module 5) --------------------------------------------
  SHIFT_ALREADY_OPEN = 'SHIFT_ALREADY_OPEN',
  SHIFT_NOT_OPEN = 'SHIFT_NOT_OPEN',
  TABLE_NOT_SEATABLE = 'TABLE_NOT_SEATABLE',
  BILL_NOTHING_TO_PAY = 'BILL_NOTHING_TO_PAY',
  BILL_FOOD_NOT_SERVED = 'BILL_FOOD_NOT_SERVED',
  PAYMENT_AMOUNT_MISMATCH = 'PAYMENT_AMOUNT_MISMATCH',
  PAYMENT_TENDER_TOO_LOW = 'PAYMENT_TENDER_TOO_LOW',
  TIP_NOT_ALLOWED = 'TIP_NOT_ALLOWED',

  // --- Guest ordering PWA (Module 6) -----------------------------------------------
  PAYMENT_DECLINED = 'PAYMENT_DECLINED',
  PAYMENT_NOT_FOUND = 'PAYMENT_NOT_FOUND',
  PAYMENT_ALREADY_FINAL = 'PAYMENT_ALREADY_FINAL',
  PAYMENTS_TEST_DISABLED = 'PAYMENTS_TEST_DISABLED',
  SPLIT_LOCKED = 'SPLIT_LOCKED',
  SPLIT_MODE_CONFLICT = 'SPLIT_MODE_CONFLICT',
  NOTHING_OF_YOURS_TO_PAY = 'NOTHING_OF_YOURS_TO_PAY',
  BILL_UNPAID = 'BILL_UNPAID',
  TABLE_CALL_COOLDOWN = 'TABLE_CALL_COOLDOWN',
  TABLE_CALL_NOT_FOUND = 'TABLE_CALL_NOT_FOUND',
  TABLE_CALL_CONFLICT = 'TABLE_CALL_CONFLICT',
  REVIEW_NOT_ALLOWED = 'REVIEW_NOT_ALLOWED',
  REVIEW_ALREADY_SUBMITTED = 'REVIEW_ALREADY_SUBMITTED',

  // --- Payments: real gateway & receipts (Module 8) --------------------------------
  PAYMENT_SIGNATURE_INVALID = 'PAYMENT_SIGNATURE_INVALID',
  PAYMENT_PROVIDER_ERROR = 'PAYMENT_PROVIDER_ERROR',
  PAYMENT_PROVIDER_REJECTED = 'PAYMENT_PROVIDER_REJECTED',
  PAYMENT_REFUNDED = 'PAYMENT_REFUNDED',
  RECEIPT_NOT_FOUND = 'RECEIPT_NOT_FOUND',

  // --- SaaS subscription & billing (Module 9) ---------------------------------------
  /** Staff of a suspended/cancelled restaurant (details[0].status says which). */
  SUBSCRIPTION_INACTIVE = 'SUBSCRIPTION_INACTIVE',
  /** Guests of a restaurant that can't take orders — deliberately says nothing about why. */
  RESTAURANT_UNAVAILABLE = 'RESTAURANT_UNAVAILABLE',
  PLAN_LIMIT_REACHED = 'PLAN_LIMIT_REACHED',
  PLAN_NOT_FOUND = 'PLAN_NOT_FOUND',
  BILLING_TRANSITION_INVALID = 'BILLING_TRANSITION_INVALID',
  BILLING_PROVIDER_ERROR = 'BILLING_PROVIDER_ERROR',
  BILLING_ALREADY_SUBSCRIBED = 'BILLING_ALREADY_SUBSCRIBED',
  BILLING_NO_SUBSCRIPTION = 'BILLING_NO_SUBSCRIPTION',
  BILLING_INVOICE_NOT_FOUND = 'BILLING_INVOICE_NOT_FOUND',

  // --- Inventory (Module 10) -------------------------------------------------------
  /** 409: not enough left; details[] = InsufficientStockDetail (menuItemId, available). */
  INSUFFICIENT_STOCK = 'INSUFFICIENT_STOCK',
  /** 403: the restaurant's plan doesn't include this feature. */
  PLAN_UPGRADE_REQUIRED = 'PLAN_UPGRADE_REQUIRED',
  INVENTORY_ITEM_NOT_FOUND = 'INVENTORY_ITEM_NOT_FOUND',
  INVENTORY_ITEM_IN_USE = 'INVENTORY_ITEM_IN_USE',
  SUPPLIER_NOT_FOUND = 'SUPPLIER_NOT_FOUND',
  RECIPE_INVALID = 'RECIPE_INVALID',
  STOCK_WOULD_GO_NEGATIVE = 'STOCK_WOULD_GO_NEGATIVE',
  NOTIFICATION_NOT_FOUND = 'NOTIFICATION_NOT_FOUND',

  // --- POS & counter sales (Module 11) ----------------------------------------------
  /** 403: selling needs your own open shift. */
  SHIFT_REQUIRED = 'SHIFT_REQUIRED',
  // (SHIFT_ALREADY_OPEN / SHIFT_NOT_OPEN above are reused for register shifts.)
  SHIFT_NOT_FOUND = 'SHIFT_NOT_FOUND',
  REGISTER_NOT_FOUND = 'REGISTER_NOT_FOUND',
  PRODUCT_NOT_FOUND = 'PRODUCT_NOT_FOUND',
  BARCODE_TAKEN = 'BARCODE_TAKEN',
  /** 403: above the cashier's discount limit — a manager PIN is needed. */
  DISCOUNT_APPROVAL_REQUIRED = 'DISCOUNT_APPROVAL_REQUIRED',
  /** 403 (refunds): a manager PIN is always needed. */
  MANAGER_PIN_REQUIRED = 'MANAGER_PIN_REQUIRED',
  PIN_INVALID = 'PIN_INVALID',
  /** 423: too many wrong PINs; try again later. */
  PIN_LOCKED = 'PIN_LOCKED',
  PIN_NOT_SET = 'PIN_NOT_SET',
  /** 422: the tenders don't cover the total. */
  PAYMENT_INSUFFICIENT = 'PAYMENT_INSUFFICIENT',
  /** 422: e.g. change on a card payment, a cash payment while offline-only rules apply. */
  INVALID_TENDER = 'INVALID_TENDER',
  REFUND_EXCEEDS_PAID = 'REFUND_EXCEEDS_PAID',
  /** 409: the sale is paid, voided or otherwise past editing. */
  ORDER_NOT_EDITABLE = 'ORDER_NOT_EDITABLE',
  /** 409: the restaurant has switched this feature off (e.g. tables in a shop). */
  FEATURE_DISABLED = 'FEATURE_DISABLED',

  // Module 12: audit trail
  /** 422: this action needs a written reason (refund, void, override, …). */
  REASON_REQUIRED = 'REASON_REQUIRED',
  /** 422: the requested date range is longer than allowed (exports: 90 days). */
  AUDIT_RANGE_TOO_LARGE = 'AUDIT_RANGE_TOO_LARGE',
  /** 403: this role can't see that part of the activity log. */
  AUDIT_ACCESS_DENIED = 'AUDIT_ACCESS_DENIED',
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
  [key: string]: unknown;
}

// Wire shape of every non-2xx HTTP response, and of the `exception` event
// the realtime gateway emits.
export interface ApiErrorBody {
  statusCode: number;
  code: ErrorCode;
  message: string;
  details?: ApiErrorDetail[];
  path?: string;
  timestamp: string;
  requestId?: string;
}

export const SOCKET_EXCEPTION_EVENT = 'exception';
