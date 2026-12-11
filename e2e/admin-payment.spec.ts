import { test, expect, Page, Route } from '@playwright/test';
import type { Reservation } from '../src/app/models/domain';

const API = 'https://backend-ciugb-cinema.onrender.com/api/';
const participant = (id: string, fullName: string, quantity: number): Reservation => ({
  id,
  reference: `R-MODAL-TEST-${id}`,
  fullName,
  phone: '+221770000000',
  quantity,
  amount: quantity * 500,
  status: 'pending_payment',
  createdAt: '2026-12-11T12:00:00Z',
  validatedAt: null,
  contactedAt: null,
  tickets: [],
});

async function mockAdmin(page: Page) {
  const api = {
    orders: [participant('first', 'Awa Test', 2), participant('second', 'Moussa Test', 1)],
    writes: [] as { id: string; action: string }[],
    pending: [] as Route[],
  };
  await page.addInitScript(() => {
    localStorage.removeItem('ciugb-reservation-references-v2');
    localStorage.removeItem('ciugb-reservations-demo-v2');
  });
  // Every backend request is intercepted. These tests never submit real payments.
  await page.route(`${API}**`, async (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    switch (endpoint) {
      case '/api/config':
        await route.fulfill({ json: {
          configured: true,
          event: { name: 'Cinema test', dateLabel: '19 décembre · 21h30', location: 'Amphi B', ticketPrice: 500, capacity: 120, remaining: 117 },
        } });
        return;
      case '/api/admin-session':
        await route.fulfill({ json: { authenticated: true } });
        return;
      case '/api/admin-reservations':
        await route.fulfill({ json: api.orders });
        return;
      case '/api/admin-reservation': {
        expect(route.request().method()).toBe('POST');
        const payload = route.request().postDataJSON();
        expect(payload.action).toBe('validate');
        api.writes.push(payload);
        api.pending.push(route);
        return;
      }
      default:
        await route.abort('blockedbyclient');
        throw new Error(`Unexpected mocked API endpoint: ${endpoint}`);
    }
  });
  await page.goto('/admin');
  await expect(page.locator('.admin-booking')).toHaveCount(2);
  return api;
}

const confirmationButton = (page: Page, name: string) => page.locator('.admin-booking')
  .filter({ hasText: name }).getByRole('button', { name: 'Confirmer le paiement', exact: true });

test('payment modal keeps keyboard focus inside and cancels without confirming', async ({ page }) => {
  const api = await mockAdmin(page);
  const opener = confirmationButton(page, 'Awa Test');
  const originalOverflow = await page.evaluate(() => document.body.style.overflow);
  const dialog = page.getByRole('dialog', { name: 'Valider ce paiement ?', exact: true });

  await opener.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Awa Test');
  await expect(dialog.locator('.payment-amount')).toContainText(/1[,\s\u00a0\u202f]?000/);
  await expect(dialog.getByRole('button', { name: 'Retour', exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');

  const confirm = dialog.getByRole('button', { name: 'Oui, paiement reçu — valider le billet', exact: true });
  await confirm.focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Fermer la confirmation du paiement', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();

  await dialog.getByRole('button', { name: 'Retour', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe(originalOverflow);
  expect(api.writes).toEqual([]);

  await opener.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
  expect(api.writes).toEqual([]);
});

test('opening another participant updates modal details and backdrop dismissal never validates', async ({ page }) => {
  const api = await mockAdmin(page);
  const dialog = page.getByRole('dialog', { name: 'Valider ce paiement ?', exact: true });
  await confirmationButton(page, 'Awa Test').click();
  await expect(dialog).toContainText('Awa Test');
  await dialog.getByRole('button', { name: 'Retour', exact: true }).click();

  const secondOpener = confirmationButton(page, 'Moussa Test');
  await secondOpener.click();
  await expect(dialog).toContainText('Moussa Test');
  await expect(dialog).not.toContainText('Awa Test');
  await expect(dialog.locator('.payment-amount')).toContainText('500');
  await expect(dialog.locator('.payment-details')).toContainText('1 place(s)');
  await page.mouse.click(1, 1);
  await expect(dialog).not.toBeVisible();
  await expect(secondOpener).toBeFocused();
  expect(api.writes).toEqual([]);
});

test('payment validation blocks duplicate submissions, shows failures in the modal and recovers on retry', async ({ page }) => {
  const api = await mockAdmin(page);
  await confirmationButton(page, 'Awa Test').click();
  const dialog = page.getByRole('dialog', { name: 'Valider ce paiement ?', exact: true });
  await dialog.getByRole('button', { name: 'Oui, paiement reçu — valider le billet', exact: true }).click();
  await expect.poll(() => api.pending.length).toBe(1);

  const validating = dialog.getByRole('button', { name: 'Validation en cours…', exact: true });
  const close = dialog.getByRole('button', { name: 'Fermer la confirmation du paiement', exact: true });
  await expect(validating).toBeDisabled();
  await expect(close).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Retour', exact: true })).toBeDisabled();
  await expect(dialog).toHaveAttribute('aria-busy', 'true');
  await validating.dispatchEvent('click');
  await close.dispatchEvent('click');
  await page.keyboard.press('Escape');
  await page.mouse.click(1, 1);
  await expect(dialog).toBeVisible();
  expect(api.writes).toEqual([{ id: 'first', action: 'validate' }]);

  await api.pending.shift()!.fulfill({ status: 503, json: { error: 'Paiement non confirmé. Réessayez.' } });
  await expect(dialog.getByRole('alert')).toHaveText('Paiement non confirmé. Réessayez.');
  await expect(dialog.getByRole('alert')).toBeFocused();
  await expect(dialog.getByRole('alert')).toBeInViewport();
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.admin-booking')).toHaveCount(2);
  await expect(page.locator('.admin-bookings')).toBeVisible();

  const retry = dialog.getByRole('button', { name: 'Oui, paiement reçu — valider le billet', exact: true });
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect.poll(() => api.pending.length).toBe(1);
  const saved: Reservation = {
    ...api.orders[0],
    status: 'validated',
    validatedAt: '2026-12-11T13:00:00Z',
    tickets: [
      { id: 'modal-ticket-first', code: 'B-MODAL-FIRST', checkedInAt: null },
      { id: 'modal-ticket-second', code: 'B-MODAL-SECOND', checkedInAt: null },
    ],
  };
  api.orders[0] = saved;
  await api.pending.shift()!.fulfill({ json: saved });

  await expect(dialog).not.toBeVisible();
  await expect(page.locator('.admin-booking').filter({ hasText: 'Awa Test' })
    .getByText('Billet validé', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Réservations', exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('');
  expect(api.writes).toEqual([
    { id: 'first', action: 'validate' },
    { id: 'first', action: 'validate' },
  ]);
});
