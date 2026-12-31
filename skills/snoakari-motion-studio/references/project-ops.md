# Project, Clip, Resource & Pack Operations (`studio-cli`)

Load this reference **only** when the user asks you to create/rename/delete Projects, reorganize/move Clips, promote project Resources to Common, or export/import modular `.zip` packs.

> **Golden Rule**: Always run these atomic CLI commands instead of manually running `mv` or editing `project.json`, `.studio/*.json`, or `resources/index.json`. The local server automatically migrates referenced resources, rewrites `asset://` refs, updates thumbnail paths, and broadcasts live SSE updates to the Studio UI without requiring a page refresh.

---

## 1. Projects

```bash
# List all projects
node "<skill-dir>/scripts/studio-cli.mjs" project list

# Create a new project (optional default resolution)
node "<skill-dir>/scripts/studio-cli.mjs" project create "Cyber Review Ep.12" --id cyber-ep12 --width 1920 --height 1080 --desc "Bilibili review graphics"

# Rename or update project defaults
node "<skill-dir>/scripts/studio-cli.mjs" project update cyber-ep12 --name "Cyber Review Final" --width 1080 --height 1920

# Delete project (default safe mode moves clips + referenced resources back to Common Area)
node "<skill-dir>/scripts/studio-cli.mjs" project delete cyber-ep12 --mode move-to-common

# Permanently remove project, all clips inside it, and all project-local resources
node "<skill-dir>/scripts/studio-cli.mjs" project delete cyber-ep12 --mode delete-all
```

---

## 2. Clips (Scope Keys: `common/<id>` or `project/<projectId>/<id>`)

```bash
# List all clips, or filter by project / common
node "<skill-dir>/scripts/studio-cli.mjs" clip list
node "<skill-dir>/scripts/studio-cli.mjs" clip list --project cyber-ep12
node "<skill-dir>/scripts/studio-cli.mjs" clip list --project common

# Create a new clip scaffold (returns exact index.ts file path)
node "<skill-dir>/scripts/studio-cli.mjs" clip create intro-title --name "Intro Title" --project cyber-ep12 --template basic

# Move clip safely between Projects and Common (auto-migrates referenced project-local resources + .studio presets)
node "<skill-dir>/scripts/studio-cli.mjs" clip move common/intro-title --to cyber-ep12
node "<skill-dir>/scripts/studio-cli.mjs" clip move project/cyber-ep12/intro-title --to common

# Duplicate a clip cleanly for A/B variations (copies code, shaders & optional .studio presets)
node "<skill-dir>/scripts/studio-cli.mjs" clip duplicate project/cyber-ep12/intro-title --id intro-title-v2 --name "Intro Title V2"

# Delete a clip
node "<skill-dir>/scripts/studio-cli.mjs" clip delete project/cyber-ep12/old-draft
```

---

## 3. Dual-Layer Resources (`Project` vs `Common`)

- **Project-local resources** (`workspace/projects/<id>/resources/`, `asset://project/<id>/<assetId>`): character sprites, screenshots, episode voiceovers/B-roll. Deleted cleanly with the project.
- **Common resources** (`workspace/common/resources/`, `asset://common/<assetId>`): fonts, channel logos, shared SFX/BGM. Reused across all projects without disk duplication.

```bash
# Inspect project + common resources
node "<skill-dir>/scripts/studio-cli.mjs" resources --project cyber-ep12
node "<skill-dir>/scripts/studio-cli.mjs" resources --scope common --kind font

# Upload a local file into a project (or common)
node "<skill-dir>/scripts/studio-cli.mjs" resource import "D:/assets/hero-sprite.png" --project cyber-ep12
node "<skill-dir>/scripts/studio-cli.mjs" resource import "D:/fonts/BrandBold.woff2" --project common

# Promote a project-local resource into Common (rewrites refs in project clips & removes local duplicate)
node "<skill-dir>/scripts/studio-cli.mjs" resource promote cyber-ep12 img_abc123def456
```

---

## 4. Modular Pack Export & Import (`.zip`)

Export self-contained packs into `workspace/exports/` with independent toggles for presets and referenced resources (collects both project-local and referenced common resources automatically):

```bash
# Export a whole project with presets & resources (default)
node "<skill-dir>/scripts/studio-cli.mjs" pack export --type project --project cyber-ep12

# Export a single clip (code only, no presets, no resources)
node "<skill-dir>/scripts/studio-cli.mjs" pack export --type clip --project cyber-ep12 --clip intro-title --no-presets --no-resources

# Import a pack into this machine (dedupes common resources & restores project resources automatically)
node "<skill-dir>/scripts/studio-cli.mjs" pack import "workspace/exports/project-cyber-ep12_2026-12-31.zip"
node "<skill-dir>/scripts/studio-cli.mjs" pack import "workspace/exports/clip-intro-title.zip" --project cyber-ep12
```
