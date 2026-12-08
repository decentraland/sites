import { BaseError, ContractFunctionRevertedError } from 'viem'
import { getClients } from '../../../hooks/useManaBalances.impl'
import { captureHandledError } from '../../../modules/captureHandledError'
import { ROOT_CHAIN_MANAGER_ABI, getRootChainManagerAddress } from './bridgeContract'
import { fetchExitPayload } from './bridgeProof'
import type { ExitState } from './bridgeExit.types'

const EXIT_ALREADY_PROCESSED = 'EXIT_ALREADY_PROCESSED'

// One Sentry report per burn: a young burn is re-probed every poll, and a repeat adds nothing.
const reportedBurns = new Set<string>()

const revertReason = (error: unknown): string | undefined => {
  if (!(error instanceof BaseError)) return undefined
  const reverted = error.walk(cause => cause instanceof ContractFunctionRevertedError)
  return reverted instanceof ContractFunctionRevertedError ? reverted.reason ?? '' : undefined
}

/**
 * Where a Polygon→Ethereum withdrawal stands, read from chain truth: the proof API says whether the
 * burn is checkpointed, and simulating `RootChainManager.exit` says whether it was already claimed.
 * The proof API keeps serving a payload after the exit, so it alone can't tell claimable from claimed.
 */
async function getExitState(burnTxHash: string): Promise<ExitState> {
  let payload: `0x${string}` | null
  try {
    payload = await fetchExitPayload(burnTxHash)
  } catch {
    return 'unknown'
  }
  if (!payload) return 'pending'

  try {
    await getClients().ethClient.simulateContract({
      address: getRootChainManagerAddress(),
      abi: ROOT_CHAIN_MANAGER_ABI,
      functionName: 'exit',
      args: [payload]
    })
    return 'claimable'
  } catch (error) {
    const reason = revertReason(error)
    if (reason === undefined) return 'unknown'
    if (reason.includes(EXIT_ALREADY_PROCESSED)) return 'exited'
    if (!reportedBurns.has(burnTxHash)) {
      reportedBurns.add(burnTxHash)
      void captureHandledError(error, {
        tags: { feature: 'account-wallets', area: 'withdraw_probe' },
        extra: { burnTxHash }
      })
    }
    return 'unknown'
  }
}

export { getExitState }
