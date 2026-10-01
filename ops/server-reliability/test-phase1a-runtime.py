"""Explicitly authorized disposable services only; default dry-run; no production writes."""
import argparse,datetime,hashlib,ipaddress,json,os,pathlib,re,shutil,socket,ssl,subprocess,time,urllib.request,urllib.error,uuid
ROOT=pathlib.Path(__file__).resolve().parents[2]
BASE=ROOT/'.local/observability'
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def cmdline_values(body):return re.findall(r'(?:\{|,)cmdline="((?:\\.|[^"\\])*)"',body)
def stored_labeldrop_pass(series):return bool(series) and all('cmdline' not in row['metric'] for row in series)
def disabled_api_pass(path,code,body):
    if path=='/api/v1/admin/tsdb/snapshot':
        try:return code==500 and json.loads(body)=={'status':'error','errorType':'unavailable','error':'admin APIs disabled'}
        except ValueError:return False
    return (path=='/-/reload' and code==403 and 'Lifecycle API is not enabled' in body) or (path=='/api/v1/write' and code==404 and 'remote write receiver needs to be enabled' in body)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--execute',action='store_true');parser.add_argument('--perfmon-authorization',choices=['909d6f34-6120-407f-b6e6-f70649b12a4e']);args=parser.parse_args()
    if not args.execute:print('{"result":"NOT_RUN","mode":"DRY_RUN"}');return
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID,ExtendedKeyUsageOID
    ident=uuid.uuid4().hex;run=BASE/('phase1a-'+ident);run.mkdir()
    subprocess.run(['icacls.exe',str(run),'/inheritance:r','/grant:r','*S-1-5-18:(OI)(CI)F','*S-1-5-32-544:(OI)(CI)F'],check=True,capture_output=True,timeout=10)
    checks=[];report={'result':'NOT_RUN','root':str(run),'checks':checks,'base':'0a9544436d00942a10083b225987f7b0176d5a14','authorization':args.perfmon_authorization,'formalServicesInstalled':0,'testAcceleration':'NONE; real scrape interval30s','createdServices':[]}
    def save(name,value):(run/name).write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8')
    def check(name,ok,detail=None,hard=True):
        checks.append({'name':name,'result':'PASS' if ok else 'FAIL','detail':detail})
        if not ok and hard:raise RuntimeError(name)
    def ps(action):
        env=dict(os.environ);env['PSMODULEPATH']=str(pathlib.Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/Modules')
        p=subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-File',str(ROOT/'ops/server-reliability/phase1a-scm.ps1'),'-Action',action,'-Root',str(run)],env=env,capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=90,creationflags=subprocess.CREATE_NO_WINDOW)
        (run/(action+'-command.log')).write_text(p.stdout+p.stderr,encoding='utf-8')
        if p.returncode:raise RuntimeError(action+':'+(p.stdout+p.stderr)[-1400:])
        return json.loads(p.stdout) if action=='Snapshot' else None
    ports=[]
    for _ in range(3):
        with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
        if port in ports:raise RuntimeError('PORT_COLLISION')
        ports.append(port)
    artifacts=BASE/'phase1-admission-20261001'
    sources=[('winexp','WINEXP',artifacts/'windows_exporter-0.31.8-amd64.exe','03bb0fe80b8ad0b4e39606b96c4c5cc56b1f766760011ea2b00111157c6ef077'),('blackbox','BLACKBOX',artifacts/'blackbox_exporter-expanded/blackbox_exporter-0.28.0.windows-amd64/blackbox_exporter.exe','838310726e8c8ac8f26a3e501ae4ee490fa350c1696f2db5dd158bf745eb300f'),('prom','PROM',artifacts/'Prometheus-expanded/prometheus-3.15.0.windows-amd64/prometheus.exe','c19135130c94e17aa02520ba40c3c8a35727653cd2c667b6a12f9a18313df7ac')]
    wrapper=BASE/'winsw-nuget-20261001/package/lib/net461-full/WinSW.NET461.exe'
    check('wrapper_identity',digest(wrapper)=='31dca0d9bd3c5ab7e119172bdb927b90c9da935d0f4963335eaf60e7d8f7aabf')
    roles=[];by={};prepaths=[str(run)]
    for i,(role,prefix,source,sha) in enumerate(sources):
        check(role+'_artifact',digest(source)==sha)
        directory=run/role;directory.mkdir();prepaths.append(str(directory))
        for part in ['app','data','logs']:(directory/part).mkdir();prepaths.append(str(directory/part));(directory/part/'write-proof.txt').write_text('test-only')
        exe=directory/'app'/source.name;shutil.copyfile(source,exe);w=directory/'app/wrapper.exe';shutil.copyfile(wrapper,w)
        row={'role':role,'name':'GI_TEST_'+prefix+'_'+ident,'root':str(directory),'binary':str(exe),'binarySha256':sha,'wrapper':str(w),'port':ports[i],'config':str(directory/'app'/('prometheus.yml' if role=='prom' else 'web.yml')),'serverKey':str(directory/'app/server.key')}
        roles.append(row);by[role]=row
    operator=run/'operator';operator.mkdir();prepaths.append(str(operator))
    now=datetime.datetime.now(datetime.timezone.utc)
    def issue(name,issuer=None,server=False,expired=False):
        key=rsa.generate_private_key(public_exponent=65537,key_size=2048);subject=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,name)])
        b=x509.CertificateBuilder().subject_name(subject).issuer_name(issuer[1].subject if issuer else subject).public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(days=2)).not_valid_after(now-datetime.timedelta(days=1) if expired else now+datetime.timedelta(days=1)).add_extension(x509.BasicConstraints(ca=issuer is None,path_length=0 if issuer is None else None),critical=True)
        if issuer:
            b=b.add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH if server else ExtendedKeyUsageOID.CLIENT_AUTH]),critical=False)
            if server:b=b.add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]),critical=False)
        cert=b.sign(issuer[0] if issuer else key,hashes.SHA256());return key,cert
    def material(pair,path):
        pathlib.Path(str(path)+'.pem').write_bytes(pair[1].public_bytes(serialization.Encoding.PEM));pathlib.Path(str(path)+'.key').write_bytes(pair[0].private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
    serverCA=issue('server-ca');promCA=issue('prom-client-ca');operatorCA=issue('operator-ca');wrongCA=issue('wrong-ca')
    material(issue('prom-client',promCA),pathlib.Path(by['prom']['root'])/'app/prom-client')
    material(issue('operator-client',operatorCA),operator/'operator-client');material(issue('wrong-client',wrongCA),operator/'wrong-client');material(issue('expired-prom-client',promCA,expired=True),operator/'expired-client')
    (operator/'server-ca.pem').write_bytes(serverCA[1].public_bytes(serialization.Encoding.PEM))
    for r in roles:
        app=pathlib.Path(r['root'])/'app';material(issue(r['role']+'-server',serverCA,True),app/'server')
        (app/'server-ca.pem').write_bytes(serverCA[1].public_bytes(serialization.Encoding.PEM))
        (app/'client-ca.pem').write_bytes((operatorCA if r['role']=='prom' else promCA)[1].public_bytes(serialization.Encoding.PEM))
        (app/'web.yml').write_text("tls_server_config:\n  cert_file: '"+str(app/'server.pem')+"'\n  key_file: '"+str(app/'server.key')+"'\n  client_ca_file: '"+str(app/'client-ca.pem')+"'\n  client_auth_type: RequireAndVerifyClientCert\n  min_version: TLS12\n")
    # Only public CA certs are persisted. All CA private keys remain in this process.
    proposal=ROOT/'ops/server-reliability/config/phase1-proposed'
    promApp=pathlib.Path(by['prom']['root'])/'app'
    config=(proposal/'prometheus.yml').read_text();config=re.sub(r"(?:ca_file|cert_file|key_file): '[^']+'",lambda m:m.group().split(':',1)[0]+": '"+str(promApp/({'ca_file':'server-ca.pem','cert_file':'prom-client.pem','key_file':'prom-client.key'}[m.group().split(':',1)[0]]))+"'",config)
    config=config.replace('127.0.0.1:9182','127.0.0.1:'+str(by['winexp']['port'])).replace('127.0.0.1:9115','127.0.0.1:'+str(by['blackbox']['port']))
    pathlib.Path(by['prom']['config']).write_text(config)
    shutil.copyfile(proposal/'blackbox.yml',pathlib.Path(by['blackbox']['root'])/'app/blackbox.yml')
    import xml.etree.ElementTree as ET
    for r in roles:
        app=pathlib.Path(r['root'])/'app'
        if r['role']=='winexp':flags=[s for s in (proposal/'windows-exporter-flags.txt').read_text().splitlines() if not s.startswith('--web.')]
        elif r['role']=='blackbox':flags=['--config.file='+str(app/'blackbox.yml')]
        else:flags=['--config.file='+r['config'],'--storage.tsdb.path='+str(pathlib.Path(r['root'])/'data'),'--storage.tsdb.retention.time=7d','--storage.tsdb.retention.size=2GB','--no-web.enable-lifecycle','--no-web.enable-admin-api','--no-web.enable-remote-write-receiver']
        flags+=['--web.listen-address=127.0.0.1:'+str(r['port']),'--web.config.file='+str(app/'web.yml')]
        r['flags']=flags
        tree=ET.Element('service')
        for tag,value in [('id',r['name']),('name',r['name']),('description','G8L31 isolated real Phase1A test'),('executable',str(pathlib.Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe')),('arguments',subprocess.list2cmdline(['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',str(app/'phase1a-service-probe.ps1'),'-Spec',str(app/'probe-spec.json')])),('workingdirectory',r['root']),('startmode','Manual'),('stoptimeout','10 sec'),('logpath',str(pathlib.Path(r['root'])/'logs'))]:ET.SubElement(tree,tag).text=value
        envNode=ET.SubElement(tree,'env',{'name':'PSModulePath','value':str(pathlib.Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/Modules')})
        for file in ['phase1a-service-probe.ps1','phase1a-token-probe.cs']:shutil.copyfile(ROOT/'ops/server-reliability'/file,app/file)
        spec={'binary':r['binary'],'flags':flags,'argumentString':subprocess.list2cmdline(flags),'payloadTokenOutput':str(pathlib.Path(r['root'])/'logs/payload-token.json'),'reads':[x['serverKey'] for x in roles]+[str(promApp/'prom-client.key')]+[str(x) for x in operator.glob('*.key')]+[r['config']], 'writes':[r['config']]+[str(pathlib.Path(r['root'])/part/'write-proof.txt') for part in ['app','data','logs']], 'output':str(pathlib.Path(r['root'])/'logs/service-token.json')}
        (app/'probe-spec.json').write_text(json.dumps(spec))
        account=ET.SubElement(tree,'serviceaccount')
        for tag,value in [('domain','NT SERVICE'),('user',r['name']),('allowservicelogon','false')]:ET.SubElement(account,tag).text=value
        ET.SubElement(tree,'onfailure',{'action':'none'});ET.SubElement(tree,'securityDescriptor').text='D:(A;;FA;;;SY)(A;;FA;;;BA)'
        log=ET.SubElement(tree,'log',{'mode':'roll-by-size'});ET.SubElement(log,'sizeThreshold').text='1024';ET.SubElement(log,'keepFiles').text='2'
        ET.ElementTree(tree).write(app/'wrapper.xml',encoding='utf-8',xml_declaration=True)
        for folder in ['app','data','logs']:prepaths.extend(str(p) for p in (pathlib.Path(r['root'])/folder).iterdir() if p.is_file())
    prepaths.extend(str(p) for p in operator.iterdir())
    manifest={'id':ident,'perfmonAuthorization':args.perfmon_authorization,'roles':roles,'ports':ports,'preimagePaths':prepaths,'promClientKey':str(promApp/'prom-client.key')};save('manifest.json',manifest)
    report['createdServices']=[r['name'] for r in roles];report['ports']=ports
    def context(kind):
        c=ssl.create_default_context(cafile=str(operator/'server-ca.pem'))
        if kind:
            p=promApp/'prom-client' if kind=='prom' else operator/(kind+'-client');c.load_cert_chain(str(p)+'.pem',str(p)+'.key')
        return c
    def request(role,path,kind='operator',method='GET',plain=False):
        url=('http' if plain else 'https')+'://127.0.0.1:'+str(by[role]['port'])+path
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPSHandler(context=context(kind)))
        try:
            with opener.open(urllib.request.Request(url,method=method),timeout=5) as response:
                body=response.read(5*1024*1024+1)
                if len(body)>5*1024*1024:raise RuntimeError('RESPONSE_LIMIT')
                return response.status,body.decode()
        except urllib.error.HTTPError as e:return e.code,e.read(4096).decode(errors='replace')
    try:
        promtool=artifacts/'Prometheus-expanded/prometheus-3.15.0.windows-amd64/promtool.exe'
        check('promtool_identity',digest(promtool)=='b02a6d8726533fbf59d40fad83646105429b6ed2f1b928f9d44659c67a83659b')
        configCheck=subprocess.run([str(promtool),'check','config',by['prom']['config']],capture_output=True,text=True,timeout=20);(run/'promtool.log').write_text(configCheck.stdout+configCheck.stderr);check('full_config',configCheck.returncode==0)
        ps('Prepare');ps('Start')
        deadline=time.monotonic()+45
        while True:
            try:
                status,_=request('prom','/-/ready');
                if status==200:break
            except (OSError,urllib.error.URLError):pass
            if time.monotonic()>deadline:raise RuntimeError('PROMETHEUS_NOT_READY')
            time.sleep(.5)
        ps('Probe');tokens=json.loads((run/'token-probes.json').read_text(encoding='utf-8-sig'));report['tokens']=tokens
        for row in tokens['services']:
            r=by[row['role']]
            if row.get('status')=='PAYLOAD_ABSENT':
                check(row['role']+'_payload',False,{'role':row['role'],'status':row['status']},hard=False)
                if not row.get('probe'):continue
            p=row['probe'];allowed={r['serverKey'],r['config']}
            if args.perfmon_authorization and row['role']=='winexp':
                child=row.get('payloadToken',{});token=child.get('token',{})
                check('exporter_actual_token_perfmon',child.get('pid')==row.get('pid') and token.get('sid')==row.get('payloadOwnerSid')==p['sid'] and token.get('perfmonEnabled') is True and token.get('isSystem') is False and token.get('administratorEnabled') is False and 'S-1-5-32-558' in token.get('groups',[]),child)
            if row['role']=='prom':allowed.add(manifest['promClientKey'])
            check(row['role']+'_token_and_acl',p['identity'].lower()==('NT SERVICE\\'+r['name']).lower() and (p['sid']==row.get('payloadOwnerSid') or row.get('status')=='PAYLOAD_ABSENT') and all(value==(path in allowed) for path,value in p['read'].items()) and all(value==('\\data\\' in path or '\\logs\\' in path) for path,value in p['write'].items()),p)
        check('ordinary_keys_and_configs_denied',not any(tokens['ordinary']['read'].values()) and not any(tokens['ordinary']['write'].values()))
        snapshots=[ps('Snapshot')];save('resource-snapshots.json',snapshots);report['tsdbBytesAtFirstSnapshot']=sum(p.stat().st_size for p in (pathlib.Path(by['prom']['root'])/'data').rglob('*') if p.is_file());scrapes=[]
        exporter_alive=any(row['role']=='winexp' and row.get('probe') and row.get('status')!='PAYLOAD_ABSENT' for row in tokens['services'])
        for role in (['winexp'] if exporter_alive else [])+['blackbox','prom']:
            path='/metrics' if role!='prom' else '/api/v1/status/flags'
            for kind in [None,'wrong','expired']:
                try:code,_=request(role,path,kind);denied=code in [400,401,403]
                except (OSError,urllib.error.URLError,ssl.SSLError):denied=True
                check(role+'_reject_'+str(kind),denied)
            code,_=request(role,path,None,plain=True);check(role+'_reject_plain_http',code in [400,401,403])
        for i in range(5 if exporter_alive else 0):
            code,body=request('winexp','/metrics','prom');(run/('raw-'+str(i)+'.prom')).write_text(body)
            vals=cmdline_values(body)
            collectors=sorted(set(re.findall(r'^windows_exporter_collector_success\{collector="([^"]+)"\}',body,re.M)))
            failed=re.findall(r'^windows_exporter_collector_success\{collector="([^"]+)"\} 0(?:\.0)?$',body,re.M)
            processes=sorted(set(re.findall(r'process="([^"]+)"',body)));services=sorted(set(re.findall(r'^windows_service_info\{[^\n]*?name="([^"]+)"',body,re.M)))
            row={'rawCmdlineLabels':len(vals),'nonemptyCmdlineValues':sum(bool(v) for v in vals),'collectors':collectors,'failed':failed,'processes':processes,'processInstanceCount':len(re.findall(r'^windows_process_info\{',body,re.M)),'processSeriesCount':len(re.findall(r'^windows_process_[^ \n]+\{',body,re.M)),'services':services,'samples':sum(bool(s) and not s.startswith('#') for s in body.splitlines())};scrapes.append(row)
            save('raw-summary.json',scrapes);report['rawScrapes']=scrapes
            check('raw_'+str(i),code==200 and not any(vals) and collectors==['cpu','logical_disk','memory','net','process','service'] and not failed and row['processInstanceCount']>0 and bool(processes) and all(re.fullmatch(r'(login-server|char-server|map-server|mysqld)(#[0-9]+)?',p) for p in processes) and all(re.fullmatch(r'GhostIsland(ROMariaDB|Observability(WindowsExporter|Blackbox|Prometheus|Grafana))',s) for s in services),row)
        report['rawScrapes']=scrapes
        for name,target,module in [('login','127.0.0.1:6901','canonical_tcp'),('char','127.0.0.1:6122','canonical_tcp'),('map','127.0.0.1:5122','canonical_tcp'),('admin-health','http://127.0.0.1:8788/api/admin/server/status','admin_boundary_health')]:
            code,body=request('blackbox','/probe?'+urllib.parse.urlencode({'module':module,'target':target}),'prom');(run/('probe-'+name+'.prom')).write_text(body);check('blackbox_transport_'+name,code==200,{'probeSuccess':re.findall(r'^probe_success (.+)$',body,re.M)})
        deadline=time.monotonic()+40
        while True:
            _,body=request('prom','/api/v1/query?'+urllib.parse.urlencode({'query':'windows_process_info'}));stored=json.loads(body)
            _,body=request('prom','/api/v1/targets');targets=json.loads(body)
            if (stored.get('data',{}).get('result') or not exporter_alive) and len(targets.get('data',{}).get('activeTargets',[]))==5 and all(t.get('lastScrape','')[:4].isdigit() and int(t['lastScrape'][:4])>2000 for t in targets['data']['activeTargets']):break
            if time.monotonic()>deadline:raise RuntimeError('INGEST_READBACK_TIMEOUT')
            time.sleep(.5)
        save('stored-series.json',stored);save('targets.json',targets);report['storedSeriesCount']=len(stored['data']['result']);report['storedCmdlineLabelCount']=sum('cmdline' in s['metric'] for s in stored['data']['result']) if stored['data']['result'] else None;check('stored_labeldrop',stored_labeldrop_pass(stored['data']['result']),{'storedSeriesCount':report['storedSeriesCount'],'absenceIsNotPass':True},hard=False)
        report['targets']=[{'job':t['labels']['job'],'health':t['health'],'lastError':t['lastError'],'scrapeUrl':t['scrapeUrl']} for t in targets['data']['activeTargets']];check('five_transports_up',all(t['health']=='up' for t in report['targets']),report['targets'],hard=False)
        _,body=request('prom','/api/v1/query?'+urllib.parse.urlencode({'query':'probe_success'}));report['targetHealth']=json.loads(body);save('target-health.json',report['targetHealth'])
        _,body=request('prom','/api/v1/status/flags');flags=json.loads(body)['data'];save('runtime-flags.json',flags)
        check('runtime_flags',all(flags.get(k)=='false' for k in ['web.enable-admin-api','web.enable-lifecycle','web.enable-remote-write-receiver']) and flags.get('storage.tsdb.retention.time') in ['7d','1w'] and flags.get('storage.tsdb.retention.size') in ['2GB','2GiB'],flags)
        _,body=request('prom','/api/v1/status/config');runtimeConfig=json.loads(body)['data']['yaml'];(run/'runtime-config.yml').write_text(runtimeConfig)
        check('runtime_fixed_config',not re.search(r'^\s*(remote_write|remote_read|\w+_sd_configs):',runtimeConfig,re.M) and runtimeConfig.count('job_name:')==5 and 'labeldrop' in runtimeConfig)
        for path in ['/-/reload','/api/v1/admin/tsdb/snapshot','/api/v1/write']:
            code,body=request('prom',path,method='POST');check('disabled_'+path,disabled_api_pass(path,code,body),{'status':code,'body':body[:200]})
        snapshots.append(ps('Snapshot'));save('resource-snapshots.json',snapshots)
        check('loopback_listeners',all(c['LocalAddress']=='127.0.0.1' for c in snapshots[-1]['tcp'] if c['State']==2),snapshots[-1]['tcp'])
        report['result']='PASS' if all(c['result']=='PASS' for c in checks) else 'FAIL'
    except Exception as e:report['result']='FAIL';report['error']=str(e)
    finally:
        try:
            if (run/'preimage.json').exists():
                ps('Cleanup');report['cleanup']=json.loads((run/'cleanup.json').read_text(encoding='utf-8-sig'))
                if args.perfmon_authorization:
                    group=report['cleanup'].get('groupCleanup') or {}
                    check('perfmon_exact_cleanup',group.get('exactRestored') is True and group.get('ownMembershipRemaining') is False and group.get('concurrentDrift') is False,group)
                    report['groupEvidence']={part:json.loads((run/('group-'+part+'.json')).read_text(encoding='utf-8-sig')) for part in ['preimage','post-add','pre-remove','post-remove']}
        except Exception as e:report['result']='FAIL';report['cleanupError']=str(e)
        # Explicitly bounded new owned tree only; size metadata, no SQL or backup scan.
        report['tsdbBytes']=sum(p.stat().st_size for p in (pathlib.Path(by['prom']['root'])/'data').rglob('*') if p.is_file())
        report['firstBrokenLayer']=next((c['name'] for c in checks if c['result']=='FAIL'),report.get('error'))
        report['endedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();save('result.json',report)
    print(json.dumps({'result':report['result'],'root':str(run),'error':report.get('error'),'cleanupError':report.get('cleanupError'),'checks':len(checks),'failed':[c['name'] for c in checks if c['result']=='FAIL']}));return report['result']=='PASS'
if __name__=='__main__':
    if main() is False:raise SystemExit(1)
