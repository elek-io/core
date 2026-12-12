import {
  billingPageCloudPlanSchema,
  changeCloudPlanResponseSchema,
  changeCloudPlanSchema,
  cloudPlanListResponseSchema,
  cloudPlanPageSchema,
  keepCloudPlanSchema,
  serviceTypeSchema,
  tooManyProjectsCloudPlanResponseSchema,
  type BillingPageCloudPlanProps,
  type ChangeCloudPlanProps,
  type ChangeCloudPlanResult,
  type CloudPlanOffer,
  type CloudPlanPage,
  type ElekIoCoreOptions,
  type KeepCloudPlanProps,
} from '../schema/index.js';
import type { CloudClient, CloudRefusal } from '../util/cloud.js';
import type { PathTo } from '../util/node.js';
import { AbstractService } from './AbstractService.js';
import type { LogService } from './LogService.js';

/**
 * The plans of elek.io Cloud organizations, reached as `core.cloud.plans`.
 * Every call needs a session and throws `Unauthorized` without one, before
 * sending anything. No call is retried.
 *
 * @see ../../contributing/cloud-projects.md
 */
export class PlanService extends AbstractService {
  /** Appended to the configured Cloud URL, which never ends in a slash */
  private static readonly paths = {
    list: '/management/v1/plans',
    change: '/api/auth/subscription/upgrade',
    billingPage: '/api/auth/subscription/billing-portal',
    keep: '/api/auth/subscription/restore',
  } as const;

  private readonly cloudClient: CloudClient;

  public constructor(
    options: ElekIoCoreOptions,
    pathTo: PathTo,
    logService: LogService,
    cloudClient: CloudClient
  ) {
    super(serviceTypeSchema.enum.Plan, options, pathTo, logService);

    this.cloudClient = cloudClient;
  }

  /**
   * Every plan elek.io Cloud sells now, with how many Projects each one holds
   * and what it costs by the month and by the year, before tax. A plan this
   * version of Core does not know is left out, and a deployment of elek.io
   * Cloud that does not bill answers an empty list.
   *
   * Any role may call it, and it throws as `change()` does apart from the
   * role refusals, which it has none of.
   *
   * @see ../../contributing/cloud-projects.md
   */
  public async list(): Promise<CloudPlanOffer[]> {
    return this.guarded('list', async () => {
      const subject = 'the plan list';
      const response = await this.cloudClient.request({
        method: 'GET',
        path: PlanService.paths.list,
        subject,
        isSessionRequired: true,
      });
      const answer = await this.cloudClient.parse(
        response,
        cloudPlanListResponseSchema,
        subject
      );
      return answer.plans;
    });
  }

  /**
   * Changes an organization's plan: pays for its first one, moves up, moves
   * down, or switches between the month and the year. Only an `owner` may.
   *
   * Its answer says what the change came to, by `outcome`, which
   * `ChangeCloudPlanResult` names one by one, `too-many-projects` and
   * `not-available` included, which changed nothing and throw nothing. It
   * throws `Unauthorized` for any other role, `Conflict` for the plan
   * already held for the same period, and as the other calls here do.
   *
   * @see ../../contributing/cloud-projects.md
   */
  public async change(
    props: ChangeCloudPlanProps
  ): Promise<ChangeCloudPlanResult> {
    return this.validated(
      'change',
      changeCloudPlanSchema,
      props,
      async (change) => {
        const subject = 'the plan change';
        const response = await this.cloudClient.request({
          method: 'POST',
          path: PlanService.paths.change,
          body: JSON.stringify({
            plan: change.plan,
            referenceId: change.organizationId,
            customerType: 'organization',
            annual: change.isYearly === true,
          }),
          subject,
          isSessionRequired: true,
          refusals: [
            ...PlanService.roleRefusals(change.organizationId),
            {
              status: 400,
              code: 'ALREADY_SUBSCRIBED_PLAN',
              type: 'Conflict',
              message: `Organization "${change.organizationId}" already holds this plan for this period`,
            },
          ],
          answers: [
            { status: 409, code: 'PLAN_BELOW_CURRENT_USAGE' },
            { status: 400, code: 'SUBSCRIPTION_PLAN_NOT_FOUND' },
          ],
        });

        // The two refusals `answers` hands back, which changed nothing
        if (response.status === 409) {
          const refused = await this.cloudClient.parse(
            response,
            tooManyProjectsCloudPlanResponseSchema,
            subject
          );
          return { outcome: 'too-many-projects', ...refused.details };
        }
        if (response.status === 400) {
          return { outcome: 'not-available', plan: change.plan };
        }

        const answer = await this.cloudClient.parse(
          response,
          changeCloudPlanResponseSchema,
          subject
        );
        this.logService.info({
          source: 'core',
          message: 'Started a plan change on elek.io Cloud',
          meta: { 'elek.organization.id': change.organizationId },
        });

        if ('url' in answer) {
          return { outcome: 'page', url: answer.url };
        }
        if ('applied' in answer) {
          return {
            outcome: 'moved-up',
            plan: answer.applied.plan,
            isYearly: answer.applied.annual,
          };
        }
        if ('awaitingPayment' in answer) {
          return {
            outcome: 'awaiting-payment',
            plan: answer.awaitingPayment.plan,
            isYearly: answer.awaitingPayment.annual,
            invoiceUrl: answer.awaitingPayment.invoiceUrl,
            expiresAt: answer.awaitingPayment.expiresAt,
          };
        }
        return {
          outcome: 'scheduled',
          plan: answer.scheduled.plan,
          isYearly: answer.scheduled.annual,
          takesEffectAt: answer.scheduled.takesEffectAt,
        };
      }
    );
  }

