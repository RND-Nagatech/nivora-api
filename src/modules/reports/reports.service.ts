import { BadRequestException, Injectable } from '@nestjs/common';
import { ReportsRepository } from './reports.repository.js';

export function dashboardMonth(value?: string): string {
  const month = value ?? new Date().toISOString().slice(0, 7);
  if (!/^(20\d\d|21\d\d)-(0[1-9]|1[0-2])$/.test(month)) {
    throw new BadRequestException('Bulan harus berformat YYYY-MM.');
  }
  return month;
}

export function previousMonth(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year!, number! - 2, 1)).toISOString().slice(0, 7);
}

@Injectable()
export class ReportsService {
  constructor(private readonly repository: ReportsRepository) {}

  async dashboard(userId: string, selectedMonth?: string) {
    const month = dashboardMonth(selectedMonth);
    const previous = previousMonth(month);
    const workspace = await this.repository.findOwnerWorkspace(userId);
    if (!workspace) {
      return {
        month,
        businessName: null,
        workspaceReady: false,
        totalSales: 0,
        soldUnits: 0,
        receivedAmount: 0,
        previousSales: 0,
        growthPercent: null,
        outstanding: 0,
        consignedQty: 0,
        expiringBatchCount: 0,
        salesTrend: [],
        activities: [],
      };
    }
    const [sales, consigned, expiring, activities] = await Promise.all([
      this.repository.salesByDay(workspace.id, workspace.timezone, [
        month,
        previous,
      ]),
      this.repository.consignedQty(workspace.id),
      this.repository.expiringBatches(workspace.id),
      this.repository.recentActivities(workspace.id),
    ]);
    const currentSales = sales.filter((item) => item.day.startsWith(month));
    const totalSales = currentSales.reduce((sum, item) => sum + item.amount, 0);
    const soldUnits = currentSales.reduce(
      (sum, item) => sum + item.soldUnits,
      0,
    );
    const previousSales = sales
      .filter((item) => item.day.startsWith(previous))
      .reduce((sum, item) => sum + item.amount, 0);
    return {
      month,
      businessName: workspace.businessName,
      workspaceReady: true,
      totalSales,
      soldUnits,
      receivedAmount: totalSales,
      previousSales,
      growthPercent:
        previousSales > 0
          ? Math.round(((totalSales - previousSales) / previousSales) * 100)
          : null,
      outstanding: 0,
      consignedQty: consigned,
      expiringBatchCount: expiring,
      salesTrend: currentSales.map(({ day, amount }) => ({ day, amount })),
      activities,
    };
  }
}
