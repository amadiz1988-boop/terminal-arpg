"""Candidate-only review of accepted evidence; no discovery, install or removal."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SEMANTIC_SHA = "e92feedf77c6cdfb28b35f4805cfa4907ea03ebb"

def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def read(p):
    return json.loads(p.read_text(encoding="utf-8-sig"))

def shortlist(rows):
    eligible = [r for r in rows if any(k["finding"] == "files" for k in r["knip_findings"]) and not r["protected"] and r["static_refs"] == 0 and r["dynamic_refs"] == 0]
    return sorted(eligible, key=lambda r: (-(r["size"] or 0), r["id"]))[:20]

def asset_category(p):
    if "pets" in p: return "PET"
    if "/skin/" in p or "/ui/" in p: return "THEME"
    if "/map" in p: return "MAP"
    ext = Path(p).suffix.lower()
    if ext in (".wav", ".mp3", ".ogg"): return "AUDIO"
    if ext == ".mp4": return "MP4"
    if ext in (".woff", ".woff2", ".ttf"): return "FONT"
    if ext == ".json": return "JSON_DATA"
    if ext in (".spr", ".act"): return "SPRITE"
    if ext in (".png", ".bmp", ".webp", ".jpg"): return "IMAGE"
    return "OTHER"

def required_users(lock, name):
    return [{"package": p, "kind": k, "version": v[k][name], "optional": k == "optionalDependencies" or (k == "peerDependencies" and v.get("peerDependenciesMeta", {}).get(name, {}).get("optional", False))}
            for p, v in lock["packages"].items() if p for k in ("dependencies", "peerDependencies", "optionalDependencies") if name in v.get(k, {})]

def decide_dependency(name, users, configs):
    mandatory = {u["package"] for u in users if not u["optional"]}
    if name == "date-fns" and "node_modules/react-day-picker" in mandatory:
        return "USED_RUNTIME", "Retained calendar imports react-day-picker; its locked dependency requires date-fns. Archived React subsystem, not Dashboard live proof."
    if name == "react-dom" and "node_modules/@base-ui/react" in mandatory:
        return "USED_RUNTIME", "Retained UI imports @base-ui/react; nonoptional react-dom peer requirement. Archived React subsystem."
    if name in ("@types/node", "@cloudflare/workers-types") and name.replace("@types/", "") in configs["tsconfig.json"]["compilerOptions"]["types"]:
        return "USED_TYPES", "Explicit compilerOptions.types; compiler execution NOT_RUN."
    if name == "@types/react":
        return "USED_TYPES", "app/layout.tsx uses React.ReactNode and TSX; retained React declarations need the React type contract. Compile NOT_RUN."
    if name == "@vitejs/plugin-react" and "node_modules/vinext" in mandatory:
        return "USED_BUILD", "vite.config.ts activates vinext behind archive gate; its nonoptional plugin-react peer must be retained."
    if name == "tailwindcss" and "node_modules/@tailwindcss/postcss" in mandatory:
        return "USED_BUILD", "app/globals.css imports tailwindcss; Vite postcss configuration also requires it transitively."
    if name == "wrangler" and "node_modules/@cloudflare/vite-plugin" in mandatory:
        return "USED_BUILD", "Vite loads Cloudflare plugin behind archive gate; locked plugin requires Wrangler."
    if name == "shadcn" and "shadcn" in configs["components.json"]["$schema"]:
        return "PROTECTED_TOOLING", "components.json retains shadcn generation configuration; invocation frequency unknown."
    if name == "oxlint-tsgolint" and configs[".oxlintrc.json"]["options"].get("typeAware") and configs[".oxlintrc.json"]["options"].get("typeCheck"):
        return "PROTECTED_TOOLING", "Configured type-aware lint plus optional engine peer; preserve tool capability, actual engine load unverified."
    return "UNKNOWN", "Optional peer, implicit framework loading or compiler/tool invocation remains unproven; zero imports is not negative closure."

def subsystem(p):
    if p.startswith("WEB:components/ui/"): return "UI_COMPONENTS"
    if "ro-asset-index/" in p or "ro-original-ui/" in p: return "RO_ASSET_BUILD"
    if p.startswith("WEB:scripts/") and re.search(r"ro-|pet|bmp|headgear|paperdoll|monster", p): return "RO_ASSET_BUILD"
    return None

def protected_now(row):
    return row["protected"] or bool(re.search(r"dashboard\.mjs$|test-active-web-entrypoint|krm|unified-test|persistent-agent|schema|receipt|rollback|migration|/skills/ro-", row["id"], re.I))

def reference_scope(target, source):
    # An ASSET README must not match the unrelated WEB README string.
    return not target.startswith("ASSET:") or source.startswith("ASSET:")

def main(run, out):
    if not run.resolve().is_relative_to(ROOT / ".local/project-slimming") or not out.resolve().is_relative_to(ROOT / ".local/project-slimming"):
        raise ValueError("SCOPE")
    if out.exists(): raise ValueError("OUTPUT_EXISTS")
    accepted = read(ROOT / "docs/project-control/project-slimming-semantic-summary.json")
    ledger_path = run / "verified-final/project-slimming-candidate-ledger.json"
    if digest(ledger_path) != accepted["input_evidence"]["outputs"]["project-slimming-candidate-ledger.json"]: raise ValueError("LEDGER_HASH")
    data = read(ledger_path); snap = read(run / "snapshot.json")
    if digest(run / "snapshot.json") != accepted["input_evidence"]["inputs"]["snapshot.json"]: raise ValueError("SNAPSHOT_PLAN_HASH")
    rows = {r["id"]: r for r in data["ledger"]}; admitted = {r["id"]: r for r in snap["rows"]}; sources = {}
    def text(id):
        if id not in sources:
            r = admitted[id]; p = run / "snapshot" / r["repo"] / r["path"]
            if not p.resolve().is_relative_to(run.resolve() / "snapshot") or digest(p) != r["sha256"]: raise ValueError("SOURCE_HASH_OR_SCOPE")
            if len(sources) >= 90: raise ValueError("SOURCE_BUDGET")
            sources[id] = p.read_text(encoding="utf-8-sig")
        return sources[id]
    configs = {p: json.loads(text("WEB:" + p)) for p in ["package.json", "package-lock.json", "tsconfig.json", "components.json", ".oxlintrc.json", ".oxfmtrc.json"]}
    core = ["vite.config.ts", "next.config.ts", "drizzle.config.ts", "vitest.config.ts", "app/globals.css", "app/layout.tsx", "components/ui/button.tsx", "components/ui/calendar.tsx", "archive/legacy-vinext-demo/README.md", "archive/legacy-vinext-demo/hosting.json", "scripts/test-active-web-entrypoint.mjs"]
    asset_sources = ["public/ro/client/manifest.json", "docs/ro-ui-asset-index.json", "docs/ro-floor-theme-asset-index.json", "ops/ro-stack/dashboard/ro-ui-kit.css", "ops/ro-stack/dashboard/ro-ui-kit.js", "ops/ro-stack/dashboard/ro-floor-theme.js", "ops/ro-stack/dashboard/ro-floor-theme.css", "ops/ro-stack/dashboard/styles.css", "ops/ro-stack/dashboard/app.js", "ops/ro-stack/dashboard/pet-sprite-source.js", "ops/ro-stack/dashboard.mjs", "scripts/import-ro-default-skin.mjs", "scripts/convert-bmp-transparent.ps1", ".agents/skills/ro-original-ui/scripts/build-indexes.mjs", ".agents/skills/ro-original-ui/SKILL.md", ".agents/skills/ro-asset-index/SKILL.md"]
    for p in core + asset_sources:
        text("WEB:" + p)
    for id in admitted:
        if (id.startswith("ASSET:") and id.endswith(".json")) or (id.startswith("WEB:.agents/skills/ro-original-ui/references/") and id.endswith(".json")):
            text(id)
    missing_configs = [p for p in ["vinext.config.ts", "wrangler.toml", "wrangler.json", "wrangler.jsonc", "postcss.config.js", "postcss.config.mjs", "next-env.d.ts"] if "WEB:" + p not in admitted]
    deps = []
    for before in data["dependencies"]:
        if before["classification"] != "UNKNOWN_DYNAMIC": continue
        n = before["package"]; users = required_users(configs["package-lock.json"], n); after, why = decide_dependency(n, users, configs)
        hit = lambda names: [{"source": id, "line": i + 1} for id, content in sources.items() if id in names for i, line in enumerate(content.splitlines()) if n in line]
        row = {"package": n, "declared_as": before["declared_as"], "version": before["version"], "knip_result": before["knip_result"], "static_imports": before["static_import_count"], "dynamic_imports": before["dynamic_ref"]["known_imports"], "package_script_ref": before["package_script_ref"], "cli_ref": before["cli_ref"], "build_config_ref": hit(["WEB:"+p for p in core[:4]]), "test_ref": before["test_ref"], "vite_ref": hit(["WEB:vite.config.ts"]), "vinext_ref": [u for u in users if "vinext" in u["package"]], "cloudflare_ref": [u for u in users if "cloudflare" in u["package"]], "postcss_ref": [u for u in users if "tailwindcss" in u["package"]], "typescript_ref": hit(["WEB:tsconfig.json", "WEB:app/layout.tsx", "WEB:.oxlintrc.json"]), "runtime_requirement": "RETAINED_REACT_SOURCE" if after == "USED_RUNTIME" else "UNKNOWN", "build_requirement": "RETAINED_ARCHIVED_BUILD_CONTRACT" if after == "USED_BUILD" else "UNKNOWN", "type_only_requirement": "SOURCE_CONFIG_REQUIREMENT" if after == "USED_TYPES" else "UNKNOWN", "transitive_requirement": users, "before_class": "UNKNOWN_DYNAMIC", "after_class": after, "new_evidence": why, "confidence": "UNKNOWN_FOR_REMOVAL", "dynamic_closure": "NOT_CLOSED", "simulation_status": "NOT_RUN_NO_HIGH", "logical_package_size": None, "installed_node_module_size": None}
        if n in ("@types/node", "@cloudflare/workers-types"):
            row["typescript_ref"].append({"source":"WEB:tsconfig.json","json_pointer":"/compilerOptions/types","value":n.replace("@types/", "")})
        if n == "@types/react":
            row["typescript_ref"].append({"source":"WEB:app/layout.tsx","symbol":"React.ReactNode"})
        row["proposed_action"] = "KEEP" if after != "UNKNOWN" else "UNKNOWN"
        row["removal_authorized"] = False
        deps.append(row)
    if len(deps) != 15: raise ValueError("DEPENDENCY_SCOPE_DRIFT")
    selected = shortlist(data["ledger"])
    for row in selected: text(row["id"])
    # Exact path/string matches are positive hints only. No absence inference.
    def references(id):
        repo, p = id.split(":", 1); forms = {p}
        if p.startswith("public/"): forms.add("/" + p[len("public/"):])
        if p.startswith("ops/ro-stack/dashboard/"): forms.add("/" + p[len("ops/ro-stack/dashboard/"):])
        return [{"source": source, "line": i+1} for source, content in sources.items() if source != id and reference_scope(id, source) for i, line in enumerate(content.splitlines()) if any(v in line.replace("\\", "/") for v in forms)]
    assets = []
    for a in data["assets"]:
        if a["reachability"] != "UNKNOWN": continue
        id = a["id"]; r = rows[id]; p = r["path"]; refs = references(id); role = "POLICY_KEEP"; after = "PROTECTED" if r["protected"] else "UNKNOWN"
        if id.startswith("WEB:public/ro/client/skin/default/") and p.lower().endswith(".bmp"):
            after = "PATH_REQUIRED"; role = "BMP_CONVERSION_INPUT"; refs += [{"source":"WEB:scripts/import-ro-default-skin.mjs","line":14},{"source":"WEB:scripts/convert-bmp-transparent.ps1","line":7}]
        elif id.startswith("WEB:public/ro/client/ui/original/") and p.lower().endswith(".bmp"):
            name = Path(p).name
            request_refs = [{"source": k,"line": i+1} for k,v in sources.items() if k.startswith("WEB:.agents/skills/ro-original-ui/references/") for i,line in enumerate(v.splitlines()) if name in line]
            if request_refs:
                after = "PATH_REQUIRED"; role = "INDEX_BUILDER_RAW_INPUT"; refs += request_refs + [{"source":"WEB:.agents/skills/ro-original-ui/scripts/build-indexes.mjs","contract":"sourceFile = join(<category>OutputDir, request.outputName); readFile(sourceFile)"}]
        elif refs:
            private_manifest = json.loads(text("ASSET:krm/v1/manifest/manifest.json"))
            excluded = {x.get("relative_path") for x in private_manifest.get("excluded_assets", [])}
            if p in excluded and all(x["source"] == "ASSET:krm/v1/manifest/manifest.json" for x in refs):
                role = "HISTORICAL_MANIFEST_EXCLUSION_NOT_RUNTIME_USE"
            else:
                after = "USED"; role = "POSITIVE_SOURCE_OR_MANIFEST_REFERENCE"
        checks = {k: "UNKNOWN" for k in ["html_reference", "css_url", "js_reference", "json_manifest", "theme_registry", "pet_registry", "runtime_path_mapping", "private_asset_manifest", "ro_asset_index", "dynamic_url_construction"]}
        for ref in refs:
            src = ref["source"]
            kind = "private_asset_manifest" if src.startswith("ASSET:") else "css_url" if src.endswith(".css") else "html_reference" if src.endswith(".html") else "ro_asset_index" if "ro-original-ui" in src else "json_manifest" if src.endswith(".json") else "js_reference"
            checks[kind] = "EXCLUSION_RECORD_ONLY" if role == "HISTORICAL_MANIFEST_EXCLUSION_NOT_RUNTIME_USE" else "POSITIVE_HINT"
        assets.append({"id": id,"category": asset_category(p),"size": r["size"],"before_class":"UNKNOWN_REACHABILITY","after_class":after,"protected":r["protected"],"protected_reason":r["protected_reason"],"new_evidence":role,"references":refs[:8],"checks":checks,"runtime_lookup":"UNKNOWN","confidence":"UNKNOWN_FOR_REMOVAL","simulation_status":"NOT_RUN_PROTECTED","asset_no_reference_candidate":False,"proposed_action":"KEEP" if r["protected"] else "UNKNOWN"})
    if len(assets) != 294: raise ValueError("ASSET_SCOPE_DRIFT")
    files = []
    for r in selected:
        refs = references(r["id"]); asset_builder = "/skills/ro-" in r["path"]
        files.append({"id":r["id"],"path":r["path"],"size":r["size"],"category":r["category"],"knip":"UNUSED_FILE","static_ref":r["static_refs"],"dynamic_ref":r["dynamic_refs"],"script_ref":"UNKNOWN","build_ref":"TSC_INCLUDE_OR_ASSET_BUILDER","test_ref":r["test_refs"],"historical_ref":"ARCHIVED_REACT_OR_ASSET_PROVENANCE","protected":asset_builder,"before_class":r["proposed_action"],"after_class":"PROTECTED_TOOLING" if asset_builder else "UNKNOWN","new_evidence":refs[:5],"why_possibly_dead":"Knip unused and accepted graph zero positive refs","missing_negative_proof":["framework or CLI invocation","historical retention","affected compile/test","candidate runtime closure"],"confidence":"UNKNOWN","simulation_status":"NOT_RUN_NO_HIGH"})
    clones = [c for c in data["clones"] if c["finding"] == "EXACT_CODE_DUPLICATE" and all(i in rows and not protected_now(rows[i]) for i in [c["first"]["id"],c["second"]["id"]]) and subsystem(c["first"]["id"]) is not None and subsystem(c["first"]["id"]) == subsystem(c["second"]["id"])]
    clones = sorted(clones,key=lambda c:(-c["clone_bytes"],c["id"]))[:20]
    refactors = [{"id":c["id"],"first":c["first"],"second":c["second"],"subsystem":subsystem(c["first"]["id"]),"clone_fragment_bytes":c["clone_bytes"],"estimated_savings_bytes":None,"action":"REFACTOR_CANDIDATE_ONLY","removal_evidence":False} for c in clones]
    summary = {"workline":"G8L-99","source":SEMANTIC_SHA,"baseline_ledger_sha256":digest(ledger_path),"dependencies_reviewed":len(deps),"dependency_counts":dict(Counter(x["after_class"] for x in deps)),"unknown_assets_reviewed":len(assets),"asset_counts":dict(Counter(x["after_class"] for x in assets)),"asset_categories":dict(Counter(x["category"] for x in assets)),"baseline_protected_assets":sum(x["protected"] for x in assets),"knip_unused_files_total":112,"bounded_shortlist":len(files),"shortlist_counts":dict(Counter(x["after_class"] for x in files)),"jscpd_top_refactor_candidates":len(refactors),"simulation_batches":0,"simulation_pass":0,"simulation_fail":0,"pc_safe_removal_review_candidates":0,"safe_review_bytes":0,"dependency_candidate_estimated_bytes":0,"asset_candidate_bytes":0,"file_candidate_bytes":sum(x["size"] or 0 for x in files),"file_candidate_bytes_meaning":"SHORTLIST_LOGICAL_BYTES_NOT_RECLAIMABLE","unknown_asset_review_bytes":sum(x["size"] or 0 for x in assets),"unknown_asset_size_records":sum(x["size"] is None for x in assets),"logical_package_size":None,"installed_node_module_size":None,"physical_reclaim":"UNKNOWN","files_deleted":0,"files_moved":0,"dependencies_removed":0,"production_touched":False,"history_rewritten":False,"source_files_read":len(sources),"missing_snapshot_configs":missing_configs,"compiler_execution":"NOT_RUN_NO_INSTALLED_COMPILER; NO_HIGH_CANDIDATE","source_hashes":{k:admitted[k]["sha256"] for k in sources}}
    out.mkdir(parents=True)
    delta={"schema":"PROJECT_SLIMMING_TARGETED_LEDGER_DELTA_V1","base_sha256":digest(ledger_path),"dependencies":deps,"assets":assets,"files":files,"simulation_status":"NOT_RUN_NO_HIGH"}
    (out/"candidate-ledger.delta.json").write_text(json.dumps(delta,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    bounded={"summary":summary,"dependencies":deps,"asset_groups":[{"category":cat,"after_class":cls,"count":sum(x["category"]==cat and x["after_class"]==cls for x in assets)} for cat,cls in sorted(set((x["category"],x["after_class"]) for x in assets))],"assets":[{k:x[k] for k in ["id","category","after_class","new_evidence"]} for x in assets],"shortlist":files,"refactor_candidates":refactors,"delta_sha256":digest(out/"candidate-ledger.delta.json")}
    (out/"project-slimming-targeted-summary.json").write_text(json.dumps(bounded,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(summary,ensure_ascii=True))

if __name__ == "__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--run",type=Path);parser.add_argument("--out",type=Path);args=parser.parse_args()
    if args.run is None and args.out is None: print('{"mode":"PLAN_ONLY","executor_enabled":false}')
    elif args.run is None or args.out is None: parser.error("both --run and --out required")
    else: main(args.run,args.out)
