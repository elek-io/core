import { describe, expect, it } from 'vitest';
import { upgradeCloudPlanSchema } from '../schema/cloudPlanSchema.js';
import { refused, startFakeCloud, type Respond } from '../test/cloud.js';
import { caughtCoreError, createTmpCore, readLogsUntil } from '../test/util.js';
import { uuid } from '../util/shared.js';

/**
 * Changing an organization's plan, opening its billing page and keeping the
 * plan it holds, against a real HTTP server standing in for elek.io Cloud.
 * The test box runs placeholder payment keys, so this suite is the only
 * place a successful call is seen.
 */

const upgradeRoute = 'POST /api/auth/subscription/upgrade';
const billingPageRoute = 'POST /api/auth/subscription/billing-portal';
const keepRoute = 'POST /api/auth/subscription/restore';
const token = 'session-token';
const organizationId = uuid();
const checkoutUrl = 'https://checkout.example.test/c/pay/cs_test_a1';
const billingUrl = 'https://billing.example.test/p/session/live_a1';

const upgrade = {
  organizationId,
  plan: 'pro',
  successUrl: 'https://app.elek.io/billing/success',
  cancelUrl: '/billing/cancel',
} as const;

async function signedIn(respond: Respond) {
  const cloud = await startFakeCloud({ [upgradeRoute]: respond });
  const { core } = createTmpCore({ cloud: { url: cloud.url, token } });
  return { cloud, core };
}

async function signedInForBillingPage(respond: Respond) {
  const cloud = await startFakeCloud({ [billingPageRoute]: respond });
  const { core } = createTmpCore({ cloud: { url: cloud.url, token } });
  return { cloud, core };
}

async function signedInForKeep(respond: Respond) {
  const cloud = await startFakeCloud({ [keepRoute]: respond });
  const { core } = createTmpCore({ cloud: { url: cloud.url, token } });
  return { cloud, core };
}

