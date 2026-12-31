import { physicalSchema } from '../../database/persistence/physical-schema.js';
import { physicalField } from '../../database/persistence/document-mapper.js';

export const AUTH_USER = 'AuthUser';
export const AUTH_SESSION = 'AuthSession';
export const userSchema = physicalSchema('users', {
  name: { type: String, required: true, maxlength: 100 },
  email: { type: String, required: true, maxlength: 254 },
  phone: { type: String, maxlength: 16 },
  passwordHash: { type: String, required: true, select: false },
  status: { type: String, enum: ['active', 'disabled'], required: true },
  authVersion: { type: Number, required: true, min: 0 },
  termsVersion: { type: String, maxlength: 32 },
  termsAcceptedAt: { type: Date },
  setupGuideSeenAt: { type: Date },
});
userSchema.index(
  { [physicalField('users', 'email')]: 1 },
  { name: 'auth_email_unique', unique: true },
);
userSchema.index(
  { [physicalField('users', 'phone')]: 1 },
  {
    name: 'auth_phone_unique',
    unique: true,
    partialFilterExpression: {
      [physicalField('users', 'phone')]: { $type: 'string' },
    },
  },
);

export const sessionSchema = physicalSchema('authSessions', {
  userId: { type: String, required: true, immutable: true },
  accessHash: { type: String, required: true, select: false },
  refreshHash: { type: String, required: true, select: false },
  accessExpiresAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, immutable: true },
  revokedAt: { type: Date },
  deviceId: { type: String, maxlength: 64 },
});
sessionSchema.index(
  { [physicalField('authSessions', 'accessHash')]: 1 },
  { name: 'auth_access_unique', unique: true },
);
sessionSchema.index(
  { [physicalField('authSessions', 'refreshHash')]: 1 },
  { name: 'auth_refresh_unique', unique: true },
);
sessionSchema.index(
  { [physicalField('authSessions', 'expiresAt')]: 1 },
  { name: 'auth_session_ttl', expireAfterSeconds: 0 },
);
sessionSchema.index(
  {
    [physicalField('authSessions', 'userId')]: 1,
    [physicalField('authSessions', 'revokedAt')]: 1,
  },
  { name: 'auth_user_sessions' },
);
