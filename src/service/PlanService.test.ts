import { describe, expect, it } from 'vitest';
import { changeCloudPlanSchema } from '../schema/cloudPlanSchema.js';
import { refused, startFakeCloud, type Respond } from '../test/cloud.js';
import {
  caughtCoreError,
  createTmpCore,
  freezeClock,
  readLogsUntil,
} from '../test/util.js';
import { uuid } from '../util/shared.js';

/**
 * Changing an organization's plan, opening its billing page and keeping the
 * plan it holds, against a real HTTP server standing in for elek.io Cloud.
 * The test box runs placeholder payment keys, so this suite is the only
 * place a successful call is seen.
 */

const listRoute = 'GET /management/v1/plans';
const changeRoute = 'POST /api/auth/subscription/upgrade';
const billingPageRoute = 'POST /api/auth/subscription/billing-portal';
const keepRoute = 'POST /api/auth/subscription/restore';
const token = 'session-token';
const organizationId = uuid();
const checkoutUrl = 'https://checkout.example.test/c/pay/cs_test_a1';
const billingUrl = 'https://billing.example.test/p/session/live_a1';

const invoiceUrl = 'https://invoice.example.test/i/acct_1/test_a1';

const change = { organizationId, plan: 'business' } as const;

/** A plan as elek.io Cloud answers one, before any change a test makes */
function offer(overrides: Record<string, unknown> = {}) {
  return {
    plan: 'pro',
    projects: { limit: 1 },
    prices: {
      month: { amount: 2000, currency: 'eur' },
      year: { amount: 20000, currency: 'eur' },
    },
    ...overrides,
  };
}

const business = offer({
  plan: 'business',
  projects: { limit: 5 },
  prices: {
    month: { amount: 10000, currency: 'eur' },
    year: { amount: 100000, currency: 'eur' },
  },
});

async function signedInForList(respond: Respond) {
  const cloud = await startFakeCloud({ [listRoute]: respond });
  const { core } = createTmpCore({ cloud: { url: cloud.url, token } });
  return { cloud, core };
}

