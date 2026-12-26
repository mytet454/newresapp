/**
 * src/data/f1Security.test.ts
 * Required FIX F1 automated security & data-safety tests running inside isolated storage.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_CONFIG } from '../config/appConfig';
import { createInitialSeedData } from './seed';
import {
  LocalStorageAdapter,
  repository,
  STORAGE_FULL_MESSAGE_AR,
  STORAGE_KEY,
  StorageLike,
} from './repository';
import { verifyPasswordHashAsync } from '../domain/security';
import { checkPermission, services } from '../services';
import { AppError, hashPassword } from '../domain/types';

function createFakeStorage(
  initial: Record<string, string> = {},
  failSetItem = false
): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (failSetItem) {
        const err: any = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

test('F1.1: switchDemoUser is deleted and all demo/test backdoors throw FORBIDDEN_IN_PRODUCTION outside demoMode', async () => {
  assert.equal('switchDemoUser' in services, false, 'services.switchDemoUser must be deleted');

  const prevDemo = APP_CONFIG.demoMode;
  APP_CONFIG.demoMode = false;
  try {
    await repository.runIsolated(
      async () => {
        const seed = repository.getSnapshot();
        const owner = seed.users.find((u) => u.id === 'user_bg_owner')!;
        const wh = seed.users.find((u) => u.id === 'user_bg_warehouse')!;

        await assert.rejects(
          () => services.resetAllData('RESET'),
          (err: any) => err instanceof AppError && err.code === 'FORBIDDEN_IN_PRODUCTION'
        );

        assert.throws(
          () => services.resetSecurityLimitersForTest(),
          (err: any) => err instanceof AppError && err.code === 'FORBIDDEN_IN_PRODUCTION'
        );

        await assert.rejects(
          () =>
            services.recordOddHoursActivityForTest(owner, {
              timestampIso: new Date().toISOString(),
              actionLabel: 'اختبار',
            }),
          (err: any) => err instanceof AppError && err.code === 'FORBIDDEN_IN_PRODUCTION'
        );

        await assert.rejects(
          () => services.callAccountingDirectlyAsWarehouseKeeper(wh),
          (err: any) => err instanceof AppError && err.code === 'FORBIDDEN_IN_PRODUCTION'
        );

        const loginRes = await services.login('07701111111', '123456');
        const loggedOwner = loginRes.user!;
        const customer = seed.parties.find(
          (p) => p.officeId === loggedOwner.officeId && (p.kind === 'customer' || p.kind === 'both')
        )!;
        const product = seed.products.find((p) => p.officeId === loggedOwner.officeId)!;

        await assert.rejects(
          () =>
            services.createSaleInvoice(loggedOwner, {
              date: new Date().toISOString().slice(0, 10),
              partyId: customer.id,
              paymentMethod: 'cash',
              lines: [{ productId: product.id, quantity: 1, unitPrice: product.salePrice }],
              failJournalOnPurpose: true,
            }),
          (err: any) => err instanceof AppError && err.code === 'FORBIDDEN_IN_PRODUCTION'
        );
      },
      { initialData: createInitialSeedData() }
    );
  } finally {
    APP_CONFIG.demoMode = prevDemo;
  }
});

test('F1.2: checkPermission is fail-closed for unknown/forged actor and omits allowed roles in PERMISSION_DENIED', async () => {
  await repository.runIsolated(
    async () => {
      const seed = repository.getSnapshot();
      const realOwner = seed.users.find((u) => u.id === 'user_bg_owner')!;

      // Unknown actor id -> UNAUTHENTICATED
      const forged = { ...realOwner, id: 'forged_unknown_id_999' };
      assert.throws(
        () => checkPermission(forged, ['owner'], realOwner.officeId),
        (err: any) => err instanceof AppError && err.code === 'UNAUTHENTICATED'
      );

      // Existing actor id without active session -> UNAUTHENTICATED
      assert.throws(
        () => checkPermission(realOwner, ['owner'], realOwner.officeId),
        (err: any) => err instanceof AppError && err.code === 'UNAUTHENTICATED'
      );

      // Login as warehouse keeper -> forged owner claim rejected (UNAUTHENTICATED)
      const whLogin = await services.login('07703333333', '123456');
      assert.throws(
        () => checkPermission(realOwner, ['owner'], realOwner.officeId),
        (err: any) => err instanceof AppError && err.code === 'UNAUTHENTICATED'
      );

      // Warehouse keeper calling owner/accountant route -> PERMISSION_DENIED with no role list
      assert.throws(
        () => checkPermission(whLogin.user!, ['owner', 'accountant'], whLogin.user!.officeId),
        (err: any) => {
          if (!(err instanceof AppError) || err.code !== 'PERMISSION_DENIED') return false;
          const leaksRole = /owner|accountant|مالك|محاسب|platform_admin/i.test(err.message);
          return !leaksRole;
        }
      );
    },
    { initialData: createInitialSeedData() }
  );
});

test('F1.3: failed storage write surfaces STORAGE_FULL and leaves previous stored data unchanged', () => {
  const initialDb = createInitialSeedData();
  const initialJson = JSON.stringify(initialDb);
  const fakeStorage = createFakeStorage({ [STORAGE_KEY]: initialJson }, true);
  const adapter = new LocalStorageAdapter(() => fakeStorage);

  const modified = JSON.parse(initialJson);
  modified.offices[0].name = 'CHANGED_SHOULD_NOT_SAVE';

  assert.throws(
    () => adapter.save(modified),
    (err: any) =>
      err instanceof AppError &&
      err.code === 'STORAGE_FULL' &&
      err.message === STORAGE_FULL_MESSAGE_AR
  );

  // Previous bytes must stay intact
  assert.equal(fakeStorage.getItem(STORAGE_KEY), initialJson);
});

test('F1.4: corrupt JSON or missing required fields throw STORAGE_CORRUPT, quarantine raw text, and never load seed data', () => {
  // Case A: invalid JSON
  const corruptRaw = '{not valid json!!!';
  const storageA = createFakeStorage({ [STORAGE_KEY]: corruptRaw });
  const adapterA = new LocalStorageAdapter(() => storageA);

  assert.throws(
    () => adapterA.load(),
    (err: any) => err instanceof AppError && err.code === 'STORAGE_CORRUPT'
  );
  const corruptKeyA = Array.from(storageA.store.keys()).find((k) => k.startsWith('corrupt_'));
  assert.ok(corruptKeyA, 'Raw corrupt text must be copied to corrupt_<timestamp>');
  assert.equal(storageA.getItem(corruptKeyA!), corruptRaw);

  // Case B: valid JSON but missing required tables
  const incompleteRaw = JSON.stringify({ _version: 1, offices: [] });
  const storageB = createFakeStorage({ [STORAGE_KEY]: incompleteRaw });
  const adapterB = new LocalStorageAdapter(() => storageB);

  assert.throws(
    () => adapterB.load(),
    (err: any) => err instanceof AppError && err.code === 'STORAGE_CORRUPT'
  );
  const corruptKeyB = Array.from(storageB.store.keys()).find((k) => k.startsWith('corrupt_'));
  assert.ok(corruptKeyB, 'Incomplete schema must be quarantined to corrupt_<timestamp>');
  assert.equal(storageB.getItem(corruptKeyB!), incompleteRaw);
});

test('F1.5: all seed users use salted PBKDF2 hashes and legacy h_ hash is rejected outside demoMode', async () => {
  const seed = createInitialSeedData();
  for (const u of seed.users) {
    assert.match(
      u.passwordHash,
      /^pbkdf2\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/,
      `User ${u.id} must use PBKDF2`
    );
  }

  const owner = seed.users.find((u) => u.id === 'user_bg_owner')!;
  const okPbkdf2 = await verifyPasswordHashAsync('123456', owner.passwordHash, {
    allowLegacyHash: false,
  });
  assert.equal(okPbkdf2, true);

  const legacy = hashPassword('123456');
  assert.ok(legacy.startsWith('h_'));
  const rejectedLegacy = await verifyPasswordHashAsync('123456', legacy, {
    allowLegacyHash: false,
  });
  assert.equal(rejectedLegacy, false);

  const acceptedLegacyInDemo = await verifyPasswordHashAsync('123456', legacy, {
    allowLegacyHash: true,
  });
  assert.equal(acceptedLegacyInDemo, true);
});

test('F1.6: running isolated self-tests leaves live database byte-for-byte unchanged', async () => {
  const liveInitial = createInitialSeedData();
  const liveAdapterStorage = createFakeStorage({ [STORAGE_KEY]: JSON.stringify(liveInitial) });
  const liveAdapter = new LocalStorageAdapter(() => liveAdapterStorage);

  await repository.runIsolated(
    async () => {
      const before = JSON.stringify(repository.getSnapshot());
      const { runStep1SelfTests } = await import('../selftest/runner');
      await runStep1SelfTests();
      const after = JSON.stringify(repository.getSnapshot());
      assert.equal(
        after,
        before,
        'Live database must remain byte-for-byte identical after self-tests'
      );
    },
    { adapter: liveAdapter }
  );
});
