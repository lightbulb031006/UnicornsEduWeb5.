import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PaymentStatus } from 'generated/enums';
import type { ActionHistoryService } from '../action-history/action-history.service';
import type { PrismaService } from '../prisma/prisma.service';
import { BonusService } from './bonus.service';

/**
 * Thưởng/phạt do Trưởng phòng Sale & CSKH / Trưởng ban Đào tạo quản lý:
 * luôn «Chờ thanh toán», chỉ khoản đúng người, khoản đã thanh toán bị khoá.
 * Phạm vi cấp dưới do service từng trưởng kiểm (spec policy riêng).
 */
describe('BonusService — thưởng do trưởng quản lý', () => {
  const ACTOR = { userId: 'user-head', userEmail: 'h@x', roleType: 'staff' };
  const BONUS_ID = '8a6e0804-2bd0-4672-b79a-d97162b7d1f8';

  let tx: {
    bonus: {
      create: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
      findUnique: jest.Mock;
    };
  };
  let prisma: {
    bonus: { findUnique: jest.Mock };
    user: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let service: BonusService;

  beforeEach(() => {
    tx = {
      bonus: {
        create: jest.fn().mockResolvedValue({ id: BONUS_ID }),
        update: jest.fn().mockResolvedValue({ id: BONUS_ID }),
        delete: jest.fn().mockResolvedValue({ id: BONUS_ID }),
        findUnique: jest.fn().mockResolvedValue({ id: BONUS_ID }),
      },
    };
    prisma = {
      bonus: { findUnique: jest.fn() },
      // Actor (trưởng) không phải người nhận → không vướng luật tự sửa lương.
      user: {
        findUnique: jest.fn().mockResolvedValue({
          roleType: 'staff',
          staffInfo: { id: 'UNISTAFF-HEAD', roles: [] },
        }),
      },
      $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    };
    const history = {
      recordCreate: jest.fn(),
      recordUpdate: jest.fn(),
      recordDelete: jest.fn(),
    };
    service = new BonusService(
      prisma as unknown as PrismaService,
      history as unknown as ActionHistoryService,
    );
  });

  it('tạo: ép người nhận theo URL và trạng thái chờ thanh toán, cho số âm (phạt)', async () => {
    await service.createManagedBonus(
      'UNISTAFF-T1',
      { workType: 'Sale', month: '2026-12', amount: -100000, note: 'Phạt' },
      ACTOR,
    );

    const [createArgs] = tx.bonus.create.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(createArgs.data).toMatchObject({
      staffId: 'UNISTAFF-T1',
      amount: -100000,
      status: PaymentStatus.pending,
    });
  });

  it('sửa: khoản chờ thanh toán đúng người → chỉ đổi field nội dung', async () => {
    prisma.bonus.findUnique
      .mockResolvedValueOnce({
        staffId: 'UNISTAFF-T1',
        status: PaymentStatus.pending,
      })
      .mockResolvedValueOnce({
        id: BONUS_ID,
        staffId: 'UNISTAFF-T1',
        status: PaymentStatus.pending,
      });

    await service.updateManagedBonus(
      'UNISTAFF-T1',
      BONUS_ID,
      { amount: 200000 },
      ACTOR,
    );

    const [updateArgs] = tx.bonus.update.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(updateArgs.data).toEqual({ amount: 200000 });
  });

  it('sửa / xoá: khoản đã thanh toán → 403', async () => {
    prisma.bonus.findUnique.mockResolvedValue({
      staffId: 'UNISTAFF-T1',
      status: PaymentStatus.paid,
    });

    await expect(
      service.updateManagedBonus('UNISTAFF-T1', BONUS_ID, { amount: 1 }, ACTOR),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.deleteManagedBonus('UNISTAFF-T1', BONUS_ID, ACTOR),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.bonus.update).not.toHaveBeenCalled();
    expect(tx.bonus.delete).not.toHaveBeenCalled();
  });

  it('sửa / xoá: khoản của người khác → 404 (không lộ tồn tại)', async () => {
    prisma.bonus.findUnique.mockResolvedValue({
      staffId: 'UNISTAFF-OTHER',
      status: PaymentStatus.pending,
    });

    await expect(
      service.updateManagedBonus('UNISTAFF-T1', BONUS_ID, { amount: 1 }, ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.deleteManagedBonus('UNISTAFF-T1', BONUS_ID, ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
