import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, apiUpload, apiRequestBlob } from './client';
import { accessTokenStore } from '../auth/accessTokenStore';
afterEach(() => {
  vi.unstubAllGlobals();
  accessTokenStore.set(null);
});
describe('readable API errors', () => {
  it.each(['request', 'upload', 'blob'] as const)(
    'shows the JSON message and retains HTTP409 for %s',
    async (kind) => {
      const message = 'Delivery is unconfirmed. Do not resend with a new request.';
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ message, error: 'Conflict', statusCode: 409 }), {
            status: 409,
          }),
        ),
      );
      const request =
        kind === 'request'
          ? apiRequest('/send')
          : kind === 'blob'
            ? apiRequestBlob('/file')
            : apiUpload('/file', new FormData());
      await expect(request).rejects.toMatchObject({ status: 409, message });
    },
  );
  it('extracts the error message after a successful token refresh', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('', { status: 401 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'synthetic' })))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: 'Reconcile this attempt.' }), { status: 409 }),
        ),
    );
    await expect(apiRequest('/send')).rejects.toMatchObject({
      status: 409,
      message: 'Reconcile this attempt.',
    });
  });
  it.each(['Proxy unavailable', '{malformed JSON'])(
    'retains plain text or malformed responses: %s',
    async (message) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(message, { status: 502 })));
      await expect(apiRequest('/send')).rejects.toMatchObject({ status: 502, message });
    },
  );
  it('shows validation messages without an envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ message: ['First field required', 'Second field invalid'] }),
            { status: 400 },
          ),
        ),
    );
    await expect(apiRequest('/send')).rejects.toMatchObject({
      status: 400,
      message: 'First field required\nSecond field invalid',
    });
  });
});
