const mockFetchExitPayload = jest.fn()
const mockSimulateContract = jest.fn()
const mockCaptureHandledError = jest.fn()

jest.mock('./bridgeProof', () => ({
  fetchExitPayload: (hash: string) => mockFetchExitPayload(hash)
}))

jest.mock('./bridgeContract', () => ({
  ROOT_CHAIN_MANAGER_ABI: ['rootChainAbi'],
  getRootChainManagerAddress: () => '0xROOTCHAIN'
}))

jest.mock('../../../hooks/useManaBalances.impl', () => ({
  getClients: () => ({ ethClient: { simulateContract: (args: unknown) => mockSimulateContract(args) } })
}))

jest.mock('../../../modules/captureHandledError', () => ({
  captureHandledError: (...args: unknown[]) => mockCaptureHandledError(...args)
}))

import { BaseError, ContractFunctionRevertedError } from 'viem'
import { getExitState } from './bridgeExit'

const BURN = `0x${'b'.repeat(64)}`
const ODD_BURN = `0x${'d'.repeat(64)}`

const revertWith = (reason: string) => {
  const reverted = new ContractFunctionRevertedError({ abi: [], functionName: 'exit' })
  reverted.reason = reason
  return new BaseError('Execution reverted', { cause: reverted })
}

describe('getExitState', () => {
  beforeEach(() => {
    mockFetchExitPayload.mockResolvedValue('0xpayload')
    mockSimulateContract.mockResolvedValue({})
  })

  afterEach(() => {
    jest.resetAllMocks()
  })

  describe('when the burn is not checkpointed yet', () => {
    it('should be pending without touching Ethereum', async () => {
      mockFetchExitPayload.mockResolvedValue(null)

      await expect(getExitState(BURN)).resolves.toBe('pending')
      expect(mockSimulateContract).not.toHaveBeenCalled()
    })
  })

  describe('when the exit would succeed', () => {
    it('should be claimable', async () => {
      await expect(getExitState(BURN)).resolves.toBe('claimable')
      expect(mockSimulateContract).toHaveBeenCalledWith(
        expect.objectContaining({ address: '0xROOTCHAIN', functionName: 'exit', args: ['0xpayload'] })
      )
    })
  })

  describe('when the exit was already processed', () => {
    it('should be exited', async () => {
      mockSimulateContract.mockRejectedValue(revertWith('RootChainManager: EXIT_ALREADY_PROCESSED'))

      await expect(getExitState(BURN)).resolves.toBe('exited')
      expect(mockCaptureHandledError).not.toHaveBeenCalled()
    })
  })

  describe('when the exit reverts for another reason', () => {
    it('should be unknown and report it to Sentry once per burn', async () => {
      mockSimulateContract.mockRejectedValue(revertWith('RootChainManager: INVALID_PROOF'))

      await expect(getExitState(ODD_BURN)).resolves.toBe('unknown')
      await expect(getExitState(ODD_BURN)).resolves.toBe('unknown')
      expect(mockCaptureHandledError).toHaveBeenCalledTimes(1)
      expect(mockCaptureHandledError).toHaveBeenCalledWith(expect.any(BaseError), {
        tags: { feature: 'account-wallets', area: 'withdraw_probe' },
        extra: { burnTxHash: ODD_BURN }
      })
    })
  })

  describe('when the RPC only reports the revert reason as text', () => {
    it('should still be exited', async () => {
      mockSimulateContract.mockRejectedValue(new Error('execution reverted: RootChainManager: EXIT_ALREADY_PROCESSED'))

      await expect(getExitState(BURN)).resolves.toBe('exited')
    })
  })

  describe('when the hash is not a transaction hash', () => {
    it('should be unknown without calling the proof API', async () => {
      await expect(getExitState('0xnot-a-hash?x=1')).resolves.toBe('unknown')
      expect(mockFetchExitPayload).not.toHaveBeenCalled()
    })
  })

  describe('when a request fails in transport', () => {
    it('should be unknown when the proof API is unreachable', async () => {
      mockFetchExitPayload.mockRejectedValue(new Error('network'))

      await expect(getExitState(BURN)).resolves.toBe('unknown')
    })

    it('should be unknown, without reporting, when the Ethereum RPC is unreachable', async () => {
      mockSimulateContract.mockRejectedValue(new Error('fetch failed'))

      await expect(getExitState(BURN)).resolves.toBe('unknown')
      expect(mockCaptureHandledError).not.toHaveBeenCalled()
    })
  })
})
