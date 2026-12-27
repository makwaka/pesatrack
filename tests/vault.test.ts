import { beforeEach, describe, expect, it, vi } from 'vitest'
import { newDb, newUser } from './harness'

const disk = new Map<string, any>()
vi.mock('../src/lib/idb', () => ({ store: () => ({ get: async (k: string) => structuredClone(disk.get(k)), set: async (k: string, v: any) => { disk.set(k, structuredClone(v)) }, del: async (k: string) => { disk.delete(k) }, keys: async () => [...disk.keys()] }) }))
const fresh = async (user = 'u1') => { vi.resetModules(); const m = await import('../src/lib/vault'); await m.vault.use(user); return m }
const raw = () => [...disk.values()].map(v => JSON.stringify(v, (_, x) => x instanceof Uint8Array ? Buffer.from(x).toString('latin1') : x)).join()
const entry = (id: string, p = {}) => ({ id, action: 'txn.post', p: { amount: '4321', description: 'Secret lunch', ...p }, label: 'Secret lunch', amount: '4321', cur: 'KES' })
beforeEach(() => { disk.clear(); vi.useRealTimers() })

describe('entries kept without a connection', () => {
  it('are unreadable on the device, and open only with the PIN', async () => {
    let { vault } = await fresh(); await expect(vault.create('123456')).rejects.toThrow('easy'); await expect(vault.create('ab1')).rejects.toThrow('6'); await vault.create('mango7tree')
    await vault.saveSnapshot({ base: 'KES', accounts: [{ id: 'a', name: 'Secret bank', currency: 'KES' }], categories: [], investments: [] }); await vault.add(entry('e1')); expect(raw()).not.toMatch(/Secret|4321|mango/)
    ;({ vault } = await fresh()); expect(vault.state()).toMatchObject({ on: true, unlocked: false }); expect(vault.state().waiting).toMatchObject([{ id: 'e1', entry: undefined }]); expect(await vault.snapshot()).toBeNull()
    await vault.add(entry('e2')); await expect(vault.unlock('wrong-pin')).rejects.toThrow('not right') // adding needs no PIN
    await vault.unlock('mango7tree'); expect(vault.state().waiting.map(w => w.entry?.label)).toEqual(['Secret lunch', 'Secret lunch']); expect((await vault.snapshot())?.accounts[0].name).toBe('Secret bank')
    await vault.changePin('mango7tree', 'papaya8tree'); ({ vault } = await fresh()); await expect(vault.unlock('mango7tree')).rejects.toThrow(); await vault.unlock('papaya8tree'); expect(vault.state().waiting.length).toBe(2)
    vault.lock(); await vi.waitFor(() => expect(vault.state().waiting[0].entry).toBeUndefined())
  })
  it('makes wrong guesses wait, even after a reload', async () => {
    let { vault } = await fresh(); await vault.create('mango7tree'); ({ vault } = await fresh()); for (let i = 0; i < 5; i++) await expect(vault.unlock('guess' + i)).rejects.toThrow('not right')
    ;({ vault } = await fresh()); await expect(vault.unlock('mango7tree')).rejects.toThrow('Too many'); disk.get('meta:u1').until = 0; await vault.unlock('mango7tree'); expect(disk.get('meta:u1').fails).toBe(0)
  })
  it('belong to one person, and are gone when turned off', async () => {
    const { vault } = await fresh(); await vault.create('mango7tree'); await vault.add(entry('e1')); await vault.use('u2'); expect(vault.state()).toMatchObject({ on: false, unlocked: false, waiting: [] })
    const act = vi.fn(); await vault.send(act); expect(act).not.toHaveBeenCalled(); await vault.use('u1'); expect(vault.state().unlocked).toBe(false); await vault.clear(); expect(disk.size).toBe(0)
  })
  it('are saved once, even when an answer is lost, and a refused one is kept with its reason', async () => {
    const db = await newDb(), u = await newUser(db), a = await u.bank('1000'), cat = (await u.read('get_bootstrap')).categories.find((c: any) => c.class === 'expense' && c.flow === 'spending' && !c.parent_id).id, today = (await u.read('get_bootstrap')).today
    const { vault } = await fresh(u.uid); await vault.create('mango7tree'); const ids = [1, 2, 3].map(() => crypto.randomUUID()), p = { type: 'expense', account_id: a, category_id: cat, date: today }
    await vault.add(entry(ids[0], { ...p, amount: '100' })); await vault.add(entry(ids[1], { ...p, amount: '-5' })); await vault.add(entry(ids[2], { ...p, amount: '30' }))
    let lost = true; const act = async (x: string, y: any) => { const r = await u.act(x, y, y.client_id); if (lost) { lost = false; throw new TypeError('Failed to fetch') } return r }
    expect(await vault.send(act)).toEqual({ sent: 0, refused: 0 }); expect(vault.state().waiting.length).toBe(3); expect(await u.bal(a)).toBe(900) // it arrived, but the answer did not
    expect(await vault.send(act)).toEqual({ sent: 2, refused: 1 }); expect(await u.bal(a)).toBe(870); expect(vault.state().waiting).toMatchObject([{ id: ids[1], stuck: true }]); expect(vault.state().waiting[0].entry?.error).toBeTruthy()
    expect(await vault.send(act)).toEqual({ sent: 0, refused: 0 }); await vault.remove(ids[1]); expect(vault.state().waiting).toEqual([])
  })
  it('knows a refusal from a lost connection or an expired sign-in', async () => { const { refusal } = await fresh(); expect([{ code: 'P0001' }, { code: '23514' }, { code: '42501' }, { code: 'PGRST301' }, new TypeError('Failed to fetch')].map(refusal)).toEqual([true, true, false, false, false]) })
})
