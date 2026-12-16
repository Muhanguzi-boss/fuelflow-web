/**
 * OVERALL SYSTEM TESTS - non-functional characteristics: performance (FF-NFR-001..004), security (FF-NFR-009..014),
 * compatibility / localisation (JSON, UTF-8, CSV), error-message hygiene and build verification.
 * IDs: ST-006 .. ST-016.
 *
 * Measurement conditions (also stated in the report): the Express app runs in-process (Supertest, loopback),
 * PostgreSQL 18 runs in a local Docker container, BCRYPT_ROUNDS=4 in the test environment.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import { lineTotal } from '../../src/lib/decimal';
import { saveEvidence, percentile } from '../evidence';
import { activeShift, api, auth, D, makeUser, PASSWORD, prisma, resetDb, sell, station } from '../helpers';

beforeEach(resetDb);

const get = (p: string, token: string) => api().get(p).set(auth(token));
type Station = Awaited<ReturnType<typeof station>>;

/** Bulk-inserts `days` closed shifts with `perDay` historical sales each (direct DB seed: test data only). */
async function seedHistory(s: Station, days: number, perDay: number) {
  const now = Date.now();
  const shifts = Array.from({ length: days }, (_, d) => {
    const start = new Date(now - (d + 1) * 24 * 3_600_000);
    return {
      id: randomUUID(), attendantId: s.attendant.user.id, assignedByUserId: s.manager.user.id, status: 'CLOSED' as const,
      scheduledStartAt: start, scheduledEndAt: new Date(start.getTime() + 8 * 3_600_000), startedAt: start, endedAt: new Date(start.getTime() + 8 * 3_600_000),
      openingMeterReading: D(0), closingMeterReading: D(100), totalLitresSold: D(0), totalSalesAmount: D(0),
    };
  });
  await prisma.shift.createMany({ data: shifts });
  const methods = ['CASH', 'MOBILE_MONEY', 'CARD'] as const;
  const rows = shifts.flatMap((sh, d) =>
    Array.from({ length: perDay }, (_, i) => {
      const qty = D((5 + ((i * 7 + d) % 45)).toString() + '.' + String((i * 13) % 1000).padStart(3, '0'));
      return {
        saleReference: `SEED-${d}-${i}`, shiftId: sh.id, pumpId: s.pump.id, fuelTypeId: s.petrol.id, quantityLitres: qty, unitPriceAtSale: D(1850),
        totalAmount: lineTotal(qty, 1850), paymentMethod: methods[i % 3], soldAt: new Date(sh.startedAt.getTime() + i * 60_000),
      };
    }),
  );
  await prisma.sale.createMany({ data: rows });
  return rows.length;
}

async function timeIt(label: string, n: number, fn: () => Promise<{ status: number }>, okStatus = 200) {
  const ms: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const r = await fn();
    ms.push(performance.now() - t0);
    expect(r.status, `${label} #${i}`).toBe(okStatus);
  }
  return { label, samples: n, p50: Math.round(percentile(ms, 50)), p95: Math.round(percentile(ms, 95)), max: Math.round(Math.max(...ms)) };
}

