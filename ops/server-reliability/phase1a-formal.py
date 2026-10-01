"""Single-manifest Phase1A renderer, install-time PKI and owned rollback planner.

No service runtime imports this module. CLI is read-only unless --execute and
an isolated root or the exact future PC execution flag are both provided.
"""
import argparse
import copy
import datetime as dt
import hashlib
import ipaddress
import json
import os
import pathlib
import platform
import re
import struct
import subprocess
import ssl
import sys
import time
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[1]
CONTRACT = HERE / 'phase1a-formal-contract.json'


class Drift(RuntimeError):
    """Only public reason codes reach CLI output, never cryptographic bytes."""


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(path):
    return sha(pathlib.Path(path).read_bytes())


def read(path):
    return json.loads(pathlib.Path(path).read_text(encoding='utf-8-sig'))


def save_new(path, value):
    path = pathlib.Path(path)
    with path.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, indent=2, ensure_ascii=False)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())


def sid(name):
    return 'S-1-5-80-' + '-'.join(map(str, struct.unpack('<5I', hashlib.sha1(name.upper().encode('utf-16-le')).digest())))


def contract():
    m = read(CONTRACT)
    if m['schema'] != 'ghost-island.phase1a-formal-contract.v1':
        raise Drift('CONTRACT_SCHEMA')
    if [s['role'] for s in m['services']] != m['policy']['installOrder']:
        raise Drift('CONTRACT_SERVICE_ORDER')
    for service in m['services']:
        if sid(service['name']) != service['sid']:
            raise Drift('CONTRACT_SID')
    return m


def isolated(m, root, ident):
    """Only test entry point may substitute names/root; all policies stay equal."""
    out = copy.deepcopy(m)
    out['formalRoot'] = str(pathlib.Path(root).resolve())
    for service in out['services']:
        service['name'] = 'GI_TEST_FORMAL_POLICY_' + service['role'].upper() + '_' + ident
        service['sid'] = sid(service['name'])
    return out


def fenced(root, m, authorization=None):
    root = pathlib.Path(os.path.abspath(root))
    base = (REPO / '.local/observability').resolve()
    test = root.parent == base and re.fullmatch(r'formal-[0-9a-f]{32}', root.name)
    formal = str(root).lower() == contract()['formalRoot'].lower() and authorization == m['policy']['executionFlag']
    if not test and not formal:
        raise Drift('ROOT_AUTHORIZATION_FENCE')
    # A lexical root check alone does not fence junctions/symlinks.
    current = root
    while current.parent != current:
        if current.exists() and (current.is_symlink() or getattr(current.lstat(), 'st_file_attributes', 0) & 0x400):
            raise Drift('REPARSE_FENCE')
        current = current.parent
    return root


def capability(m):
    import cryptography
    if platform.python_version() != m['python']['version'] or cryptography.__version__ != m['python']['cryptography']:
        raise Drift('EXISTING_CRYPTO_VERSION_DRIFT')
    if pathlib.Path(sys.executable).resolve() != pathlib.Path(m['python']['path']).resolve():
        raise Drift('EXISTING_PYTHON_PATH_DRIFT')
    return {'python': platform.python_version(), 'cryptography': cryptography.__version__, 'source': 'EXISTING_ALREADY_PRESENT'}


def grants(m, readers=(), rights=None):
    result = [{'sid': s, 'rights': m['acl']['maintenanceRights']} for s in m['acl']['maintenanceSids']]
    result += [{'sid': s, 'rights': rights or m['acl']['privateRights']} for s in readers]
    return result


def acl_rows(m, root):
    root = pathlib.Path(root)
    sids = {s['role']: s['sid'] for s in m['services']}
    all_sids = list(sids.values())
    rows = {}
    def add(path, readers=(), rights=None):
        rows[str(path)] = {'path': str(path), 'grants': grants(m, readers, rights)}
    add(root, all_sids, m['acl']['appRights'])
    add(root / m['paths']['pki'], all_sids, m['acl']['appRights'])
    add(root / 'pki/trust', all_sids, m['acl']['appRights'])
    add(root / 'pki/ca-private')
    add(root / 'pki/servers', all_sids, m['acl']['appRights'])
    add(root / m['paths']['operator'])
    add(root / m['paths']['receipts'])
    for name in m['pki']['cas']:
        readers = all_sids if name != 'operator' else [sids['prom']]
        add(root / ('pki/trust/' + name + '-ca.pem'), readers, m['acl']['publicRights'])
        add(root / ('pki/ca-private/' + name + '-ca.key'))
    for leaf in m['pki']['leaves']:
        readers = [sids[leaf['owner']]] if leaf['owner'] else []
        base = root / leaf['path']
        add(base.parent, readers, m['acl']['appRights'])
        add(str(base) + '.pem', readers, m['acl']['publicRights'])
        add(str(base) + '.key', readers, m['acl']['privateRights'])
    return rows


def acl(m, root, rows, apply=False, authorization=None):
    root = fenced(root, m, authorization) if apply else pathlib.Path(root).resolve()
    # Request contains paths/SIDs only. Never key or PEM bytes.
    request = REPO / '.local/observability' / ('acl-request-' + uuid.uuid4().hex + '.json')
    save_new(request, {'root': str(root), 'authorization': authorization, 'rows': list(rows.values())})
    try:
        command = ['powershell.exe', '-NoProfile', '-NonInteractive', '-File', str(HERE / 'phase1a-formal-acl.ps1'), '-Request', str(request), '-Mode', 'Apply' if apply else 'Inspect']
        if apply:
            command.append('-Execute')
        environment = dict(os.environ)
        environment.pop('PSModulePath', None)  # PS5 must load its own .NET Framework modules.
        process = subprocess.run(command, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=40, creationflags=subprocess.CREATE_NO_WINDOW, env=environment)
        if process.returncode:
            raise Drift('ACL_OPERATION_FAILED')
        return {row['path']: row for row in json.loads(process.stdout)}
    finally:
        request.unlink()


