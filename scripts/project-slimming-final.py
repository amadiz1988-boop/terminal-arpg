"""Read-only validation of the 22 accepted V1 closure decisions. No executor."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "1e37d6d7c06907f27cfa5ca381c2e5a4b43576dc"
DEPENDENCIES = frozenset(("react-server-dom-webpack", "@vitejs/plugin-rsc",
                          "@types/react-dom", "tw-animate-css", "typescript"))
NEGATIVE = ("knip_unused", "static_zero", "dynamic_zero", "framework_none",
            "generator_none", "historical_not_required", "unprotected")
ROLES = {"framework": "USED_FRAMEWORK", "build": "USED_BUILD",
         "types": "USED_TYPES", "generator_style": "KEEP_GENERATOR_CONTRACT",
         "toolchain": "KEEP_TOOLCHAIN"}


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def selected_files(summary):
    rows = [r for r in summary["shortlist"] if r["protected"] is False]
    paths = [r["path"] for r in rows]
    if len(paths) != 17 or len(set(paths)) != 17:
        raise ValueError("EXACT_17_REQUIRED")
    if any(PurePosixPath(p).parent != PurePosixPath("components/ui")
           or PurePosixPath(p).suffix != ".tsx" for p in paths):
        raise ValueError("FILE_SCOPE")
    return rows


def generator_matches(path, entry, config, tsconfig):
    # Deliberately accepts only this reviewed alias/style/target shape.
    if config.get("style") != "base-nova" or config.get("aliases", {}).get("ui") != "@/components/ui":
        return False
    if tsconfig.get("compilerOptions", {}).get("paths", {}).get("@/*") != ["./*"]:
        return False
    p = PurePosixPath(path)
    if p.parent != PurePosixPath("components/ui") or p.suffix != ".tsx":
        return False
    if entry.get("name") != p.stem or entry.get("type") != "registry:ui":
        return False
    return any(f.get("type") == "registry:ui" and f.get("target") is None
               and f.get("path") == "registry/base-nova/ui/" + p.name
               for f in entry.get("files", []))


def classify_file(protected, generator, negative):
    if protected is not False:
        return "PROTECTED"
    if generator is True:
        return "KEEP_GENERATOR_CONTRACT"
    if all(negative.get(k) is True for k in NEGATIVE):
        return "HIGH_UNUSED_CANDIDATE"
    return "UNKNOWN"


def classify_dependency(role, evidence, negative=None):
    # Optional peer presence and self-reported zero imports grant no positive role.
    if role in ROLES and evidence is True:
        return ROLES[role]
    if all((negative or {}).get(k) is True for k in NEGATIVE):
        return "HIGH_UNUSED_CANDIDATE"
    return "UNKNOWN"


def simulation_guard(kind, rows, allowed):
    """Validate a proposal only; this module never removes or installs anything."""
    limit = {"dependency": 1, "file": 5}.get(kind, 0)
    ids = [r.get("id") for r in rows]
    return (0 < len(rows) <= limit and len(set(ids)) == len(ids)
            and all(r.get("id") in allowed and r.get("class") == "HIGH_UNUSED_CANDIDATE"
                    and r.get("protected") is False
                    and all(r.get("negative", {}).get(k) is True for k in NEGATIVE)
                    for r in rows))


def validate(summary, root=ROOT):
    accepted_path = root / "docs/project-control/project-slimming-targeted-summary.json"
    if sha(accepted_path.read_bytes().replace(b"\r\n", b"\n")) != summary["accepted_summary_lf_sha256"]:
        raise ValueError("ACCEPTED_SUMMARY_DRIFT")
    accepted = selected_files(read(accepted_path))
    if summary["source"] != SOURCE or {r["name"] for r in summary["dependencies"]} != DEPENDENCIES or len(summary["dependencies"]) != 5:
        raise ValueError("DEPENDENCY_SCOPE")
    files = summary["files"]
    if len(files) != 17 or {r["path"] for r in files} != {r["path"] for r in accepted}:
        raise ValueError("FILE_SCOPE")
    for source in summary["bounded_sources"]:
        p = root / source["path"]
        if not p.resolve().is_relative_to(root.resolve()):
            raise ValueError("PATH_ESCAPE")
        actual = sha(p.read_bytes().replace(b"\r\n", b"\n")) if p.exists() else None
        if actual != source["lf_sha256"]:
            raise ValueError("SOURCE_DRIFT: " + source["path"])
    config, tsconfig = read(root / "components.json"), read(root / "tsconfig.json")
    for r in files:
        data = (root / r["path"]).read_bytes().replace(b"\r\n", b"\n")
        if sha(data) != r["lf_sha256"]:
            raise ValueError("CANDIDATE_DRIFT: " + r["path"])
        generator = generator_matches(r["path"], r["registry"], config, tsconfig)
        if r["class"] != classify_file(r["protected"], generator, r["negative"]):
            raise ValueError("FILE_CLASSIFICATION")
    for r in summary["dependencies"]:
        # Source pointers are reviewed evidence, not a claim of executing the framework.
        proof = bool(r["evidence_ids"]) and all(i in summary["evidence"] for i in r["evidence_ids"])
        if r["class"] != classify_dependency(r["role"], proof, r["negative"]):
            raise ValueError("DEPENDENCY_CLASSIFICATION")
    counts = {"dependencies_reviewed": 5, "files_reviewed": 17,
              "dependencies_high": 0, "dependencies_keep": 0, "dependencies_unknown": 0,
              "files_high": 0, "files_keep": 0, "files_unknown": 0}
    for group, rows in (("dependencies", summary["dependencies"]), ("files", files)):
        for r in rows:
            key = "high" if r["class"] == "HIGH_UNUSED_CANDIDATE" else "unknown" if r["class"] == "UNKNOWN" else "keep"
            counts[group + "_" + key] += 1
    if counts != summary["counts"]:
        raise ValueError("COUNTS")
    if counts["dependencies_high"] + counts["files_high"]:
        raise ValueError("PC_REVIEW_REQUIRED")
    if summary["simulation_batches"] != 0 or summary["safe_review_bytes"] != 0 or summary["removal_execution"] != "NONE":
        raise ValueError("NO_EXECUTOR")
    if summary["status"] != "ANALYSIS_TOOL_READY" or summary["done"] != "YES_FOR_V1_ANALYSIS_TOOL":
        raise ValueError("TERMINAL_STATUS")
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--summary", type=Path, default=ROOT / "docs/project-control/project-slimming-final-summary.json")
    args = parser.parse_args()
    print(json.dumps({"result": "PASS", "scope": "BOUNDED_V1_COMPLETE", "counts": validate(read(args.summary))}))
