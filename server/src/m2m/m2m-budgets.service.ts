import { Injectable } from '@nestjs/common';
import type { BudgetActor } from '../logs/budgets/budget-events.sql';
import {
  budgetLabel,
  isSameBudget,
  toAmountMicros,
  validateBudgetInput,
  type BudgetScope,
} from '../logs/budgets/budget-scope';
import { BudgetsService } from '../logs/budgets/budgets.service';
import type {
  BudgetDto,
  BudgetInput,
  BudgetPeriod,
} from '../logs/budgets/budgets.types';
import type { M2mRequest } from './m2m-auth.middleware';
import { refuseAfterRace } from './m2m-create';
import { m2mConflict, m2mNotFound, orNotFound } from './m2m-errors';
import type { M2mSettingLevel, OpenLevel } from './m2m-setting-levels.service';
import { M2mWriteService } from './m2m-write.service';

export interface M2mBudgets {
  /** At most one per period length. */
  budgets: BudgetDto[];
  /** Always true: the token may change them. */
  canManage: boolean;
}

function budgetNotFound() {
  return m2mNotFound('budget_not_found', 'There is no such budget here');
}

/** The budget event log shows the token in place of a person. */
function budgetActor(req: M2mRequest): BudgetActor {
  if (req.m2m === undefined) throw new Error('Not an M2M call');
  return { userId: null, email: `M2M ${req.m2m.tokenId}` };
}

function budgetTarget(input: BudgetInput, level: M2mSettingLevel): string {
  const amount = toAmountMicros(input.amountUsd);
  return `${budgetLabel(input.period, amount)} → ${level.label}`;
}

/** The budget calls, the same for a team, a team's repository and a user's repository. */
@Injectable()
export class M2mBudgetsService {
  constructor(
    private readonly budgets: BudgetsService,
    private readonly writes: M2mWriteService,
  ) {}

  async list(open: OpenLevel<M2mSettingLevel>): Promise<M2mBudgets> {
    const { budgetScope } = await open();
    return { budgets: await this.budgets.list(budgetScope), canManage: true };
  }

  create(
    req: M2mRequest,
    open: OpenLevel<M2mSettingLevel>,
    body: unknown,
  ): Promise<BudgetDto> {
    return refuseAfterRace(
      () =>
        this.writes.run(req, 'budget.create', async () => {
          const level = await open(req);
          const input = validateBudgetInput(body);
          const target = budgetTarget(input, level);
          this.writes.setTarget(req, target);
          await this.refusePeriodTaken(level.budgetScope, input.period);
          const result = await this.budgets.create(
            level.budgetScope,
            budgetActor(req),
            body,
          );
          return { result, target, changed: true };
        }),
      () => this.refuseAfterRollback(open, body),
    );
  }

  update(
    req: M2mRequest,
    open: OpenLevel<M2mSettingLevel>,
    budgetId: number,
    body: unknown,
  ): Promise<BudgetDto> {
    return refuseAfterRace(
      () =>
        this.writes.run(req, 'budget.update', async () => {
          const level = await open(req);
          const input = validateBudgetInput(body);
          const target = budgetTarget(input, level);
          this.writes.setTarget(req, target);
          const scope = level.budgetScope;
          const before = await this.requireBudget(scope, budgetId);
          if (isSameBudget(before, input)) {
            return { result: before, target, changed: false };
          }
          await this.refusePeriodTaken(scope, input.period, budgetId);
          const result = await orNotFound(budgetNotFound(), () =>
            this.budgets.update(scope, budgetActor(req), budgetId, body),
          );
          return { result, target, changed: true };
        }),
      () => this.refuseAfterRollback(open, body, budgetId),
    );
  }

  remove(
    req: M2mRequest,
    open: OpenLevel<M2mSettingLevel>,
    budgetId: number,
  ): Promise<void> {
    return this.writes.run(req, 'budget.delete', async () => {
      const { budgetScope, label } = await open(req);
      const budget = await this.requireBudget(budgetScope, budgetId);
      const target = `${budget.label} → ${label}`;
      this.writes.setTarget(req, target);
      await orNotFound(budgetNotFound(), () =>
        this.budgets.delete(budgetScope, budgetActor(req), budgetId),
      );
      return { result: undefined, target, changed: true };
    });
  }

  private async requireBudget(
    scope: BudgetScope,
    budgetId: number,
  ): Promise<BudgetDto> {
    const budgets = await this.budgets.list(scope);
    const budget = budgets.find(({ id }) => id === budgetId);
    if (budget === undefined) throw budgetNotFound();
    return budget;
  }

  /** `exceptId` is the budget being changed: its own period is not taken. */
  private async refusePeriodTaken(
    scope: BudgetScope,
    period: BudgetPeriod,
    exceptId?: number,
  ): Promise<void> {
    const budgets = await this.budgets.list(scope);
    const existing = budgets.find(
      (budget) => budget.period === period && budget.id !== exceptId,
    );
    if (existing === undefined) return;
    throw m2mConflict(
      'budget_exists',
      `There is already a budget per ${period} here`,
      existing,
    );
  }

  private async refuseAfterRollback(
    open: OpenLevel<M2mSettingLevel>,
    body: unknown,
    exceptId?: number,
  ): Promise<void> {
    const { budgetScope } = await open();
    const { period } = validateBudgetInput(body);
    await this.refusePeriodTaken(budgetScope, period, exceptId);
  }
}