def pki_paths(m, root):
    rows = []
    for name in m['pki']['cas']:
        rows.append({'id': name + '-ca', 'purpose': 'ca', 'issuer': name, 'cert': str(pathlib.Path(root) / ('pki/trust/' + name + '-ca.pem')), 'key': str(pathlib.Path(root) / ('pki/ca-private/' + name + '-ca.key'))})
    for leaf in m['pki']['leaves']:
        rows.append({**leaf, 'cert': str(pathlib.Path(root) / (leaf['path'] + '.pem')), 'key': str(pathlib.Path(root) / (leaf['path'] + '.key'))})
    return rows


def inventory(root, expected):
    """Bounded owned PKI/operator trees only; fail on foreign files or reparse."""
    found = set()
    for sub in ('pki', 'operator'):
        start = pathlib.Path(root) / sub
        if not start.exists():
            continue
        pending = [start]
        entries = 0
        while pending:
            directory = pending.pop()
            if directory.is_symlink() or getattr(directory.stat(), 'st_file_attributes', 0) & 0x400:
                raise Drift('PKI_REPARSE')
            for entry in directory.iterdir():
                entries += 1
                if entries > 64 or str(entry) not in expected:
                    raise Drift('PKI_FOREIGN_FILE_OR_DIRECTORY')
                if entry.is_symlink() or getattr(entry.stat(), 'st_file_attributes', 0) & 0x400:
                    raise Drift('PKI_REPARSE')
                if entry.is_dir():
                    pending.append(entry)
                else:
                    found.add(str(entry))
    return found


def validate_certificates(m, root):
    from cryptography import x509
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    now = dt.datetime.now(dt.timezone.utc)
    pairs = pki_paths(m, root)
    loaded = {}
    records = []
    for row in pairs:
        try:
            certificate = x509.load_pem_x509_certificate(pathlib.Path(row['cert']).read_bytes())
            key = serialization.load_pem_private_key(pathlib.Path(row['key']).read_bytes(), password=None)
            if not isinstance(key, rsa.RSAPrivateKey) or key.key_size != m['pki']['rsaBits']:
                raise Drift('PKI_KEY_TYPE')
            public = key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
            if certificate.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo) != public:
                raise Drift('PKI_KEY_MISMATCH')
            expected_subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'GhostIsland Phase1A ' + row['id'])])
            if certificate.subject != expected_subject:
                raise Drift('PKI_SUBJECT_ROLE')
            if certificate.not_valid_before_utc > now or certificate.not_valid_after_utc <= now:
                raise Drift('PKI_NOT_VALID_OR_EXPIRED')
            days = m['pki']['caValidityDays'] if row['purpose'] == 'ca' else m['pki']['leafValidityDays']
            if certificate.not_valid_after_utc - certificate.not_valid_before_utc != dt.timedelta(days=days, minutes=m['pki']['notBeforeSkewMinutes']):
                raise Drift('PKI_VALIDITY_POLICY')
            basic = certificate.extensions.get_extension_for_class(x509.BasicConstraints)
            usage = certificate.extensions.get_extension_for_class(x509.KeyUsage)
            if not basic.critical or basic.value.ca != (row['purpose'] == 'ca'):
                raise Drift('PKI_CA_ROLE')
            if usage.value.key_cert_sign != (row['purpose'] == 'ca') or usage.value.crl_sign != (row['purpose'] == 'ca'):
                raise Drift('PKI_KEY_USAGE')
            sans, eku = [], []
            if row['purpose'] == 'ca':
                if basic.value.path_length != 0 or certificate.issuer != certificate.subject:
                    raise Drift('PKI_CA_ISSUER')
                issuer = certificate
                try:
                    certificate.extensions.get_extension_for_class(x509.ExtendedKeyUsage)
                    raise Drift('PKI_CA_EKU')
                except x509.ExtensionNotFound:
                    pass
            else:
                issuer = loaded[row['issuer'] + '-ca']
                if certificate.issuer != issuer.subject:
                    raise Drift('PKI_WRONG_ISSUER')
                eku = list(certificate.extensions.get_extension_for_class(x509.ExtendedKeyUsage).value)
                wanted = ExtendedKeyUsageOID.SERVER_AUTH if row['purpose'] == 'serverAuth' else ExtendedKeyUsageOID.CLIENT_AUTH
                if eku != [wanted]:
                    raise Drift('PKI_WRONG_EKU')
                try:
                    san = certificate.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
                    sans = list(san)
                except x509.ExtensionNotFound:
                    sans = []
                wanted_sans = [x509.IPAddress(ipaddress.ip_address(s)) for s in m['pki']['serverSan']] if row['purpose'] == 'serverAuth' else []
                if sans != wanted_sans:
                    raise Drift('PKI_WRONG_SAN')
            issuer.public_key().verify(certificate.signature, certificate.tbs_certificate_bytes, padding.PKCS1v15(), certificate.signature_hash_algorithm)
            loaded[row['id']] = certificate
            records.append({**row, 'publicCertSha256': digest(row['cert']), 'privateKeyIdentitySha256': sha(public), 'privateFileSha256': digest(row['key']), 'subject': certificate.subject.rfc4514_string(), 'issuerSubject': certificate.issuer.rfc4514_string(), 'SAN': [str(s.value) for s in sans], 'EKU': [s.dotted_string for s in eku], 'notBefore': certificate.not_valid_before_utc.isoformat(), 'notAfter': certificate.not_valid_after_utc.isoformat(), 'daysRemaining': (certificate.not_valid_after_utc - now).total_seconds() / 86400})
        except Drift:
            raise
        except Exception:
            raise Drift('PKI_PARSE_OR_SIGNATURE_DRIFT') from None
    return records


