#[path = "support/business_dispatch.rs"]
mod support;
use support::Fixture;
use uuid::Uuid;
use wekeeper_api::{
    business::Page,
    distribution::{
        domain::receiving::{Channel, ConfigurationInput, MobileReceivingRule},
        north::local::receiving::Service,
        south::adapter::postgres::receiving::Repository,
    },
};
#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn unit_has_one_mobile_configuration_without_workspace_dependency() {
    let f = Fixture::new().await;
    let a = f.configure(vec![f.target]).await;
    let service = Service(Repository(f.pool.clone()));
    let c = service
        .get(&f.actor, Channel::Mobile, f.unit, a)
        .await
        .unwrap();
    assert_eq!(c.business_unit_id, f.unit);
    let value = serde_json::to_value(c).unwrap();
    assert!(value.get("workspace_id").is_none());
    assert_eq!(value["revision"], 1);
    service
        .save(
            &f.actor,
            Channel::Mobile,
            f.unit,
            a,
            ConfigurationInput {
                client_rules: vec![],
                expected_revision: Some(1),
                client_kind: Some(
                    wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                ),
                target_selection_mode:
                    wekeeper_api::distribution::domain::receiving::SelectionMode::All,
                device_dispatch_mode: Some(
                    wekeeper_api::distribution::domain::receiving::SelectionMode::RoundRobin,
                ),
                name: "最新配置".into(),
                enabled: true,
                target_ids: vec![],
                device_ids: vec![f.device],
                sender_ids: vec![],
            },
        )
        .await
        .unwrap();
    assert_eq!(
        service
            .list(&f.actor, Channel::Mobile, f.unit, Page::default())
            .await
            .unwrap()
            .len(),
        1
    );
    let mut outsider = f.actor.clone();
    outsider.id = Uuid::new_v4();
    outsider.platform_admin = false;
    assert!(
        service
            .get(&outsider, Channel::Mobile, f.unit, a)
            .await
            .is_err()
    );
    let _ = (&f.route, f.platform, f.scope);
    f.message().await;
    f.run().await;
    f.ad("广告", "global").await;
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn unit_creates_target_and_explicitly_binds_phone_without_workspace_setup() {
    use wekeeper_api::distribution::domain::receiving::TargetInput;
    let f = Fixture::new().await;
    let service = Service(Repository(f.pool.clone()));
    let id = Uuid::new_v4();
    let target = service
        .target(
            &f.actor,
            Channel::Mobile,
            f.unit,
            id,
            TargetInput {
                client_kind: Some(
                    wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                ),
                name: "只填写一个群名".into(),
                directory_group_id: None,
                duplicate_confirmation: None,
            },
        )
        .await
        .unwrap();
    let wekeeper_api::distribution::domain::receiving::TargetResult::Created(target) = target
    else {
        panic!("expected created target")
    };
    assert_eq!(target.id, id);
    let replay = service
        .target(
            &f.actor,
            Channel::Mobile,
            f.unit,
            id,
            TargetInput {
                client_kind: Some(
                    wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                ),
                name: "只填写一个群名".into(),
                directory_group_id: None,
                duplicate_confirmation: None,
            },
        )
        .await
        .unwrap();
    let wekeeper_api::distribution::domain::receiving::TargetResult::Created(replay) = replay
    else {
        panic!("expected replayed target")
    };
    assert_eq!(replay.id, id);
    f.configure(vec![target.id]).await;
    let (message, _) = f.message().await;
    f.run().await;
    let n: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM orchestration_delegates WHERE message_id=$1 AND state='delegated'",
    )
    .bind(message)
    .fetch_one(&f.pool)
    .await
    .unwrap();
    assert_eq!(n, 1);
    f.close().await;
}

use serde_json::Value;
use wekeeper_api::distribution::domain::receiving::SelectionMode;
use wekeeper_api::distribution::{
    domain::{
        receiving::{TargetInput, TargetResult},
        shared_mobile::{
            MobileClient, business_scheme::TaskPreviewInput, shared_send_v2::Confirmation,
        },
    },
    north::local::shared_mobile_resources::Service as ResourceService,
    south::{
        adapter::postgres::{
            shared_mobile_resources::Repository as ResourceRepository,
            shared_send_v2::Repository as TaskRepository,
        },
        port::shared_send_v2::{Store as TaskStore, TaskCommand},
    },
};

