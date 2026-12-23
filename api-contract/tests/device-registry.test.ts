import {client} from './transport'
import {afterEach,expect,test,vi} from 'vitest';
import {createDeviceRegistryClient} from '../src/modules/device-registry';
import busyFeedback from '../fixtures/device-execution-busy-feedback.json';

const deviceRegistryApi=createDeviceRegistryClient(client)
const setCsrf=client.setCsrf

;
afterEach(()=>{vi.unstubAllGlobals();setCsrf('')});
const response=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/vnd.api+json'}});
test("device control presence and commands use the authenticated platform client", async () => {
  const fixture = (await import("../fixtures/device-control-frame.json")).default;
  const frame: import("../src/modules/device-registry").DeviceControlFrame = { ...fixture, protocol_version: 2 };
  expect(frame.heartbeat_interval_seconds).toBe(60);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response({ data: { type: "device-control-commands", id: "command", attributes: { kind: "request_status", state: "queued" } } }));
  vi.stubGlobal("fetch", fetcher);
  await deviceRegistryApi.controlCommand("phone", "request_status", "status-once");
  expect(fetcher.mock.calls[0][0]).toBe("/api/v1/platform/execution-devices/phone/control");
  expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string).data.attributes).toEqual({ kind: "request_status" });
  expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string).data.type).toBe("device-control-commands");
  for (const kind of ["request_status", "configuration_changed"] as const) {
    await deviceRegistryApi.controlCommand("phone", kind, `${kind}-once`);
    const call = fetcher.mock.calls.at(-1)!;
    expect(call[0]).toBe("/api/v1/platform/execution-devices/phone/control");
    expect(JSON.parse(call[1]?.body as string)).toEqual({ data: { type: "device-control-commands", attributes: { kind } } });
    expect(new Headers(call[1]?.headers).get("Idempotency-Key")).toBe(`${kind}-once`);
  }

});

test("batched device list preserves the shared control presence projection", async () => {
  const fixture = (await import("../fixtures/device-control-presence.json")).default;
  const snapshot: import("../src/modules/device-registry").DeviceControlSnapshot = { ...fixture, state: "connecting", transport: "wss" };
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ data: [{ type: "execution-devices", id: fixture.id, attributes: { name: "phone", control: snapshot } }] }));
  vi.stubGlobal("fetch", fetcher);
  const page = await deviceRegistryApi.devices();
  expect(page.items[0].control).toEqual(snapshot);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(snapshot.last_control_heartbeat_at).toBeNull();
});

test("platform heartbeat probes and responses preserve correlation and session identity", async () => {
  const fixture = (await import("../fixtures/device-control-probe.json")).default;
  const frame: import("../src/modules/device-registry").DeviceControlFrame = { ...fixture.frame, protocol_version: 2 };
  const pulse: import("../src/modules/device-registry").DeviceControlPulse = {...fixture.response,protocol_version:2};
  expect(pulse.probe_id).toBe(frame.probe_id);
  expect(pulse.connection_id).toBe(frame.connection_id);
  expect(pulse.epoch).toBe(frame.epoch);
  expect(pulse.heartbeat_id).not.toBe(frame.probe_id);
  expect(pulse.heartbeat_sequence).toBe(1);
});

test('busy rejections and slot releases are independent of successful receipts', () => {
  const pulse: import('../src/modules/device-registry').DeviceControlPulse = {
    ...busyFeedback.pulse, protocol_version: 2, execution_rejections: [{
      ...busyFeedback.pulse.execution_rejections[0], reason: 'device_busy',
    }],
  };
  const frame: import('../src/modules/device-registry').DeviceControlFrame = {
    ...busyFeedback.frame, protocol_version: 2, control_capabilities: ['execution_busy_feedback_v1'],
    execution_rejection_acks: [{ ...busyFeedback.frame.execution_rejection_acks[0], status: 'capacity_requeued' }],
    execution_slot_release_acks: [{ ...busyFeedback.frame.execution_slot_release_acks[0], status: 'released' }],
  };
  expect(frame).toEqual(busyFeedback.frame);
  expect(pulse).toEqual(busyFeedback.pulse);
  expect(frame.execution_receipts).toEqual([]);
  expect(frame.execution_rejection_acks?.[0].execution_id).toBe(pulse.execution_rejections?.[0].execution_id);
  expect(frame.execution_slot_release_acks?.[0].blocking_execution_id).toBe(pulse.execution_slot_releases?.[0].blocking_execution_id);
});

test('device registration sends the selected enabled state', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({data:{type:'execution-devices',id:'phone',attributes:{name:'手机',enabled:false}}}));
  vi.stubGlobal('fetch',fetcher);
  await deviceRegistryApi.createDevice({name:'手机',enabled:false},'register-once');
  expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string).data.attributes).toEqual({name:'手机',enabled:false});
});

test('device state changes do not require a reason', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({data:{type:'execution-devices',id:'phone',attributes:{enabled:false}}}));
  vi.stubGlobal('fetch',fetcher);
  await deviceRegistryApi.updateDevice('phone',{expected_revision:2,enabled:false},'update-once');
  expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string).data.attributes).toEqual({expected_revision:2,enabled:false});
});
