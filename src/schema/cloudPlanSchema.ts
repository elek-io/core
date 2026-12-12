import { z } from '@hono/zod-openapi';
import { uuidSchema } from './baseSchema.js';

/**
 * An organization's plan on elek.io Cloud, from the one with the least room
 * to the one with the most. Which of them elek.io Cloud offers is its own,
 * and `plans.change()` answers `not-available` for one it does not
 */
export const cloudPlanSchema = z.enum([
  'hobby',
  'pro',
  'business',
  'enterprise',
]);
export type CloudPlan = z.infer<typeof cloudPlanSchema>;

/**
 * What a plan costs for one period on elek.io Cloud, before VAT
 *
 * `amount` is in the smallest unit of `currency`, so 2000 with `eur` is
 * 20.00 EUR. `currency` is lower case, as elek.io Cloud answers it
 */
export const cloudPlanPriceSchema = z.object({
  amount: z.number().int().min(0),
  currency: z.string().min(1),
});
export type CloudPlanPrice = z.infer<typeof cloudPlanPriceSchema>;

/**
 * A plan elek.io Cloud sells now, with how many Projects it holds and what it
 * costs by the month and by the year
 *
 * What a plan holds beside Projects, such as Asset storage and support, is
 * the host's own copy, because elek.io Cloud answers neither
 *
 * @see ../../contributing/cloud-projects.md
 */
export const cloudPlanOfferSchema = z.object({
  plan: cloudPlanSchema,
  projects: z.object({ limit: z.number().int().min(0) }),
  prices: z.object({
    month: cloudPlanPriceSchema,
    year: cloudPlanPriceSchema,
  }),
});
export type CloudPlanOffer = z.infer<typeof cloudPlanOfferSchema>;

/**
 * What `GET /management/v1/plans` answers. A plan Core does not know is left
 * out, rather than failing the list for every host released before elek.io
 * Cloud added it, as the organization list does
 *
 * @see ../../contributing/cloud-projects.md
 */
export const cloudPlanListResponseSchema = z.object({
  plans: z
    .array(cloudPlanOfferSchema.extend({ plan: z.string() }))
    .transform(function (plans) {
      return plans.flatMap(function (offer) {
        const known = cloudPlanSchema.safeParse(offer.plan);
        return known.success ? [{ ...offer, plan: known.data }] : [];
      });
    }),
});
export type CloudPlanListResponse = z.infer<typeof cloudPlanListResponseSchema>;

export const changeCloudPlanSchema = z.strictObject({
  organizationId: uuidSchema,
  plan: cloudPlanSchema,
  /** Paid for by the year rather than by the month, which is the default */
  isYearly: z.boolean().optional(),
});
export type ChangeCloudPlanProps = z.infer<typeof changeCloudPlanSchema>;

export const billingPageCloudPlanSchema = z.strictObject({
  organizationId: uuidSchema,
});
export type BillingPageCloudPlanProps = z.infer<
  typeof billingPageCloudPlanSchema
>;

export const keepCloudPlanSchema = z.strictObject({
  organizationId: uuidSchema,
});
export type KeepCloudPlanProps = z.infer<typeof keepCloudPlanSchema>;

/**
 * Every page `plans` hands back to open in the browser, so a host never
 * opens anything else it was handed. Only https, which is the one place that
 * says so
 */
const cloudPageUrlSchema = z.url({ protocol: /^https$/ });

/**
 * A page of elek.io Cloud's to open in the browser, where the person pays or
 * manages the organization's billing
 *
 * @see ../../contributing/cloud-projects.md
 */
export const cloudPlanPageSchema = z.object({
  url: cloudPageUrlSchema,
});
export type CloudPlanPage = z.infer<typeof cloudPlanPageSchema>;

/**
 * What changing a plan came to: a `page` to pay the first one on, a move up
 * elek.io Cloud charged (`moved-up`) or invoiced (`awaiting-payment`), a
 * change booked for the end of the paid period (`scheduled`), or a refusal
 * that is an answer rather than a failure (`too-many-projects`,
 * `not-available`)
 */
export const changeCloudPlanOutcomeSchema = z.enum([
  'page',
  'moved-up',
  'awaiting-payment',
  'scheduled',
  'too-many-projects',
  'not-available',
]);
export type ChangeCloudPlanOutcome = z.infer<
  typeof changeCloudPlanOutcomeSchema
