"""Thin Pillow codec glue. Invoked with python -I; accepts verified jobs on stdin."""
import base64
import hashlib
import io
import json
import sys

from PIL import Image, ImageChops, __version__

Image.MAX_IMAGE_PIXELS = 1024 * 1024


def main():
    jobs = json.load(sys.stdin)
    for job in jobs:
        with open(job["file"], "rb") as source:
            raw = source.read()
        if hashlib.sha256(raw).hexdigest() != job["sha256"]:
            raise ValueError("Texture changed after MANIFEST verification")
        with Image.open(io.BytesIO(raw)) as original:
            if original.width < 1 or original.height < 1 or original.width > 1024 or original.height > 1024:
                raise ValueError("Texture exceeds 1024x1024 decode budget")
            image = original.convert("RGBA")
            # The generator says whether Legacy loads this texture through Texture.removeMagenta (scripts/lib/odin-ground-pack.mjs
            # legacyRemovesMagenta: a jpg, jpeg, bmp, gif or png yes, a tga no). Utils/Texture.js:156-176: r > 230, g < 20 and b > 230
            # becomes 0, 0, 0, 0, a hole like any other (Renderer/Map/Ground.js:295 loads every ground texture so).
            magenta = job.get("magenta")
            if not isinstance(magenta, bool):
                raise ValueError("Texture job without its magenta rule")
            if magenta:
                red, green, blue, _ = image.split()
                mask = ImageChops.multiply(ImageChops.multiply(red.point(lambda v: 255 if v > 230 else 0),
                                                               green.point(lambda v: 255 if v < 20 else 0)),
                                           blue.point(lambda v: 255 if v > 230 else 0))
                image.paste((0, 0, 0, 0), mask=mask)
            # Ground.fs:37-38 discards a texel under 0.1 alpha and blends the rest; the page keeps a texel or drops it, so a texture is
            # opaque or has holes, never partial alpha.
            alpha = image.getchannel("A").histogram()
            if any(alpha[1:255]):
                raise ValueError("Texture has partial alpha")
            result = io.BytesIO()
            image.save(result, format="WEBP", quality=82, method=4, exact=True)
            print(json.dumps({"sourceSha256": job["sha256"], "width": image.width,
                              "height": image.height, "pillow": __version__, "alpha": alpha[0] > 0,
                              "data": base64.b64encode(result.getvalue()).decode("ascii")}), flush=True)


if __name__ == "__main__":
    main()
