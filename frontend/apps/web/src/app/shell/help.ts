// Static help URLs contain no business identifiers or credentials.
export const pageHelp: Record<string, string> = {
  'statistics-overview': 'operator/message-statistics',
  'source-credentials': 'operator/source-access',
  'ad-materials': 'operator/source-access',
  'ad-placements': 'operator/source-access',
  'ad-material-detail': 'operator/source-access',
  'keyword-rules': 'operator/source-access',
  'source-automation-tasks': 'operator/source-access',
  'source-receipts': 'operator/source-access',
  'source-route-configurations': 'operator/source-access',

  'mobile-receiving-configurations': 'workspaces',
  'wecom-receiving-configurations': 'workspaces',
  groups: 'operator/groups-and-templates',
  'broadcast-tasks': 'operator/broadcast-tasks',
  audit: 'platform-admin/audit-and-resources#audit',
  administrators: 'platform-admin/administrators',
  'wecom-assets': 'platform-admin/directory-and-assets',
  'wecom-directory': 'platform-admin/directory-and-assets',
  'mobile-dispatch-records': 'operator/mobile-execution-tasks#automatic-dispatch-records',
  'mobile-delivery-exchanges': 'platform-admin/shared-mobile-resources#delivery-exchanges',
  'mobile-device-queue': 'platform-admin/shared-mobile-resources#device-queue',
  'mobile-manual-tasks': 'operator/mobile-execution-tasks',
  'mobile-manual-compose': 'operator/mobile-execution-tasks',
  'mobile-task-detail': 'operator/mobile-execution-tasks',
  'mobile-targets': 'operator/mobile-targets',
  'mobile-target-bindings': 'operator/mobile-targets#candidate-bindings',
  'mobile-business-schemes': 'platform-admin/shared-mobile-resources',
  'execution-devices': 'operator/execution-resources',
  'wecom-senders': 'operator/official-senders',
}
export const helpHref = (active: string) =>
  pageHelp[active] ? `/docs/guide/${pageHelp[active]}` : '/docs/guide/'
