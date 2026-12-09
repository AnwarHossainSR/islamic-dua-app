import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { signToken } from '../auth.js';
import { all, one, run } from '../db.js';
import { ApiError, type Router, requireUser } from '../http.js';
import { nowIso, uuid } from '../util.js';

function relyingParty() {
  if ((process.env.NODE_ENV === 'production' || process.env.VERCEL) && !process.env.WEBAUTHN_ORIGIN)
    throw new ApiError(503, 'Passkey origin is not configured');
  const origin = process.env.WEBAUTHN_ORIGIN || 'http://localhost:3000';
  return { origin, rpID: new URL(origin).hostname };
}
async function saveChallenge(challenge: string, purpose: string, userId: string | null) {
  const id = uuid();
  await run('DELETE FROM webauthn_challenges WHERE expires_at < ?', [Date.now()]);
  await run(
    'INSERT INTO webauthn_challenges (id, user_id, purpose, challenge, expires_at) VALUES (?, ?, ?, ?, ?)',
    [id, userId, purpose, challenge, Date.now() + 300000]
  );
  return id;
}
async function consumeChallenge(id: unknown, purpose: string, userId: string | null) {
  if (typeof id !== 'string') throw new ApiError(400, 'Invalid challenge');
  const row = await one<{ challenge: string }>(
    'DELETE FROM webauthn_challenges WHERE id = ? AND purpose = ? AND user_id IS ? AND expires_at > ? RETURNING challenge',
    [id, purpose, userId, Date.now()]
  );
  if (!row) throw new ApiError(400, 'Challenge expired or already used');
  return row.challenge;
}
export function registerWebauthnRoutes(router: Router) {
  router.post('/webauthn/register/options', async (req) => {
    const user = requireUser(req);
    const { rpID } = relyingParty();
    const existing = await all<{ credential_id: string }>(
      'SELECT credential_id FROM webauthn_credentials WHERE user_id = ?',
      [user.id]
    );
    const options = await generateRegistrationOptions({
      rpName: 'Islamic Dua App',
      rpID,
      userName: user.email,
      userID: new TextEncoder().encode(user.id),
      supportedAlgorithmIDs: [-7, -257],
      excludeCredentials: existing.map((r) => ({ id: r.credential_id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    return { options, challengeId: await saveChallenge(options.challenge, 'register', user.id) };
  });
  router.post('/webauthn/register', async (req) => {
    const user = requireUser(req);
    const b = (req.body ?? {}) as {
      challengeId?: string;
      credential: RegistrationResponseJSON;
      deviceName?: string;
    };
    const challenge = await consumeChallenge(b.challengeId, 'register', user.id);
    const { origin, rpID } = relyingParty();
    try {
      const result = await verifyRegistrationResponse({
        response: b.credential,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!result.verified || !result.registrationInfo) throw new Error('Verification failed');
      const { credential } = result.registrationInfo;
      await run(
        'INSERT INTO webauthn_credentials (id, user_id, credential_id, public_key, counter, device_name) VALUES (?, ?, ?, ?, ?, ?)',
        [
          uuid(),
          user.id,
          credential.id,
          Buffer.from(credential.publicKey).toString('base64url'),
          credential.counter,
          String(b.deviceName || 'Passkey').slice(0, 100),
        ]
      );
      return { success: true };
    } catch {
      throw new ApiError(400, 'Passkey registration failed');
    }
  });
  router.post('/webauthn/authenticate/options', async () => {
    const { rpID } = relyingParty();
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    return { options, challengeId: await saveChallenge(options.challenge, 'authenticate', null) };
  });
  router.post('/webauthn/authenticate', async (req) => {
    const b = (req.body ?? {}) as { challengeId?: string; credential: AuthenticationResponseJSON };
    const challenge = await consumeChallenge(b.challengeId, 'authenticate', null);
    const { origin, rpID } = relyingParty();
    const saved = await one<{
      user_id: string;
      public_key: string;
      counter: number;
      credential_id: string;
    }>('SELECT * FROM webauthn_credentials WHERE credential_id = ?', [
      String(b.credential?.id ?? ''),
    ]);
    if (!saved) throw new ApiError(400, 'Passkey not found');
    try {
      const result = await verifyAuthenticationResponse({
        response: b.credential,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: saved.credential_id,
          publicKey: new Uint8Array(Buffer.from(saved.public_key, 'base64url')),
          counter: saved.counter,
        },
        requireUserVerification: true,
      });
      if (!result.verified) throw new Error('Verification failed');
      const user = await one<{ id: string; email: string }>(
        'SELECT id, email FROM auth_users WHERE id = ?',
        [saved.user_id]
      );
      if (!user) throw new Error('User not found');
      await run(
        'UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE credential_id = ?',
        [result.authenticationInfo.newCounter, nowIso(), saved.credential_id]
      );
      return { user, token: signToken(user) };
    } catch {
      throw new ApiError(400, 'Passkey authentication failed');
    }
  });
}
