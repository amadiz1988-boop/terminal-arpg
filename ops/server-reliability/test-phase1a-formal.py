"""Bounded disposable PKI/manifest/guard/rollback tests. No formal execution."""
import copy
import datetime as dt
import importlib.util
import ipaddress
import json
import os
import pathlib
import subprocess
import sys
import uuid
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location('formal', pathlib.Path(__file__).with_name('phase1a-formal.py'))
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)


def main():
    if '--execute' not in sys.argv:
        print(json.dumps({'mode': 'DRY_RUN', 'formalExecution': False}))
        return 0
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.x509.oid import ExtendedKeyUsageOID
    ident = uuid.uuid4().hex
    root = f.REPO / '.local/observability' / ('formal-' + ident)
    m = f.isolated(f.contract(), root, ident)
    rows = []
    def check(name, passed, detail=''):
        rows.append({'name': name, 'result': 'PASS' if passed else 'FAIL', 'detail': detail})
        if not passed:
            raise AssertionError(name)
    def denied(name, action, reason=None):
        try:
            action()
        except f.Drift as error:
            check(name, reason is None or str(error) == reason, str(error))
            return
        check(name, False, 'Unexpected acceptance')
    def trust():
        command = "@('Cert:\\LocalMachine\\Root','Cert:\\CurrentUser\\Root')|ForEach-Object {Get-ChildItem -LiteralPath $_|Select-Object -ExpandProperty Thumbprint}|Sort-Object"
        env = dict(os.environ)
        env.pop('PSModulePath', None)
        r = subprocess.run(['powershell.exe', '-NoProfile', '-Command', command], capture_output=True, check=True, env=env)
        return f.sha(r.stdout)
    stores_before = trust()
    receipt = f.materialize(m, root, True)
    check('fresh_create', receipt['mode'] == 'CREATE_NEW_EXACT' and len(receipt['records']) == 8)
    reused = f.materialize(m, root, True)
    check('exact_reuse', reused['mode'] == 'REUSE_EXISTING_EXACT' and all(p['ownership'] == 'PREEXISTING' for p in reused['files']))
    check('reuse_bytes_identity', receipt['files'] == [{**p, 'ownership': 'CREATED_THIS_INSTALL'} for p in reused['files']])
    check('owned_rollback_exact', len(f.rollback_plan(receipt, m=m)['removeFiles']) == 16)
    check('reuse_rollback_preserves', not f.rollback_plan(reused, m=m)['removeFiles'])
    denied('accepted_pki_preserved', lambda: f.rollback_plan(receipt, True, m))
    pair = f.pki_paths(m, root)[3]
    cert_path, key_path = pathlib.Path(pair['cert']), pathlib.Path(pair['key'])
    original_cert, original_key = cert_path.read_bytes(), key_path.read_bytes()
    for kind, path in [('partial_cert', cert_path), ('partial_key', key_path)]:
        moved = root / 'receipts' / (path.name + '.held')
        path.rename(moved)
        try:
            denied(kind, lambda: f.materialize(m, root, True), 'PKI_PARTIAL_OR_MISSING_RECEIPT')
        finally:
            moved.rename(path)
    key_path.write_bytes(pathlib.Path(f.pki_paths(m, root)[4]['key']).read_bytes())
    try:
        denied('key_mismatch', lambda: f.materialize(m, root, True), 'PKI_KEY_MISMATCH')
    finally:
        key_path.write_bytes(original_key)
    certificate = x509.load_pem_x509_certificate(original_cert)
    server_ca = f.pki_paths(m, root)[0]
    issuer_cert = x509.load_pem_x509_certificate(pathlib.Path(server_ca['cert']).read_bytes())
    issuer_key = serialization.load_pem_private_key(pathlib.Path(server_ca['key']).read_bytes(), None)
    def replacement(kind):
        now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
        end = now - dt.timedelta(days=1) if kind == 'expired_leaf' else now + dt.timedelta(days=m['pki']['leafValidityDays'])
        start = end - dt.timedelta(days=m['pki']['leafValidityDays'], minutes=m['pki']['notBeforeSkewMinutes'])
        issuing = issuer_cert
        signing = issuer_key
        if kind == 'wrong_issuer':
            issuing = x509.load_pem_x509_certificate(pathlib.Path(f.pki_paths(m, root)[1]['cert']).read_bytes())
            signing = serialization.load_pem_private_key(pathlib.Path(f.pki_paths(m, root)[1]['key']).read_bytes(), None)
        builder = x509.CertificateBuilder().subject_name(certificate.subject).issuer_name(issuing.subject).public_key(certificate.public_key()).serial_number(x509.random_serial_number()).not_valid_before(start).not_valid_after(end)
        for extension in certificate.extensions:
            value = extension.value
            if kind == 'wrong_SAN' and isinstance(value, x509.SubjectAlternativeName):
                value = x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.2'))])
            if kind == 'wrong_EKU' and isinstance(value, x509.ExtendedKeyUsage):
                value = x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH])
            builder = builder.add_extension(value, extension.critical)
        return builder.sign(signing, hashes.SHA256()).public_bytes(serialization.Encoding.PEM)
    for kind, reason in [('wrong_issuer', 'PKI_WRONG_ISSUER'), ('wrong_SAN', 'PKI_WRONG_SAN'), ('wrong_EKU', 'PKI_WRONG_EKU'), ('expired_leaf', 'PKI_NOT_VALID_OR_EXPIRED')]:
        cert_path.write_bytes(replacement(kind))
        try:
            denied(kind, lambda: f.materialize(m, root, True), reason)
        finally:
            cert_path.write_bytes(original_cert)
    foreign = root / 'pki/foreign-secret.key'
    foreign.write_bytes(b'fixture-not-a-private-key')
    try:
        denied('foreign_extra_secret', lambda: f.materialize(m, root, True), 'PKI_FOREIGN_FILE_OR_DIRECTORY')
    finally:
        foreign.unlink()
    expected_acl = f.acl_rows(m, root)
    bad_acl = {str(key_path): {'path': str(key_path), 'grants': f.grants(m, ['S-1-5-32-545'])}}
    f.acl(m, root, bad_acl, True)
    try:
        denied('acl_drift', lambda: f.materialize(m, root, True), 'PKI_ACL_DRIFT')
        denied('rollback_acl_drift', lambda: f.rollback_plan(receipt, m=m), 'ROLLBACK_ACL_DRIFT')
    finally:
        f.acl(m, root, {str(key_path): expected_acl[str(key_path)]}, True)
    key_path.write_bytes(original_key + b'\n')
    try:
        denied('rollback_hash_drift', lambda: f.rollback_plan(receipt, m=m), 'ROLLBACK_HASH_OR_OWNERSHIP_DRIFT')
    finally:
        key_path.write_bytes(original_key)
    check('restored_exact_reuse', f.materialize(m, root, True)['mode'] == 'REUSE_EXISTING_EXACT')
    plan = f.render(m, root)
    for service in plan['services']:
        app = pathlib.Path(service['app'])
        app.mkdir(parents=True)
        for folder in ('data', 'logs'):
            (pathlib.Path(service['root']) / folder).mkdir()
        xml = ET.fromstring(next(p['content'] for p in plan['files'] if p['path'] == str(app / 'wrapper.xml')))
        check(service['role'] + '_formal_xml_policy', xml.findtext('id') == service['name'] and xml.findtext('startmode') == 'Automatic' and [p.attrib for p in xml.findall('onfailure')] == [{'action': 'none'}] and not xml.findall('depend') and xml.findtext('serviceaccount/user') == service['name'] and xml.findtext('serviceaccount/domain') == 'NT SERVICE' and '--web.listen-address=127.0.0.1:' + str(service['port']) in xml.findtext('arguments'))
    for row in plan['files']:
        pathlib.Path(row['path']).write_text(row['content'], encoding='utf-8')
    prom = next(s for s in plan['services'] if s['role'] == 'prom')
    promtool = f.REPO / m['promtool']['source']
    check('promtool_hash', f.digest(promtool) == m['promtool']['sha256'])
    checked = subprocess.run([str(promtool), 'check', 'config', str(pathlib.Path(prom['app']) / 'prometheus.yml')], capture_output=True, text=True)
    check('upstream_promtool_configuration', checked.returncode == 0, checked.stdout.strip())
    scrape = json.loads(next(r['content'] for r in plan['files'] if r['path'].endswith('prometheus.yml')))
    check('five_fixed_tls_targets', len(scrape['scrape_configs']) == 5 and all(j['tls_config']['min_version'] == 'TLS12' and j['tls_config']['insecure_skip_verify'] is False for j in scrape['scrape_configs']))
    check('cmdline_labeldrop', scrape['scrape_configs'][0]['metric_relabel_configs'] == [{'action': 'labeldrop', 'regex': '^cmdline$'}])
    # Real filesystem guard fixtures preserve successor capability, never modify KRM.
    production = root / 'guard-fixture'
    state_path = production / m['guard']['statePath']
    state_path.parent.mkdir(parents=True)
    tx = production / m['guard']['transactionsPath'] / 'successor'
    tx.mkdir(parents=True)
    formatter = production / m['guard']['formatterPath']
    formatter.parent.mkdir(parents=True)
    formatter.write_text('PC-reviewed-successor-fixture', encoding='utf-8')
    override = {'path': m['guard']['formatterPath'], 'sha256': f.digest(formatter)}
    final_path = tx / 'final-receipt.json'
    final_path.write_text(json.dumps({'result': 'PROMOTED', 'transaction_id': 'successor', 'deploy_id': 'successor', 'web_git_sha': 'a' * 40}), encoding='utf-8')
    final_ref = {'path': final_path.relative_to(production).as_posix(), 'sha256': f.digest(final_path)}
    (tx / 'closed.json').write_text(json.dumps({'status': 'CLOSED', 'transaction_id': 'successor', 'final_receipt_sha256': final_ref['sha256']}), encoding='utf-8')
    state = {'latest_deployment_transaction_state': {'transaction_id': 'successor', 'status': 'FINALIZED', 'receipt_sha256': final_ref['sha256']}, 'last_deploy_receipt': final_ref['path'], 'production_drift': 'CLOSED', 'pending_krm_transaction': None, 'deployment_lease': 'RELEASED', 'baseline_mode': 'GITHUB_FIRST', 'current_web_git_sha': 'a' * 40, 'current_deploy_id': 'successor'}
    def write_state():
        state_path.write_text(json.dumps(state), encoding='utf-8')
    write_state()
    (tx / 'journal.json').write_text(json.dumps({'transaction_id': 'successor', 'status': 'FINALIZED', 'final_receipt': final_ref}), encoding='utf-8')
    check('guard_terminal_successor', f.guard(m, production, override)['product'] == 'successor')
    for field, value in [('deployment_lease', 'ACTIVE'), ('pending_krm_transaction', 'other'), ('production_drift', 'OPEN'), ('latest_deployment_transaction_state', {'status': 'APPLY_RUNNING'})]:
        old = state[field]
        state[field] = value
        write_state()
        denied('guard_' + field, lambda: f.guard(m, production, override))
        state[field] = old
    write_state()
    (tx / 'executor-claim.json').write_text('{}', encoding='utf-8')
    denied('guard_executor_claim', lambda: f.guard(m, production, override))
    (tx / 'executor-claim.json').unlink()
    (tx / 'executor.lock.json').write_text('{}', encoding='utf-8')
    denied('guard_canonical_executor_lock', lambda: f.guard(m, production, override), 'SERIALIZATION_EXECUTOR_CLAIM_PRESENT')
    (tx / 'executor.lock.json').unlink()
    for label in ('leasePath', 'pendingPath'):
        blocked = production / m['guard'][label]
        blocked.parent.mkdir(parents=True, exist_ok=True)
        blocked.write_text('{}', encoding='utf-8')
        denied('guard_file_' + label, lambda: f.guard(m, production, override), 'SERIALIZATION_LEASE_PENDING_OR_LOCK_PRESENT')
        blocked.unlink()
    foreign_tx = tx.parent / 'new-active'
    foreign_tx.mkdir()
    active_journal = foreign_tx / 'journal.json'
    active_journal.write_text('{"status":"APPLIED"}', encoding='utf-8')
    denied('guard_new_applied_blocks', lambda: f.guard(m, production, override), 'SERIALIZATION_NONTERMINAL_JOURNAL')
    historical = copy.deepcopy(m)
    historical['guard']['acceptedHistoricalJournals'].append({'path': active_journal.relative_to(production).as_posix(), 'sha256': f.digest(active_journal), 'status': 'APPLIED'})
    check('guard_exact_historical_pin', f.guard(historical, production, override)['transaction'] == 'FINALIZED')
    active_journal.write_text('{"status":"APPLIED","changed":true}', encoding='utf-8')
    denied('guard_historical_hash_drift', lambda: f.guard(historical, production, override), 'SERIALIZATION_NONTERMINAL_JOURNAL')
    active_journal.unlink()
    (foreign_tx / 'handoff.intent.json').write_text('{}', encoding='utf-8')
    denied('guard_unknown_handoff', lambda: f.guard(m, production, override), 'SERIALIZATION_UNKNOWN_HANDOFF_TRANSACTION')
    (foreign_tx / 'handoff.intent.json').unlink()
    final_bytes = final_path.read_bytes()
    final_path.write_bytes(final_bytes + b'\n')
    denied('guard_final_receipt_drift', lambda: f.guard(m, production, override), 'PRODUCT_FINAL_RECEIPT_DRIFT')
    final_path.write_bytes(final_bytes)
    formatter.write_text('drift', encoding='utf-8')
    denied('guard_formatter_drift', lambda: f.guard(m, production, override))
    # Partial PKI cleanup deletes only receipted files, retaining forensic evidence.
    partial_id = uuid.uuid4().hex
    partial_root = root.parent / ('formal-' + partial_id)
    partial_m = f.isolated(f.contract(), partial_root, partial_id)
    denied('partial_create_injected', lambda: f.materialize(partial_m, partial_root, True, fail_after=3), 'ISOLATED_INJECTED_PKI_FAILURE')
    partial_receipt = f.read(partial_root / 'receipts/phase1a-pki-failure.json')
    check('partial_pki_owned_receipt', len(partial_receipt['files']) == 3)
    removed = f.rollback_files(partial_m, [partial_receipt])
    check('partial_pki_exact_cleanup', len(removed['removed']) == 3 and all(not pathlib.Path(p).exists() for p in removed['removed']) and (partial_root / 'receipts/phase1a-pki-failure.json').exists())
    # Static staging has its own independent root and real accepted binaries.
    stage_id = uuid.uuid4().hex
    stage_root = root.parent / ('formal-' + stage_id)
    stage_m = f.isolated(f.contract(), stage_root, stage_id)
    stage_pki = f.materialize(stage_m, stage_root, True)
    staged = f.stage(stage_m, stage_root)
    check('static_stage_fresh', staged['mode'] == 'CREATE_NEW_EXACT' and len(staged['files']) == 14)
    stage_reuse = f.stage(stage_m, stage_root)
    check('static_stage_exact_reuse', all(r['ownership'] == 'PREEXISTING' for r in stage_reuse['files']))
    owned_path = pathlib.Path(staged['files'][0]['path'])
    owned_bytes = owned_path.read_bytes()
    owned_path.write_bytes(owned_bytes + b'\n')
    denied('static_stage_hash_drift', lambda: f.stage(stage_m, stage_root), 'STAGE_HASH_DRIFT')
    denied('static_rollback_all_or_nothing', lambda: f.rollback_files(stage_m, [stage_pki, staged]), 'ROLLBACK_HASH_OR_OWNERSHIP_DRIFT')
    check('failed_rollback_preserved_all_files', all(pathlib.Path(r['path']).exists() for r in staged['files'] + stage_pki['files']))
    owned_path.write_bytes(owned_bytes)
    preserved = f.materialize(stage_m, stage_root, verify_only=True)
    prom_service = next(s for s in f.render(stage_m, stage_root)['services'] if s['role'] == 'prom')
    data_proof = pathlib.Path(prom_service['root']) / 'data/historical-tsdb-proof'
    data_proof.write_text('preserve fixture', encoding='utf-8')
    removed = f.rollback_files(stage_m, [staged, preserved])
    check('static_owned_rollback_actual_deletion', len(removed['removed']) == 14 and all(not pathlib.Path(p).exists() for p in removed['removed']))
    check('rollback_preserves_reused_pki_data_evidence', all(pathlib.Path(r['path']).exists() for r in preserved['files']) and data_proof.exists() and (stage_root / 'receipts/phase1a-stage-receipt.json').exists())
    missing_id = uuid.uuid4().hex
    missing_root = root.parent / ('formal-' + missing_id)
    denied('verify_missing_pki_no_create', lambda: f.materialize(f.isolated(f.contract(), missing_root, missing_id), missing_root, verify_only=True), 'PKI_VERIFY_MATERIAL_REQUIRED')
    check('verify_missing_root_preserved_absent', not missing_root.exists())
    partial_stage_id = uuid.uuid4().hex
    partial_stage_root = root.parent / ('formal-' + partial_stage_id)
    partial_stage_m = f.isolated(f.contract(), partial_stage_root, partial_stage_id)
    reused_pki = f.materialize(partial_stage_m, partial_stage_root, True)
    denied('partial_stage_injected', lambda: f.stage(partial_stage_m, partial_stage_root, fail_after=2), 'ISOLATED_INJECTED_STAGE_FAILURE')
    partial_stage = f.read(partial_stage_root / 'receipts/phase1a-stage-failure.json')
    removed = f.rollback_files(partial_stage_m, [partial_stage])
    check('partial_stage_exact_cleanup', len(removed['removed']) == 2 and all(not pathlib.Path(p).exists() for p in removed['removed']) and all(pathlib.Path(r['path']).exists() for r in reused_pki['files']))
    public_output = json.dumps({'receipt': receipt, 'reuse': reused, 'plan': plan, 'checks': rows})
    check('private_key_output_scan', 'PRIVATE KEY' not in public_output and 'BEGIN CERTIFICATE' not in public_output)
    check('no_trust_store_mutation', trust() == stores_before and not receipt['trustStoreMutation'])
    denied('formal_root_without_authorization', lambda: f.materialize(f.contract(), f.contract()['formalRoot'], True), 'ROOT_AUTHORIZATION_FENCE')
    env = dict(os.environ)
    env.pop('PSModulePath', None)
    installer = f.HERE / 'phase1a-formal-install.ps1'
    formal_manifest = f.contract()
    formal_plan = f.render(formal_manifest, pathlib.Path(formal_manifest['formalRoot']))
    own_sid = next(s['sid'] for s in formal_manifest['services'] if s['role'] == formal_manifest['perfmon']['role'])
    rollback_state = {'root': formal_manifest['formalRoot'], 'contractSha256': f.digest(f.CONTRACT), 'accepted': False, 'services': [{**s, 'eventSourceWasAbsent': True} for s in formal_plan['services']], 'group': {'ownSid': own_sid, 'added': True, 'preimage': ['S-1-5-18']}}
    rollback_cases = [{'name': 'rollback_identity_exact', 'state': rollback_state, 'error': None}]
    for name, error, edit in [
        ('rollback_foreign_group_sid', 'ROLLBACK_GROUP_OWNERSHIP_FENCE', lambda s: s['group'].update(ownSid=formal_manifest['services'][1]['sid'])),
        ('rollback_preexisting_group_sid', 'ROLLBACK_GROUP_OWNERSHIP_FENCE', lambda s: s['group'].update(preimage=[own_sid])),
        ('rollback_foreign_service_name', 'ROLLBACK_SERVICE_OWNERSHIP_FENCE', lambda s: s['services'][0].update(name='FOREIGN_SERVICE')),
        ('rollback_duplicate_service_role', 'ROLLBACK_SERVICE_OWNERSHIP_FENCE', lambda s: s['services'].append(s['services'][0].copy())),
    ]:
        state = copy.deepcopy(rollback_state)
        edit(state)
        rollback_cases.append({'name': name, 'state': state, 'error': error})
    validation_path = root / 'receipts/rollback-identity-fixture.json'
    f.save_new(validation_path, {'manifest': formal_manifest, 'plan': formal_plan, 'cases': rollback_cases})
    ps = """$ErrorActionPreference='Stop'
$errors=$null;$tokens=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'INSTALLER_PARSE_ERROR'}
foreach($name in @('SafePath','ValidateRollbackOwnership')){
 $node=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true))
 if($node.Count -ne 1){throw 'OWNERSHIP_FUNCTION_REQUIRED'}
 Invoke-Expression $node[0].Extent.Text
}
$fixture=Get-Content -LiteralPath $args[1] -Raw|ConvertFrom-Json
$m=$fixture.manifest;$plan=$fixture.plan;$root=$m.formalRoot
$contractHash=$fixture.cases[0].state.contractSha256
@($fixture.cases|ForEach-Object {
 $case=$_;$actual=$null
 try{ValidateRollbackOwnership $case.state|Out-Null}catch{$actual=$_.Exception.Message}
 [pscustomobject]@{name=$case.name;passed=($actual -ceq $case.error);detail=$actual}
})|ConvertTo-Json -Depth 4 -Compress
"""
    # Execute only two extracted read-only validation functions, never the installer.
    quoted = lambda path: "'" + str(path).replace("'", "''") + "'"
    script = '& { ' + ps + ' } ' + quoted(installer) + ' ' + quoted(validation_path)
    validation = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script], capture_output=True, text=True, env=env, check=True)
    for case in json.loads(validation.stdout):
        check(case['name'], case['passed'], case['detail'])
    unauth = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-File', str(installer), '-Execute'], capture_output=True, text=True, env=env)
    check('formal_installer_unauthorized_denied', unauth.returncode != 0 and 'PC_INSTALL_AUTHORIZATION_REQUIRED' in unauth.stderr)
    check('formal_root_still_absent', not pathlib.Path(f.contract()['formalRoot']).exists())
    result = {'result': 'PASS', 'root': str(root), 'testId': ident, 'manifest': m, 'plan': plan, 'checks': rows, 'count': len(rows), 'formalRootCreated': False, 'formalServicesCreated': False, 'productionMutated': False, 'trustStoreMutation': False}
    f.save_new(root / 'receipts/pki-test-result.json', result)
    print(json.dumps({'result': 'PASS', 'root': str(root), 'count': len(rows), 'checks': rows}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
