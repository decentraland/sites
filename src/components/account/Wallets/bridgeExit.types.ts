// pending: not checkpointed yet. claimable: the exit would succeed now. exited: already claimed.
// unknown: couldn't tell (transport error or an unexpected revert); callers keep waiting.
type ExitState = 'pending' | 'claimable' | 'exited' | 'unknown'

export type { ExitState }
