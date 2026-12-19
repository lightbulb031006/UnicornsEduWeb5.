jest.mock('src/mail/receipt-pdf.service', () => ({
  ReceiptPdfService: class {},
}));
import { MonthlyStatisticsExportPdfService } from './monthly-statistics-export-pdf.service';
import type { AdminDashboardMonthlyStatisticDto } from '../dtos/dashboard.dto';

describe('monthly statistics PDF negative cashflow', () => {
  it.each([-1_000_000, 0, 1_000_000])(
    'keeps chart points within the plot for net deposits %s',
    async (totalTopup) => {
      const renderToPdf = jest.fn().mockResolvedValue(Buffer.from('pdf'));
      const service = new MonthlyStatisticsExportPdfService({
        renderToPdf,
      } as never);
      const month: AdminDashboardMonthlyStatisticDto = {
        monthKey: '2026-12',
        month: '12',
        students: 0,
        classes: 0,
        teachers: 0,
        revenue: 0,
        expense: 0,
        profit: 0,
        teacherCost: 0,
        customerCareCost: 0,
        lessonCost: 0,
        bonusCost: 0,
        extraAllowanceCost: 0,
        fixedSalaryCost: 0,
        assistantCost: 0,
        trainingManagerCost: 0,
        lessonPlanHeadCost: 0,
        operatingCost: 0,
        totalTopup,
        totalUnpaid: 0,
      };
      await service.toPdfBuffer({
        fromMonthKey: '2026-12',
        toMonthKey: '2026-12',
        months: [month],
      });
      const [html] = renderToPdf.mock.calls[0] as [string];
      const svg = html.match(/<svg[\s\S]*?<\/svg>/)?.[0] ?? '';
      const points = [...svg.matchAll(/<circle cx="[^"]+" cy="([^"]+)"/g)];
      expect(points.length).toBe(2);
      for (const point of points) {
        expect(Number(point[1])).toBeGreaterThanOrEqual(48);
        expect(Number(point[1])).toBeLessThanOrEqual(272);
      }
      expect(svg).not.toContain('NaN');
    },
  );
});
