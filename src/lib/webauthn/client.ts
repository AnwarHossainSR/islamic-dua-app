import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';

export const isWebAuthnSupported = browserSupportsWebAuthn;
export async function authenticateCredential(
  options: Parameters<typeof startAuthentication>[0]['optionsJSON']
) {
  return startAuthentication({ optionsJSON: options });
}
