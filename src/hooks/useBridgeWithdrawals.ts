import { useEffect, useMemo, useRef, useState } from 'react'
import { Env } from '@dcl/ui-env'
import type { ExitState } from '../components/account/Wallets/bridgeExit.types'
import { getCurrentEnv } from '../config/env'
import { useWalletTransactions } from './useWalletTransactions'
import type { WalletTransaction } from './useWalletTransactions.types'

const POLL_INTERVAL_MS = 30_000
// A burn older than this that still isn't checkpointed won't become claimable between two polls, so it
// is probed once per mount instead of every interval.
const REPOLL_MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_PROBED_BURNS = 20

type ResolvedExit = Extract<ExitState, 'claimable' | 'exited'>

const NO_EXITS: Record<string, ResolvedExit> = {}

const isAwaitingExit = (transaction: WalletTransaction): boolean =>
  transaction.type === 'withdraw' && transaction.network === 'polygon' && transaction.status === 'bridging'

/**
 * Resolves the wallet's in-flight Polygon→Ethereum withdrawals against chain truth and returns the feed
 * with each one's status overlaid: `checkpoint` once its exit is claimable (the Transactions list then
 * offers Claim), `confirmed` once it was already claimed. Every `bridging` withdrawal is probed, not only
 * those this browser tracked, so a burn made on another device or app can still be claimed here.
 * Nothing is persisted: the overlay is rebuilt from chain on each visit.
 */
function useBridgeWithdrawals(address: string | undefined, transactions: WalletTransaction[]): WalletTransaction[] {
  const { transactions: local } = useWalletTransactions(address)
  const [resolved, setResolved] = useState<{ address: string | undefined; exits: Record<string, ResolvedExit> }>({
    address,
    exits: NO_EXITS
  })
  const exits = resolved.address === address ? resolved.exits : NO_EXITS

  // The subgraph feed is mainnet-only, while dev/stg bridge on testnets (see account-wallet.client.ts),
  // so off production only the burns this browser made are probeable.
  const isProduction = getCurrentEnv() === Env.PRODUCTION
  const localHashes = useMemo(() => new Set(local.map(transaction => transaction.hash.toLowerCase())), [local])

  const candidates = useMemo(
    () =>
      transactions
        .filter(transaction => isAwaitingExit(transaction) && !exits[transaction.hash.toLowerCase()])
        .filter(transaction => isProduction || localHashes.has(transaction.hash.toLowerCase()))
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, MAX_PROBED_BURNS),
    [transactions, exits, isProduction, localHashes]
  )
  const candidatesKey = candidates.map(transaction => transaction.hash.toLowerCase()).join(',')

  // The probe loop lives once per address and reads the latest candidates from this ref, so a burn
  // resolving (which re-renders and changes the candidates) never cancels the probes still in flight.
  const candidatesRef = useRef(candidates)
  candidatesRef.current = candidates
  const pollRef = useRef<(() => void) | undefined>(undefined)

  useEffect(() => {
    let active = true
    let polling = false
    // Set when burns arrive mid-run (typically the history landing after local rows started a run).
    let rerun = false
    const settled = new Set<string>()
    // Old burns only re-probe after a definite "not checkpointed"; a transport blip retries next tick.
    const pendingOnce = new Set<string>()

    // NOTE: the proof API has no batch endpoint, so burns are probed one by one. Bounded by
    // MAX_PROBED_BURNS, and a burn leaves the set once it resolves (claimable or exited).
    // `skip`: the burns the previous run already checked, so a rerun only covers the newcomers.
    const probe = async (skip?: Set<string>) => {
      if (polling) {
        rerun = true
        return
      }
      if (candidatesRef.current.length === 0) return
      polling = true
      rerun = false
      const checked = new Set<string>()
      try {
        const { getExitState } = await import('../components/account/Wallets/bridgeExit')
        for (const transaction of candidatesRef.current) {
          const hash = transaction.hash.toLowerCase()
          const isOld = Date.now() - transaction.timestamp > REPOLL_MAX_AGE_MS
          if (skip?.has(hash) || settled.has(hash) || (isOld && pendingOnce.has(hash))) continue
          checked.add(hash)
          const state = await getExitState(hash)
          if (!active) return
          if (state === 'pending') pendingOnce.add(hash)
          if (state === 'claimable' || state === 'exited') {
            settled.add(hash)
            setResolved(previous => ({
              address,
              exits: { ...(previous.address === address ? previous.exits : {}), [hash]: state }
            }))
          }
        }
      } finally {
        polling = false
      }
      if (rerun && active) void probe(checked)
    }

    pollRef.current = () => void probe()
    void probe()
    const intervalId = window.setInterval(() => {
      if (!document.hidden) void probe()
    }, POLL_INTERVAL_MS)
    return () => {
      active = false
      pollRef.current = undefined
      window.clearInterval(intervalId)
    }
  }, [address])

  // Burns that appear later (the history loading, a new withdrawal) are probed right away.
  useEffect(() => {
    if (candidatesKey) pollRef.current?.()
  }, [candidatesKey])

  return useMemo(
    () =>
      transactions.map(transaction => {
        const exit = isAwaitingExit(transaction) ? exits[transaction.hash.toLowerCase()] : undefined
        if (!exit) return transaction
        return { ...transaction, status: exit === 'claimable' ? 'checkpoint' : 'confirmed' }
      }),
    [transactions, exits]
  )
}

export { useBridgeWithdrawals }
