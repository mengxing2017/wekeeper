import {browserClient} from '../../../identity/api'
import {createAuditClient} from '@wekeeper/api-contract/audit'

export const auditEvents=createAuditClient(browserClient)

export {type AuditEvent} from '@wekeeper/api-contract/audit'
