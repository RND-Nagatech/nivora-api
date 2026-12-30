import { physicalSchema } from '../../database/persistence/physical-schema.js';
import { physicalField } from '../../database/persistence/document-mapper.js';
export const RESET_CHALLENGE = 'ResetChallenge';
export const resetSchema = physicalSchema('passwordResetChallenges', {
  emailHash: { type: String, required: true },
  userId: { type: String, required: true },
  otpHash: { type: String },
  otpSalt: { type: String },
  otpExpiresAt: { type: Date },
  attempts: { type: Number, required: true, min: 0 },
  cooldownUntil: { type: Date, required: true },
  resetTokenHash: { type: String },
  tokenExpiresAt: { type: Date },
  expiresAt: { type: Date, required: true },
});
resetSchema.index(
  { [physicalField('passwordResetChallenges', 'emailHash')]: 1 },
  { name: 'reset_email_unique', unique: true },
);
resetSchema.index(
  { [physicalField('passwordResetChallenges', 'resetTokenHash')]: 1 },
  {
    name: 'reset_token_unique',
    unique: true,
    partialFilterExpression: {
      [physicalField('passwordResetChallenges', 'resetTokenHash')]: {
        $type: 'string',
      },
    },
  },
);
resetSchema.index(
  { [physicalField('passwordResetChallenges', 'expiresAt')]: 1 },
  { name: 'reset_ttl', expireAfterSeconds: 0 },
);
