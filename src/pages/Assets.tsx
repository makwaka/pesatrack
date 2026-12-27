import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useApp, useRead } from '../lib/app'
import type { Asset } from '../lib/types'
import { D, pct, pctText, sum } from '../lib/money'
import { day, daysBetween } from '../lib/labels'
import { Button, Empty, Failed, Loading, Money, PageHead, Panel, Stat, Stats, Tabs } from '../components/ui'
import { useForms } from '../components/FormHost'
import { TxnList } from '../components/Transactions'
import { Attachments } from '../components/Documents'
import { RecordMenu } from '../components/RecordMenu'
import { TimeChart } from '../components/Charts'
import { Row } from '../components/Layout'
import { assetTabs } from './Property'

const shareText = (a: Asset) => D(a.ownership).eq(100) ? '' : `your ${D(a.ownership)}% share`
export function AssetsPage() {
  const q = useRead<Asset[]>('list_assets'), form = useForms(), go = useNavigate(), { boot } = useApp()
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />; if (!q.data) return <Loading />
  const own = q.data.filter(a => !a.sold_on), live = own.filter(a => !a.archived), sold = q.data.filter(a => a.sold_on), old = own.filter(a => a.archived), cats = [...new Set(live.map(a => a.category))], total = sum(own.map(a => a.base_value)), stale = live.filter(a => daysBetween(a.last_valuation ?? boot.today, boot.today) > 180)
  const list = (xs: Asset[], gone = false) => <ul className="divide-y divide-line">{xs.map(a => <li key={a.id}><Row onClick={() => go(a.id)}><span className="min-w-0"><span className="block truncate font-semibold">{a.name}</span><span className="block truncate text-sm text-muted">{[a.location, shareText(a), gone ? `sold or disposed ${day(a.sold_on)}` : `valued ${day(a.last_valuation)}`].filter(Boolean).join(', ')}</span></span><b><Money v={gone ? a.proceeds : a.value} cur={a.currency} /></b></Row></li>)}</ul>
  return <><PageHead title="Assets" note="Property, vehicles and other things you own">{live.length > 0 && <Button onClick={() => form('assetValue')}>Update value</Button>}<Button look="primary" onClick={() => form('asset')}>Add asset</Button></PageHead><Tabs items={assetTabs} />
    {!q.data.length ? <Empty title="No assets yet" action={<Button look="primary" onClick={() => form('asset')}>Add asset</Button>}>Add land, a house, a car, livestock or equipment. If you share it with someone, only your share counts. Leave out anything already under Investments.</Empty> : <div className="space-y-5">
      <Panel><Stats><Stat label="Total value" note="Your share, at the last value you entered"><Money v={total} /></Stat><Stat label="Assets">{own.length}</Stat><Stat label="Not updated in 6 months">{stale.length}</Stat></Stats></Panel>
      {cats.map(c => { const xs = live.filter(a => a.category === c); return <Panel key={c} title={c} action={<span className="text-muted"><Money v={sum(xs.map(a => a.base_value))} /></span>}>{list(xs)}</Panel> })}
      {old.length > 0 && <Panel title="Archived">{list(old)}</Panel>}{sold.length > 0 && <Panel title="Sold or disposed">{list(sold, true)}</Panel>}</div>}</>
}
export function AssetPage() {
  const { id = '' } = useParams(), q = useRead<Asset[]>('list_assets'), form = useForms(), [years, setYears] = useState(5)
  if (q.error) return <Failed error={q.error} />; if (!q.data) return <Loading />
  const a = q.data.find(x => x.id === id); if (!a) return <Empty title="Asset not found" action={<Link className="font-semibold text-brand" to="/assets">Back to assets</Link>}>It may have been deleted.</Empty>
  const M = (v: any, x = {}) => <Money v={v} cur={a.currency} {...x} />, me = { subject_id: id }, live = !a.sold_on, paid = a.purchase_price ? D(a.purchase_price).plus(a.events[0]?.type === 'asset_buy' ? D(a.spent).minus(a.events[0].value) : a.spent) : null, gain = paid && D(live ? a.value : a.proceeds).minus(paid), equity = a.liability_owed && a.liability_currency === a.currency ? D(a.value).minus(a.liability_owed) : null
  const later = a.growth_rate ? D(a.value).times(D(a.growth_rate).div(100).plus(1).pow(years)) : null
  return <><Link to="/assets" className="font-semibold text-brand">Assets</Link><PageHead title={a.name} note={[a.category, a.location].filter(Boolean).join(', ')}><Button onClick={() => form('editAsset', { id })}>Edit</Button><RecordMenu id={id} name={a.name} archived={a.archived} back="/assets" /></PageHead>
    <div className="space-y-5"><Panel><p className="text-muted">{live ? (shareText(a) ? 'Value of ' + shareText(a) : 'Current value') : `Sold or disposed ${day(a.sold_on)}, for`}</p><p className="text-3xl font-extrabold sm:text-4xl">{M(live ? a.value : a.proceeds)}</p>{live && <p className="text-muted">{shareText(a) && <>{M(a.full_value)} for the whole asset. </>}Last updated {day(a.last_valuation)}</p>}
      {live && <div className="mt-4 flex flex-wrap gap-2"><Button look="primary" onClick={() => form('assetValue', me)}>Update value</Button><Button onClick={() => form('income', { asset_id: id })}>Record income</Button><Button onClick={() => form('expense', { asset_id: id })}>Record upkeep</Button><Button onClick={() => form('assetSpend', me)}>Add to the cost</Button><Button look="quiet" onClick={() => form('assetSell', me)}>Sell or dispose</Button></div>}</Panel>
      <Panel title="Details"><Stats><Stat label="What you paid" note={paid && !D(paid).eq(a.purchase_price!) ? 'Including later additions' : undefined}>{paid ? M(paid) : 'Not entered'}</Stat>{gain && <Stat label={live ? 'Gain or loss since you bought it' : 'Gain or loss overall'} note={paid!.gt(0) ? pctText(pct(gain, paid!), true) : undefined}>{M(gain, { sign: true, tone: true })}</Stat>}{a.purchase_date && <Stat label="Bought on">{day(a.purchase_date)}</Stat>}<Stat label="Your share">{D(a.ownership).toString()}%</Stat><Stat label="Income from it" note="After tax">{M(a.income)}</Stat><Stat label="Upkeep">{M(a.costs)}</Stat>{a.liability && <Stat label="Loan on it" note={<Link className="font-semibold text-brand" to={'/borrowed/' + a.liability_id}>{a.liability}</Link>}><Money v={a.liability_owed} cur={a.liability_currency!} /></Stat>}{live && equity && <Stat label="Yours after the loan">{M(equity)}</Stat>}</Stats>{a.notes && <p className="mt-4 whitespace-pre-wrap">{a.notes}</p>}</Panel>
      {a.events.length > 1 && <Panel title="Value over time"><TimeChart label={`${a.name}: value over time`} cur={a.currency} data={a.events} series={[{ key: 'value', label: 'Value' }]} /></Panel>}
      {live && later && <Panel title="If it keeps changing at this rate"><p className="mb-3 text-muted">An estimate using the {D(a.growth_rate).toString()}% a year you entered. It is never counted in your net worth.</p><div className="flex flex-wrap items-center gap-4"><div className="flex gap-1 rounded-lg bg-sunk p-1" role="group" aria-label="Years ahead">{[1, 3, 5, 10].map(n => <button key={n} type="button" aria-pressed={years === n} onClick={() => setYears(n)} className={`min-h-9 rounded-md px-3 text-sm font-semibold ${years === n ? 'bg-panel shadow-sm' : 'text-muted'}`}>{n} year{n > 1 ? 's' : ''}</button>)}</div><p className="text-xl font-bold">About {M(later)}</p></div></Panel>}
      <Panel title="Value history"><TxnList filter={{ account_id: id }} balances /></Panel><Attachments target={{ ledger_id: id! }} /></div></>
}
