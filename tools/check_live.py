#!/usr/bin/env python3
"""Actual embedded API + Vite proxy + cookie/CSRF smoke; uses no external database."""
import http.cookiejar
import json
import os
import secrets
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

repo=Path(__file__).resolve().parents[1]
def port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]
def ready(url,process):
    for _ in range(150):
        if process.poll() is not None:raise RuntimeError('temporary process exited; inspect its captured log')
        try:
            with urllib.request.urlopen(url,timeout=1) as r:
                if r.status==200:return
        except OSError:pass
        time.sleep(.2)
    raise RuntimeError('temporary service did not become ready')
with tempfile.TemporaryDirectory(prefix='wekeeper-live-') as directory:
    root=Path(directory);apiport,webport=port(),port();origin=f'http://127.0.0.1:{webport}';password=secrets.token_urlsafe(24);children=[]
    with (root/'api.log').open('w+') as alog,(root/'web.log').open('w+') as wlog:
        try:
            env={**os.environ,'WEKEEPER_BIND_ADDR':f'127.0.0.1:{apiport}','WEKEEPER_PUBLIC_ORIGIN':origin,'WEKEEPER_INSECURE_LOCAL_AUTH':'true','WEKEEPER_DEV_ADMIN_PASSWORD':password,'WEKEEPER_SHARED_SEND_KEY':secrets.token_hex(32)}
            api=subprocess.Popen([str(repo/'backend/target/debug/examples/embedded_postgres')],env=env,cwd=repo,stdout=alog,stderr=subprocess.STDOUT);children.append(api)
            ready(f'http://127.0.0.1:{apiport}/readyz',api)
            web=subprocess.Popen(['pnpm','--dir','frontend','dev','--host','127.0.0.1','--port',str(webport),'--strictPort'],env={**os.environ,'WEKEEPER_API_ORIGIN':f'http://127.0.0.1:{apiport}'},cwd=repo,stdout=wlog,stderr=subprocess.STDOUT,start_new_session=True);children.append(web)
            ready(origin+'/readyz',web)
            jar=http.cookiejar.CookieJar();client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
            def request(path,method='GET',body=None,csrf=None,expected=200,resource_type=None):
                headers={'Origin':origin,'Content-Type':'application/vnd.api+json','Idempotency-Key':str(uuid.uuid4())}
                if csrf:headers['X-CSRF-Token']=csrf
                req=urllib.request.Request(origin+path,data=json.dumps({'data':{'type':resource_type or ('sessions' if '/auth/' in path else 'mobile-targets'),'attributes':body}}).encode() if body is not None else None,headers=headers,method=method)
                try:r=client.open(req,timeout=10)
                except urllib.error.HTTPError as e:r=e
                with r:
                    assert r.status==expected,(path,r.status,r.read().decode())
                    return json.loads(r.read())
            session=request('/api/v1/auth/sessions','POST',{'username':'admin','password':password})['data']['attributes'];csrf=session['csrf']
            assert any(c.name=='wekeeper_session' and c.has_nonstandard_attr('HttpOnly') for c in jar)
            targets='/api/v1/mobile-execution/targets'
            request(targets,'POST',{'search_text':'Denied'},expected=403)
            created=request(targets,'POST',{'client_kind':'wechat','search_text':'Live smoke'},csrf)['data']
            assert created['attributes']['search_text']=='Live smoke'
            device=request('/api/v1/platform/execution-devices','POST',{'name':'Offline preview candidate'},csrf,expected=201,resource_type='execution-devices')['data']
            preview_path='/api/v1/mobile-execution/shared-v2-task-previews'
            preview_input={'client_kind':'wechat','business_unit_id':None,'target_ids':[created['id']],'message':'Live candidate authorization check','between_targets_seconds':30,'selections':[]}
            empty=request(preview_path,'POST',preview_input,csrf,resource_type='mobile-task-previews')['data']['attributes']['preview']['plan']['items'][0]
            assert empty['readiness']==[] and empty['candidates']==[]
            binding_path='/api/v1/platform/mobile-execution/target-bindings'
            binding_input={'target_id':created['id'],'device_ids':[device['id']]}
            bound=request(binding_path,'POST',binding_input,csrf,resource_type='mobile-target-bindings')['data']['attributes']['bindings'][0]
            preview=request(preview_path,'POST',preview_input,csrf,resource_type='mobile-task-previews')['data']['attributes']['preview']
            item=preview['plan']['items'][0]
            assert item['selected']['device_id']==device['id']
            assert item['selected']['execution']['capability']=='wechat.group_text'
            assert item['readiness'][0]['online'] is False
            task=request('/api/v1/mobile-execution/shared-v2-tasks','POST',{'preview_id':preview['id'],'preview_digest':preview['digest'],'confirmed':True},csrf,resource_type='mobile-shared-tasks')['data']
            assert task['attributes']['client_kind']=='wechat'
            assert task['attributes']['authorization_kind']=='manual'
            paused=request(f"{binding_path}/{bound['id']}",'PATCH',{'expected_revision':bound['revision'],'enabled':False,'max_calls':None,'valid_until':None},csrf,resource_type='mobile-target-bindings')['data']
            unchanged=request(binding_path,'POST',binding_input,csrf,resource_type='mobile-target-bindings')['data']['attributes']['bindings'][0]
            assert unchanged['enabled'] is False
            assert unchanged['revision']==paused['attributes']['revision']
            blocked=request(preview_path,'POST',preview_input,csrf,resource_type='mobile-task-previews')['data']['attributes']['preview']['plan']['items'][0]
            assert blocked['candidates']==[] and blocked['readiness'][0]['plan_selectable'] is False
            request('/api/v1/wecom-distribution/groups')
            request(targets)
            request('/api/v1/accounts',expected=404)
            for path in ('/admin',):
                with client.open(origin+path) as response:assert '<div id="root"></div>' in response.read().decode()
            request('/api/v1/auth/session','DELETE',csrf=csrf)
            request('/api/v1/wecom-distribution/groups',expected=401)
            print('Live API + Vite proxy, Cookie/CSRF, offline Wechat manual preview/confirmation without automatic configuration, explicit binding identity and disabled-binding preservation, retired routes, SPA and logout passed.')
        except Exception:
            for log in (alog,wlog):log.flush();log.seek(0);print(log.read())
            raise
        finally:
            for p in reversed(children):
                if p.poll() is None:
                    if len(children)>1 and p is children[1]:os.killpg(p.pid,signal.SIGTERM)
                    else:p.terminate()
                    p.wait(timeout=15)
            if children and children[0].returncode!=0:raise RuntimeError('API failed to shut down cleanly')
