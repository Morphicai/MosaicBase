const required = {
  api: ['JWT_SECRET', 'CLIENT_USER_JWT_SECRET', 'CRYPTO_SECRET', 'SERVICE_TOKEN_SECRET',
    'OPTIMUS_INTERNAL_CALL_SECRET', 'AUTH_SECRET_ENCRYPTION_KEY'],
  portal: ['OPTIMUS_GATEWAY_URL'],
  admin: ['OPTIMUS_GATEWAY_URL','ADMIN_PUBLIC_URL'],
  'better-auth': ['BETTER_AUTH_SECRET', 'BETTER_AUTH_MANAGEMENT_KEY', 'BETTER_AUTH_BROKER_CLIENT_SECRET'],
};
const role = process.argv[2];
if (!Object.hasOwn(required, role)) { console.error('Unknown runtime role'); process.exit(1); }
const missing = required[role].filter(key => !process.env[key]?.trim());
if (missing.length) { console.error('Missing required runtime configuration: ' + missing.join(', ')); process.exit(1); }
if (role === 'api' && Buffer.from(process.env.AUTH_SECRET_ENCRYPTION_KEY, 'base64').length !== 32) {
  console.error('AUTH_SECRET_ENCRYPTION_KEY must be a base64-encoded 32-byte key'); process.exit(1);
}
if (role === 'api' && process.env.DB_SYNCHRONIZE === 'true') {
  console.error('Production schema changes require migrations; DB_SYNCHRONIZE must be false'); process.exit(1);
}
