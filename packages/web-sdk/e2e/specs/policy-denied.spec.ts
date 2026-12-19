import { test, expect, Page } from '@playwright/test';

/**
 * E2E spec: policy-denied cosign path.
 *
 * Verifies the central value proposition: a payment rejected by policy.
 * - Sets a spend limit
 * - Attempts an over-limit payment
 * - Asserts the UI shows the policy reason
 * - Asserts nothing was submitted
 */

async function installWebAuthnMock(page: Page) {
  await page.addInitScript(() => {
    // Minimal WebAuthn mock so wallet creation can complete in headless browsers.
    const mockCredential = {
      id: 'mock-credential-id',
      rawId: new Uint8Array([1, 2, 3, 4]).buffer,
      type: 'public-key',
      response: {
        clientDataJSON: new TextEncoder().encode(
          JSON.stringify({ type: 'webauthn.create', challenge: 'mock', origin: 'http://localhost' })
        ).buffer,
        attestationObject: new Uint8Array([0xa0, 0x00]).buffer,
        getTransports: () => ['internal'],
      },
      getClientExtensionResults: () => ({}),
    };

    // @ts-ignore
    if (window.PublicKeyCredential) {
      // @ts-ignore
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
    }

    // @ts-ignore
    navigator.credentials = {
      // @ts-ignore
      create: async () => mockCredential,
      // @ts-ignore
      get: async () => mockCredential,
    };
  });
}

test.describe('Policy-denied cosign path', () => {
  test.beforeEach(async ({ page }) => {
    await installWebAuthnMock(page);
    await page.goto('/');
    await expect(page.getByTestId('client-status')).toHaveText('Ready');
  });

  test('rejects an over-limit payment and surfaces the policy reason', async ({ page }) => {
    // (1) Create wallet
    await page.getByTestId('btn-create-wallet').click();
    await expect(page.getByTestId('wallet-status')).toHaveText('created');

    // (2) Set a spend limit and apply the policy
    await page.getByTestId('policy-limit').fill('5');
    await page.getByTestId('btn-apply-policy').click();
    await expect(page.getByTestId('policy-status')).toHaveText('applied');

    // (3) Attempt an over-limit payment (10 XLM > 5 XLM limit)
    await page.getByTestId('btn-test-policy-rejection').click();

    // (4) Assert the policy rejection and reason text
    await expect(page.getByTestId('policy-result')).toHaveText('rejected');
    const policyError = page.getByTestId('policy-error');
    await expect(policyError).not.toBeEmpty();
    await expect(policyError).toContainText(/spend limit|policy/i);

    // (5) Assert nothing was submitted
    await expect(page.getByTestId('payment-status')).not.toHaveText('success');
    await expect(page.getByTestId('payment-hash')).toHaveText('-');
  });

  test('surfaces the policy reason for an over-limit payment via the send-payment path', async ({
    page,
  }) => {
    // Create wallet
    await page.getByTestId('btn-create-wallet').click();
    await expect(page.getByTestId('wallet-status')).toHaveText('created');

    // Set a spend limit and apply the policy
    await page.getByTestId('policy-limit').fill('5');
    await page.getByTestId('btn-apply-policy').click();
    await expect(page.getByTestId('policy-status')).toHaveText('applied');

    // Attempt a payment above the limit through the normal send-payment path
    await page.getByTestId('payment-amount').fill('10');
    await page.getByTestId('btn-send-payment').click();

    // Assert the payment failed and the policy reason is surfaced
    await expect(page.getByTestId('payment-status')).toHaveText('failed');
    const paymentError = page.getByTestId('payment-error');
    await expect(paymentError).not.toBeEmpty();
    await expect(paymentError).toContainText(/spend limit|policy/i);
  });
});