async function signedIn(respond: Respond) {
  const cloud = await startFakeCloud({ [changeRoute]: respond });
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

describe('listing the plans elek.io Cloud sells', function () {
  it('answers each plan with its room and both prices, carrying the session', async function () {
    const { cloud, core } = await signedInForList(() =>
      Response.json({ plans: [offer(), business] })
    );

    expect(await core.cloud.plans.list()).toEqual([offer(), business]);
    expect(cloud.received[0]?.headers['authorization']).toBe(`Bearer ${token}`);
  });

  it('answers an empty list for a deployment that does not bill', async function () {
    const { core } = await signedInForList(() => Response.json({ plans: [] }));

    expect(await core.cloud.plans.list()).toEqual([]);
  });

  it('leaves out a plan Core does not know, rather than failing the list', async function () {
    const { core } = await signedInForList(() =>
      Response.json({ plans: [offer({ plan: 'galactic' }), business] })
    );

    expect(await core.cloud.plans.list()).toEqual([business]);
  });

  it.each([
    ['a plan that is not a string', { plan: 7 }],
    [
      'an amount that is no whole number',
      {
        prices: {
          month: { amount: 20.5, currency: 'eur' },
          year: { amount: 20000, currency: 'eur' },
        },
      },
    ],
    [
      'a price with no currency',
      {
        prices: {
          month: { amount: 2000 },
          year: { amount: 20000, currency: 'eur' },
        },
      },
    ],
    ['no limit at all', { projects: {} }],
    ['no Projects at all', { projects: undefined }],
    [
      'only one of the two prices',
      { prices: { year: { amount: 20000, currency: 'eur' } } },
    ],
  ])(
    'throws Internal for %s, which is an answer Core cannot read',
    async function (_what, broken) {
      const { core } = await signedInForList(() =>
        Response.json({ plans: [offer(broken)] })
      );

      const error = await caughtCoreError(core.cloud.plans.list());

      expect(error.type).toBe('Internal');
      expect(error.message).toContain('the plan list');
    }
  );

  it('throws Internal where elek.io Cloud answers no list at all', async function () {
    const { core } = await signedInForList(() => Response.json({}));

    expect((await caughtCoreError(core.cloud.plans.list())).type).toBe(
      'Internal'
    );
  });

  it('throws Unauthorized without a session, sending nothing', async function () {
    const cloud = await startFakeCloud({
      [listRoute]: () => Response.json({ plans: [] }),
    });
    const { core } = createTmpCore({ cloud: { url: cloud.url } });

    const error = await caughtCoreError(core.cloud.plans.list());

    expect(error.type).toBe('Unauthorized');
    expect(cloud.received).toHaveLength(0);
  });

  it('says when to try again after a 429', async function () {
    const { core } = await signedInForList(() =>
      refused(429, 'rate_limited', { headers: { 'Retry-After': '30' } })
    );
    const before = Date.now();

    const error = await caughtCoreError(core.cloud.plans.list());

    expect(error.type).toBe('RateLimited');
    expect(error.retryAt).toBeGreaterThanOrEqual(before + 30_000);
  });

  it('throws Internal where a price cannot be shown truly', async function () {
    // elek.io Cloud answers 502 rather than leaving the plan out, so a host
    // never offers a price nobody can pay, see ../../contributing/cloud.md
    const { core } = await signedInForList(() =>
      refused(502, 'price_not_sellable')
    );

    const error = await caughtCoreError(core.cloud.plans.list());

    expect(error.type).toBe('Internal');
    expect(error.message).not.toContain('price_not_sellable');
  });

  it('throws PreconditionFailed when elek.io Cloud cannot be reached', async function () {
    const cloud = await startFakeCloud({});
    const { core } = createTmpCore({ cloud: { url: cloud.url, token } });
    await cloud.close();

    expect((await caughtCoreError(core.cloud.plans.list())).type).toBe(
      'PreconditionFailed'
    );
  });
});

describe('changing a plan', function () {
  it.each(['pro', 'business'] as const)(
    'sends %s and the period for the organization, and answers the page to open',
    async function (plan) {
      const { cloud, core } = await signedIn(() =>
        Response.json({ url: checkoutUrl, redirect: true })
      );

      expect(
        await core.cloud.plans.change({ ...change, plan, isYearly: true })
      ).toEqual({ outcome: 'page', url: checkoutUrl });
      expect(cloud.received[0]?.body).toEqual({
        plan,
        referenceId: organizationId,
        customerType: 'organization',
        annual: true,
      });
      expect(cloud.received[0]?.headers['authorization']).toBe(
        `Bearer ${token}`
      );
    }
  );

  it('pays by the month without isYearly, which is what elek.io Cloud is sent', async function () {
    const { cloud, core } = await signedIn(() =>
      Response.json({ url: checkoutUrl })
    );

    await core.cloud.plans.change(change);

    expect(cloud.received[0]?.body).toMatchObject({ annual: false });
  });

  it.each(['hobby', 'pro', 'business', 'enterprise'])(
    'takes %s, the whole ladder, so a plan elek.io Cloud adds needs no new Core',
    function (plan) {
      expect(changeCloudPlanSchema.safeParse({ ...change, plan }).success).toBe(
        true
      );
    }
  );

  it.each(['galactic', '', 'Pro'])(
    'refuses %s, which is no plan Core knows',
    function (plan) {
      expect(changeCloudPlanSchema.safeParse({ ...change, plan }).success).toBe(
        false
      );
    }
  );

  it('answers a move up elek.io Cloud charged, reading the plan it answered', async function () {
    const { core } = await signedIn(() =>
      Response.json({
        redirect: false,
        applied: { plan: 'business', annual: true },
      })
    );

    expect(await core.cloud.plans.change(change)).toEqual({
      outcome: 'moved-up',
      plan: 'business',
      isYearly: true,
    });
  });

  it('answers the plan and the period elek.io Cloud named, not the ones asked for', async function () {
    const { core } = await signedIn(() =>
      Response.json({
        redirect: false,
        applied: { plan: 'business', annual: true },
      })
    );

    expect(
      await core.cloud.plans.change({
        ...change,
        plan: 'pro',
        isYearly: false,
      })
    ).toEqual({ outcome: 'moved-up', plan: 'business', isYearly: true });
  });

  it('answers a move up that waits for the invoice, with the page and when it is dropped', async function () {
    const expiresAt = '2026-12-06T09:30:00.000Z';
    const { core } = await signedIn(() =>
      Response.json({
        redirect: false,
        awaitingPayment: {
          plan: 'business',
          annual: false,
          invoiceUrl,
          expiresAt,
        },
      })
    );

    expect(await core.cloud.plans.change(change)).toEqual({
      outcome: 'awaiting-payment',
      plan: 'business',
      isYearly: false,
      invoiceUrl,
      expiresAt,
    });
  });

  it('answers a move up whose invoice elek.io Cloud names no page for', async function () {
    const { core } = await signedIn(() =>
      Response.json({
        redirect: false,
        awaitingPayment: {
          plan: 'business',
          annual: false,
          invoiceUrl: null,
          expiresAt: '2026-12-06T09:30:00.000Z',
        },
      })
    );

    const result = await core.cloud.plans.change(change);

    expect(result).toMatchObject({
      outcome: 'awaiting-payment',
      invoiceUrl: null,
    });
  });

  it('answers a change that waits for the end of the paid period, with the date it takes effect', async function () {
    const takesEffectAt = '2027-01-01T00:00:00.000Z';
    const { core } = await signedIn(() =>
      Response.json({
        redirect: false,
        scheduled: { plan: 'pro', annual: true, takesEffectAt },
      })
    );

    expect(await core.cloud.plans.change({ ...change, plan: 'pro' })).toEqual({
      outcome: 'scheduled',
      plan: 'pro',
      isYearly: true,
      takesEffectAt,
    });
  });

  it('answers how many Projects must go, rather than throwing, and keeps the session', async function () {
    const { core } = await signedIn(() =>
      refused(409, 'PLAN_BELOW_CURRENT_USAGE', {
        details: {
          plan: 'pro',
          maxProjects: 1,
          currentProjects: 3,
          mustRemove: 2,
        },
      })
    );

    expect(await core.cloud.plans.change({ ...change, plan: 'pro' })).toEqual({
      outcome: 'too-many-projects',
      plan: 'pro',
      maxProjects: 1,
      currentProjects: 3,
      mustRemove: 2,
    });
    expect(core.cloud.account.hasToken).toBe(true);
  });

  it('throws Internal for a refused move down whose counts it cannot read', async function () {
    const { core } = await signedIn(() =>
      refused(409, 'PLAN_BELOW_CURRENT_USAGE', {
        details: { plan: 'pro', maxProjects: 1 },
      })
    );

    const error = await caughtCoreError(
      core.cloud.plans.change({ ...change, plan: 'pro' })
    );

    expect(error.type).toBe('Internal');
    expect(error.message).toContain('details.currentProjects');
  });

  it('answers that a plan elek.io Cloud does not offer yet is not available', async function () {
    const { core } = await signedIn(() =>
      refused(400, 'SUBSCRIPTION_PLAN_NOT_FOUND')
    );

    expect(
      await core.cloud.plans.change({ ...change, plan: 'enterprise' })
    ).toEqual({ outcome: 'not-available', plan: 'enterprise' });
    expect(core.cloud.account.hasToken).toBe(true);
  });

  it('refuses an organization id that is not a uuid before anything is sent', async function () {
    const { cloud, core } = await signedIn(() =>
      Response.json({ url: checkoutUrl })
    );

    const error = await caughtCoreError(
      core.cloud.plans.change({ ...change, organizationId: 'acme' })
    );

    expect(error.type).toBe('BadRequest');
    expect(cloud.received).toHaveLength(0);
  });

  it.each([
    [403, 'YOU_ARE_NOT_ALLOWED_TO_MANAGE_THE_PLAN', 'Unauthorized', 'owner'],
    [403, 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION', 'Unauthorized', 'member'],
    [400, 'ALREADY_SUBSCRIBED_PLAN', 'Conflict', 'already holds this plan'],
  ])(
    'turns a %i %s into %s, keeping the session',
    async function (status, code, type, text) {
      const { core } = await signedIn(() => refused(status, code));

      const error = await caughtCoreError(core.cloud.plans.change(change));

      expect(error.type).toBe(type);
      expect(error.message).toContain(text);
      expect(error.message).not.toContain(code);
      expect(core.cloud.account.hasToken).toBe(true);
    }
  );

  it('forgets the session on a 401, which a 403 never means here', async function () {
    const { core } = await signedIn(() => refused(401, 'UNAUTHORIZED'));

    const error = await caughtCoreError(core.cloud.plans.change(change));

    expect(error.type).toBe('Unauthorized');
    expect(core.cloud.account.hasToken).toBe(false);
  });

  it('says when to try again after a 429', async function () {
    const { core } = await signedIn(() =>
      refused(429, 'rate_limited', { headers: { 'Retry-After': '60' } })
    );
    // Core builds retryAt from its own reading of the clock, so a stall
    // between that reading and this assertion would otherwise size it
    freezeClock();

    const error = await caughtCoreError(core.cloud.plans.change(change));

    expect(error.type).toBe('RateLimited');
    expect(error.retryAt).toBe(Date.now() + 60_000);
  });

  it.each(['javascript:alert(1)', 'http://checkout.example.test/c/pay'])(
    'throws Internal for %s, which is no https page',
    async function (url) {
      const { core } = await signedIn(() => Response.json({ url }));

      const error = await caughtCoreError(core.cloud.plans.change(change));

      expect(error.type).toBe('Internal');
    }
  );

  it('throws Internal for an invoice page that is not https', async function () {
    const { core } = await signedIn(() =>
      Response.json({
        redirect: false,
        awaitingPayment: {
          plan: 'business',
          annual: false,
          invoiceUrl: 'http://invoice.example.test/i/test_a1',
          expiresAt: '2026-12-06T09:30:00.000Z',
        },
      })
    );

    const error = await caughtCoreError(core.cloud.plans.change(change));

    expect(error.type).toBe('Internal');
  });

  it('throws Internal for a date that is not a datetime', async function () {
    const { core } = await signedIn(() =>
      Response.json({
        redirect: false,
        scheduled: { plan: 'pro', annual: true, takesEffectAt: '2027-01-01' },
      })
    );

    const error = await caughtCoreError(core.cloud.plans.change(change));

    expect(error.type).toBe('Internal');
  });

  it('throws Unauthorized without a session, sending nothing', async function () {
    const cloud = await startFakeCloud({
      [changeRoute]: () => Response.json({ url: checkoutUrl }),
    });
    const { core } = createTmpCore({ cloud: { url: cloud.url } });

    const error = await caughtCoreError(core.cloud.plans.change(change));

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