def materialize(m, root, execute=False, authorization=None, verify_only=False, fail_after=None):
    capability(m)
    root = fenced(root, m, authorization) if execute else pathlib.Path(root).resolve()
    if fail_after is not None and str(root).lower() == contract()['formalRoot'].lower():
        raise Drift('TEST_INJECTION_FORMAL_DENIED')
    if not execute and not verify_only:
        return {'mode': 'DRY_RUN', 'root': str(root), 'planned': pki_paths(m, root), 'trustStoreMutation': False}
    expected_acl = acl_rows(m, root)
    pairs = pki_paths(m, root)
    expected_files = {row[k] for row in pairs for k in ('cert', 'key')}
    found = inventory(root, expected_acl)
    existing = any((root / sub).exists() for sub in ('pki', 'operator'))
    receipt_path = root / m['paths']['receipts'] / m['pki']['receiptName']
    if existing:
        if found != expected_files or not receipt_path.exists():
            raise Drift('PKI_PARTIAL_OR_MISSING_RECEIPT')
        records = validate_certificates(m, root)
        actual_acl = acl(m, root, {k: v for k, v in expected_acl.items() if pathlib.Path(k).exists()})
        original = read(receipt_path)
        if original['contractSha256'] != digest(CONTRACT) or original['root'] != str(root):
            raise Drift('PKI_RECEIPT_CONTRACT_DRIFT')
        old_files = {r['path']: r for r in original['files']}
        for path in expected_files:
            if path not in old_files or digest(path) != old_files[path]['sha256']:
                raise Drift('PKI_RECEIPT_HASH_DRIFT')
        for path, row in actual_acl.items():
            if not row['matches'] or path not in original['acl'] or row['sddl'] != original['acl'][path]['sddl']:
                raise Drift('PKI_ACL_DRIFT')
        return {**original, 'mode': 'REUSE_EXISTING_EXACT', 'records': records, 'files': [{**r, 'ownership': 'PREEXISTING'} for r in original['files']]}
    if receipt_path.exists():
        raise Drift('PKI_RECEIPT_WITHOUT_MATERIAL')
    if verify_only:
        raise Drift('PKI_VERIFY_MATERIAL_REQUIRED')
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    certificates, content = {}, {}
    for row in pairs:
        is_ca = row['purpose'] == 'ca'
        key = rsa.generate_private_key(public_exponent=65537, key_size=m['pki']['rsaBits'])
        subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'GhostIsland Phase1A ' + row['id'])])
        issuer_key, issuer_cert = (key, None) if is_ca else certificates[row['issuer'] + '-ca']
        builder = x509.CertificateBuilder().subject_name(subject).issuer_name(subject if is_ca else issuer_cert.subject).public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now - dt.timedelta(minutes=m['pki']['notBeforeSkewMinutes'])).not_valid_after(now + dt.timedelta(days=m['pki']['caValidityDays'] if is_ca else m['pki']['leafValidityDays'])).add_extension(x509.BasicConstraints(ca=is_ca, path_length=0 if is_ca else None), critical=True).add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=not is_ca, data_encipherment=False, key_agreement=False, key_cert_sign=is_ca, crl_sign=is_ca, encipher_only=False, decipher_only=False), critical=True).add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        if not is_ca:
            builder = builder.add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(issuer_key.public_key()), critical=False).add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH if row['purpose'] == 'serverAuth' else ExtendedKeyUsageOID.CLIENT_AUTH]), critical=False)
            if row['purpose'] == 'serverAuth':
                builder = builder.add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(s)) for s in m['pki']['serverSan']]), critical=False)
        certificate = builder.sign(issuer_key, hashes.SHA256())
        certificates[row['id']] = key, certificate
        content[row['cert']] = certificate.public_bytes(serialization.Encoding.PEM)
        content[row['key']] = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    root.mkdir(parents=True, exist_ok=True)
    # Parent directories start maintenance-only before any private material exists.
    directories = sorted({str(pathlib.Path(p).parent) for p in content} | {str(root / m['paths']['receipts'])}, key=lambda s: len(s))
    for directory in directories:
        pathlib.Path(directory).mkdir(parents=True, exist_ok=True)
    protected = {str(root): {'path': str(root), 'grants': grants(m)}}
    protected.update({p: {'path': p, 'grants': grants(m)} for p in directories})
    acl(m, root, protected, True, authorization)
    intent = root / m['paths']['receipts'] / 'phase1a-pki-intent.json'
    files = [{'path': p, 'sha256': sha(b), 'ownership': 'CREATED_THIS_INSTALL'} for p, b in content.items()]
    save_new(intent, {'schema': 'ghost-island.phase1a-pki-intent.v1', 'root': str(root), 'contractSha256': digest(CONTRACT), 'files': files})
    completed = []
    try:
        for path, data in content.items():
            with pathlib.Path(path).open('xb') as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            completed.append(next(r for r in files if r['path'] == path))
            acl(m, root, {path: expected_acl[path]}, True, authorization)
            if fail_after is not None and len(completed) == fail_after:
                raise Drift('ISOLATED_INJECTED_PKI_FAILURE')
        applied = acl(m, root, expected_acl, True, authorization)
        if not all(row['matches'] for row in applied.values()):
            raise Drift('PKI_ACL_APPLY_READBACK')
        records = validate_certificates(m, root)
        receipt = {'schema': 'ghost-island.phase1a-pki-receipt.v1', 'materialization_id': uuid.uuid4().hex, 'mode': 'CREATE_NEW_EXACT', 'root': str(root), 'contractSha256': digest(CONTRACT), 'at': now.isoformat(), 'capability': capability(m), 'trustStoreMutation': False, 'records': records, 'files': files, 'acl': applied, 'rotation': m['pki']['rotation']}
        save_new(receipt_path, receipt)
    except Exception:
        observed = acl(m, root, {r['path']: expected_acl[r['path']] for r in completed}) if completed else {}
        partial = {'schema': 'ghost-island.phase1a-pki-receipt.v1', 'root': str(root), 'contractSha256': digest(CONTRACT), 'mode': 'PARTIAL_FAILED', 'files': completed, 'acl': observed, 'trustStoreMutation': False}
        save_new(root / m['paths']['receipts'] / 'phase1a-pki-failure.json', partial)
        raise
    return receipt


