"""Compile missing Native item icons from the existing, hash-verified GRF extract.
Run with python -I; no client code is imported/executed. Dry run never writes assets.
PNG bytes stay private. The tracked record retains all predecessor rows unchanged.
"""
import argparse
import csv
import hashlib
import io
import json
import pathlib
import sys
from PIL import Image


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded_icon(data):
    with Image.open(io.BytesIO(data)) as image:
        if image.format != 'BMP' or not (1 <= image.width <= 256 and 1 <= image.height <= 256):
            raise ValueError('INVALID_ORIGINAL_ITEM_ICON')
        image = image.convert('RGBA')
        pixels = list(image.get_flattened_data())
        image.putdata([(r, g, b, 0 if r > 245 and g < 12 and b > 245 else 255) for r, g, b, _ in pixels])
        output = io.BytesIO()
        image.save(output, format='PNG', optimize=False, compress_level=9)
        return output.getvalue(), image.width, image.height


def write_new(filename, data):
    filename.parent.mkdir(parents=True, exist_ok=True)
    if filename.exists():
        if filename.read_bytes() != data:
            raise ValueError('IMMUTABLE_ICON_DRIFT:' + str(filename))
    else:
        with filename.open('xb') as output:
            output.write(data)


def compile_icons(args):
    repo = pathlib.Path(args.repo).resolve()
    read_json = lambda name: json.loads((repo / name).read_text(encoding='utf-8'))
    metadata = read_json('docs/ro-asset-index/item-metadata.json')
    old = {item['itemId']: item for kind in ('items', 'equipment') for item in read_json('docs/ro-asset-index/' + kind + '.json')['entries']}
    requested = [row for row in metadata['entries'] if row.get('identifiedResourceName') and
                 (old.get(row['itemId'], {}).get('icon') or {}).get('assetRole') != 'item-icon']
    prefix = 'data\\texture\\유저인터페이스\\item\\'
    paths = {(prefix + row['identifiedResourceName'] + '.bmp').lower() for row in requested}
    extract = pathlib.Path(args.client_extract).resolve()
    manifest = extract / 'MANIFEST.csv'
    found = {}
    with manifest.open(encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            key = row['utf8_path'].lower()
            if key in paths:
                found.setdefault(key, []).append(row)
    record_path = repo / 'docs/project-control/world-tree-gacha-v1-private-assets.json'
    record = read_json('docs/project-control/world-tree-gacha-v1-private-assets.json')
    old_record = {row['path']: row for row in record['files']}
    files, missing, assets = [], [], {}
    converted = {}
    output_root = pathlib.Path(args.output_root).resolve()
    roimg_source = pathlib.Path(args.roimg_source).resolve()
    if output_root.anchor.lower() != roimg_source.anchor.lower():
        raise ValueError('PLAN_REQUIRES_STAGE_AND_ROIMG_ON_SAME_VOLUME')
    for item in requested:
        resource = item['identifiedResourceName']
        key = (prefix + resource + '.bmp').lower()
        rows = found.get(key, [])
        if not rows:
            missing.append({'itemId': item['itemId'], 'resource': resource})
            continue
        # Same manifest winner/variant convention as generate-odin-audio-sfxpack.
        winner = next((row for row in rows if row['assumed_winner'] == '1'), rows[0])
        if winner['source'] not in ('data.grf', 'data0.grf', 'event.grf', 'loose'):
            raise ValueError('UNEXPECTED_CLIENT_SOURCE:' + winner['source'])
        raw_root = (extract / 'extract/raw' / winner['source'].removesuffix('.grf')).resolve()
        source = raw_root.joinpath(*winner['safe_path'].replace('/', '\\').split('\\')).resolve()
        if not source.is_relative_to(raw_root):
            raise ValueError('CLIENT_SOURCE_PATH_ESCAPE')
        bmp = source.read_bytes()
        if len(bmp) != int(winner['size']) or digest(bmp) != winner['sha256']:
            raise ValueError('GRF_EXTRACT_HASH_DRIFT:' + key)
        if winner['sha256'] not in converted:
            converted[winner['sha256']] = encoded_icon(bmp)
        png, width, height = converted[winner['sha256']]
        relative = 'gods/item-icons/' + str(item['itemId']) + '.png'
        pin = {'path': relative, 'bytes': len(png), 'sha256': digest(png)}
        previous = old_record.get(relative)
        if previous and previous != pin:
            # Existing encoding may differ. Never replace its bytes or hash; use
            # a versioned path for this exact original-resource conversion.
            relative = 'gods/item-icons/' + str(item['itemId']) + '-client-' + pin['sha256'][:16] + '.png'
            pin['path'] = relative
            previous = old_record.get(relative)
            if previous and previous != pin:
                raise ValueError('PRIVATE_RECORD_PATH_COLLISION:' + relative)
        assets[relative] = png
        files.append({'itemId': item['itemId'], **pin, 'resourceName': resource,
                      'sourcePath': winner['utf8_path'], 'archive': winner['source'],
                      'sourceSha256': winner['sha256'], 'width': width, 'height': height,
                      'variantSha256': sorted(set(row['sha256'] for row in rows if row['sha256'] != winner['sha256']))})
        old_record[relative] = pin
    files.sort(key=lambda row: row['itemId'])
    # Locale-independent identity of this immutable item-icon slice, not a claim
    # about unobserved predecessor media. Every deploy path and hash is included.
    tree_text = ''.join(row['path'] + '\t' + str(row['bytes']) + '\t' + row['sha256'] + '\n' for row in sorted(files, key=lambda row: row['path']))
    result = {'schema': 'native-item-private-icons/1', 'manifestSha256': digest(manifest.read_bytes()),
              'selection': 'Native item metadata with identifiedResourceName and no prior catalog item-icon',
              'winnerPolicy': 'existing GRF MANIFEST assumed_winner; variants recorded, client priority not independently asserted',
              'treeSha256': digest(tree_text.encode()), 'fileCount': len(files),
              'totalBytes': sum(row['bytes'] for row in files), 'missing': missing, 'files': files}
    plan = {'schema': 'storage-plan-v1', 'operation': 'build', 'owner': 'G8L-211-item-display-gap',
            'outputRoot': str(output_root), 'scope': 'NON_PRODUCTION', 'freeBytes': 0,
            'extraBytes': sum(row['bytes'] for row in files), # ROIMG append copy, same validated volume.
            'cleanupAfterVerifiedSuccess': True, 'preserve': ['binary', 'symbols', 'receipt', 'sourceIdentity', 'testEvidence'],
            'files': [{'path': row['path'], 'bytes': row['bytes'], 'sha256': row['sha256']} for row in files]}
    if args.plan_only:
        print(json.dumps(plan, ensure_ascii=False, indent=2))
        return
    new_record = {**record, 'files': sorted(old_record.values(), key=lambda row: row['path'])}
    new_record['fileCount'] = len(new_record['files'])
    new_record['totalBytes'] = sum(row['bytes'] for row in new_record['files'])
    provenance_path = repo / 'docs/ro-asset-index/item-icon-sources.json'
    provenance_text = json.dumps(result, ensure_ascii=False, indent=1) + '\n'
    if args.write:
        # Validate every existing destination before making any append writes.
        for relative, png in assets.items():
            targets = [output_root / relative, roimg_source / 'gacha-lucky-gods' / relative.removeprefix('gods/')]
            for target in targets:
                if target.exists() and target.read_bytes() != png:
                    raise ValueError('IMMUTABLE_ICON_DRIFT:' + str(target))
        for relative, png in assets.items():
            write_new(output_root / relative, png)
            write_new(roimg_source / 'gacha-lucky-gods' / relative.removeprefix('gods/'), png)
        # Preserve the existing gacha record schema and every predecessor row.
        record_path.write_text(json.dumps(new_record, ensure_ascii=False, indent=1) + '\n', encoding='utf-8', newline='\n')
        provenance_path.write_text(provenance_text, encoding='utf-8', newline='\n')
    elif args.check:
        if not provenance_path.exists() or provenance_path.read_text(encoding='utf-8') != provenance_text or new_record != record:
            raise ValueError('PRIVATE_ITEM_ICONS_STALE: run with --write')
        for relative, png in assets.items():
            for target in [output_root / relative, roimg_source / 'gacha-lucky-gods' / relative.removeprefix('gods/')]:
                if not target.exists() or target.read_bytes() != png:
                    raise ValueError('PRIVATE_ITEM_ICON_MISSING_OR_DRIFT:' + str(target))
    print(json.dumps({'mode': 'write' if args.write else 'check' if args.check else 'dry-run',
                      'fileCount': result['fileCount'], 'totalBytes': result['totalBytes'],
                      'missingCount': len(missing), 'treeSha256': result['treeSha256'],
                      'outputRoot': str(output_root)}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', required=True)
    parser.add_argument('--client-extract', required=True)
    parser.add_argument('--output-root', required=True)
    parser.add_argument('--roimg-source', required=True, help='Existing ROIMG source; append only under gacha-lucky-gods/item-icons')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--write', action='store_true')
    group.add_argument('--check', action='store_true')
    group.add_argument('--plan-only', action='store_true')
    try:
        compile_icons(parser.parse_args())
    except Exception as error:
        print(type(error).__name__ + ': ' + str(error), file=sys.stderr)
        sys.exit(1)