fn target_input(name: &str, kind: MobileClient) -> TargetInput {
    TargetInput {
        name: name.into(),
        client_kind: Some(kind),
        directory_group_id: None,
        duplicate_confirmation: None,
    }
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn s1_receiving_save_never_binds_and_explicit_binding_enables_offline_manual_confirmation() {
    let fixture = Fixture::new().await;
    let service = Service(Repository(fixture.pool.clone()));
    let target = Uuid::new_v4();
    service
        .target(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            target,
            target_input("手动个人微信群", MobileClient::Wechat),
        )
        .await
        .unwrap();
    let config = Uuid::new_v4();
    for enabled in [false, true, false] {
        let input: ConfigurationInput = serde_json::from_value(serde_json::json!({
            "name":"自动发送配置", "client_kind":"wechat", "enabled":enabled,
            "target_ids":[target], "device_ids":[fixture.device], "sender_ids":[],
            "target_selection_mode":"all", "device_dispatch_mode":"all"
        }))
        .unwrap();
        service
            .save(&fixture.actor, Channel::Mobile, fixture.unit, config, input)
            .await
            .unwrap();
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM mobile_device_target_bindings WHERE target_id=$1",
        )
        .bind(target)
        .fetch_one(&fixture.pool)
        .await
        .unwrap();
        assert_eq!(count, 0);
    }
    let request = || TaskPreviewInput {
        client_kind: MobileClient::Wechat,
        business_unit_id: None,
        draft_id: None,
        expected_revision: None,
        target_ids: vec![target],
        message: "不开启自动发送也可手动确认".into(),
        between_targets_seconds: 30,
        selections: vec![],
    };
    let tasks = TaskRepository(fixture.pool.clone());
    let before = tasks
        .preview_task(&fixture.actor, "unbound-preview", request())
        .await
        .unwrap();
    assert_eq!(
        before["preview"]["plan"]["items"][0]["candidates"],
        serde_json::json!([])
    );
    fixture.bind(&[target], &[fixture.device]).await;
    assert!(
        tasks
            .task_write(
                &fixture.actor,
                "old-unbound-confirm",
                TaskCommand::Confirm(Confirmation {
                    preview_id: serde_json::from_value(before["preview"]["id"].clone()).unwrap(),
                    preview_digest: before["preview"]["digest"].as_str().unwrap().into(),
                    confirmed: true,
                })
            )
            .await
            .is_err()
    );
    let preview = tasks
        .preview_task(&fixture.actor, "bound-preview", request())
        .await
        .unwrap();
    let item = &preview["preview"]["plan"]["items"][0];
    assert_eq!(
        item["candidates"][0]["device_id"],
        serde_json::json!(fixture.device)
    );
    assert!(item["blocker"].is_null());
    let task = tasks
        .task_write(
            &fixture.actor,
            "manual-confirm",
            TaskCommand::Confirm(Confirmation {
                preview_id: serde_json::from_value(preview["preview"]["id"].clone()).unwrap(),
                preview_digest: preview["preview"]["digest"].as_str().unwrap().into(),
                confirmed: true,
            }),
        )
        .await
        .unwrap();
    assert!(task["id"].is_string());
    let saved = service
        .get(&fixture.actor, Channel::Mobile, fixture.unit, config)
        .await
        .unwrap();
    assert!(!saved.enabled);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn c1_target_entries_share_validation_duplicate_confirmation_and_uuid_replay() {
    let fixture = Fixture::new().await;
    let receiving = Service(Repository(fixture.pool.clone()));
    let resources = ResourceService(ResourceRepository(fixture.pool.clone()));
    for name in ["", " 群名", "群名 ", "群\n名"] {
        assert!(
            receiving
                .target(
                    &fixture.actor,
                    Channel::Mobile,
                    fixture.unit,
                    Uuid::new_v4(),
                    target_input(name, MobileClient::Wechat)
                )
                .await
                .is_err()
        );
        assert!(
            resources
                .write(
                    &fixture.actor,
                    "target",
                    None,
                    &Uuid::new_v4().to_string(),
                    serde_json::json!({"client_kind":"wechat","search_text":name})
                )
                .await
                .is_err()
        );
    }
    let first_id = Uuid::new_v4();
    let first = receiving
        .target(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            first_id,
            target_input("同名群", MobileClient::Wechat),
        )
        .await
        .unwrap();
    assert!(matches!(first, TargetResult::Created(_)));
    let second_id = Uuid::new_v4();
    let TargetResult::Duplicate(duplicate) = receiving
        .target(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            second_id,
            target_input("同名群", MobileClient::Wechat),
        )
        .await
        .unwrap()
    else {
        panic!("confirmation required")
    };
    let mut confirmed = target_input("同名群", MobileClient::Wechat);
    confirmed.duplicate_confirmation = Some(duplicate.duplicate_confirmation.clone());
    assert!(matches!(
        receiving
            .target(
                &fixture.actor,
                Channel::Mobile,
                fixture.unit,
                Uuid::new_v4(),
                confirmed.clone()
            )
            .await
            .unwrap(),
        TargetResult::Duplicate(_)
    ));
    sqlx::query("UPDATE mobile_targets SET metadata_revision=metadata_revision+1 WHERE id=$1")
        .bind(first_id)
        .execute(&fixture.pool)
        .await
        .unwrap();
    let TargetResult::Duplicate(refreshed) = receiving
        .target(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            second_id,
            confirmed.clone(),
        )
        .await
        .unwrap()
    else {
        panic!("stale confirmation accepted")
    };
    assert_ne!(
        refreshed.duplicate_confirmation,
        duplicate.duplicate_confirmation
    );
    confirmed.duplicate_confirmation = Some(refreshed.duplicate_confirmation);
    for _ in 0..2 {
        let TargetResult::Created(created) = receiving
            .target(
                &fixture.actor,
                Channel::Mobile,
                fixture.unit,
                second_id,
                confirmed.clone(),
            )
            .await
            .unwrap()
        else {
            panic!("creation or replay failed")
        };
        assert_eq!(created.id, second_id);
    }
    assert!(
        receiving
            .target(
                &fixture.actor,
                Channel::Mobile,
                fixture.unit,
                second_id,
                target_input("修改输入", MobileClient::Wechat)
            )
            .await
            .is_err()
    );
    let shared_input =
        serde_json::json!({"client_kind":"wechat","search_text":"同名群","remark":"独立新增"});
    let duplicate = resources
        .write(
            &fixture.actor,
            "target",
            None,
            "shared-duplicate",
            shared_input.clone(),
        )
        .await
        .unwrap();
    assert_eq!(duplicate["confirmation_required"], true);
    let mut confirmed_input = shared_input;
    confirmed_input["duplicate_confirmation"] = duplicate["duplicate_confirmation"].clone();
    let mut changed = confirmed_input.clone();
    changed["remark"] = serde_json::json!("更改备注");
    assert_eq!(
        resources
            .write(&fixture.actor, "target", None, "shared-changed", changed)
            .await
            .unwrap()["confirmation_required"],
        true
    );
    let created = resources
        .write(
            &fixture.actor,
            "target",
            None,
            "shared-confirmed",
            confirmed_input.clone(),
        )
        .await
        .unwrap();
    assert!(created["confirmation_required"].is_null());
    let replay = resources
        .write(
            &fixture.actor,
            "target",
            None,
            "shared-confirmed",
            confirmed_input,
        )
        .await
        .unwrap();
    assert_eq!(created, replay);
    assert!(matches!(
        receiving
            .target(
                &fixture.actor,
                Channel::Mobile,
                fixture.unit,
                Uuid::new_v4(),
                target_input("同名群", MobileClient::Wecom)
            )
            .await
            .unwrap(),
        TargetResult::Created(_)
    ));
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM mobile_targets WHERE client_kind='wechat' AND search_text='同名群'",
    )
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    assert_eq!(count, 3);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn c1_concurrent_target_entries_cannot_bypass_duplicate_confirmation() {
    let fixture = Fixture::new().await;
    let receiving = Service(Repository(fixture.pool.clone()));
    let resources = ResourceService(ResourceRepository(fixture.pool.clone()));
    let (receiving_result, shared_result) = tokio::join!(
        receiving.target(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            Uuid::new_v4(),
            target_input("并发同名群", MobileClient::Wechat)
        ),
        resources.write(
            &fixture.actor,
            "target",
            None,
            "concurrent-shared",
            serde_json::json!({"client_kind":"wechat","search_text":"并发同名群"})
        )
    );
    let receiving_duplicate = matches!(receiving_result.unwrap(), TargetResult::Duplicate(_));
    assert_ne!(
        receiving_duplicate,
        shared_result.unwrap()["confirmation_required"] == true
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_targets WHERE client_kind='wechat' AND search_text='并发同名群'").fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(count, 1);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn c2_resources_expose_disabled_and_archived_facts_and_wecom_empty_bindings() {
    let fixture = Fixture::new().await;
    sqlx::query("UPDATE mobile_device_target_bindings SET enabled=false WHERE target_id=$1")
        .bind(fixture.target)
        .execute(&fixture.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE execution_devices SET enabled=false WHERE id=$1")
        .bind(fixture.device)
        .execute(&fixture.pool)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE mobile_targets SET enabled=false,archived_at=clock_timestamp() WHERE id=$1",
    )
    .bind(fixture.target)
    .execute(&fixture.pool)
    .await
    .unwrap();
    let service = Service(Repository(fixture.pool.clone()));
    let resources = service
        .resources(&fixture.actor, Channel::Mobile, fixture.unit, None)
        .await
        .unwrap();
    assert_eq!(resources["targets"][0]["enabled"], false);
    assert!(resources["targets"][0]["archived_at"].is_string());
    assert_eq!(resources["devices"][0]["enabled"], false);
    assert_eq!(resources["bindings"][0]["enabled"], false);
    assert_eq!(
        resources["bindings"][0]["target_id"],
        serde_json::json!(fixture.target)
    );
    sqlx::query("INSERT INTO wecom_groups(id,corp_id,chat_id,name) VALUES($1,'test-corp','resource-chat','企业微信群')").bind(Uuid::new_v4()).execute(&fixture.pool).await.unwrap();
    let resources = service
        .resources(&fixture.actor, Channel::Wecom, fixture.unit, None)
        .await
        .unwrap();
    assert_eq!(resources["bindings"], serde_json::json!([]));
    assert_eq!(resources["targets"][0]["enabled"], true);
    assert_eq!(resources["targets"][0]["archived_at"], Value::Null);
    fixture.close().await;
}
async fn devices_and_targets(f: &Fixture, n: usize) -> (Vec<Uuid>, Vec<Uuid>) {
    let mut devices = vec![f.device];
    let mut targets = vec![f.target];
    for i in 1..n {
        let device = Uuid::new_v4();
        let target = Uuid::new_v4();
        sqlx::query("INSERT INTO execution_devices(id,name,enabled,credential_generation) VALUES($1,$2,true,1)").bind(device).bind(format!("Phone {i}")).execute(&f.pool).await.unwrap();
        sqlx::query(
            "INSERT INTO mobile_targets(client_kind,id,search_text,created_by,updated_by) VALUES('wecom',$1,$2,$3,$3)",
        )
        .bind(target)
        .bind(format!("群 {i}"))
        .bind(f.actor.id)
        .execute(&f.pool)
        .await
        .unwrap();
        devices.push(device);
        targets.push(target);
    }
    (devices, targets)
}
async fn policy(
    f: &Fixture,
    id: Uuid,
    devices: Vec<Uuid>,
    targets: Vec<Uuid>,
    group_mode: SelectionMode,
    phone_mode: SelectionMode,
) {
    f.bind(&targets, &devices).await;
    Service(Repository(f.pool.clone()))
        .save(
            &f.actor,
            Channel::Mobile,
            f.unit,
            id,
            ConfigurationInput {
                client_rules: vec![],
                expected_revision: None,
                client_kind: Some(
                    wekeeper_api::distribution::domain::shared_mobile::MobileClient::Wecom,
                ),
                name: "策略".into(),
                enabled: true,
                target_ids: targets,
                device_ids: devices,
                sender_ids: vec![],
                target_selection_mode: group_mode,
                device_dispatch_mode: Some(phone_mode),
            },
        )
        .await
        .unwrap();
}
#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn persistent_round_robin_moves_both_dimensions_once_per_new_message() {
    let f = Fixture::new().await;
    let (devices, targets) = devices_and_targets(&f, 3).await;
    let config = Uuid::new_v4();
    policy(
        &f,
        config,
        devices.clone(),
        targets.clone(),
        SelectionMode::RoundRobin,
        SelectionMode::RoundRobin,
    )
    .await;
    for i in 0..4 {
        let (message, _) = f.message().await;
        f.run().await;
        f.run().await;
        let plan: Value =
            sqlx::query_scalar("SELECT plan FROM mobile_dispatch_intakes WHERE message_id=$1")
                .bind(message)
                .fetch_one(&f.pool)
                .await
                .unwrap();
        assert_eq!(plan["targets"][0]["id"], targets[i % 3].to_string());
        assert_eq!(
            plan["targets"][0]["identity"]["candidates"][0]["device_id"],
            devices[i % 3].to_string()
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM receiving_dispatch_decisions WHERE message_id=$1"
            )
            .bind(message)
            .fetch_one(&f.pool)
            .await
            .unwrap(),
            1
        );
    }
    let current = Service(Repository(f.pool.clone()))
        .get(&f.actor, Channel::Mobile, f.unit, config)
        .await
        .unwrap();
    assert_eq!(current.next_target_id, Some(targets[1]));
    assert_eq!(current.next_device_id, Some(devices[1]));
    policy(
        &f,
        config,
        vec![devices[0], devices[2]],
        vec![targets[0], targets[2]],
        SelectionMode::RoundRobin,
        SelectionMode::RoundRobin,
    )
    .await;
    let current = Service(Repository(f.pool.clone()))
        .get(&f.actor, Channel::Mobile, f.unit, config)
        .await
        .unwrap();
    assert_eq!(current.next_target_id, Some(targets[2]));
    assert_eq!(current.next_device_id, Some(devices[2]));
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn source_messages_share_one_group_cursor_across_clients_and_replay_frozen_plans() {
    let fixture = Fixture::new().await;
    let (devices, targets) = devices_and_targets(&fixture, 2).await;
    sqlx::query("UPDATE mobile_targets SET client_kind='wechat' WHERE id=$1")
        .bind(targets[1])
        .execute(&fixture.pool)
        .await
        .unwrap();
    fixture.bind(&[targets[0]], &[devices[0]]).await;
    fixture.bind(&[targets[1]], &[devices[1]]).await;
    let service = Service(Repository(fixture.pool.clone()));
    let configuration = Uuid::new_v4();
    let mut input = ConfigurationInput {
        client_kind: None,
        name: "双客户端".into(),
        enabled: true,
        target_ids: targets.clone(),
        device_ids: vec![],
        sender_ids: vec![],
        device_dispatch_mode: None,
        target_selection_mode: SelectionMode::RoundRobin,
        expected_revision: None,
        client_rules: [MobileClient::Wecom, MobileClient::Wechat]
            .into_iter()
            .enumerate()
            .map(|(index, client_kind)| MobileReceivingRule {
                client_kind,
                target_ids: vec![targets[index]],
                device_ids: vec![devices[index]],
                device_dispatch_mode: SelectionMode::RoundRobin,
            })
            .collect(),
    };
    let saved = service
        .save(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            configuration,
            input.clone(),
        )
        .await
        .unwrap();
    let serialized = serde_json::to_value(saved).unwrap();
    assert_eq!(serialized["client_rules"][1]["client_kind"], "wechat");
    assert_eq!(serialized["target_ids"], serde_json::json!(targets));
    for (index, target) in targets.iter().enumerate() {
        let (message, _) = fixture.message().await;
        fixture.run().await;
        fixture.run().await;
        let rows: Vec<(Uuid, Value)> = sqlx::query_as(
            "SELECT target_id,plan FROM receiving_dispatch_targets WHERE message_id=$1",
        )
        .bind(message)
        .fetch_all(&fixture.pool)
        .await
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, *target);
        assert_eq!(rows[0].1["device_ids"], serde_json::json!([devices[index]]));
    }
    let current = service
        .get(&fixture.actor, Channel::Mobile, fixture.unit, configuration)
        .await
        .unwrap();
    assert_eq!(current.next_target_id, Some(targets[0]));
    input.expected_revision = Some(current.revision);
    input.target_selection_mode = SelectionMode::All;
    service
        .save(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            configuration,
            input,
        )
        .await
        .unwrap();
    let (message, _) = fixture.message().await;
    fixture.run().await;
    let rows: Vec<(Uuid, Value)> =
        sqlx::query_as("SELECT target_id,plan FROM receiving_dispatch_targets WHERE message_id=$1")
            .bind(message)
            .fetch_all(&fixture.pool)
            .await
            .unwrap();
    assert_eq!(rows.len(), 2);
    for (index, target) in targets.iter().enumerate() {
        let (_, plan) = rows.iter().find(|(id, _)| id == target).unwrap();
        assert_eq!(plan["device_ids"], serde_json::json!([devices[index]]));
    }
    fixture.close().await;
}
#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn mobile_receiving_does_not_delay_later_targets_on_the_same_phone() {
    let fixture = Fixture::new().await;
    let mut rules = Vec::new();
    for client_kind in [MobileClient::Wecom, MobileClient::Wechat] {
        let mut target_ids = Vec::new();
        for index in 0..6 {
            let target = Uuid::new_v4();
            sqlx::query("INSERT INTO mobile_targets(id,client_kind,search_text,created_by,updated_by) VALUES($1,$2,$3,$4,$4)")
                .bind(target).bind(client_kind.as_str()).bind(format!("同名接收群 {index}")).bind(fixture.actor.id).execute(&fixture.pool).await.unwrap();
            target_ids.push(target);
        }
        fixture.bind(&target_ids, &[fixture.device]).await;
        rules.push(MobileReceivingRule {
            client_kind,
            target_ids,
            device_ids: vec![fixture.device],
            device_dispatch_mode: SelectionMode::RoundRobin,
        });
    }
    Service(Repository(fixture.pool.clone()))
        .save(
            &fixture.actor,
            Channel::Mobile,
            fixture.unit,
            Uuid::new_v4(),
            ConfigurationInput {
                client_kind: None,
                name: "双客户端全量接收".into(),
                enabled: true,
                target_ids: rules
                    .iter()
                    .flat_map(|rule| rule.target_ids.iter().copied())
                    .collect(),
                device_ids: vec![],
                sender_ids: vec![],
                device_dispatch_mode: None,
                target_selection_mode: SelectionMode::All,
                expected_revision: None,
                client_rules: rules,
            },
        )
        .await
        .unwrap();
    let (message, _) = fixture.message().await;
    fixture.run().await;
    let (targets, ready): (i64, bool) = sqlx::query_as("SELECT count(*),bool_and(not_before<=clock_timestamp()) FROM receiving_dispatch_targets WHERE message_id=$1")
        .bind(message).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(targets, 12);
    assert!(ready);
    let (tasks, ready): (i64, bool) = sqlx::query_as("SELECT count(*),bool_and(task.initial_eligible_at=task.created_at AND task.next_eligible_at<=clock_timestamp()) FROM mobile_dispatch_intakes intake JOIN mobile_v9_tasks task ON task.id=intake.task_id WHERE intake.message_id=$1")
        .bind(message).fetch_one(&fixture.pool).await.unwrap();
    assert_eq!(tasks, 12);
    assert!(ready);

    sqlx::raw_sql(
        "CREATE FUNCTION fixture_source_not_before() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.not_before := clock_timestamp()+interval '2 minutes'; RETURN NEW; END $$;
        CREATE TRIGGER fixture_source_not_before BEFORE INSERT ON receiving_dispatch_targets
        FOR EACH ROW EXECUTE FUNCTION fixture_source_not_before();",
    )
    .execute(&fixture.pool)
    .await
    .unwrap();
    let (scheduled_message, _) = fixture.message().await;
    fixture.run().await;
    let (item, frozen_time): (Uuid, Value) = sqlx::query_as(
        "SELECT intake.item_id,to_jsonb(target.not_before)
        FROM mobile_dispatch_intakes intake
        JOIN receiving_dispatch_deliveries delivery ON delivery.id=intake.delivery_id
        JOIN receiving_dispatch_targets target ON target.id=delivery.dispatch_target_id
        JOIN mobile_v9_tasks task ON task.id=intake.task_id
        WHERE intake.message_id=$1 AND task.initial_eligible_at=target.not_before
          AND task.next_eligible_at=target.not_before AND target.not_before>clock_timestamp()
        LIMIT 1",
    )
    .bind(scheduled_message)
    .fetch_one(&fixture.pool)
    .await
    .unwrap();
    let queue = wekeeper_api::distribution::south::adapter::postgres::shared_send_v2::Repository(
        fixture.pool.clone(),
    )
    .device_queue(
        &fixture.actor,
        wekeeper_api::distribution::domain::shared_mobile::dispatch_records::DeviceQueueQuery {
            item_id: Some(item),
            all_waiting: Some(true),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(queue["waiting"][0]["interval_source"], "source_not_before");
    assert_eq!(queue["waiting"][0]["eligible_after"], frozen_time);
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn all_phones_have_independent_tasks_but_upstream_counts_one_group() {
    let f = Fixture::new().await;
    let (devices, _) = devices_and_targets(&f, 3).await;
    policy(
        &f,
        Uuid::new_v4(),
        devices.clone(),
        vec![f.target],
        SelectionMode::All,
        SelectionMode::All,
    )
    .await;
    let (message, receipt) = f.message().await;
    f.run().await;
    let tasks: Vec<Uuid> = sqlx::query_scalar(
        "SELECT task_id FROM mobile_dispatch_intakes WHERE message_id=$1 ORDER BY task_id",
    )
    .bind(message)
    .fetch_all(&f.pool)
    .await
    .unwrap();
    assert_eq!(tasks.len(), 3);
    assert_eq!(
        tasks.iter().collect::<std::collections::HashSet<_>>().len(),
        3
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM orchestration_delivery_progress WHERE message_id=$1"
        )
        .bind(message)
        .fetch_one(&f.pool)
        .await
        .unwrap(),
        1
    );
    sqlx::query("UPDATE mobile_v9_attempts SET state='observed_sent' WHERE item_id IN (SELECT id FROM mobile_v9_task_items WHERE task_id=$1)").bind(tasks[0]).execute(&f.pool).await.unwrap();
    sqlx::query("UPDATE mobile_v9_dispatch_state SET state='dispatch_failed' WHERE item_id IN (SELECT id FROM mobile_v9_task_items WHERE task_id=ANY($1))").bind(&tasks[1..]).execute(&f.pool).await.unwrap();
    sqlx::query("UPDATE mobile_v9_attempts SET state='unknown' WHERE item_id IN (SELECT id FROM mobile_v9_task_items WHERE task_id=$1)").bind(tasks[2]).execute(&f.pool).await.unwrap();
    // An uncertain attempt without an execution grant remains visible as historical risk.
    sqlx::query("UPDATE mobile_v9_dispatch_state SET state='needs_review' WHERE item_id IN (SELECT id FROM mobile_v9_task_items WHERE task_id=$1)").bind(tasks[2]).execute(&f.pool).await.unwrap();
    let view = Service(Repository(f.pool.clone()))
        .phone_progress(&f.actor, receipt, Page::default())
        .await
        .unwrap();
    assert_eq!(view["summary"]["expected_count"], 3);
    assert_eq!(view["summary"]["sent"], 1);
    assert_eq!(view["summary"]["failed"], 1);
    assert_eq!(view["summary"]["unknown"], 1);
    assert_eq!(
        sqlx::query_scalar::<_, String>(
            "SELECT outcome FROM orchestration_delivery_progress WHERE message_id=$1"
        )
        .bind(message)
        .fetch_one(&f.pool)
        .await
        .unwrap(),
        "unknown"
    );
    f.run().await;
    let total: i64 =
        sqlx::query_scalar("SELECT summary_total FROM source_receipts WHERE receipt_id=$1")
            .bind(receipt)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(total, 1);
    f.close().await;
}
#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn concurrent_messages_and_replays_reserve_distinct_positions() {
    let f = Fixture::new().await;
    let (devices, targets) = devices_and_targets(&f, 2).await;
    policy(
        &f,
        Uuid::new_v4(),
        devices,
        targets.clone(),
        SelectionMode::RoundRobin,
        SelectionMode::RoundRobin,
    )
    .await;
    let (one, _) = f.message().await;
    let (two, _) = f.message().await;
    let a =
        wekeeper_api::message_orchestration::south::adapter::postgres::Repository(f.pool.clone());
    let b = a.clone();
    let (x, y) = tokio::join!(a.run_once(), b.run_once());
    x.unwrap();
    y.unwrap();
    let assigned: Vec<Uuid> = sqlx::query_scalar(
        "SELECT target_id FROM receiving_dispatch_targets WHERE message_id=ANY($1)",
    )
    .bind(vec![one, two])
    .fetch_all(&f.pool)
    .await
    .unwrap();
    assert_eq!(assigned.len(), 2);
    assert_ne!(assigned[0], assigned[1]);
    f.close().await;
}
#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn all_phone_failure_isolated_and_stopping_prevents_remaining_materialization_from_sending() {
    let f = Fixture::new().await;
    let (devices, targets) = devices_and_targets(&f, 11).await;
    policy(
        &f,
        Uuid::new_v4(),
        devices.clone(),
        targets,
        SelectionMode::All,
        SelectionMode::All,
    )
    .await;
    // Disabled phone remains an expected responsibility, but must never receive a task.
    sqlx::query("UPDATE execution_devices SET enabled=false WHERE id=$1")
        .bind(devices[0])
        .execute(&f.pool)
        .await
        .unwrap();
    let (message, receipt) = f.message().await;
    f.run().await;
    let before: i64 = sqlx::query_scalar("SELECT count(*) FROM mobile_v9_tasks")
        .fetch_one(&f.pool)
        .await
        .unwrap();
    assert!(before > 0 && before < 121);
    Service(Repository(f.pool.clone()))
        .stop_phone(&f.actor, receipt, None)
        .await
        .unwrap();
    f.run().await;
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM mobile_v9_tasks")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        before
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM receiving_dispatch_targets WHERE message_id=$1 AND NOT stopped"
        )
        .bind(message)
        .fetch_one(&f.pool)
        .await
        .unwrap(),
        0
    );
    let view = Service(Repository(f.pool.clone()))
        .phone_progress(&f.actor, receipt, Page::default())
        .await
        .unwrap();
    assert_eq!(view["summary"]["expected_count"], 121);
    assert!(view["summary"]["failed"].as_i64().unwrap() > 0);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn allocation_rollback_does_not_consume_rotation_and_failed_message_can_resume() {
    let f = Fixture::new().await;
    let (devices, targets) = devices_and_targets(&f, 2).await;
    let config = Uuid::new_v4();
    policy(
        &f,
        config,
        devices.clone(),
        targets.clone(),
        SelectionMode::RoundRobin,
        SelectionMode::RoundRobin,
    )
    .await;
    sqlx::raw_sql("CREATE FUNCTION fail_decision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated transaction failure'; END $$; CREATE TRIGGER fail_decision BEFORE INSERT ON receiving_dispatch_decisions FOR EACH ROW EXECUTE FUNCTION fail_decision();").execute(&f.pool).await.unwrap();
    let (message, _) = f.message().await;
    f.run().await;
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM receiving_dispatch_decisions")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        0
    );
    let c = Service(Repository(f.pool.clone()))
        .get(&f.actor, Channel::Mobile, f.unit, config)
        .await
        .unwrap();
    assert_eq!(c.next_device_id, Some(devices[0]));
    sqlx::query("DROP TRIGGER fail_decision ON receiving_dispatch_decisions")
        .execute(&f.pool)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE orchestration_dispatches SET next_attempt_at=clock_timestamp() WHERE message_id=$1",
    )
    .bind(message)
    .execute(&f.pool)
    .await
    .unwrap();
    f.run().await;
    let target: Uuid =
        sqlx::query_scalar("SELECT target_id FROM receiving_dispatch_targets WHERE message_id=$1")
            .bind(message)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(target, targets[0]);
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn materialization_resumes_after_configuration_change_without_expanding_or_losing_responsibilities()
 {
    let f = Fixture::new().await;
    let (devices, targets) = devices_and_targets(&f, 11).await;
    let config = Uuid::new_v4();
    policy(
        &f,
        config,
        devices.clone(),
        targets.clone(),
        SelectionMode::All,
        SelectionMode::All,
    )
    .await;
    let (message, receipt) = f.message().await;
    f.run().await;
    let initial: i64 =
        sqlx::query_scalar("SELECT count(*) FROM mobile_dispatch_intakes WHERE message_id=$1")
            .bind(message)
            .fetch_one(&f.pool)
            .await
            .unwrap();
    assert_eq!(initial, 100);
    policy(
        &f,
        config,
        vec![devices[0]],
        vec![targets[0]],
        SelectionMode::All,
        SelectionMode::RoundRobin,
    )
    .await;
    f.run().await;
    f.run().await;
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM mobile_dispatch_intakes WHERE message_id=$1"
        )
        .bind(message)
        .fetch_one(&f.pool)
        .await
        .unwrap(),
        121
    );
    let view = Service(Repository(f.pool.clone()))
        .phone_progress(
            &f.actor,
            receipt,
            Page {
                page: Some(2),
                page_size: Some(100),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(view["summary"]["materialized_count"], 121);
    assert_eq!(view["items"].as_array().unwrap().len(), 21);
    let mut outsider = f.actor.clone();
    outsider.platform_admin = false;
    outsider.id = Uuid::new_v4();
    assert!(
        Service(Repository(f.pool.clone()))
            .phone_progress(&outsider, receipt, Page::default())
            .await
            .is_err()
    );
    f.close().await;
}

#[tokio::test]
#[ignore = "requires explicit isolated WEKEEPER_TEST_DATABASE_URL"]
async fn empty_all_phone_selection_never_falls_back_to_system_devices() {
    let f = Fixture::new().await;
    policy(
        &f,
        Uuid::new_v4(),
        vec![],
        vec![f.target],
        SelectionMode::All,
        SelectionMode::All,
    )
    .await;
    let (message, receipt) = f.message().await;
    f.run().await;
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM mobile_v9_tasks")
            .fetch_one(&f.pool)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, String>(
            "SELECT outcome FROM orchestration_delivery_progress WHERE message_id=$1"
        )
        .bind(message)
        .fetch_one(&f.pool)
        .await
        .unwrap(),
        "failed"
    );
    let view = Service(Repository(f.pool.clone()))
        .phone_progress(&f.actor, receipt, Page::default())
        .await
        .unwrap();
    assert_eq!(view["summary"]["expected_count"], 0);
    assert_eq!(view["summary"]["target_count"], 1);
    f.close().await;
}
