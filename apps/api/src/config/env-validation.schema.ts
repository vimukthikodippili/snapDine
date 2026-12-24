import * as Joi from 'joi';

// Fails fast at boot if a required secret/URL is missing, instead of
// surfacing a confusing runtime error the first time a route needs it.
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),

  DATABASE_URL: Joi.string().uri().required(),

  JWT_SECRET: Joi.string().min(16).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_SECRET: Joi.string().min(16).required(),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('30d'),

  GUEST_JWT_SECRET: Joi.string().min(16).required(),
  GUEST_JWT_EXPIRES_IN: Joi.string().default('4h'),

  QR_JWT_SECRET: Joi.string().min(16).required(),
  // Optional: unset = printed QR codes never expire; regenerating a table's
  // code is what revokes the old one (Module 3 decision).
  QR_JWT_EXPIRES_IN: Joi.string().optional().allow(''),

  // Guest online payments: 'razorpay', or 'test' (the built-in simulator for
  // dev/CI). Production must use a real gateway: the boot fails rather than
  // taking "test" payments live.
  PAYMENTS_PROVIDER: Joi.when('NODE_ENV', {
    is: 'production',
    then: Joi.string().valid('razorpay').required().messages({
      'any.only': 'PAYMENTS_PROVIDER must be "razorpay" in production',
    }),
    otherwise: Joi.string().valid('test', 'razorpay').default('test'),
  }),
  // SaaS subscriptions (Module 9): 'razorpay' (Razorpay Subscriptions) or
  // 'test' (built-in simulator, dev/CI). Production refuses 'test'.
  BILLING_PROVIDER: Joi.when('NODE_ENV', {
    is: 'production',
    then: Joi.string().valid('razorpay').required().messages({
      'any.only': 'BILLING_PROVIDER must be "razorpay" in production',
    }),
    otherwise: Joi.string().valid('test', 'razorpay').default('test'),
  }),
  // Days a PAST_DUE restaurant keeps full access before it is suspended.
  BILLING_GRACE_DAYS: Joi.number().integer().min(0).max(30).default(5),
  // Length of the no-card free trial for new restaurants.
  TRIAL_DAYS: Joi.number().integer().min(0).max(90).default(14),

  // Razorpay keys: required when either guest payments or subscriptions use it.
  RAZORPAY_KEY_ID: Joi.string()
    .pattern(/^rzp_(test|live)_/)
    .allow('')
    .when('PAYMENTS_PROVIDER', {
      is: 'razorpay',
      then: Joi.required().invalid(''),
    })
    .when('BILLING_PROVIDER', {
      is: 'razorpay',
      then: Joi.required().invalid(''),
    }),
  RAZORPAY_KEY_SECRET: Joi.string()
    .min(8)
    .allow('')
    .when('PAYMENTS_PROVIDER', {
      is: 'razorpay',
      then: Joi.required().invalid(''),
    })
    .when('BILLING_PROVIDER', {
      is: 'razorpay',
      then: Joi.required().invalid(''),
    }),
  // Secret of the guest-payments webhook (dashboard: /payments/webhooks/razorpay).
  RAZORPAY_WEBHOOK_SECRET: Joi.when('PAYMENTS_PROVIDER', {
    is: 'razorpay',
    then: Joi.string().min(8).required(),
    otherwise: Joi.string().optional().allow(''),
  }),
  // Secret of the subscriptions webhook (dashboard: /billing/webhooks/razorpay).
  RAZORPAY_BILLING_WEBHOOK_SECRET: Joi.when('BILLING_PROVIDER', {
    is: 'razorpay',
    then: Joi.string().min(8).required(),
    otherwise: Joi.string().optional().allow(''),
  }),

  API_PORT: Joi.number().port().default(5001),
  API_BASE_URL: Joi.string().uri().default('http://localhost:5001'),
  WEB_BASE_URL: Joi.string().uri().default('http://localhost:5000'),
  // Comma-separated allowlist of browser origins for HTTP + WebSocket CORS.
  CORS_ORIGINS: Joi.string().default('http://localhost:5000'),
  LOG_LEVEL: Joi.string()
    .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
    .default('info'),

  // --- Media storage --------------------------------------------------------
  STORAGE_DRIVER: Joi.string().valid('local', 's3').default('local'),
  MEDIA_MAX_BYTES: Joi.number()
    .integer()
    .min(1024)
    .default(5 * 1024 * 1024),
  UPLOAD_DIR: Joi.string().default('./uploads'),
  S3_BUCKET: Joi.when('STORAGE_DRIVER', {
    is: 's3',
    then: Joi.string().required(),
    otherwise: Joi.string().optional(),
  }),
  S3_REGION: Joi.string().default('auto'),
  S3_ENDPOINT: Joi.string().uri().optional(),
  S3_ACCESS_KEY_ID: Joi.when('STORAGE_DRIVER', {
    is: 's3',
    then: Joi.string().required(),
    otherwise: Joi.string().optional(),
  }),
  S3_SECRET_ACCESS_KEY: Joi.when('STORAGE_DRIVER', {
    is: 's3',
    then: Joi.string().required(),
    otherwise: Joi.string().optional(),
  }),
  // Public base URL objects are served from (bucket URL or CDN).
  S3_PUBLIC_URL: Joi.when('STORAGE_DRIVER', {
    is: 's3',
    then: Joi.string().uri().required(),
    otherwise: Joi.string().optional(),
  }),
  S3_FORCE_PATH_STYLE: Joi.boolean().default(false),

  // --- Email -----------------------------------------------------------------
  MAIL_DRIVER: Joi.string().valid('log', 'smtp').default('log'),
  SMTP_URL: Joi.when('MAIL_DRIVER', {
    is: 'smtp',
    then: Joi.string().required(),
    otherwise: Joi.string().optional(),
  }),
  MAIL_FROM: Joi.string().default('SnapDine <no-reply@snapdine.app>'),
});