def render(m, root):
    root = pathlib.Path(root)
    services = {s['role']: {**s, 'root': str(root / s['name']), 'app': str(root / s['name'] / m['layout']['app'])} for s in m['services']}
    leaves = {leaf['id']: leaf for leaf in m['pki']['leaves']}
    output = {}
    def leaf_path(name, extension):
        return str(root / (leaves[name]['path'] + extension))
    tls = {'ca_file': str(root / 'pki/trust/server-ca.pem'), 'cert_file': leaf_path('prom-client', '.pem'), 'key_file': leaf_path('prom-client', '.key'), 'insecure_skip_verify': m['pki']['insecureSkipVerify'], 'min_version': m['pki']['minTlsVersion']}
    # JSON is a YAML subset understood by the upstream YAML parsers; no extra dependency.
    for role, service in services.items():
        app = pathlib.Path(service['app'])
        web = {'tls_server_config': {'cert_file': leaf_path(role + '-server', '.pem'), 'key_file': leaf_path(role + '-server', '.key'), 'client_ca_file': str(root / ('pki/trust/' + m['pki']['serverClientTrust'][role] + '-ca.pem')), 'client_auth_type': m['pki']['clientAuth'], 'min_version': m['pki']['minTlsVersion']}}
        output[str(app / m['layout']['webConfig'])] = json.dumps(web, indent=2) + '\n'
        flags = ['--web.listen-address=127.0.0.1:' + str(service['port']), '--web.config.file=' + str(app / m['layout']['webConfig'])]
        if role == 'winexp':
            flags += ['--collectors.enabled=' + ','.join(m['exporter']['collectors']), '--collector.process.include=' + m['exporter']['processInclude'], '--no-collector.process.cmdline', '--collector.service.include=' + m['exporter']['serviceInclude']]
        elif role == 'blackbox':
            flags += ['--config.file=' + str(app / 'blackbox.yml')]
            output[str(app / 'blackbox.yml')] = json.dumps({'modules': m['blackboxModules']}, indent=2) + '\n'
        else:
            flags += ['--config.file=' + str(app / 'prometheus.yml'), '--storage.tsdb.path=' + str(pathlib.Path(service['root']) / m['layout']['data']), '--storage.tsdb.retention.time=' + m['prometheus']['retentionTime'], '--storage.tsdb.retention.size=' + m['prometheus']['retentionSize'], '--no-web.enable-lifecycle', '--no-web.enable-admin-api', '--no-web.enable-remote-write-receiver']
            prom = m['prometheus']
            jobs = [{'job_name': 'windows', 'scheme': 'https', 'sample_limit': prom['sampleLimit'], 'label_limit': prom['labelLimit'], 'body_size_limit': prom['bodyLimit'], 'static_configs': [{'targets': ['127.0.0.1:' + str(services['winexp']['port'])]}], 'tls_config': tls, 'metric_relabel_configs': [{'action': 'labeldrop', 'regex': prom['cmdlineLabelDrop']}]}]
            for target in m['targets']:
                jobs.append({'job_name': target['job'], 'scheme': 'https', 'metrics_path': '/probe', 'sample_limit': prom['probeSampleLimit'], 'label_limit': prom['labelLimit'], 'body_size_limit': prom['bodyLimit'], 'params': {'module': [target['module']], 'target': [target['target']]}, 'static_configs': [{'targets': ['127.0.0.1:' + str(services['blackbox']['port'])]}], 'tls_config': tls})
            output[str(app / 'prometheus.yml')] = json.dumps({'global': {'scrape_interval': prom['scrapeInterval'], 'evaluation_interval': prom['scrapeInterval'], 'scrape_timeout': prom['scrapeTimeout']}, 'rule_files': [], 'alerting': {'alertmanagers': []}, 'scrape_configs': jobs}, indent=2) + '\n'
        service['flags'] = flags
        tree = ET.Element('service')
        for tag, text in [('id', service['name']), ('name', service['name']), ('description', 'GhostIsland Phase1A shadow ' + role), ('executable', str(app / service['executable'])), ('arguments', subprocess.list2cmdline(flags)), ('workingdirectory', service['root']), ('startmode', m['policy']['startmode']), ('stoptimeout', m['policy']['stopTimeout']), ('logpath', str(pathlib.Path(service['root']) / m['layout']['logs'])), ('securityDescriptor', m['policy']['serviceSddl'])]:
            ET.SubElement(tree, tag).text = text
        account = ET.SubElement(tree, 'serviceaccount')
        for tag, text in [('domain', 'NT SERVICE'), ('user', service['name']), ('allowservicelogon', 'false')]:
            ET.SubElement(account, tag).text = text
        ET.SubElement(tree, 'onfailure', {'action': m['policy']['onfailure']})
        log = ET.SubElement(tree, 'log', {'mode': 'roll-by-size'})
        ET.SubElement(log, 'sizeThreshold').text = str(m['policy']['logSizeKiB'])
        ET.SubElement(log, 'keepFiles').text = str(m['policy']['logKeepFiles'])
        output[str(app / m['layout']['wrapperConfig'])] = ET.tostring(tree, encoding='unicode') + '\n'
    return {'schema': 'ghost-island.phase1a-install-plan.v1', 'root': str(root), 'contractSha256': digest(CONTRACT), 'policy': m['policy'], 'services': list(services.values()), 'files': [{'path': p, 'sha256': sha(t.encode()), 'content': t} for p, t in output.items()]}


