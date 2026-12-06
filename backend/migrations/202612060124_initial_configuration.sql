INSERT INTO application_metadata(singleton,schema_generation) VALUES(true,1);
INSERT INTO wecom_asset_sync_state(dataset) VALUES('groups');
INSERT INTO device_control_policy(singleton) VALUES(true);
INSERT INTO distribution_sources(namespace) VALUES('builtin.direct'),('builtin.source-route');
INSERT INTO distribution_source_turns(source_namespace) VALUES('builtin.direct');
SELECT keyword_scope_init('global','global','global',NULL,'全局规则');
