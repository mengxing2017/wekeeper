import type {Client, Cancellation} from '../../http/client'
export interface AuditEvent {
    id: string;
    actor_id: string | null;
    action: string;
    object_id: string | null;
    request_id: string | null;
    detail: unknown;
    created_at: string;
}
export function createAuditClient({requestCollection}:Pick<Client,'requestCollection'>) {
 return {
    list: (query = '', signal?: Cancellation) => requestCollection<AuditEvent>('/api/v1/audit-events' + query, signal),
};

}
