"""G8L-158: exclude retained local ingest from build/release inputs."""
import posixpath
import re
from pathlib import Path


def assert_deployable_path(value):
    normalized = posixpath.normpath(str(value).replace('\\', '/')).casefold()
    resolved = str(Path(value).resolve()).replace('\\', '/').casefold()
    if any(re.search(r'(?:^|/)private-assets/local-ingest(?:/|$)', p)
           for p in (normalized, resolved)):
        raise ValueError('LOCAL_INGEST_NEVER_DEPLOY:' + str(value))
    return value
