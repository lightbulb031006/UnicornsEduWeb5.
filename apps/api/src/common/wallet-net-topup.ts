import { Prisma } from '../../generated/client';
import { WalletTransactionType } from '../../generated/enums';
import {
  LEGACY_MANUAL_TOP_UP_NOTE_PREFIX,
  MANUAL_TOP_UP_NOTE_PREFIX,
} from './manual-top-up-note';

// Hai lý do miễn học thử đã được đối soát, không phải chuyển tiền vào.
// Các lý do nạp tay cũ còn lại đã được chủ hệ thống xác nhận là tiền nhận thật.
export const NON_CASH_MANUAL_TOPUP_PREFIXES = [
  `${MANUAL_TOP_UP_NOTE_PREFIX} Lý do: học thử k tính.`,
  `${MANUAL_TOP_UP_NOTE_PREFIX} Lý do: 1b dạy thử k tính.`,
];

/** Nạp thật: có chứng từ SePay/duyệt hoặc nguồn nạp tay đã xác nhận.
 * Không nhận dòng hoàn phí buổi học, điều chỉnh ví hoặc topup âm kiểu cũ.
 */
const CASH_TOPUP_PRISMA_WHERE = {
  type: WalletTransactionType.topup,
  amount: { gt: 0 },
  OR: [
    { sepayWalletOrder: { is: { status: 'completed' } } },
    { directTopUpRequest: { is: { status: 'approved' } } },
    { note: { startsWith: LEGACY_MANUAL_TOP_UP_NOTE_PREFIX } },
    {
      note: { startsWith: MANUAL_TOP_UP_NOTE_PREFIX },
      NOT: NON_CASH_MANUAL_TOPUP_PREFIXES.map((prefix) => ({
        note: { startsWith: prefix, mode: 'insensitive' as const },
      })),
    },
  ],
} satisfies Prisma.WalletTransactionsHistoryWhereInput;

/** Tổng nạp = nạp thật − mọi lần rút ví (loan), gồm lịch sử cũ. */
export const NET_TOPUP_PRISMA_WHERE = {
  OR: [CASH_TOPUP_PRISMA_WHERE, { type: WalletTransactionType.loan }],
} satisfies Prisma.WalletTransactionsHistoryWhereInput;

function column(alias: string | null, name: string): Prisma.Sql {
  if (alias !== null && !/^[a-z_]+$/.test(alias)) {
    throw new Error('Invalid wallet SQL alias');
  }
  return Prisma.raw(alias ? `${alias}.${name}` : name);
}

export function netTopupWhereSql(
  alias: string | null = 'wallet_transactions_history',
): Prisma.Sql {
  const id = column(alias ?? 'wallet_transactions_history', 'id');
  const note = column(alias, 'note');
  const type = column(alias, 'type');
  return Prisma.sql`(
    ${type}::text = 'loan'
    OR (${type}::text = 'topup' AND ${column(alias, 'amount')} > 0 AND (
      EXISTS (SELECT 1 FROM student_wallet_sepay_orders cash_order
        WHERE cash_order.wallet_transaction_id = ${id} AND cash_order.status::text = 'completed')
      OR EXISTS (SELECT 1 FROM student_wallet_direct_topup_requests cash_request
        WHERE cash_request.wallet_transaction_id = ${id} AND cash_request.status::text = 'approved')
      OR ${note} LIKE ${`${LEGACY_MANUAL_TOP_UP_NOTE_PREFIX}%`}
      OR (${note} LIKE ${`${MANUAL_TOP_UP_NOTE_PREFIX}%`}
        AND ${Prisma.join(
          NON_CASH_MANUAL_TOPUP_PREFIXES.map(
            (prefix) => Prisma.sql`${note} NOT ILIKE ${`${prefix}%`}`,
          ),
          ' AND ',
        )})
    ))
  )`;
}

export function netTopupAmountSql(
  alias: string | null = 'wallet_transactions_history',
): Prisma.Sql {
  const type = column(alias, 'type');
  const amount = column(alias, 'amount');
  return Prisma.sql`CASE
    WHEN ${type}::text = 'topup' THEN COALESCE(${amount}, 0)
    WHEN ${type}::text = 'loan' THEN -COALESCE(${amount}, 0)
    ELSE 0
  END`;
}

export function signedNetTopupAmount(row: {
  type: string;
  amount: number | null;
}): number {
  if (row.type === WalletTransactionType.topup) return row.amount ?? 0;
  if (row.type === WalletTransactionType.loan) return -(row.amount ?? 0);
  return 0;
}

export function sumNetTopupByStudentId(
  rows: Array<{
    studentId: string;
    type: string;
    _sum: { amount: number | null };
  }>,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(
      row.studentId,
      (totals.get(row.studentId) ?? 0) +
        signedNetTopupAmount({ type: row.type, amount: row._sum.amount }),
    );
  }
  return totals;
}
