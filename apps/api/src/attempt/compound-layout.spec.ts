import {
  lessonUnits,
  shuffleUnits,
  unitLabels,
  unitPoints,
  type LayoutAccessors,
} from './compound-layout';

type Row = {
  id: string;
  order: number | null;
  compoundId: string | null;
  set?: { setId: string; position: number };
  w?: number;
};

const acc: LayoutAccessors<Row> = {
  idOf: (r) => r.id,
  orderOf: (r) => r.order,
  compoundOf: (r) => r.compoundId,
  setOf: (r) => r.set ?? null,
};

const ids = (units: ReturnType<typeof lessonUnits<Row>>) =>
  units.map((u) => u.items.map((r) => r.id));

describe('lessonUnits', () => {
  it('xếp xen câu đứng riêng và câu lớn theo order chung; ý theo order trong câu lớn', () => {
    const rows: Row[] = [
      { id: 'a', order: 0, compoundId: null },
      { id: 'x2', order: 1, compoundId: 'C' },
      { id: 'x1', order: 0, compoundId: 'C' },
      { id: 'b', order: 2, compoundId: null },
    ];
    const units = lessonUnits(rows, [{ id: 'C', order: 1 }], acc);
    expect(units.map((u) => u.kind)).toEqual(['single', 'compound', 'single']);
    expect(ids(units)).toEqual([['a'], ['x1', 'x2'], ['b']]);
  });

  it('bộ câu hỏi thành một khối theo thứ tự bộ, tại vị trí câu đầu', () => {
    const rows: Row[] = [
      {
        id: 's2',
        order: 0,
        compoundId: null,
        set: { setId: 'S', position: 2 },
      },
      { id: 'a', order: 1, compoundId: null },
      {
        id: 's1',
        order: 2,
        compoundId: null,
        set: { setId: 'S', position: 1 },
      },
    ];
    const units = lessonUnits(rows, [], acc);
    expect(ids(units)).toEqual([['s1', 's2'], ['a']]);
  });

  it('bỏ câu lớn rỗng; ý trỏ tới câu lớn không còn thành câu đứng riêng', () => {
    const rows: Row[] = [{ id: 'a', order: 0, compoundId: 'GONE' }];
    const units = lessonUnits(rows, [{ id: 'EMPTY', order: 1 }], acc);
    expect(units).toEqual([{ kind: 'single', items: [rows[0]] }]);
  });
});

describe('unitLabels', () => {
  it('câu lớn một số, ý 3.1 3.2; câu của bộ mỗi câu một số', () => {
    const rows: Row[] = [
      { id: 'a', order: 0, compoundId: null },
      {
        id: 's1',
        order: 1,
        compoundId: null,
        set: { setId: 'S', position: 1 },
      },
      {
        id: 's2',
        order: 2,
        compoundId: null,
        set: { setId: 'S', position: 2 },
      },
      { id: 'x1', order: 0, compoundId: 'C' },
      { id: 'x2', order: 1, compoundId: 'C' },
      { id: 'b', order: 4, compoundId: null },
    ];
    const units = lessonUnits(rows, [{ id: 'C', order: 3 }], acc);
    expect(unitLabels(units)).toEqual(['1', '2', '3', '4.1', '4.2', '5']);
  });
});

describe('unitPoints', () => {
  it('không có câu lớn → như chia theo trọng số từng câu', () => {
    const rows: Row[] = [0, 1, 2].map((i) => ({
      id: String(i),
      order: i,
      compoundId: null,
    }));
    const units = lessonUnits(rows, [], acc);
    expect(
      unitPoints(
        units,
        100,
        () => 1,
        () => 1,
      ),
    ).toEqual([34, 33, 33]);
  });

  it('câu lớn nhận một phần theo trọng số, rồi chia cho ý theo trọng số ý', () => {
    const rows: Row[] = [
      { id: 'a', order: 0, compoundId: null },
      { id: 'x1', order: 0, compoundId: 'C', w: 1 },
      { id: 'x2', order: 1, compoundId: 'C', w: 3 },
    ];
    const units = lessonUnits(rows, [{ id: 'C', order: 1 }], acc);
    // a: 1/(1+3) × 100 = 25; câu lớn 75 → ý 1:3 → 18.75 / 56.25 → 19 / 56.
    const points = unitPoints(
      units,
      100,
      (r) => r.w ?? 1,
      () => 3,
    );
    expect(points).toEqual([25, 19, 56]);
    expect(points.reduce((s, p) => s + p, 0)).toBe(100);
  });
});

describe('shuffleUnits', () => {
  it('xáo cả ý trong câu lớn nhưng giữ thứ tự bộ, ý luôn đi cùng câu lớn', () => {
    const rows: Row[] = [
      {
        id: 's1',
        order: 0,
        compoundId: null,
        set: { setId: 'S', position: 1 },
      },
      {
        id: 's2',
        order: 1,
        compoundId: null,
        set: { setId: 'S', position: 2 },
      },
      { id: 'x1', order: 0, compoundId: 'C' },
      { id: 'x2', order: 1, compoundId: 'C' },
      { id: 'x3', order: 2, compoundId: 'C' },
    ];
    const units = lessonUnits(rows, [{ id: 'C', order: 2 }], acc);
    // rng 0 → Fisher–Yates luôn đổi phần tử cuối với đầu.
    const shuffled = shuffleUnits(units, () => 0);
    expect(shuffled.map((u) => u.kind)).toEqual(['compound', 'set']);
    const compound = shuffled[0];
    expect(compound.items.map((r) => r.id).sort()).toEqual(['x1', 'x2', 'x3']);
    expect(compound.items.map((r) => r.id)).not.toEqual(['x1', 'x2', 'x3']);
    expect(shuffled[1].items.map((r) => r.id)).toEqual(['s1', 's2']);
  });
});
