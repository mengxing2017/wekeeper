import type { ReactNode } from 'react'

/** Layout only: each drawer owns its actions and close behavior. */
export function DrawerFooter({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>{children}</div>
}