  /**
   * Answers the page to open in the browser where the organization's billing
   * is managed: its invoices, its payment method and the address they carry.
   * Only an `owner` may.
   *
   * Throws `Unauthorized` for any other role, `NotFound` while elek.io Cloud
   * bills the organization for nothing yet, and otherwise as `change()`
   * does.
   *
   * @see ../../contributing/cloud-projects.md
   */
  public async billingPage(
    props: BillingPageCloudPlanProps
  ): Promise<CloudPlanPage> {
    return this.validated(
      'billingPage',
      billingPageCloudPlanSchema,
      props,
      async (asked) => {
        const subject = 'the billing page';
        const response = await this.cloudClient.request({
          method: 'POST',
          path: PlanService.paths.billingPage,
          body: JSON.stringify({
            referenceId: asked.organizationId,
            customerType: 'organization',
          }),
          subject,
          isSessionRequired: true,
          refusals: [
            ...PlanService.roleRefusals(asked.organizationId),
            {
              status: 404,
              code: 'CUSTOMER_NOT_FOUND',
              type: 'NotFound',
              message: `elek.io Cloud bills organization "${asked.organizationId}" for nothing yet`,
            },
          ],
        });
        return this.cloudClient.parse(response, cloudPlanPageSchema, subject);
      }
    );
  }

  /**
   * Keeps the plan the organization holds, by dropping the plan change
   * waiting for the end of the paid period, a move down or a switch between
   * the month and the year. Only an `owner` may.
   *
   * Throws `Unauthorized` for any other role, `Conflict` when no change
   * waits and when the organization holds no live plan to keep, and
   * otherwise as `change()` does.
   *
   * @see ../../contributing/cloud-projects.md
   */
  public async keep(props: KeepCloudPlanProps): Promise<void> {
    return this.validated('keep', keepCloudPlanSchema, props, async (asked) => {
      await this.cloudClient.request({
        method: 'POST',
        path: PlanService.paths.keep,
        body: JSON.stringify({
          referenceId: asked.organizationId,
          customerType: 'organization',
        }),
        subject: 'keeping the plan',
        isSessionRequired: true,
        refusals: [
          ...PlanService.roleRefusals(asked.organizationId),
          {
            status: 400,
            code: 'SUBSCRIPTION_NOT_PENDING_CHANGE',
            type: 'Conflict',
            message: `No plan change of organization "${asked.organizationId}" waits for the end of the paid period`,
          },
          {
            status: 400,
            code: 'SUBSCRIPTION_NOT_FOUND',
            type: 'Conflict',
            message: `Organization "${asked.organizationId}" holds no plan on elek.io Cloud`,
          },
          {
            status: 400,
            code: 'SUBSCRIPTION_NOT_ACTIVE',
            type: 'Conflict',
            message: `The plan of organization "${asked.organizationId}" is not live, so there is none to keep`,
          },
        ],
      });
      this.logService.info({
        source: 'core',
        message: 'Kept the plan an organization holds on elek.io Cloud',
        meta: { 'elek.organization.id': asked.organizationId },
      });
    });
  }

  /**
   * What every call here answers for a role that may not manage the plan,
   * and for an account outside the organization. elek.io Cloud answers both
   * with a `403`, so a `401` still means the session ended.
   */
  private static roleRefusals(organizationId: string): CloudRefusal[] {
    return [
      {
        status: 403,
        code: 'YOU_ARE_NOT_ALLOWED_TO_MANAGE_THE_PLAN',
        type: 'Unauthorized',
        message: `Only an owner of organization "${organizationId}" manages its plan`,
      },
      {
        status: 403,
        code: 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION',
        type: 'Unauthorized',
        message: `The account is not a member of organization "${organizationId}"`,
      },
    ];
  }
}
