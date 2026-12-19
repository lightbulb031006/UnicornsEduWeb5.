import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MonthlyReportCustomerCareTable } from '../components/admin/monthly-report/MonthlyReportSections';
import type { MonthlyReportCustomerCareRow } from '../dtos/dashboard.dto';

vi.stubGlobal('React', React);
function row(staffId: string, totalTopUpInMonth: number): MonthlyReportCustomerCareRow {
  return { staffId, staffName: staffId, totalTopUpInMonth, activeStudents: 0,
    newStudents: 0, droppedStudents: 0, netChange: 0, earlyDropCount: 0,
    earlyDropOldCount: 0, topUpTransactionCount: 0 };
}

describe('monthly report negative deposits display', () => {
  it('renders withdrawal-only staff and hides misleading percentage bars', () => {
    const html = renderToStaticMarkup(React.createElement(MonthlyReportCustomerCareTable, {
      rows: [row('positive', 1_000_000), row('withdrawal-only', -500_000)],
    }));
    expect(html).toContain('withdrawal-only');
    expect(html).toContain('Không hiển thị tỉ trọng');
    expect(html).not.toContain('width:200%');
    expect(html).not.toContain('-100.0%');
    expect(html).not.toContain('+-');
  });

  it('keeps percentage bars for nonnegative deposits', () => {
    const html = renderToStaticMarkup(React.createElement(MonthlyReportCustomerCareTable, {
      rows: [row('a', 1_000_000), row('b', 1_000_000)],
    }));
    expect(html).toContain('50.0%');
    expect(html).not.toContain('Không hiển thị tỉ trọng');
  });
});
