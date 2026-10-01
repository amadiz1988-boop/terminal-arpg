"""Standard-library parsing of admitted copies; never execute source programs."""
import ast
import hashlib
import json
from html.parser import HTMLParser
from pathlib import Path
import re
import sys


class Attributes(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ('src', 'href', 'poster') and value:
                self.refs.append({'value': value, 'kind': 'HTML_ATTRIBUTE', 'line': self.getpos()[0]})


def observe(snapshot):
    root = Path(snapshot['source_root']).resolve()
    records = []
    for row in snapshot['rows']:
        if not row['path'].endswith(('.py', '.html', '.htm')):
            continue
        source = (root / row['repo'] / row['path']).resolve()
        if not source.is_relative_to(root):
            raise ValueError('PATH_ESCAPE')
        data = source.read_bytes()
        if hashlib.sha256(data).hexdigest() != row['sha256']:
            raise ValueError('SNAPSHOT_HASH_CHANGED')
        record = {'id': row['id'], 'references': [], 'imports': [], 'parse_errors': 0, 'dynamic_closed': False}
        try:
            text = data.decode('utf-8-sig')
            if row['path'].endswith('.py'):
                record['engine'] = 'Python ast'
                for node in ast.walk(ast.parse(text)):
                    if isinstance(node, (ast.Import, ast.ImportFrom)):
                        record['imports'].extend([x.name for x in node.names])
                    if isinstance(node, ast.Constant) and isinstance(node.value, str) and len(node.value) < 2048:
                        if '\n' not in node.value and re.search(r'\.(?:json|mjs|js|ps1|py|ya?ml|sql|conf|txt|png|mp4|html|css)$', node.value):
                            record['references'].append({'value': node.value, 'kind': 'PYTHON_STATIC_PATH', 'line': node.lineno})
            else:
                record['engine'] = 'Python HTMLParser'
                parser = Attributes()
                parser.feed(text)
                record['references'] = parser.refs
        except (SyntaxError, UnicodeError, ValueError):
            record['parse_errors'] = 1
        records.append(record)
    return {'schema': 'ghost-island.slimming-python-html-observations.v1', 'records': records, 'execution_performed': False}


if __name__ == '__main__':
    snapshot = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8-sig'))
    with Path(sys.argv[2]).open('x', encoding='utf-8') as output:
        json.dump(observe(snapshot), output, ensure_ascii=True)
