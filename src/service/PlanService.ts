import {
  billingPageCloudPlanSchema,
  cloudPlanPageSchema,
  serviceTypeSchema,
  upgradeCloudPlanSchema,
  type BillingPageCloudPlanProps,
  type CloudPlanPage,
  type ElekIoCoreOptions,
  type UpgradeCloudPlanProps,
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
    upgrade: '/api/auth/subscription/upgrade',
    billingPage: '/api/auth/subscription/billing-portal',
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
   * Starts moving an organization to a paid plan, and answers the page to
   * open in the browser where the person pays. The organization list answers
   * the new plan once the payment counts. Only an `owner` may.
   *
   * Throws `Unauthorized` for any other role, `Conflict` for a plan with
   * room for fewer Projects than the organization holds, and otherwise as
   * the other `core.cloud` calls do.
   *
   * @see ../../contributing/cloud-projects.md
   */
  public async upgrade(props: UpgradeCloudPlanProps): Promise<CloudPlanPage> {
    return this.validated(
      'upgrade',
      upgradeCloudPlanSchema,
      props,
      async (upgrade) => {
        const subject = 'the plan change';
        const response = await this.cloudClient.request({
          method: 'POST',
          path: PlanService.paths.upgrade,
          body: JSON.stringify({
            plan: upgrade.plan,
            referenceId: upgrade.organizationId,
            customerType: 'organization',
            successUrl: upgrade.successUrl,
            cancelUrl: upgrade.cancelUrl,
          }),
          subject,
          isSessionRequired: true,
          refusals: [
            ...PlanService.roleRefusals(upgrade.organizationId),
            {
              status: 409,
              code: 'PLAN_BELOW_CURRENT_USAGE',
              type: 'Conflict',
              message: `Organization "${upgrade.organizationId}" holds more Projects than the plan has room for`,
            },
          ],
        });
        const checkout = await this.cloudClient.parse(
          response,
          cloudPlanPageSchema,
          subject
        );
        this.logService.info({
          source: 'core',
          message: 'Started a plan change on elek.io Cloud',
          meta: { 'elek.organization.id': upgrade.organizationId },
        });
        return checkout;
      }
    );
  }

  /**
   * Answers the page to open in the browser where the organization's billing
   * is managed: its invoices, its payment method and the address they carry.
   * Only an `owner` may.
   *
   * Throws `Unauthorized` for any other role, `NotFound` while elek.io Cloud
   * bills the organization for nothing yet, and otherwise as `upgrade()`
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
