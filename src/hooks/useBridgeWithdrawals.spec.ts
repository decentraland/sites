const mockGetExitState = jest.fn()
let mockLocal: WalletTransaction[]
let mockEnv: string

jest.mock('@dcl/ui-env', () => ({ Env: { PRODUCTION: 'prod' } }))
jest.mock('../config/env', () => ({ getCurrentEnv: () => mockEnv }))

jest.mock('../components/account/Wallets/bridgeExit', () => ({
  getExitState: (hash: string) => mockGetExitState(hash)
}))

jest.mock('./useWalletTransactions', () => ({
  useWalletTransactions: () => ({ transactions: mockLocal })
}))

import { act, renderHook, waitFor } from '@testing-library/react'
import { useBridgeWithdrawals } from './useBridgeWithdrawals'
import type { WalletTransaction } from './useWalletTransactions.types'

const HOUR = 60 * 60 * 1000

const burn = (hash: string, ageMs = HOUR): WalletTransaction => ({
  hash,
  type: 'withdraw',
  network: 'polygon',
  amount: 100,
  timestamp: Date.now() - ageMs,
  status: 'bridging'
})

const statusOf = (transactions: WalletTransaction[], hash: string) => transactions.find(transaction => transaction.hash === hash)?.status

describe('useBridgeWithdrawals', () => {
  beforeEach(() => {
    mockEnv = 'prod'
    mockLocal = []
    mockGetExitState.mockResolvedValue('pending')
  })

  afterEach(() => {
    jest.resetAllMocks()
    jest.useRealTimers()
  })

  describe('when a withdrawal from the subgraph feed, unknown to this browser, is claimable', () => {
    it('should offer the claim by marking it checkpoint', async () => {
      mockGetExitState.mockResolvedValue('claimable')
      const feed = [burn('0xelsewhere')]

      const { result } = renderHook(() => useBridgeWithdrawals('0xUSER', feed))

      await waitFor(() => expect(statusOf(result.current, '0xelsewhere')).toBe('checkpoint'))
    })
  })

  describe('when the withdrawal was already claimed', () => {
    it('should settle it as confirmed instead of offering the claim again', async () => {
      mockGetExitState.mockResolvedValue('exited')
      const feed = [burn('0xclaimed')]

      const { result } = renderHook(() => useBridgeWithdrawals('0xUSER', feed))

      await waitFor(() => expect(statusOf(result.current, '0xclaimed')).toBe('confirmed'))
    })
  })

  describe('when the burn is not checkpointed yet', () => {
    it('should keep it bridging and probe it again on the next interval', async () => {
      jest.useFakeTimers()
      const feed = [burn('0xyoung')]

      const { result } = renderHook(() => useBridgeWithdrawals('0xUSER', feed))
      await act(() => jest.advanceTimersByTimeAsync(30_000))

      expect(statusOf(result.current, '0xyoung')).toBe('bridging')
      expect(mockGetExitState.mock.calls.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('when an unresolved burn is older than a day', () => {
    it('should probe it only once per visit', async () => {
      jest.useFakeTimers()
      const feed = [burn('0xold', 48 * HOUR)]

      renderHook(() => useBridgeWithdrawals('0xUSER', feed))
      await act(() => jest.advanceTimersByTimeAsync(90_000))

      expect(mockGetExitState).toHaveBeenCalledTimes(1)
    })
  })

  describe('when several old withdrawals are claimable', () => {
    it('should offer the claim on every one of them', async () => {
      mockGetExitState.mockResolvedValue('claimable')
      const feed = [burn('0xa', 48 * HOUR), burn('0xb', 72 * HOUR)]

      const { result } = renderHook(() => useBridgeWithdrawals('0xUSER', feed))

      await waitFor(() => expect(statusOf(result.current, '0xb')).toBe('checkpoint'))
      expect(statusOf(result.current, '0xa')).toBe('checkpoint')
    })
  })

  describe('when the check for an old burn fails in transport', () => {
    it('should retry it on the next interval', async () => {
      jest.useFakeTimers()
      mockGetExitState.mockResolvedValueOnce('unknown').mockResolvedValue('claimable')
      const feed = [burn('0xold', 48 * HOUR)]

      const { result } = renderHook(() => useBridgeWithdrawals('0xUSER', feed))
      await act(() => jest.advanceTimersByTimeAsync(30_000))

      expect(statusOf(result.current, '0xold')).toBe('checkpoint')
    })
  })

  describe('when the history adds burns while a probe run is in flight', () => {
    it('should probe them as soon as that run ends, not on the next interval', async () => {
      jest.useFakeTimers()
      let finishFirst: (state: string) => void = () => undefined
      mockGetExitState.mockImplementationOnce(() => new Promise(resolve => (finishFirst = resolve))).mockResolvedValue('claimable')

      const { result, rerender } = renderHook(({ feed }) => useBridgeWithdrawals('0xUSER', feed), {
        initialProps: { feed: [burn('0xlocal')] }
      })
      await act(() => jest.advanceTimersByTimeAsync(0))
      rerender({ feed: [burn('0xlocal'), burn('0xelsewhere')] })
      await act(async () => finishFirst('pending'))
      await act(() => jest.advanceTimersByTimeAsync(0))

      expect(statusOf(result.current, '0xelsewhere')).toBe('checkpoint')
    })
  })

  describe('when the tab is hidden', () => {
    it('should not re-probe on the interval', async () => {
      jest.useFakeTimers()
      const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)
      const feed = [burn('0xyoung')]

      renderHook(() => useBridgeWithdrawals('0xUSER', feed))
      await act(() => jest.advanceTimersByTimeAsync(90_000))

      expect(mockGetExitState).toHaveBeenCalledTimes(1)
      hidden.mockRestore()
    })
  })

  describe('when a withdrawal resolves', () => {
    it('should stop probing it', async () => {
      jest.useFakeTimers()
      mockGetExitState.mockResolvedValue('claimable')
      const feed = [burn('0xready')]

      renderHook(() => useBridgeWithdrawals('0xUSER', feed))
      await act(() => jest.advanceTimersByTimeAsync(90_000))

      expect(mockGetExitState).toHaveBeenCalledTimes(1)
    })
  })

  describe('when there are more in-flight withdrawals than the probe cap', () => {
    it('should probe only the 20 newest', async () => {
      const feed = Array.from({ length: 25 }, (_, index) => burn(`0x${index}`, (index + 1) * 60_000))

      renderHook(() => useBridgeWithdrawals('0xUSER', feed))

      await waitFor(() => expect(mockGetExitState).toHaveBeenCalledTimes(20))
      expect(mockGetExitState).not.toHaveBeenCalledWith('0x24')
    })
  })

  describe('when the feed has rows that are not in-flight withdrawals', () => {
    it('should leave them untouched and never probe them', async () => {
      mockGetExitState.mockResolvedValue('claimable')
      const feed: WalletTransaction[] = [
        { ...burn('0xsettled'), status: 'confirmed' },
        { ...burn('0xsend'), type: 'send' },
        { ...burn('0xpending'), status: 'pending', claimHash: '0xexit' }
      ]

      const { result } = renderHook(() => useBridgeWithdrawals('0xUSER', feed))

      expect(result.current).toEqual(feed)
      expect(mockGetExitState).not.toHaveBeenCalled()
    })
  })

  describe('when not on production', () => {
    it('should only probe the burns this browser tracked', async () => {
      mockEnv = 'dev'
      mockGetExitState.mockResolvedValue('claimable')
      mockLocal = [burn('0xLOCAL')]
      const feed = [burn('0xlocal'), burn('0xmainnet')]

      const { result } = renderHook(() => useBridgeWithdrawals('0xUSER', feed))

      await waitFor(() => expect(statusOf(result.current, '0xlocal')).toBe('checkpoint'))
      expect(mockGetExitState).not.toHaveBeenCalledWith('0xmainnet')
    })
  })

  describe('when the address changes', () => {
    it('should not carry the previous wallet results over', async () => {
      mockGetExitState.mockResolvedValue('claimable')
      const feed = [burn('0xshared')]

      const { result, rerender } = renderHook(({ address }) => useBridgeWithdrawals(address, feed), {
        initialProps: { address: '0xUSER' }
      })
      await waitFor(() => expect(statusOf(result.current, '0xshared')).toBe('checkpoint'))

      mockGetExitState.mockResolvedValue('pending')
      rerender({ address: '0xOTHER' })

      expect(statusOf(result.current, '0xshared')).toBe('bridging')
    })
  })
})