describe('performance (FF-NFR-001 .. FF-NFR-003)', () => {
  it('ST-006 FF-NFR-001: 95% of standard requests complete within 3 s on a database holding 30 days of history (600 sales)', async () => {
    const s = await station({ qty: 90_000, capacity: 100_000 });
    const seeded = await seedHistory(s, 30, 20);
    await activeShift(s);
    const rows = [
      await timeIt('POST /auth/login', 25, () => api().post('/api/auth/login').send({ identifier: s.manager.user.username, password: PASSWORD })),
      await timeIt('GET /dashboard/summary', 25, () => get('/api/dashboard/summary', s.manager.token)),
      await timeIt('GET /sales?pageSize=20', 25, () => get('/api/sales?pageSize=20', s.manager.token)),
      await timeIt('GET /reports/sales/summary', 25, () => get('/api/reports/sales/summary', s.manager.token)),
      await timeIt('GET /shifts', 25, () => get('/api/shifts', s.manager.token)),
      await timeIt('GET /tanks', 25, () => get('/api/tanks', s.manager.token)),
      await timeIt('GET /notifications/unread-count', 25, () => get('/api/notifications/unread-count', s.manager.token)),
      await timeIt('POST /sales', 25, () => sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 1 }), 201),
    ];
    saveEvidence('perf-nfr001', { seededSales: seeded, targetMs: 3000, rows });
    for (const r of rows) expect(r.p95, `${r.label} p95`).toBeLessThan(3000);
  }, 240_000);

  it('ST-007 FF-NFR-002: 30 simultaneous authenticated users (20 attendants selling, 5 managers, 3 owners, 2 delivery clerks) - no 5xx and stock stays exact', async () => {
    const s = await station({ qty: 5000, capacity: 20_000 });
    const attendants = await Promise.all(Array.from({ length: 20 }, () => makeUser('ATTENDANT')));
    for (const a of attendants) await activeShift(s, a, 0);
    const managers = await Promise.all(Array.from({ length: 5 }, () => makeUser('MANAGER')));
    const owners = await Promise.all(Array.from({ length: 3 }, () => makeUser('OWNER')));
    const clerks = await Promise.all(Array.from({ length: 2 }, () => makeUser('MANAGER')));

    const jobs: Promise<{ status: number; kind: string }>[] = [
      ...attendants.map((a) => sell(a.token, { pumpId: s.pump.id, quantityLitres: 2 }).then((r) => ({ status: r.status, kind: 'sale' }))),
      ...managers.map((m) => get('/api/dashboard/summary', m.token).then((r) => ({ status: r.status, kind: 'dashboard' }))),
      ...owners.map((o) => get('/api/reports/sales/summary', o.token).then((r) => ({ status: r.status, kind: 'report' }))),
      ...clerks.map((c, i) =>
        api().post('/api/deliveries').set(auth(c.token)).send({ supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 100, unitCost: 1400, invoiceReference: `CC-${i}`, deliveredAt: new Date(Date.now() - 1000).toISOString() }).then((r) => ({ status: r.status, kind: 'delivery' })),
      ),
    ];
    const t0 = performance.now();
    const results = await Promise.all(jobs);
    const elapsed = Math.round(performance.now() - t0);
    const byStatus = results.reduce<Record<string, number>>((a, r) => ({ ...a, [`${r.kind}:${r.status}`]: (a[`${r.kind}:${r.status}`] ?? 0) + 1 }), {});
    saveEvidence('concurrency-nfr002', { users: jobs.length, elapsedMs: elapsed, byStatus });

    expect(jobs).toHaveLength(30);
    expect(results.filter((r) => r.status >= 500)).toEqual([]);
    expect(results.filter((r) => r.kind === 'sale').every((r) => r.status === 201)).toBe(true);
    const sold = (await prisma.sale.aggregate({ _sum: { quantityLitres: true } }))._sum.quantityLitres!;
    const delivered = (await prisma.fuelDelivery.aggregate({ _sum: { quantityLitres: true } }))._sum.quantityLitres!;
    const tank = (await prisma.fuelTank.findUniqueOrThrow({ where: { id: s.tank.id } })).currentQuantityLitres;
    expect(D(5000).add(delivered).sub(sold).toString()).toBe(tank.toString());
    expect(sold.toString()).toBe('40');
    expect(delivered.toString()).toBe('200');
  }, 240_000);

  it('ST-008 FF-NFR-003: one-month reports over 3,000 sales are generated within 10 s', async () => {
    const s = await station({ qty: 90_000, capacity: 100_000 });
    const seeded = await seedHistory(s, 30, 100);
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 31 * 24 * 3_600_000).toISOString().slice(0, 10);
    const q = `from=${from}&to=${to}`;
    const rows = [
      await timeIt('GET /reports/sales (page 1)', 5, () => get(`/api/reports/sales?${q}&pageSize=100`, s.owner.token)),
      await timeIt('GET /reports/sales/summary', 5, () => get(`/api/reports/sales/summary?${q}`, s.owner.token)),
      await timeIt('GET /reports/sales/export (CSV)', 3, () => get(`/api/reports/sales/export?${q}`, s.owner.token)),
      await timeIt('GET /reports/shifts', 5, () => get(`/api/reports/shifts?${q}`, s.owner.token)),
      await timeIt('GET /reports/inventory', 5, () => get('/api/reports/inventory', s.owner.token)),
    ];
    const total = (await get(`/api/reports/sales?${q}&pageSize=1`, s.owner.token)).body.meta.total;
    saveEvidence('perf-nfr003', { seededSales: seeded, salesInRange: total, targetMs: 10000, rows });
    expect(total).toBe(3000);
    for (const r of rows) expect(r.max, `${r.label} max`).toBeLessThan(10_000);
  }, 240_000);
});

