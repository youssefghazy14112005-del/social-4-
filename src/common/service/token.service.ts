import { createHash, randomUUID } from 'node:crypto';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import {
  ACCESS_TOKEN_EXPIRES_IN,
  ACCESS_USER_TOKEN_SIGNATURE,
  REFRESH_TOKEN_EXPIRES_IN,
  REFRESH_USER_TOKEN_SIGNATURE
} from '../../config.js';
import { UnauthorizedException } from '../exception/domain.exception.js';
import { cacheService } from './cache.service.js';

type TokenUser = { id: string; role: number; fcm?: string };
type VerifiedToken = JwtPayload & { tokenType?: string; sub?: string; jti?: string; role?: number };
type SessionRecord = { refreshTokenHash: string; accessTokenId: string; accessExpiresAt: number; fcm?: string };

const sessionKey = (userId: string, tokenId: string) => `Session::${userId}::${tokenId}`;
const revokedAccessKey = (tokenId: string) => `RevokedAccess::${tokenId}`;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createTokenPair(user: TokenUser, previous?: { id: string; token: string }) {
  const accessTokenId = randomUUID();
  const refreshTokenId = randomUUID();
  const accessToken = jwt.sign(
    { tokenType: 'access', role: user.role },
    ACCESS_USER_TOKEN_SIGNATURE,
    { subject: user.id, jwtid: accessTokenId, expiresIn: ACCESS_TOKEN_EXPIRES_IN }
  );
  const refreshToken = jwt.sign(
    { tokenType: 'refresh', role: user.role },
    REFRESH_USER_TOKEN_SIGNATURE,
    { subject: user.id, jwtid: refreshTokenId, expiresIn: REFRESH_TOKEN_EXPIRES_IN }
  );
  const now = Math.floor(Date.now() / 1000);
  const key = sessionKey(user.id, refreshTokenId);
  const session: SessionRecord = {
    refreshTokenHash: hashToken(refreshToken),
    accessTokenId,
    fcm: user.fcm,
    accessExpiresAt: now + ACCESS_TOKEN_EXPIRES_IN
  };
  if (previous) {
    const oldKey = sessionKey(user.id, previous.id);
    const oldSession = await cacheService.get<SessionRecord>(oldKey);
    if (!oldSession || oldSession.refreshTokenHash !== hashToken(previous.token)) {
      throw new UnauthorizedException('Refresh token has been revoked');
    }
    session.fcm = oldSession.fcm;
    const rotated = await cacheService.replaceIfUnchanged(oldKey, JSON.stringify(oldSession),
      key, JSON.stringify(session), REFRESH_TOKEN_EXPIRES_IN);
    if (!rotated) throw new UnauthorizedException('Refresh token has been revoked');
  } else {
    await cacheService.set({ key, value: session, ttl: REFRESH_TOKEN_EXPIRES_IN });
  }
  return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: ACCESS_TOKEN_EXPIRES_IN };
}

export async function getDeviceTokens(userId: string, exclude?: string): Promise<string[]> {
  const devices = new Set<string>();
  for await (const key of cacheService.scan(`Session::${userId}::*`)) {
    const session = await cacheService.get<SessionRecord>(key);
    if (session?.fcm && session.fcm !== exclude) devices.add(session.fcm);
  }
  return [...devices];
}

export function verifyRefreshToken(token: string): VerifiedToken {
  try {
    const payload = jwt.verify(token, REFRESH_USER_TOKEN_SIGNATURE) as VerifiedToken;
    if (payload.tokenType !== 'refresh' || !payload.sub || !payload.jti) throw new Error('Invalid refresh token');
    return payload;
  } catch {
    throw new UnauthorizedException('Invalid or expired refresh token');
  }
}

export function verifyAccessToken(token: string): VerifiedToken {
  try {
    const payload = jwt.verify(token, ACCESS_USER_TOKEN_SIGNATURE) as VerifiedToken;
    if (payload.tokenType !== 'access' || !payload.sub || !payload.jti || typeof payload.role !== 'number') {
      throw new Error('Invalid access token');
    }
    return payload;
  } catch {
    throw new UnauthorizedException('Invalid or expired access token');
  }
}

export async function revokeRefreshSession(userId: string, tokenId: string): Promise<void> {
  const key = sessionKey(userId, tokenId);
  const session = await cacheService.get<SessionRecord>(key);
  if (session) await revokeAccessToken(session.accessTokenId, session.accessExpiresAt);
  await cacheService.del(key);
}

export async function revokeAccessToken(tokenId: string, expiresAt: number): Promise<void> {
  const ttl = Math.max(1, expiresAt - Math.floor(Date.now() / 1000));
  await cacheService.set({ key: revokedAccessKey(tokenId), value: '1', ttl });
}

export async function isAccessTokenRevoked(tokenId: string): Promise<boolean> {
  return (await cacheService.exists(revokedAccessKey(tokenId))) === 1;
}

export async function revokeUserSessions(userId: string): Promise<void> {
  const keys = await cacheService.keys(`Session::${userId}::*`);
  for (const key of keys) {
    const session = await cacheService.get<SessionRecord>(key);
    if (session) await revokeAccessToken(session.accessTokenId, session.accessExpiresAt);
  }
  if (keys.length) await cacheService.del(...keys);
}