def rollback_plan(receipt, accepted=False, m=None):
    """Read-only all-or-nothing file deletion plan; never recursively purge data."""
    if accepted:
        raise Drift('ACCEPTED_PKI_MUST_BE_PRESERVED')
    m = m or contract()
    root = pathlib.Path(os.path.abspath(receipt['root']))
    if receipt.get('contractSha256') != digest(CONTRACT):
        raise Drift('ROLLBACK_RECEIPT_FENCE')
    expected = {**acl_rows(m, root), **stage_acl_rows(m, root)}
    actual_acl = acl(m, root, {r['path']: expected[r['path']] for r in receipt['files'] if r['ownership'] == 'CREATED_THIS_INSTALL'}) if receipt.get('acl') else {}
    remove = []
    for row in receipt['files']:
        path = pathlib.Path(os.path.abspath(row['path']))
        if root not in path.parents or str(path) not in expected:
            raise Drift('ROLLBACK_PATH_FENCE')
        if row['ownership'] == 'PREEXISTING':
            continue
        current = path
        while current != root.parent:
            if not current.exists() or current.is_symlink() or getattr(current.lstat(), 'st_file_attributes', 0) & 0x400:
                raise Drift('ROLLBACK_PATH_FENCE')
            current = current.parent
        if row['ownership'] != 'CREATED_THIS_INSTALL' or digest(path) != row['sha256']:
            raise Drift('ROLLBACK_HASH_OR_OWNERSHIP_DRIFT')
        if 'acl' in receipt:
            old = receipt['acl'].get(str(path))
            if not old or not actual_acl[str(path)]['matches'] or actual_acl[str(path)]['sddl'] != old['sddl']:
                raise Drift('ROLLBACK_ACL_DRIFT')
        remove.append(str(path))
    return {'removeFiles': remove, 'preserveData': True, 'preserveEvidence': True, 'deleteReused': False}


def stage_acl_rows(m, root):
    rows = {}
    for service in render(m, root)['services']:
        base = pathlib.Path(service['root'])
        paths = [base, base / m['layout']['app']]
        paths += [pathlib.Path(r['path']) for r in render(m, root)['files'] if pathlib.Path(r['path']).parent == base / m['layout']['app']]
        paths += [base / m['layout']['app'] / service['executable'], base / m['layout']['app'] / m['layout']['wrapper']]
        for path in paths:
            rows[str(path)] = {'path': str(path), 'grants': grants(m, [service['sid']], m['acl']['appRights'])}
        for label in ('data', 'logs'):
            path = base / m['layout'][label]
            rows[str(path)] = {'path': str(path), 'grants': grants(m, [service['sid']], m['acl']['dataRights'])}
    return rows