>;

/**
 * What `plans.change()` answers, to branch on by `outcome`. `plan` and
 * `isYearly` are what elek.io Cloud answered rather than what was asked for,
 * except where it answers neither
 *
 * @see ../../contributing/cloud-projects.md
 */
export const changeCloudPlanResultSchema = z.discriminatedUnion('outcome', [
  /** The page to open in the browser, where the person pays */
  cloudPlanPageSchema.extend({
    outcome: z.literal(changeCloudPlanOutcomeSchema.enum.page),
  }),
  /**
   * elek.io Cloud charged the difference, and the plan's room arrives with
   * its report of the payment, which the organization list answers
   */
  z.object({
    outcome: z.literal(changeCloudPlanOutcomeSchema.enum['moved-up']),
    plan: cloudPlanSchema,
    isYearly: z.boolean(),
  }),
  /**
   * The difference is invoiced and the plan held until it is paid.
   * `invoiceUrl` is the invoice to open, null where elek.io Cloud answers
   * none, and `expiresAt` when it drops the change unpaid
   */
  z.object({
    outcome: z.literal(changeCloudPlanOutcomeSchema.enum['awaiting-payment']),
    plan: cloudPlanSchema,
    isYearly: z.boolean(),
    invoiceUrl: cloudPageUrlSchema.nullable(),
    expiresAt: z.iso.datetime(),
  }),
  /**
   * A move down, or a switch between the month and the year, which waits for
   * the end of the period being paid for
   */
  z.object({
    outcome: z.literal(changeCloudPlanOutcomeSchema.enum.scheduled),
    plan: cloudPlanSchema,
    isYearly: z.boolean(),
    takesEffectAt: z.iso.datetime(),
  }),
  /**
   * The plan has room for fewer Projects than the organization holds, and
   * `mustRemove` of them have to go first. Nothing changed
   */
  z.object({
    outcome: z.literal(changeCloudPlanOutcomeSchema.enum['too-many-projects']),
    plan: cloudPlanSchema,
    maxProjects: z.number().int().min(0),
    currentProjects: z.number().int().min(0),
    mustRemove: z.number().int().min(1),
  }),
  /** elek.io Cloud does not offer the plan yet. Nothing changed */
  z.object({
    outcome: z.literal(changeCloudPlanOutcomeSchema.enum['not-available']),
    plan: cloudPlanSchema,
  }),
]);
export type ChangeCloudPlanResult = z.infer<typeof changeCloudPlanResultSchema>;

/**
 * The part of what a plan change answers that Core reads, one of four: the
 * page to pay on, the move up that was charged, the move up that was
 * invoiced, or the change booked for the end of the period
 */
export const changeCloudPlanResponseSchema = z.union([
  z.object({ url: cloudPageUrlSchema }),
  z.object({
    applied: z.object({ plan: cloudPlanSchema, annual: z.boolean() }),
  }),
  z.object({
    awaitingPayment: z.object({
      plan: cloudPlanSchema,
      annual: z.boolean(),
      invoiceUrl: cloudPageUrlSchema.nullable(),
      expiresAt: z.iso.datetime(),
    }),
  }),
  z.object({
    scheduled: z.object({
      plan: cloudPlanSchema,
      annual: z.boolean(),
      takesEffectAt: z.iso.datetime(),
    }),
  }),
]);
export type ChangeCloudPlanResponse = z.infer<
  typeof changeCloudPlanResponseSchema
>;

/**
 * The part of the refused move down that Core reads. elek.io Cloud carries
 * the counts under `details` on its Better Auth routes, where
 * `/management/v1` carries context under `detail`
 *
 * @see ../../contributing/cloud-projects.md
 */
export const tooManyProjectsCloudPlanResponseSchema = z.object({
  details: z.object({
    plan: cloudPlanSchema,
    maxProjects: z.number().int().min(0),
    currentProjects: z.number().int().min(0),
    mustRemove: z.number().int().min(1),
  }),
});
export type TooManyProjectsCloudPlanResponse = z.infer<
  typeof tooManyProjectsCloudPlanResponseSchema
>;