describe('upgrading a plan', function () {
  it('sends the plan for the organization and answers the page to open', async function () {
    const { cloud, core } = await signedIn(() =>
      Response.json({ url: checkoutUrl, redirect: true })
    );

    expect(await core.cloud.plans.upgrade(upgrade)).toEqual({
      url: checkoutUrl,
    });
    expect(cloud.received[0]?.body).toEqual({
      plan: 'pro',
      referenceId: organizationId,
      customerType: 'organization',
      successUrl: 'https://app.elek.io/billing/success',
      cancelUrl: '/billing/cancel',
    });
    expect(cloud.received[0]?.headers['authorization']).toBe(`Bearer ${token}`);
  });

  it.each(['hobby', 'galactic'])(
    'takes only a plan with a price, so not %s',
    function (plan) {
      expect(
        upgradeCloudPlanSchema.safeParse({ ...upgrade, plan }).success
      ).toBe(false);
    }
  );

  it.each([
    ['a protocol relative URL', { successUrl: '//evil.example.test/' }],
    ['a relative path without a slash', { cancelUrl: 'billing/cancel' }],
    ['an organization id that is not a uuid', { organizationId: 'acme' }],
  ])('refuses %s before anything is sent', async function (_, change) {
    const { cloud, core } = await signedIn(() =>
      Response.json({ url: checkoutUrl })
    );

    const error = await caughtCoreError(
      core.cloud.plans.upgrade({ ...upgrade, ...change })
    );

    expect(error.type).toBe('BadRequest');
    expect(cloud.received).toHaveLength(0);
  });

  it.each([
    [403, 'YOU_ARE_NOT_ALLOWED_TO_MANAGE_THE_PLAN', 'Unauthorized', 'owner'],
    [403, 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION', 'Unauthorized', 'member'],
    [409, 'PLAN_BELOW_CURRENT_USAGE', 'Conflict', 'more Projects'],
  ])(
    'turns a %i %s into %s, keeping the session',
    async function (status, code, type, text) {
      const { core } = await signedIn(() => refused(status, code));

      const error = await caughtCoreError(core.cloud.plans.upgrade(upgrade));

      expect(error.type).toBe(type);
      expect(error.message).toContain(text);
      expect(error.message).not.toContain(code);
      expect(core.cloud.account.hasToken).toBe(true);
    }
  );

  it('forgets the session on a 401, which a 403 never means here', async function () {
    const { core } = await signedIn(() => refused(401, 'UNAUTHORIZED'));

    const error = await caughtCoreError(core.cloud.plans.upgrade(upgrade));

    expect(error.type).toBe('Unauthorized');
    expect(core.cloud.account.hasToken).toBe(false);
  });

  it('says when to try again after a 429', async function () {
    const { core } = await signedIn(() =>
      refused(429, 'rate_limited', { headers: { 'Retry-After': '60' } })
    );

    const error = await caughtCoreError(core.cloud.plans.upgrade(upgrade));

    expect(error.type).toBe('RateLimited');
    expect(error.retryAt).toBeGreaterThan(Date.now() + 50_000);
  });

  it.each(['javascript:alert(1)', 'http://checkout.example.test/c/pay'])(
    'throws Internal for %s, which is no https page',
    async function (url) {
      const { core } = await signedIn(() => Response.json({ url }));

      const error = await caughtCoreError(core.cloud.plans.upgrade(upgrade));

      expect(error.type).toBe('Internal');
    }
  );

  it('throws Unauthorized without a session, sending nothing', async function () {
    const cloud = await startFakeCloud({
      [upgradeRoute]: () => Response.json({ url: checkoutUrl }),
    });
    const { core } = createTmpCore({ cloud: { url: cloud.url } });

    const error = await caughtCoreError(core.cloud.plans.upgrade(upgrade));

    expect(error.type).toBe('Unauthorized');
    expect(cloud.received).toHaveLength(0);
  });
});

describe('the billing page', function () {
  it('sends the organization as the payer and answers the page to open', async function () {
    const { cloud, core } = await signedInForBillingPage(() =>
      Response.json({ url: billingUrl, redirect: true })
    );

    expect(await core.cloud.plans.billingPage({ organizationId })).toEqual({
      url: billingUrl,
    });
    expect(cloud.received[0]?.body).toEqual({
      referenceId: organizationId,
      customerType: 'organization',
    });
    expect(cloud.received[0]?.headers['authorization']).toBe(`Bearer ${token}`);
  });

  it('refuses an organization id that is not a uuid before anything is sent', async function () {
    const { cloud, core } = await signedInForBillingPage(() =>
      Response.json({ url: billingUrl })
    );

    const error = await caughtCoreError(
      core.cloud.plans.billingPage({ organizationId: 'acme' })
    );

    expect(error.type).toBe('BadRequest');
    expect(cloud.received).toHaveLength(0);
  });

  it.each([
    [403, 'YOU_ARE_NOT_ALLOWED_TO_MANAGE_THE_PLAN', 'Unauthorized', 'owner'],
    [403, 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION', 'Unauthorized', 'member'],
    [404, 'CUSTOMER_NOT_FOUND', 'NotFound', 'nothing yet'],
  ])(
    'turns a %i %s into %s, keeping the session',
    async function (status, code, type, text) {
      const { core } = await signedInForBillingPage(() =>
        refused(status, code)
      );

      const error = await caughtCoreError(
        core.cloud.plans.billingPage({ organizationId })
      );

      expect(error.type).toBe(type);
      expect(error.message).toContain(text);
      expect(error.message).not.toContain(code);
      expect(core.cloud.account.hasToken).toBe(true);
    }
  );

  it.each(['javascript:alert(1)', 'http://billing.example.test/p/session'])(
    'throws Internal for %s, which is no https page',
    async function (url) {
      const { core } = await signedInForBillingPage(() =>
        Response.json({ url })
      );

      const error = await caughtCoreError(
        core.cloud.plans.billingPage({ organizationId })
      );

      expect(error.type).toBe('Internal');
    }
  );

  it('throws Unauthorized without a session, sending nothing', async function () {
    const cloud = await startFakeCloud({
      [billingPageRoute]: () => Response.json({ url: billingUrl }),
    });
    const { core } = createTmpCore({ cloud: { url: cloud.url } });

    const error = await caughtCoreError(
      core.cloud.plans.billingPage({ organizationId })
    );

    expect(error.type).toBe('Unauthorized');
    expect(cloud.received).toHaveLength(0);
  });
});

describe('keeping the plan an organization holds', function () {
  it('sends the organization as the payer, answering nothing', async function () {
    const { cloud, core } = await signedInForKeep(() =>
      Response.json({ id: 'sub_a1', status: 'active' })
    );

    expect(await core.cloud.plans.keep({ organizationId })).toBeUndefined();
    expect(cloud.received[0]?.body).toEqual({
      referenceId: organizationId,
      customerType: 'organization',
    });
    expect(cloud.received[0]?.headers['authorization']).toBe(`Bearer ${token}`);
  });

  it('refuses an organization id that is not a uuid before anything is sent', async function () {
    const { cloud, core } = await signedInForKeep(() => Response.json({}));

    const error = await caughtCoreError(
      core.cloud.plans.keep({ organizationId: 'acme' })
    );

    expect(error.type).toBe('BadRequest');
    expect(cloud.received).toHaveLength(0);
  });

  it.each([
    [403, 'YOU_ARE_NOT_ALLOWED_TO_MANAGE_THE_PLAN', 'Unauthorized', 'owner'],
    [403, 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION', 'Unauthorized', 'member'],
    [400, 'SUBSCRIPTION_NOT_PENDING_CHANGE', 'Conflict', 'waits for the end'],
    [400, 'SUBSCRIPTION_NOT_FOUND', 'Conflict', 'holds no plan'],
    [400, 'SUBSCRIPTION_NOT_ACTIVE', 'Conflict', 'is not live'],
  ])(
    'turns a %i %s into %s, keeping the session',
    async function (status, code, type, text) {
      const { core } = await signedInForKeep(() => refused(status, code));

      const error = await caughtCoreError(
        core.cloud.plans.keep({ organizationId })
      );

      expect(error.type).toBe(type);
      expect(error.message).toContain(text);
      expect(error.message).not.toContain(code);
      expect(core.cloud.account.hasToken).toBe(true);
    }
  );

  it('logs the organization id', async function () {
    const { core } = await signedInForKeep(() =>
      Response.json({ id: 'sub_a1' })
    );

    await core.cloud.plans.keep({ organizationId });
    const log = await readLogsUntil(
      core.util.pathTo.logs,
      'Kept the plan an organization holds on elek.io Cloud'
    );

    expect(log).toContain(organizationId);
  });

  it('throws Unauthorized without a session, sending nothing', async function () {
    const cloud = await startFakeCloud({
      [keepRoute]: () => Response.json({ id: 'sub_a1' }),
    });
    const { core } = createTmpCore({ cloud: { url: cloud.url } });

    const error = await caughtCoreError(
      core.cloud.plans.keep({ organizationId })
    );

    expect(error.type).toBe('Unauthorized');
    expect(cloud.received).toHaveLength(0);
  });
});