def stage(m, root, authorization=None, fail_after=None):
    """Exclusive static files, exact reuse, no rewriting of existing app/data ACLs."""
    root = fenced(root, m, authorization)
    if fail_after is not None and root == pathlib.Path(contract()['formalRoot']):
        raise Drift('TEST_INJECTION_FORMAL_DENIED')
    plan = render(m, root)
    files = [{'path': row['path'], 'sha256': row['sha256'], 'content': row['content'].encode()} for row in plan['files']]
    for s in plan['services']:
        for src, destination in [(s, s['executable']), (m['wrapper'], m['layout']['wrapper'])]:
            source = REPO / src['source']
            if not source.is_file() or digest(source) != src['sha256']:
                raise Drift('ARTIFACT_HASH_DRIFT')
            files.append({'path': str(pathlib.Path(s['app']) / destination), 'sha256': src['sha256'], 'source': str(source)})
    expected = stage_acl_rows(m, root)
    receipt_path = root / m['paths']['receipts'] / 'phase1a-stage-receipt.json'
    existing = any(pathlib.Path(row['path']).exists() for row in files)
    for service in plan['services']:
        app = pathlib.Path(service['app'])
        if app.exists() and {str(p) for p in app.iterdir()} != {row['path'] for row in files if pathlib.Path(row['path']).parent == app}:
            raise Drift('STAGE_PARTIAL_OR_FOREIGN_APP')
    if existing or receipt_path.exists():
        if not receipt_path.exists() or not all(pathlib.Path(row['path']).is_file() for row in files):
            raise Drift('STAGE_PARTIAL_OR_MISSING_RECEIPT')
        original = read(receipt_path)
        if original['contractSha256'] != digest(CONTRACT) or original['root'] != str(root):
            raise Drift('STAGE_RECEIPT_DRIFT')
        original_files = {r['path']: r for r in original['files']}
        actual = acl(m, root, expected)
        for row in files:
            if row['path'] not in original_files or digest(row['path']) != row['sha256'] or original_files[row['path']]['sha256'] != row['sha256']:
                raise Drift('STAGE_HASH_DRIFT')
        if any(not a['matches'] or a['sddl'] != original['acl'].get(p, {}).get('sddl') for p, a in actual.items()):
            raise Drift('STAGE_ACL_DRIFT')
        return {**original, 'mode': 'REUSE_EXISTING_EXACT', 'files': [{**r, 'ownership': 'PREEXISTING'} for r in original['files']]}
    for s in plan['services']:
        if pathlib.Path(s['root']).exists():
            raise Drift('STAGE_PREEXISTING_SERVICE_DIRECTORY')
    created = []
    for s in plan['services']:
        for path in [s['root'], s['app'], str(pathlib.Path(s['root']) / m['layout']['data']), str(pathlib.Path(s['root']) / m['layout']['logs'])]:
            pathlib.Path(path).mkdir()
            acl(m, root, {path: expected[path]}, True, authorization)
    intent = {'schema': 'ghost-island.phase1a-stage-intent.v1', 'root': str(root), 'contractSha256': digest(CONTRACT), 'files': [{k: v for k, v in r.items() if k not in ('content', 'source')} for r in files]}
    save_new(root / m['paths']['receipts'] / 'phase1a-stage-intent.json', intent)
    try:
        for row in files:
            data = row.get('content') if 'content' in row else pathlib.Path(row['source']).read_bytes()
            if sha(data) != row['sha256']:
                raise Drift('ARTIFACT_CHANGED_DURING_STAGE')
            with pathlib.Path(row['path']).open('xb') as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            created.append({'path': row['path'], 'sha256': row['sha256'], 'ownership': 'CREATED_THIS_INSTALL'})
            acl(m, root, {row['path']: expected[row['path']]}, True, authorization)
            if fail_after is not None and len(created) == fail_after:
                raise Drift('ISOLATED_INJECTED_STAGE_FAILURE')
    except Exception:
        # No blind cleanup. Persist exact completed paths/ACLs for the owned rollback.
        applied = acl(m, root, {r['path']: expected[r['path']] for r in created}) if created else {}
        partial = {'schema': 'ghost-island.phase1a-stage-receipt.v1', 'root': str(root), 'contractSha256': digest(CONTRACT), 'mode': 'PARTIAL_FAILED', 'files': created, 'acl': applied}
        save_new(root / m['paths']['receipts'] / 'phase1a-stage-failure.json', partial)
        raise
    applied = acl(m, root, expected)
    if not all(a['matches'] for a in applied.values()):
        raise Drift('STAGE_ACL_READBACK')
    receipt = {'schema': 'ghost-island.phase1a-stage-receipt.v1', 'root': str(root), 'contractSha256': digest(CONTRACT), 'mode': 'CREATE_NEW_EXACT', 'files': created, 'acl': applied}
    save_new(receipt_path, receipt)
    return receipt


def rollback_files(m, receipts, accepted=False, authorization=None):
    if not receipts:
        return {'removed': [], 'preserveData': True, 'preserveEvidence': True}
    root = fenced(receipts[0]['root'], m, authorization)
    if any(r['root'] != str(root) or r['contractSha256'] != digest(CONTRACT) for r in receipts):
        raise Drift('ROLLBACK_RECEIPT_FENCE')
    # Validate the entire set before unlinking the first file.
    paths = [p for r in receipts for p in rollback_plan(r, accepted, m)['removeFiles']]
    if len(paths) != len(set(paths)):
        raise Drift('ROLLBACK_DUPLICATE_PATH')
    for path in paths:
        pathlib.Path(path).unlink()
    return {'removed': paths, 'preserveData': True, 'preserveEvidence': True, 'deleteReused': False}


