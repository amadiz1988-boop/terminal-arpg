"""Thin Pillow codec glue for the ground light pictures. Invoked with python -I; accepts jobs on stdin.

Raw RGBA in, lossless WebP out. The page reads these pictures back as numbers (lightmap texels, tile
colours), so the decoded bytes must equal the input or nothing is written.
"""
import base64
import hashlib
import io
import json
import sys

from PIL import Image, __version__


def encode(job):
    raw = base64.b64decode(job["rgba"])
    width, height = job["width"], job["height"]
    if hashlib.sha256(raw).hexdigest() != job["sha256"]:
        raise ValueError("Light bytes changed in transit")
    if width < 1 or height < 1 or len(raw) != width * height * 4:
        raise ValueError("Light picture size invalid")
    result = io.BytesIO()
    Image.frombytes("RGBA", (width, height), raw).save(result, format="WEBP", lossless=True, quality=75, method=4, exact=True)
    with Image.open(io.BytesIO(result.getvalue())) as decoded:
        if decoded.convert("RGBA").tobytes() != raw:
            raise ValueError("Light picture is not lossless")
    return result.getvalue()


def main():
    for job in json.load(sys.stdin):
        data = encode(job)
        print(json.dumps({"sourceSha256": job["sha256"], "width": job["width"], "height": job["height"],
                          "pillow": __version__, "data": base64.b64encode(data).decode("ascii")}), flush=True)


if __name__ == "__main__":
    main()