describe('security (FF-NFR-009 .. FF-NFR-014)', () => {
  it('ST-009 HTTP hardening: security headers present, no X-Powered-By, CORS never echoes a foreign origin', async () => {
    const res = await api().get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
    const evil = await api().get('/api/health').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    const preflight = await api().options('/api/sales').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(preflight.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    const own = await api().get('/api/health').set('Origin', env.FRONTEND_ORIGIN);
    expect(own.headers['access-control-allow-origin']).toBe(env.FRONTEND_ORIGIN);
  });

  it('ST-010 injection attempts (SQL in login, search and ids; JSON operator objects) are treated as data: no 5xx, no bypass, tables intact', async () => {
    const s = await station();
    const sqli = ["' OR '1'='1", "admin'--", '"; DROP TABLE "Sale"; --', "' UNION SELECT passwordHash FROM \"User\" --"];
    for (const p of sqli) {
      const r = await api().post('/api/auth/login').send({ identifier: p, password: p });
      expect([r.status, p]).toEqual([401, p]);
    }
    for (const p of sqli) {
      const r = await get(`/api/sales?search=${encodeURIComponent(p)}`, s.owner.token);
      expect(r.status, p).toBe(200);
      expect(r.body.data).toEqual([]);
      expect((await get(`/api/staff?search=${encodeURIComponent(p)}`, s.owner.token)).status).toBe(200);
      expect((await get(`/api/sales/${encodeURIComponent(p)}`, s.owner.token)).status).toBe(400); // not a UUID
    }
    const operators = await api().post('/api/auth/login').send({ identifier: { $ne: '' }, password: { $ne: '' } });
    expect(operators.status).toBe(400);
    expect(await prisma.sale.count()).toBe(0);
    expect(await prisma.user.count()).toBe(4); // nothing dropped or created
  });

  it('ST-011 token forgery: unsigned (alg=none) and signature-stripped tokens are refused', async () => {
    const s = await station();
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const payload = { sub: s.owner.user.id, tv: 0, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 };
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.`;
    const noSig = `${s.owner.token.split('.').slice(0, 2).join('.')}.`;
    for (const t of [none, noSig, `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.AAAA`, 'abc.def.ghi', '']) {
      expect((await get('/api/staff', t)).status, t.slice(0, 20)).toBe(401);
    }
  });

  it('ST-012 passwords are stored as bcrypt hashes and no response ever contains hashes or token versions', async () => {
    const s = await station();
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 5 });
    const users = await prisma.user.findMany();
    for (const u of users) {
      expect(u.passwordHash).toMatch(/^\$2[aby]\$\d{2}\$.{53}$/);
      expect(u.passwordHash).not.toContain(PASSWORD);
    }
    const shiftId = (await prisma.shift.findFirstOrThrow()).id;
    const saleId = (await prisma.sale.findFirstOrThrow()).id;
    const responses = [
      await api().post('/api/auth/login').send({ identifier: s.owner.user.username, password: PASSWORD }),
      await get('/api/auth/me', s.owner.token), await get('/api/staff', s.owner.token), await get('/api/staff', s.manager.token),
      await get('/api/shifts', s.owner.token), await get(`/api/shifts/${shiftId}`, s.owner.token), await get('/api/sales', s.owner.token),
      await get(`/api/sales/${saleId}`, s.owner.token), await get('/api/dashboard/summary', s.owner.token), await get('/api/reports/shifts', s.owner.token),
      await get('/api/notifications', s.owner.token), await get('/api/pumps', s.manager.token), await get('/api/tanks', s.manager.token),
    ];
    for (const r of responses) {
      expect(r.status).toBe(200);
      const text = JSON.stringify(r.body);
      expect(text).not.toMatch(/passwordHash|tokenVersion|\$2[aby]\$/);
    }
  });

  it('ST-013 error responses never reveal stack traces, SQL, file paths or Prisma internals', async () => {
    const s = await station();
    await activeShift(s);
    const probes = [
      api().post('/api/auth/login').send({}),
      get('/api/sales/not-a-uuid', s.owner.token),
      get('/api/tanks/3b241101-e2bb-4255-8caf-4136c566a962', s.owner.token),
      api().post('/api/pumps').set(auth(s.owner.token)).send({ pumpNumber: 1, tankId: s.tank.id }),
      api().post('/api/fuel-types').set(auth(s.owner.token)).send({ name: 'Petrol', code: 'PET', currentUnitPrice: 5 }),
      api().post('/api/deliveries').set(auth(s.manager.token)).send({ supplierId: s.supplier.id, tankId: s.tank.id, fuelTypeId: s.petrol.id, quantityLitres: 99999, unitCost: 1, invoiceReference: 'X', deliveredAt: new Date().toISOString() }),
      sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 99999 }),
      api().post('/api/auth/login').set('Content-Type', 'application/json').send('{bad json'),
      get('/api/nope', s.owner.token),
      get('/api/sales?page=abc&pageSize=-1', s.owner.token),
    ];
    for (const r of await Promise.all(probes)) {
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
      expect(JSON.stringify(r.body)).not.toMatch(/prisma|node_modules|\.ts:|\bat \w+\.|stack|SELECT |INSERT |invocation|postgres|C:\\\\/i);
    }
  });
});

describe('compatibility and localisation', () => {
  it('ST-014 Unicode text (Kinyarwanda, accents, emoji, commas, quotes) round-trips through API and CSV; JSON/CSV content types declare UTF-8', async () => {
    const s = await station();
    const name = 'Mukamana "Marie-Claire", Ñandú Ünal 😀';
    const created = await api().post('/api/suppliers').set(auth(s.owner.token)).send({ name, phone: '+250 788 000 111', address: 'Kigali, Nyarugenge — KN 4 Ave' });
    expect(created.status).toBe(201);
    expect(created.headers['content-type']).toMatch(/application\/json; charset=utf-8/i);
    expect((await get(`/api/suppliers?search=${encodeURIComponent('Ñandú')}`, s.owner.token)).body.data[0].name).toBe(name);

    await prisma.user.update({ where: { id: s.attendant.user.id }, data: { fullName: name } });
    await activeShift(s);
    await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 3 });
    const csv = await get('/api/reports/sales/export', s.owner.token);
    expect(csv.headers['content-type']).toMatch(/text\/csv; charset=utf-8/i);
    expect(csv.text).toContain('"Mukamana ""Marie-Claire"", Ñandú Ünal 😀"');
    expect(created.body.data.address).toBe('Kigali, Nyarugenge — KN 4 Ave');
  });

  it('ST-015 money is returned as exact decimal strings in whole RWF and litres with up to 3 decimals (no float artefacts)', async () => {
    const s = await station();
    await activeShift(s);
    await prisma.fuelType.update({ where: { id: s.petrol.id }, data: { currentUnitPrice: D('1849.99') } });
    const r = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: '0.1' });
    expect(r.body.data).toMatchObject({ quantityLitres: '0.1', unitPriceAtSale: '1849.99', totalAmount: '185' });
    expect(typeof r.body.data.totalAmount).toBe('string');
    const sum = await get('/api/reports/sales', s.owner.token);
    expect(sum.body.totals).toMatchObject({ litres: '0.1', revenue: '185' });
  });
});

describe('build verification', () => {
  const run = (cwd: string, args: string[]) => spawnSync('npx', args, { cwd, shell: true, encoding: 'utf8', timeout: 240_000 });

  it('ST-016 backend and frontend pass the TypeScript type-check (strict mode) with no errors', () => {
    const backend = run(path.resolve(__dirname, '../..'), ['tsc', '--noEmit']);
    expect(backend.status, backend.stdout + backend.stderr).toBe(0);
    const frontend = run(path.resolve(__dirname, '../../../frontend'), ['tsc', '-b', '--noEmit']);
    expect(frontend.status, frontend.stdout + frontend.stderr).toBe(0);
  }, 300_000);
});