def guard(m, production_root=None, formatter_override=None):
    """Fresh read only, never claims/reconciles KRM. Unknown state is blocking."""
    root = pathlib.Path(production_root or m['guard']['productionRoot']).resolve()
    g = m['guard']
    state_path = root / g['statePath']
    before = digest(state_path)
    state = read(state_path)
    terminal = state.get('latest_deployment_transaction_state', {})
    if terminal.get('status') not in g['terminal'] or state.get('production_drift') != 'CLOSED' or state.get('pending_krm_transaction') is not None or state.get('deployment_lease') not in ('RELEASED', None):
        raise Drift('SERIALIZATION_STATE_ACTIVE_OR_UNKNOWN')
    for blocked in [g['leasePath'], g['pendingPath']] + g['competingLocks']:
        if (root / blocked).exists():
            raise Drift('SERIALIZATION_LEASE_PENDING_OR_LOCK_PRESENT')
    transactions = root / g['transactionsPath']
    if not transactions.is_dir():
        raise Drift('SERIALIZATION_EXECUTOR_SCOPE_MISSING')
    folders = list(transactions.iterdir())
    if len(folders) > 256:
        raise Drift('SERIALIZATION_EXECUTOR_SCOPE_LIMIT')
    pins = {p['path']: p for p in g['acceptedHistoricalJournals']}
    snapshot = {}
    entry_snapshot = {}
    # Check every transaction directory, including any new successor. Historical
    # APPLIED/ABORTED journals are accepted only at their sealed baseline hashes.
    for folder in folders:
        if not folder.is_dir() or folder.is_symlink() or getattr(folder.stat(), 'st_file_attributes', 0) & 0x400:
            raise Drift('SERIALIZATION_FOREIGN_ENTRY')
        entries = list(folder.iterdir())
        entry_snapshot[str(folder)] = {p.name for p in entries}
        if len(entries) > 256:
            raise Drift('SERIALIZATION_TRANSACTION_SCOPE_LIMIT')
        for entry in entries:
            if entry.name.startswith('abandoned-lock-'):
                continue
            if entry.name in g['executorClaimBasenames'] or re.search(r'(executor|execution).*(lock|claim)|(lock|claim).*(executor|execution)', entry.name, re.I):
                raise Drift('SERIALIZATION_EXECUTOR_CLAIM_PRESENT')
        journal = folder / 'journal.json'
        if journal.exists():
            j = read(journal)
            relative = journal.relative_to(root).as_posix()
            snapshot[str(journal)] = digest(journal)
            pin = pins.get(relative)
            historical = pin and pin['status'] == j.get('status') and pin['sha256'] == snapshot[str(journal)]
            if (j.get('status') not in g['terminal'] and not historical) or j.get('executor_claim') or j.get('active_executor_claim'):
                raise Drift('SERIALIZATION_NONTERMINAL_JOURNAL')
            if j.get('status') == 'FAILED_CLOSED':
                for key in ('failed_closure', 'terminal_receipt'):
                    ref = j.get(key, {})
                    path = pathlib.Path(os.path.abspath(root / ref.get('path', '')))
                    if folder not in path.parents or not re.fullmatch('[0-9a-fA-F]{64}', ref.get('sha256', '')) or digest(path).lower() != ref['sha256'].lower():
                        raise Drift('SERIALIZATION_FAILED_CLOSURE_PROOF_DRIFT')
                    snapshot[str(path)] = digest(path)
                terminal_proof = read(root / j['terminal_receipt']['path'])
                if terminal_proof.get('result') != 'FAILED_CLOSED' or terminal_proof.get('transaction_id') != folder.name or terminal_proof.get('receipt') != j['failed_closure']:
                    raise Drift('SERIALIZATION_FAILED_CLOSURE_IDENTITY')
        elif (folder / 'handoff.intent.json').exists():
            raise Drift('SERIALIZATION_UNKNOWN_HANDOFF_TRANSACTION')
    latest_id = terminal.get('transaction_id')
    if not isinstance(latest_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', latest_id):
        raise Drift('SERIALIZATION_TERMINAL_IDENTITY_MISSING')
    latest = read(transactions / latest_id / 'journal.json')
    if latest.get('transaction_id') != latest_id or latest.get('status') != terminal['status']:
        raise Drift('SERIALIZATION_TERMINAL_IDENTITY_DRIFT')
    if state.get('baseline_mode') != 'GITHUB_FIRST' or not re.fullmatch('[0-9a-f]{40}', state.get('current_web_git_sha', '')):
        raise Drift('PRODUCT_PROVENANCE_UNKNOWN')
    product_id = state.get('current_deploy_id', '')
    if not re.fullmatch(r'[A-Za-z0-9_-]+', product_id):
        raise Drift('PRODUCT_IDENTITY_DRIFT')
    product_folder = transactions / product_id
    product_journal = read(product_folder / 'journal.json')
    ref = product_journal.get('final_receipt', {})
    receipt_path = root / ref.get('path', '')
    if product_journal.get('transaction_id') != product_id or product_journal.get('status') != 'FINALIZED' or ref.get('path') != state.get('last_deploy_receipt') or receipt_path != product_folder / 'final-receipt.json' or not re.fullmatch('[0-9a-fA-F]{64}', ref.get('sha256', '')) or digest(receipt_path).lower() != ref['sha256'].lower():
        raise Drift('PRODUCT_FINAL_RECEIPT_DRIFT')
    closed_path = product_folder / 'closed.json'
    closed = read(closed_path)
    proof = read(receipt_path)
    if closed.get('status') != 'CLOSED' or closed.get('transaction_id') != product_id or closed.get('final_receipt_sha256', '').lower() != ref['sha256'].lower() or proof.get('result') != 'PROMOTED' or proof.get('transaction_id') != product_id or proof.get('deploy_id') != product_id or proof.get('web_git_sha') != state['current_web_git_sha']:
        raise Drift('PRODUCT_CLOSED_RECEIPT_IDENTITY_DRIFT')
    if terminal['status'] == 'FINALIZED' and (latest_id != product_id or terminal.get('receipt_sha256', '').lower() != ref['sha256'].lower()):
        raise Drift('SERIALIZATION_STATE_RECEIPT_BINDING_DRIFT')
    snapshot[str(receipt_path)] = digest(receipt_path)
    snapshot[str(closed_path)] = digest(closed_path)
    required_hash = (formatter_override or {}).get('sha256', g['formatterSha256'])
    required_path = (formatter_override or {}).get('path', g['formatterPath'])
    # Future PC authorization can identify a reviewed formatter successor hash.
    if required_path != g['formatterPath'] or not re.fullmatch('[0-9a-fA-F]{64}', required_hash) or digest(root / required_path).lower() != required_hash.lower():
        raise Drift('PRODUCT_FORMATTER_CAPABILITY_DRIFT')
    if digest(state_path) != before or any(digest(p) != h for p, h in snapshot.items()) or any({p.name for p in pathlib.Path(d).iterdir()} != names for d, names in entry_snapshot.items()) or set(p.name for p in transactions.iterdir()) != set(p.name for p in folders) or any((root / p).exists() for p in [g['leasePath'], g['pendingPath']] + g['competingLocks']):
        raise Drift('SERIALIZATION_CONCURRENT_DRIFT')
    return {'stateSha256': before, 'product': state['current_deploy_id'], 'transaction': terminal['status'], 'lease': 'ABSENT', 'pending': None, 'drift': 'CLOSED', 'activeExecutorClaim': 'NONE_IN_BOUNDED_CANONICAL_TRANSACTION_SCOPE', 'formatterSha256': required_hash, 'root': str(root)}


def acceptance(m, root):
    """Operator-role queries only; no commands/mutations and no Prom client key."""
    root = pathlib.Path(root)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.check_hostname = True
    context.verify_mode = ssl.CERT_REQUIRED
    context.load_verify_locations(str(root / 'pki/trust/server-ca.pem'))
    operator = next(r for r in m['pki']['leaves'] if r['id'] == 'operator-client')
    context.load_cert_chain(str(root / (operator['path'] + '.pem')), str(root / (operator['path'] + '.key')))
    port = next(s['port'] for s in m['services'] if s['role'] == 'prom')
    def query(path):
        with urllib.request.urlopen('https://127.0.0.1:' + str(port) + path, context=context, timeout=8) as response:
            body = response.read(5_000_001)
            if len(body) > 5_000_000:
                raise Drift('OPERATOR_RESPONSE_LIMIT')
            return json.loads(body)
    deadline = time.monotonic() + m['policy']['acceptance']['deadlineSeconds']
    while True:
        try:
            targets = query('/api/v1/targets')['data']['activeTargets']
            expected_jobs = {'windows'} | {t['job'] for t in m['targets']}
            if len(targets) != m['policy']['acceptance']['expectedTargets'] or {t['labels']['job'] for t in targets} != expected_jobs or any(t['health'] != 'up' for t in targets):
                raise Drift('ACCEPTANCE_TARGETS_NOT_READY')
            q = lambda expression: query('/api/v1/query?query=' + urllib.parse.quote(expression))['data']['result']
            probes = q('probe_success')
            cpu = q('windows_cpu_time_total')
            stored = q('{cmdline=~".+"}')
            if len(probes) != len(m['targets']) or any(float(r['value'][1]) != 1 for r in probes) or not cpu or stored:
                raise Drift('ACCEPTANCE_INGEST_PROBE_OR_CMDLINE')
            return {'result': 'PASS', 'targets': len(targets), 'probes': len(probes), 'realCpuSeries': len(cpu), 'storedNonemptyCmdline': len(stored), 'operatorRole': 'DEDICATED_OPERATOR_CA', 'mutations': 0}
        except Exception:
            if time.monotonic() >= deadline:
                raise Drift('BOUNDED_OPERATOR_ACCEPTANCE_FAILED') from None
            time.sleep(m['policy']['acceptance']['intervalSeconds'])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['capability', 'plan', 'pki', 'verify-pki', 'guard', 'stage', 'verify-stage', 'rollback-plan', 'rollback-files', 'acceptance'])
    parser.add_argument('--root')
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--authorization')
    parser.add_argument('--output')
    parser.add_argument('--request')
    parser.add_argument('--formatter-sha256')
    args = parser.parse_args()
    m = contract()
    root = args.root or m['formalRoot']
    try:
        if args.action == 'capability':
            result = capability(m)
        elif args.action == 'plan':
            result = render(m, root)
        elif args.action == 'pki':
            result = materialize(m, root, args.execute, args.authorization)
        elif args.action == 'verify-pki':
            result = materialize(m, root, verify_only=True)
        elif args.action == 'guard':
            result = guard(m, formatter_override={'path': m['guard']['formatterPath'], 'sha256': args.formatter_sha256} if args.formatter_sha256 else None)
        elif args.action in ('stage', 'verify-stage'):
            if args.action == 'stage' and not args.execute:
                result = {'mode': 'DRY_RUN', 'plan': render(m, root)}
            else:
                if args.action == 'verify-stage' and not (pathlib.Path(root) / m['paths']['receipts'] / 'phase1a-stage-receipt.json').exists():
                    raise Drift('STAGE_VERIFY_RECEIPT_REQUIRED')
                result = stage(m, root, args.authorization)
        elif args.action in ('rollback-plan', 'rollback-files'):
            request = read(args.request)
            if args.action == 'rollback-files' and args.execute:
                result = rollback_files(m, request['receipts'], request.get('accepted', False), args.authorization)
            else:
                result = {'plans': [rollback_plan(r, request.get('accepted', False), m) for r in request['receipts']]}
        else:
            result = acceptance(m, root)
        if args.output:
            # Output paths are always source-worktree evidence, never implicit Production.
            target = pathlib.Path(args.output).resolve()
            base = (REPO / '.local/observability').resolve()
            if base not in target.parents:
                raise Drift('OUTPUT_EVIDENCE_FENCE')
            save_new(target, result)
        print(json.dumps(result))
    except Drift as error:
        print(json.dumps({'result': 'HARD_STOP_DRIFT', 'reason': str(error)}))
        return 2
    except Exception:
        print(json.dumps({'result': 'HARD_STOP_DRIFT', 'reason': 'UNEXPECTED_ERROR_PRIVATE_DETAILS_SUPPRESSED'}))
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
