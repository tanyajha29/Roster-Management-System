import { evaluateDaySchedulePolicy, getMonthDates } from '../calendar';
import { EngineDemand, EngineInput } from '../types';

export function buildDemands(input: EngineInput): EngineDemand[] {
  const dates = getMonthDates(input.month);
  const brandMap = new Map(input.brands.map((b) => [b.id, b]));
  const processMap = new Map(input.processes.map((p) => [p.id, p]));

  const activeBrandProcesses = input.brandProcesses
    .filter((bp) => {
      if (bp.status !== 'active') return false;
      const brand = brandMap.get(bp.brandId);
      const process = processMap.get(bp.processId);
      return brand?.status === 'active' && process?.status === 'active';
    })
    .sort((a, b) => b.priority - a.priority || a.code.localeCompare(b.code) || a.id.localeCompare(b.id));

  const demands: EngineDemand[] = [];

  for (const date of dates) {
    for (const bp of activeBrandProcesses) {
      const brand = brandMap.get(bp.brandId)!;
      const policy = evaluateDaySchedulePolicy(
        date,
        bp,
        brand,
        input.workingRules,
        input.holidays,
        input.settings,
      );
      if (!policy.isOpen) continue;

      demands.push({
        date,
        brandProcessId: bp.id,
        brandId: bp.brandId,
        processId: bp.processId,
        isOpen: true,
        isHoliday: policy.isHoliday,
        requiredMinStaff: policy.requiredMinStaff,
        priority: bp.priority,
        applicableRuleId: policy.applicableRule?.id ?? null,
        applicableRuleScope: policy.applicableRule?.scope ?? 'default',
      });
    }
  }

  return demands;
}
