import { beforeEach, describe, expect, it } from 'vitest';
import { api, auth, activeShift, makeUser, PASSWORD, prisma, resetDb, sell, station } from './helpers';

beforeEach(resetDb);

describe('authentication', () => {
  it('logs in with username or email and never leaks the password hash', async () => {
    const { user } = await makeUser('MANAGER');
    for (const identifier of [user.username, user.email.toUpperCase()]) {
      const res = await api().post('/api/auth/login').send({ identifier, password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.data.token).toEqual(expect.any(String));
      expect(res.body.data.user).toMatchObject({ id: user.id, role: 'MANAGER' });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    }
  });

  it('rejects invalid credentials with the same 401 for unknown user and wrong password', async () => {
    const { user } = await makeUser('MANAGER');
    const wrong = await api().post('/api/auth/login').send({ identifier: user.username, password: 'nope-nope1' });
    const unknown = await api().post('/api/auth/login').send({ identifier: 'ghost', password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('rejects inactive accounts at login and invalidates their existing tokens', async () => {
    const { user, token } = await makeUser('ATTENDANT');
    expect((await api().get('/api/auth/me').set(auth(token))).status).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    const login = await api().post('/api/auth/login').send({ identifier: user.username, password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('FORBIDDEN');
    expect((await api().get('/api/auth/me').set(auth(token))).status).toBe(401);
  });

  it('protects endpoints: no token / bad token -> 401', async () => {
    for (const path of ['/api/auth/me', '/api/dashboard/summary', '/api/sales', '/api/shifts', '/api/notifications', '/api/tanks']) {
      expect((await api().get(path)).status).toBe(401);
    }
    expect((await api().get('/api/auth/me').set(auth('garbage.token.value'))).status).toBe(401);
  });

  it('logout invalidates the token server-side', async () => {
    const { token } = await makeUser('OWNER');
    expect((await api().post('/api/auth/logout').set(auth(token))).status).toBe(204);
    expect((await api().get('/api/auth/me').set(auth(token))).status).toBe(401);
  });

  it('GET /health is public', async () => {
    expect((await api().get('/api/health')).body).toEqual({ status: 'ok' });
  });
});

describe('role-based authorization', () => {
  it('attendants cannot reach manager/owner endpoints', async () => {
    const s = await station();
    const t = s.attendant.token;
    const forbidden = [
      api().get('/api/staff').set(auth(t)),
      api().get('/api/tanks').set(auth(t)),
      api().get('/api/inventory').set(auth(t)),
      api().get('/api/suppliers').set(auth(t)),
      api().get('/api/deliveries').set(auth(t)),
      api().get('/api/reports/sales').set(auth(t)),
      api().get('/api/reports/sales/export').set(auth(t)),
      api().patch(`/api/fuel-types/${s.petrol.id}`).set(auth(t)).send({ currentUnitPrice: 1 }),
      api().post('/api/fuel-types').set(auth(t)).send({ name: 'X', code: 'X1', currentUnitPrice: 5 }),
      api().patch(`/api/pumps/${s.pump.id}`).set(auth(t)).send({ status: 'OUT_OF_SERVICE' }),
      api().post('/api/shifts').set(auth(t)).send({}),
      api().post(`/api/shifts/${s.pump.id}/reconcile`).set(auth(t)).send({}),
    ];
    for (const res of await Promise.all(forbidden)) expect(res.status).toBe(403);
  });

  it('managers cannot manage staff, so they cannot create or promote an OWNER', async () => {
    const s = await station();
    const create = await api()
      .post('/api/staff')
      .set(auth(s.manager.token))
      .send({ fullName: 'Evil Owner', username: 'evil', email: 'evil@test.dev', password: 'Password1', role: 'OWNER' });
    expect(create.status).toBe(403);
    const promote = await api().patch(`/api/staff/${s.manager.user.id}`).set(auth(s.manager.token)).send({ role: 'OWNER' });
    expect(promote.status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: s.manager.user.id } })).role).toBe('MANAGER');
  });

  it('managers only get the minimal attendant list for shift assignment', async () => {
    const s = await station();
    const res = await api().get('/api/staff').set(auth(s.manager.token));
    expect(res.status).toBe(200);
    expect(res.body.data.every((u: { role: string }) => u.role === 'ATTENDANT')).toBe(true);
    expect(res.body.data[0]).not.toHaveProperty('email');
  });

  it('owners can create staff; passwords are stored hashed; duplicates are rejected', async () => {
    const s = await station();
    const body = { fullName: 'New Hire', username: 'newhire', email: 'newhire@test.dev', password: 'Password1', role: 'ATTENDANT' };
    const res = await api().post('/api/staff').set(auth(s.owner.token)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.data).not.toHaveProperty('passwordHash');
    const row = await prisma.user.findUniqueOrThrow({ where: { username: 'newhire' } });
    expect(row.passwordHash).not.toBe('Password1');
    expect((await api().post('/api/staff').set(auth(s.owner.token)).send(body)).status).toBe(409);
    expect((await api().post('/api/auth/login').send({ identifier: 'newhire', password: 'Password1' })).status).toBe(200);
  });

  it('the last active owner cannot be deactivated or demoted', async () => {
    const s = await station();
    const self = await api().patch(`/api/staff/${s.owner.user.id}`).set(auth(s.owner.token)).send({ isActive: false });
    expect(self.status).toBe(409);
    expect(self.body.error.code).toBe('LAST_OWNER');
    expect((await api().patch(`/api/staff/${s.owner.user.id}`).set(auth(s.owner.token)).send({ role: 'MANAGER' })).status).toBe(409);
    const second = await makeUser('OWNER');
    expect((await api().patch(`/api/staff/${second.user.id}`).set(auth(s.owner.token)).send({ isActive: false })).status).toBe(200);
  });
});

describe("protection of other users' records", () => {
  it("attendants cannot read another attendant's sale or shift by guessing ids (404)", async () => {
    const s = await station();
    const shift = await activeShift(s);
    const sale = await sell(s.attendant.token, { pumpId: s.pump.id, quantityLitres: 10 });
    expect(sale.status).toBe(201);

    const other = s.attendant2.token;
    expect((await api().get(`/api/sales/${sale.body.data.id}`).set(auth(other))).status).toBe(404);
    expect((await api().get(`/api/shifts/${shift.id}`).set(auth(other))).status).toBe(404);
    expect((await api().post(`/api/shifts/${shift.id}/end`).set(auth(other)).send({ closingMeterReading: 2000 })).status).toBe(404);
    // ...while the owner and the attendant themselves can.
    expect((await api().get(`/api/sales/${sale.body.data.id}`).set(auth(s.attendant.token))).status).toBe(200);
    expect((await api().get(`/api/sales/${sale.body.data.id}`).set(auth(s.owner.token))).status).toBe(200);

    // list endpoints are filtered to the caller even when asking for someone else
    const list = await api().get(`/api/sales?attendantId=${s.attendant.user.id}`).set(auth(other));
    expect(list.body.data).toHaveLength(0);
    expect((await api().get('/api/shifts').set(auth(other))).body.data).toHaveLength(0);
  });

  it('malformed ids return 400, unknown ids return 404', async () => {
    const s = await station();
    expect((await api().get('/api/sales/not-a-uuid').set(auth(s.owner.token))).status).toBe(400);
    expect((await api().get('/api/sales/00000000-0000-4000-8000-000000000000').set(auth(s.owner.token))).status).toBe(404);
  });
});
