"""One-shot loopback mTLS exporter scrape + offline promtool; no SCM or trust-store writes."""
import argparse, datetime, hashlib, ipaddress, json, pathlib, re, socket, ssl, subprocess, time, urllib.request, uuid

ROOT = pathlib.Path(__file__).resolve().parents[2]
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--execute',action='store_true');args=parser.parse_args()
    if not args.execute:
        print(json.dumps({'result':'NOT_RUN','mode':'DRY_RUN'}));return
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID,ExtendedKeyUsageOID
    run=ROOT/'.local/observability'/('security-'+uuid.uuid4().hex);run.mkdir()
    # DACL protects test-only private keys before any are generated. No cert store use.
    acl=subprocess.run(['icacls.exe',str(run),'/inheritance:r','/grant:r','*S-1-5-18:(OI)(CI)F','*S-1-5-32-544:(OI)(CI)F'],capture_output=True,timeout=10)
    if acl.returncode: raise RuntimeError('TEST_PKI_ACL_FAILED')
    now=datetime.datetime.now(datetime.timezone.utc)
    def cert(name,issuer=None,server=False):
        key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        subject=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,name)])
        builder=x509.CertificateBuilder().subject_name(subject).issuer_name(issuer[1].subject if issuer else subject).public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(minutes=1)).not_valid_after(now+datetime.timedelta(days=1)).add_extension(x509.BasicConstraints(ca=issuer is None,path_length=0 if issuer is None else None),critical=True)
        if issuer:
            builder=builder.add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH if server else ExtendedKeyUsageOID.CLIENT_AUTH]),critical=False)
            if server: builder=builder.add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]),critical=False)
        signed=builder.sign(issuer[0] if issuer else key,hashes.SHA256())
        (run/(name+'.pem')).write_bytes(signed.public_bytes(serialization.Encoding.PEM))
        (run/(name+'.key')).write_bytes(key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
        return key,signed
    ca=cert('test-ca');cert('server',ca,True);cert('client',ca);other=cert('wrong-ca');cert('wrong-client',other)
    web=run/'web.yml'
    web.write_text("tls_server_config:\n  cert_file: '"+str(run/'server.pem')+"'\n  key_file: '"+str(run/'server.key')+"'\n  client_ca_file: '"+str(run/'test-ca.pem')+"'\n  client_auth_type: RequireAndVerifyClientCert\n  min_version: TLS12\n",encoding='utf-8')
    base=ROOT/'.local/observability/phase1-admission-20261001'
    exporter=base/'windows_exporter-0.31.8-amd64.exe'
    if hashlib.sha256(exporter.read_bytes()).hexdigest()!='03bb0fe80b8ad0b4e39606b96c4c5cc56b1f766760011ea2b00111157c6ef077': raise RuntimeError('EXPORTER_IDENTITY_DRIFT')
    with socket.socket() as s: s.bind(('127.0.0.1',0));port=s.getsockname()[1]
    flags=(ROOT/'ops/server-reliability/config/phase1-proposed/windows-exporter-flags.txt').read_text().splitlines()
    flags=[f for f in flags if not f.startswith('--web.')]+['--web.listen-address=127.0.0.1:'+str(port),'--web.config.file='+str(web)]
    checks=[];scrapes=[];pid=None;proc=None
    def context(client=None):
        ctx=ssl.create_default_context(cafile=str(run/'test-ca.pem'))
        if client: ctx.load_cert_chain(str(run/(client+'.pem')),str(run/(client+'.key')))
        return ctx
    url='https://127.0.0.1:'+str(port)+'/metrics'
    def get(ctx):
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPSHandler(context=ctx))
        with opener.open(url,timeout=5) as response:
            data=response.read(5*1024*1024+1)
            if len(data)>5*1024*1024: raise RuntimeError('RESPONSE_LIMIT')
            return data.decode('utf-8')
    try:
        with (run/'exporter.log').open('wb') as log:
            proc=subprocess.Popen([str(exporter),*flags],stdout=log,stderr=log,creationflags=subprocess.CREATE_NO_WINDOW);pid=proc.pid
            deadline=time.monotonic()+10
            while True:
                try: first=get(context('client'));break
                except Exception:
                    if proc.poll() is not None or time.monotonic()>deadline: raise
                    time.sleep(.2)
            for label,ctx in [('no_client_auth',context()),('wrong_client_auth',context('wrong-client'))]:
                try: get(ctx);denied=False
                except (urllib.error.URLError,ssl.SSLError,ConnectionError): denied=True
                checks.append({'name':label,'result':'PASS' if denied else 'FAIL'})
            for i in range(5):
                body=first if i==0 else get(context('client'))
                (run/('scrape-'+str(i)+'.prom')).write_text(body,encoding='utf-8')
                lines=[s for s in body.splitlines() if s and not s.startswith('#')]
                cmd_values=re.findall(r'(?:\{|,)cmdline="((?:\\.|[^"\\])*)"',body)
                cmd=len(cmd_values)
                collectors=sorted(set(re.findall(r'^windows_exporter_collector_success\{collector="([^"]+)"\}',body,re.M)))
                failed=re.findall(r'^windows_exporter_collector_success\{collector="([^"]+)"\} 0(?:\.0)?$',body,re.M)
                process_names=sorted(set(re.findall(r'process="([^"]+)"',body)))
                service_names=sorted(set(re.findall(r'^windows_service_info\{[^\n]*?name="([^"]+)"',body,re.M)))
                scrapes.append({'samples':len(lines),'uniqueSeries':len(set(s.rsplit(' ',1)[0] for s in lines)),'cmdlineLabels':cmd,'nonemptyCmdlineValues':sum(bool(v) for v in cmd_values),'collectors':collectors,'collectorFailures':failed,'processNames':process_names,'serviceNames':service_names,'sha256':hashlib.sha256(body.encode()).hexdigest()})
                time.sleep(.1)
            expected=['cpu','logical_disk','memory','net','process','service']
            checks.append({'name':'five_scrapes_cardinality','result':'PASS' if all(s['nonemptyCmdlineValues']==0 and s['collectors']==expected and not s['collectorFailures'] and s['samples']<=10000 and all(re.fullmatch(r'(login-server|char-server|map-server|mysqld)(#[0-9]+)?',n) for n in s['processNames']) for s in scrapes) else 'FAIL'})
    except Exception as e: checks.append({'name':'exporter','result':'FAIL','error':type(e).__name__+':'+str(e)})
    finally:
        if proc:
            if proc.poll() is None: proc.terminate()
            try: proc.wait(timeout=5)
            except subprocess.TimeoutExpired: proc.kill();proc.wait(timeout=5)
    config=(ROOT/'ops/server-reliability/config/phase1-proposed/prometheus.yml').read_text(encoding='utf-8')
    def substitute(match):
        key=match.group(1);file={'ca_file':'test-ca.pem','cert_file':'client.pem','key_file':'client.key'}[key]
        return key+": '"+str(run/file)+"'"
    config=re.sub(r"(ca_file|cert_file|key_file): '[^']+'",substitute,config)
    testConfig=run/'prometheus.yml';testConfig.write_text(config,encoding='utf-8')
    promtool=base/'Prometheus-expanded/prometheus-3.15.0.windows-amd64/promtool.exe'
    if hashlib.sha256(promtool.read_bytes()).hexdigest()!='b02a6d8726533fbf59d40fad83646105429b6ed2f1b928f9d44659c67a83659b': raise RuntimeError('PROMTOOL_IDENTITY_DRIFT')
    result=subprocess.run([str(promtool),'check','config',str(testConfig)],capture_output=True,text=True,encoding='utf-8',timeout=15)
    (run/'promtool.log').write_text(result.stdout+result.stderr,encoding='utf-8')
    checks.append({'name':'prometheus_full_config','result':'PASS' if result.returncode==0 else 'FAIL','exitCode':result.returncode})
    # Normalized transform permits only certificate path changes; no service is started.
    checks.append({'name':'prometheus_safety','result':'PASS' if not re.search(r'^\s*(remote_write|remote_read|\w+_sd_configs):',config,re.M) and config.count("targets: ['127.0.0.1:9115']")==4 and config.count("targets: ['127.0.0.1:9182']")==1 else 'FAIL'})
    report={'result':'PASS' if all(c['result']=='PASS' for c in checks) else 'FAIL','firstBrokenLayer':next((c['name'] for c in checks if c['result']!='PASS'),None),'root':str(run),'checks':checks,'scrapes':scrapes,'pid':pid,'port':port,'processExited':proc is not None and proc.poll() is not None,'identity':'elevated test process, not service SID','privateKeys':'test-only, filesystem isolated, never imported into OS store','formalServicesInstalled':0,'prometheusStarted':False,'grafanaStarted':False,'blackboxStarted':False}
    (run/'result.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8');print(json.dumps(report));return report['result']=='PASS'
if __name__=='__main__':
    result=main()
    if result is False: raise SystemExit(1)
