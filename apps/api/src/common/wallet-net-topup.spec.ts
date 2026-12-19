import {
  netTopupAmountSql,
  netTopupWhereSql,
  signedNetTopupAmount,
  sumNetTopupByStudentId,
} from './wallet-net-topup';

describe('wallet net topup', () => {
  it('subtracts all withdrawals, including old unclassified transactions', () => {
    const totals = sumNetTopupByStudentId([
      { studentId: 'a', type: 'topup', _sum: { amount: 29_831_677 } },
      { studentId: 'a', type: 'loan', _sum: { amount: 5_566_000 } },
      { studentId: 'b', type: 'loan', _sum: { amount: 1_047_000 } },
    ]);
    expect(totals.get('a')).toBe(24_265_677);
    // A withdrawal in a later month can exceed deposits in that month.
    expect(totals.get('b')).toBe(-1_047_000);
  });

  it('does not subtract session tuition from net deposits', () => {
    expect(signedNetTopupAmount({ type: 'extend', amount: 289_000 })).toBe(0);
    expect(signedNetTopupAmount({ type: 'repayment', amount: 289_000 })).toBe(
      0,
    );
    expect(signedNetTopupAmount({ type: 'topup', amount: null })).toBe(0);
  });

  it('includes legacy loans in SQL without requiring a new classification', () => {
    const where = netTopupWhereSql().sql;
    const amount = netTopupAmountSql().sql;
    expect(where).toContain("type::text = 'loan'");
    expect(amount).toContain("type::text = 'loan' THEN -COALESCE(");
    expect(where + amount).not.toContain('withdraw_kind');
    expect(netTopupAmountSql(null).sql).not.toContain(
      'wallet_transactions_history.',
    );
  });
});
