import { BadRequestException } from '@nestjs/common';

export function normalizePhone(value: string): string | null {
  if (value.length > 32 || !/^[+\d\s()-]+$/.test(value)) return null;
  let phone = value.replace(/[\s()-]/g, '');
  if (phone.startsWith('0')) phone = '+62' + phone.slice(1);
  else if (phone.startsWith('62')) phone = '+' + phone;
  return /^\+628[1-9]\d{7,10}$/.test(phone) ? phone : null;
}

export function loginIdentifier(
  value: string,
): { email: string } | { phone: string } {
  const text = value.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) && text.length <= 254)
    return { email: text.toLowerCase() };
  const phone = normalizePhone(text);
  if (phone) return { phone };
  throw new BadRequestException(
    'Masukkan email atau nomor HP Indonesia yang valid.',
  );
}

export interface AuthUser {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  passwordHash?: string;
  status: string;
}
export function publicUser(user: AuthUser) {
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    ...(user.phone ? { phone: user.phone } : {}),
  };
}
export interface AuthSession {
  _id: string;
  userId: string;
  accessExpiresAt: Date;
  expiresAt: Date;
  revokedAt?: Date;
}
export interface AuthPrincipal {
  sessionId: string;
  user: ReturnType<typeof publicUser>;
}
