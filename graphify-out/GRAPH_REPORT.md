# Graph Report - SendIt!  (2026-11-29)

## Corpus Check
- 23 files · ~14,981 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 10 file(s) not represented in the graph (top: (none) 5, .woff2 4, .example 1)

## Summary
- 275 nodes · 317 edges · 20 communities (14 shown, 6 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 4 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `211c730b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- package.json
- page.tsx
- server.mjs
- signaling-server.mjs
- environment
- caddy
- tauri.conf.json
- compilerOptions
- next
- Revisión de SendIt! (sendit.qd.je)
- SendIt! - Handoff
- scripts
- createSignalingService
- README.md
- AGENTS.md
- copilot-instructions.md
- sendit

## God Nodes (most connected - your core abstractions)
1. `compilerOptions` - 16 edges
2. `Home()` - 13 edges
3. `environment` - 11 edges
4. `SendIt! - Handoff` - 9 edges
5. `scripts` - 8 edges
6. `createSignalingService()` - 8 edges
7. `caddy` - 7 edges
8. `next` - 7 edges
9. `app` - 6 edges
10. `healthcheck` - 6 edges

## Surprising Connections (you probably didn't know these)
- `next@16.4.6` --declares--> `next`  [EXTRACTED]
  app/package.json → app/package.json  _Bridges community 0 → community 8_

## Import Cycles
- None detected.

## Communities (20 total, 6 thin omitted)

### Community 0 - "package.json"
Cohesion: 0.08
Nodes (35): eslintConfig, dependencies, next@16.4.6, react@19.3.0, react-dom@19.3.0, ws@^8.22.2, devDependencies, eslint@^9 (+27 more)

### Community 1 - "page.tsx"
Cohesion: 0.08
Nodes (23): AsciiBackground(), detectDeviceKind(), DeviceCard(), DeviceCardProps, DeviceKind, DeviceKindIcon(), FlightPlane, fromBase64Url() (+15 more)

### Community 2 - "server.mjs"
Cohesion: 0.08
Nodes (27): app, args, authenticateUser(), currentIceServers(), dataDirectory, deliverOffline(), enqueueOffline(), heartbeat (+19 more)

### Community 3 - "signaling-server.mjs"
Cohesion: 0.09
Nodes (19): web-push@^4.0.0, closeSignaling, port, server, shutdown(), signaling, require, { loadEnvConfig } (+11 more)

### Community 4 - "environment"
Cohesion: 0.08
Nodes (24): build, environment, expose, healthcheck, restart, NEXT_PUBLIC_SIGNAL_URL, args, context (+16 more)

### Community 5 - "caddy"
Cohesion: 0.10
Nodes (20): condition, depends_on, environment, image, ports, restart, volumes, app (+12 more)

### Community 6 - "tauri.conf.json"
Cohesion: 0.10
Nodes (19): app, security, windows, bundleMediaFramework, build, beforeBuildCommand, beforeDevCommand, devUrl (+11 more)

### Community 7 - "compilerOptions"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 8 - "next"
Cohesion: 0.18
Nodes (5): nextConfig, jetBrainsMono, metadata, viewport, next

### Community 9 - "Revisión de SendIt! (sendit.qd.je)"
Cohesion: 0.18
Nodes (10): Accesibilidad, Alcance, Confianza y seguridad, Flujo e incoherencias, Lo bueno, Lo malo, Lo que cambiaría, Pendiente de valorar (+2 more)

### Community 10 - "SendIt! - Handoff"
Cohesion: 0.20
Nodes (9): Archivos, Desarrollo local, Diseño, Estado actual, Layout móvil (PWA instalada), Monetización sugerida, Pendiente antes de producción, Push (+1 more)

### Community 11 - "scripts"
Cohesion: 0.25
Nodes (8): scripts, build, dev, dev:desktop, lint, signal, start, tauri

### Community 12 - "createSignalingService"
Cohesion: 0.52
Nodes (7): createSignalingService(), attach(), handleRequest(), notifyOfflineDevice(), originMatchesHost(), readJson(), sendJson()

### Community 13 - "README.md"
Cohesion: 0.40
Nodes (4): Configuración, Ejecutar localmente, Limitaciones importantes, Publicar con Docker y HTTPS

## Knowledge Gaps
- **1 isolated node(s):** `sendit`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 167 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `next` connect `next` to `package.json`, `page.tsx`, `server.mjs`?**
  _High betweenness centrality (0.127) - this node is a cross-community bridge._
- **What connects `sendit` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.07657657657657657 - nodes in this community are weakly interconnected._
- **Why does `web-push` connect `signaling-server.mjs` to `package.json`, `server.mjs`?**
  _High betweenness centrality (0.045) - this node is a cross-community bridge._
- **Should `page.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.07954545454545454 - nodes in this community are weakly interconnected._
- **Why does `ws` connect `package.json` to `server.mjs`, `signaling-server.mjs`?**
  _High betweenness centrality (0.045) - this node is a cross-community bridge._
- **Should `server.mjs` be split into smaller, more focused modules?**
  _Cohesion score 0.07661290322580645 - nodes in this community are weakly interconnected._